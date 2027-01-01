using System;
using System.Collections.Concurrent;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence;
using System.Text.RegularExpressions;
using MediaBrowser.Common.Configuration;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Configuration
{
    /// Manages per-user configuration files stored on the server.
    public class UserConfigurationManager
    {
        private readonly string _configBaseDir;
        private readonly Logger _logger;

        // Static so the Singleton ResponseFilter and the Scoped IEventConsumer share one pool.
        private static readonly ConcurrentDictionary<string, object> _userFileLocks = new ConcurrentDictionary<string, object>(OperatingSystem.IsWindows() ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal);

        public UserConfigurationManager(IApplicationPaths appPaths, Logger logger)
        {
            _configBaseDir = Path.Combine(appPaths.PluginsPath, "configurations", "Jellyfin.Plugin.JellyfinEnhanced");
            Directory.CreateDirectory(_configBaseDir);
            _configBaseDir = CanonicalDirectory(_configBaseDir);
            _logger = logger;

            // One-shot migration: pre-fix callers normalized user IDs case-sensitively
            // (only stripped hyphens), so the same logical user could land in
            // {abcd...}, {ABCD...}, AND {abcd-...} folders. Different request paths
            // hit different folders, so per-user settings appeared to "drift" — see
            // PR #573 thread. Idempotent; cheap when there's nothing to migrate.
            try { MigrateCaseVariantUserDirs(); }
            catch (Exception ex) { _logger.Error($"[UserData] Per-user dir case-variant migration failed: {ex}"); }
        }

        /// <summary>
        /// Raised after a per-user file was written by <see cref="SaveUserConfiguration"/>, with the
        /// normalized (N-format, lowercase) user id and the file name. Handlers must be cheap and must not
        /// throw; they run on the saving thread.
        /// </summary>
        public event Action<string, string>? UserConfigurationSaved;

        /// <summary>Raised after the shared reviews.json was written (review added, edited or deleted).</summary>
        public event Action? ReviewsChanged;

        // Resolve every existing ancestor: PluginsPath itself or one of its parents may
        // be a trusted symlink. Physical aliases must share ordinary-write and CAS locks.
        private static string CanonicalDirectory(string path)
        {
            var absolute = Path.GetFullPath(path);
            var root = Path.GetPathRoot(absolute)!;
            var current = root;
            foreach (var segment in absolute[root.Length..].Split(
                new[] { Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar }, StringSplitOptions.RemoveEmptyEntries))
            {
                var next = Path.Combine(current, segment);
                var target = new DirectoryInfo(next).ResolveLinkTarget(returnFinalTarget: true);
                current = target == null ? next : CanonicalDirectory(target.FullName);
            }
            return current;
        }

        public object GetUserFileLock(string userId, string fileName)
        {
            // Key by the actual validated document path, including the store root.
            return _userFileLocks.GetOrAdd(ResolveUserFile(userId, fileName), _ => new object());
        }

        private string GetUserConfigDir(string userId)
        {
            var normalizedUserId = (userId ?? string.Empty).Replace("-", "").ToLowerInvariant();
            if (string.IsNullOrWhiteSpace(normalizedUserId) || normalizedUserId == "." || normalizedUserId == ".."
                || normalizedUserId.Contains('/') || normalizedUserId.Contains('\\')
                || normalizedUserId.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
            {
                throw new InvalidOperationException("Invalid user-config user directory.");
            }
            var userDir = Path.Combine(_configBaseDir, normalizedUserId);

            // Refuse paths outside _configBaseDir in case a future caller forwards untrusted input.
            var fullBase = Path.GetFullPath(_configBaseDir + Path.DirectorySeparatorChar);
            var fullUser = Path.GetFullPath(userDir);
            if (!fullUser.StartsWith(fullBase, StringComparison.Ordinal))
            {
                throw new InvalidOperationException(
                    $"Refusing user-config path outside base directory: '{userId}'");
            }

            RejectSymbolicLink(userDir);
            Directory.CreateDirectory(userDir);
            return Path.GetFullPath(userDir);
        }

        private string ResolveUserFile(string userId, string fileName)
        {
            if (string.IsNullOrWhiteSpace(fileName)
                || fileName == "." || fileName == ".."
                || fileName.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0
                || fileName.Contains('/') || fileName.Contains('\\')
                || Path.IsPathRooted(fileName))
            {
                throw new ArgumentException($"Invalid user-config filename: '{fileName}'", nameof(fileName));
            }
            var path = Path.Combine(GetUserConfigDir(userId), fileName);
            RejectSymbolicLink(path);
            return path;
        }

        // Do not allow on-disk aliases to bypass confinement or the per-document lock.
        private static void RejectSymbolicLink(string path)
        {
            if (new FileInfo(path).LinkTarget != null
                || (File.Exists(path) || Directory.Exists(path))
                    && (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                throw new InvalidOperationException("Symbolic links are not supported in user configuration paths.");
        }

        /// <summary>
        /// Reads an unwrapped JSON document and its byte-content revision. An empty file counts as none. One that is no JSON
        /// document throws once and is kept beside its place, so the next read finds none. One that cannot be opened throws
        /// and stays as it is. Letters that are none in its encoding read as a sign, and a save keeps the file as it was.
        /// </summary>
        public UserConfigurationDocument ReadUserConfigurationDocument(string userId, string fileName)
        {
            lock (GetUserFileLock(userId, fileName))
            {
                return ReadDocument(ResolveUserFile(userId, fileName));
            }
        }

        /// <summary>
        /// Applies a mutation only if the stored byte revision still matches. The callback receives
        /// the current snapshot (with its Document null for absent), so it can read raw text and retain fields unknown to typed models.
        /// On conflict it is not called, no event is emitted, and result contains the current document.
        /// The callback must not write this document itself. Corrupt input throws and is kept as in <see cref="ReadUserConfigurationDocument"/>.
        /// </summary>
        public bool TryUpdateUserConfigurationDocument(string userId, string fileName, string expectedRevision,
            Func<UserConfigurationDocument, JToken> update, out UserConfigurationDocument result)
        {
            ArgumentNullException.ThrowIfNull(expectedRevision);
            ArgumentNullException.ThrowIfNull(update);
            lock (GetUserFileLock(userId, fileName))
            {
                var path = ResolveUserFile(userId, fileName);
                result = ReadDocument(path);
                if (!string.Equals(expectedRevision, result.Revision, StringComparison.Ordinal)) return false;
                if (BeginsWithWhatStandsIn(path, fileName) is { } refusal) throw refusal;
                var updated = update(result);
                if (updated == null || updated.Type == JTokenType.Null || updated.Type == JTokenType.Undefined)
                    throw new InvalidDataException("A user configuration document cannot be null.");
                // Reject non-finite CLR numbers before Newtonsoft can silently stringify them.
                ValidateFiniteNumbers(updated);
                // Validate all serialized JSON, including caller-created raw literals.
                var bytes = Encoding.UTF8.GetBytes(JsonConvert.SerializeObject(updated, Formatting.Indented));
                var committed = ParseDocument(bytes);
                RefuseToOutgrowTheLimit(path, fileName, bytes.Length);
                KeepBeforeSave(path, result.HasMisfits, result.Text);
                WriteUserDocument(path, bytes);
                result = committed;
                NotifyUserConfigurationSaved(userId, fileName, bytes);
                return true;
            }
        }

        /// <summary>
        /// The wait before a file that is empty or cut off is taken for lost: another program may be writing it at this moment.
        /// A test does here what that program would do.
        /// </summary>
        internal Action BeforeSecondLook { get; init; } = () => Thread.Sleep(20);

        private UserConfigurationDocument ReadDocument(string path)
        {
            for (var second = false; ; second = true)
            {
                byte[] bytes;
                try { bytes = File.ReadAllBytes(path); }
                catch (FileNotFoundException) { return UserConfigurationDocument.Missing(); }
                catch (DirectoryNotFoundException) { return UserConfigurationDocument.Missing(); }
                // A full disk leaves an empty file: with nothing in it, it counts as none.
                var empty = bytes.AsSpan().Trim(" \t\r\n"u8).IsEmpty;
                if (empty && second) return UserConfigurationDocument.Missing();
                try { if (!empty) return ParseDocument(bytes); }
                catch (InvalidDataException) when (!second) { }
                catch (InvalidDataException)
                {
                    // Cut off: it never reads again, and in its place it would refuse every save of its owner.
                    BackupCorruptFile(path);
                    throw;
                }

                BeforeSecondLook();
            }
        }

        private static UserConfigurationDocument ParseDocument(byte[] bytes)
        {
            try
            {
                // Read what an administrator's editor leaves behind, as every release up to 12.19 did: a byte order
                // mark (also of UTF-16), comments and a comma after the last entry. The hash covers the original bytes.
                // Bytes that are no text read as a sign, as File.ReadAllText does it: KeepDamagedText sees to what a save writes over.
                Encoding encoding = bytes.AsSpan() switch
                {
                    [0xff, 0xfe, ..] => Encoding.Unicode,
                    [0xfe, 0xff, ..] => Encoding.BigEndianUnicode,
                    _ => Encoding.UTF8
                };
                var offset = bytes.AsSpan().StartsWith(encoding.Preamble) ? encoding.Preamble.Length : 0;
                var text = encoding.GetString(bytes, offset, bytes.Length - offset);
                using var validated = WhatFitsReader.Open(ref text, out var anew);
                if (validated.RootElement.ValueKind == System.Text.Json.JsonValueKind.Null)
                    throw new InvalidDataException("User configuration document is literal null.");
                var token = LosslessToken(validated.RootElement, stored: true);
                var rootProperties = 0;
                if (validated.RootElement.ValueKind == System.Text.Json.JsonValueKind.Object)
                    foreach (var _ in validated.RootElement.EnumerateObject()) rootProperties++;
                return new UserConfigurationDocument(token, "sha256:" + Convert.ToHexStringLower(SHA256.HashData(bytes)), text, token is JObject root && rootProperties > root.Count) { HasMisfits = anew };
            }
            catch (Exception ex) when (ex is System.Text.Json.JsonException || ex is Newtonsoft.Json.JsonException)
            {
                throw new InvalidDataException("User configuration document is corrupt; original bytes were preserved.", ex);
            }
        }

        private static void ValidateFiniteNumbers(JToken token)
        {
            if (token is JValue value
                && (value.Value is double d && !double.IsFinite(d)
                    || value.Value is float f && !float.IsFinite(f)))
                throw new InvalidDataException("Non-finite numbers cannot be stored in JSON.");
            foreach (var child in token.Children()) ValidateFiniteNumbers(child);
        }

        // JToken's default double parsing rounds unknown numbers and can turn large
        // exponents into strings on save. Keep ordinary numeric values usable by typed
        // callbacks; retain unrepresentable values as validated JSON numeric literals.
        // A field that stands twice in a stored file counts as ParseStored reads it: the last that is no null. Of the document's
        // own fields two maps or two lists are one, where a later entry replaces the one of the same id: it is never mixed with it.
        internal static JToken LosslessToken(System.Text.Json.JsonElement element, bool stored = false, bool inside = false)
        {
            switch (element.ValueKind)
            {
                case System.Text.Json.JsonValueKind.Object:
                    var obj = new JObject();
                    foreach (var property in element.EnumerateObject())
                    {
                        var value = LosslessToken(property.Value, stored, inside: true);
                        var earlier = obj.Property(property.Name, StringComparison.Ordinal);
                        if (earlier == null) obj.Add(property.Name, value);
                        else if (!stored) throw new InvalidDataException("Duplicate user configuration property.");
                        else if (!inside && earlier.Value is JObject map && value is JObject entries)
                            foreach (var entry in entries.Properties()) map[entry.Name] = entry.Value;
                        else if (!inside && earlier.Value is JArray list && value is JArray items)
                            foreach (var item in items) list.Add(item);
                        else if (value.Type != JTokenType.Null) earlier.Value = value;
                    }
                    return obj;
                case System.Text.Json.JsonValueKind.Array:
                    return new JArray(element.EnumerateArray().Select(item => LosslessToken(item, stored, inside: true)));
                case System.Text.Json.JsonValueKind.Number:
                    if (element.TryGetInt64(out var integer)) return new JValue(integer);
                    var literal = element.GetRawText();
                    if (literal.IndexOfAny(new[] { '.', 'e', 'E' }) < 0)
                        return new JValue(System.Numerics.BigInteger.Parse(literal, System.Globalization.CultureInfo.InvariantCulture));
                    if (element.TryGetDecimal(out var number)
                        && System.Text.Json.JsonElement.DeepEquals(element, System.Text.Json.JsonSerializer.SerializeToElement(number)))
                        return new JValue(number);
                    return new JRaw(literal);
                case System.Text.Json.JsonValueKind.String:
                    try { return new JValue(element.GetString()); }
                    // Half an emoji, written as "\ud83d", is no text for this reader. In a stored file it stays as it stands there.
                    catch (InvalidOperationException) when (stored) { return new JRaw(element.GetRawText()); }
                case System.Text.Json.JsonValueKind.True:
                    return new JValue(true);
                case System.Text.Json.JsonValueKind.False:
                    return new JValue(false);
                case System.Text.Json.JsonValueKind.Null:
                    return JValue.CreateNull();
                default:
                    throw new InvalidDataException("Invalid user configuration value.");
            }
        }

        /// <summary>
        /// The largest file one user may have for one feature. Every page load reads these files and other people's page
        /// loads wait for the same disk and memory; a hundred thousand bookmarks or hidden titles stay below it.
        /// Spoiler Guard's file has none: JE itself writes a line into it for every title of the library, and nobody can write other lines.
        /// </summary>
        public const int MaxDocumentBytes = 64 * 1024 * 1024;

        /// <summary><see cref="MaxDocumentBytes"/>; a test takes a small one.</summary>
        internal int DocumentLimit { get; init; } = MaxDocumentBytes;

        /// <summary>
        /// A person's first settings, and their first list of hidden titles, begin with what the administrator has set for new users.
        /// While that cannot be read, JE's defaults stand in for it: stored, they would be the person's own from then on. So no such
        /// file is made in that time, whoever asks for it. Asked before the content is made: the settings can be back by the time it is written.
        /// </summary>
        /// <returns>Why it is not saved; null when it may be.</returns>
        private static SettingsNotReadException? BeginsWithWhatStandsIn(string path, string fileName)
            => fileName is "settings.json" or "hidden-content.json" && new FileInfo(path) is not { Exists: true, Length: > 0 }
                && JellyfinEnhanced.Instance?.WhySettingsAreUnknown is { } why ? new SettingsNotReadException(why) : null;

        // A file that is over the limit already may still be saved when it does not grow, so its user can clean it up.
        private void RefuseToOutgrowTheLimit(string path, string fileName, int length)
        {
            if (length <= DocumentLimit || fileName == "spoilerblur.json") return;
            var stored = new FileInfo(path);
            if (!stored.Exists || length > stored.Length) throw new UserDocumentTooLargeException(fileName);
        }

        // For the reads that do not hold the document's own lock.
        private static readonly FileSwap _files = new(OperatingSystem.IsWindows());

        /// <summary>The text of a user's file, for who knows only its path: a save of the same file waits for it where it has to.</summary>
        internal static string ReadText(string path) => _files.ReadText(path);

        /// <returns>The file as it was written.</returns>
        internal static FileStamp? WriteUserDocument(string path, byte[] bytes)
        {
            var temporaryPath = path + ".tmp." + Guid.NewGuid().ToString("N");
            try
            {
                using (var stream = OwnerOnlyFile.Open(temporaryPath, FileMode.CreateNew))
                {
                    stream.Write(bytes);
                    stream.Flush(flushToDisk: true);
                }
                var written = FileStamp.Of(temporaryPath);
                _files.Replace(path, () => File.Move(temporaryPath, path, overwrite: true));
                return written;
            }
            finally
            {
                // A failed cleanup must not hide the original error or report a committed save as failed.
                try { File.Delete(temporaryPath); }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        }

        /// <summary>
        /// What an earlier version wrote about people, for every account of the machine to read: their own documents, reviews,
        /// what they watched and swiped, and whom maintenance has locked out. What is written now is made for Jellyfin's
        /// account alone (<see cref="OwnerOnlyFile"/>).
        /// </summary>
        internal void KeepFilesFromOtherAccounts()
        {
            string? problem = null;
            foreach (var name in new[] { "reviews.json*", "activity.json*", "catchup-log*", "maintenance-state.json*" })
                OwnerOnlyFile.TightenAll(_configBaseDir, name, message => problem ??= message);
            foreach (var folder in Directory.EnumerateDirectories(_configBaseDir))
            {
                if (IsUserFolder(Path.GetFileName(folder))) OwnerOnlyFile.TightenAll(folder, "*", message => problem ??= message);
            }

            if (problem != null) _logger.Warning($"[UserData] Some of the files in {_configBaseDir} can be read by other accounts of this machine, and that could not be changed: {problem}");
        }

        // A user's folder, or one that was put aside as folders of the same user were joined ("<id>.migrated-…").
        private static bool IsUserFolder(string name) => Guid.TryParse(name.Split('.')[0], out _);

        /// <summary>Whether a user has this document. Also yes when that cannot be told: who reads it then gets the error.</summary>
        public bool UserConfigurationExists(string userId, string fileName)
        {
            try
            {
                return IsThere(ResolveUserFile(userId, fileName));
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
            {
                // Not the name of a user or of a document.
                _logger.Warning($"[UserData] Error checking existence for '{fileName}' of user '{userId}': {ex.Message}");
                return false;
            }
            catch (Exception ex)
            {
                _logger.Warning($"[UserData] Cannot tell whether user '{userId}' has '{fileName}': {ex.Message}");
                return true;
            }
        }

        /// <summary>
        /// Whether a file is there. <see cref="File.Exists"/> says "no" for every error too, also for a folder that may not be
        /// opened or a drive that is away, and what was read from such a "no" is empty: that is thrown here.
        /// </summary>
        internal static bool IsThere(string path)
        {
            if (File.Exists(path)) return true;
            // Asking for the time throws then, and does not for a file that is not there.
            File.GetLastWriteTimeUtc(path);
            return false;
        }

        private static readonly JsonSerializerSettings StoredReadSettings = new()
        {
            NullValueHandling = NullValueHandling.Ignore,
        };

        // For the documents marked with KeepsWhatFits (#5622): unknown "$ref" fields and shape-slot maps/nulls.
        // Kept off Spoiler Guard and Hidden Content so metadata-shaped damage still fails closed.
        private static readonly JsonSerializerSettings StoredSettingsReadSettings = new()
        {
            NullValueHandling = NullValueHandling.Ignore,
            MetadataPropertyHandling = MetadataPropertyHandling.Ignore,
            ContractResolver = new StoredContractResolver(),
        };

        /// <summary>
        /// The one way a user's file becomes its type, as every release up to 12.19 read it. These files are also edited by
        /// hand and by other tools: a number or a switch may be written as text, the last of two equal fields counts, and a
        /// null (a switch of JE 11.9 that nobody had set) is the default. Not for requests or for answers of other servers.
        /// In a document marked with <see cref="KeepsWhatFitsAttribute"/> a value that still does not fit its field is the default, too.
        /// </summary>
        internal static T? ParseStored<T>(string json) => ParseStored<T>(json, out _);

        /// <inheritdoc cref="ParseStored{T}(string)"/>
        /// <param name="json">The text of the file.</param>
        /// <param name="misfits">Whether a value was left out: the file is kept before a save writes over it.</param>
        internal static T? ParseStored<T>(string json, out bool misfits)
        {
            misfits = false;
            return KeepsWhatFitsAttribute.Marks(typeof(T))
                ? WhatFitsReader.Read<T>(json, StoredSettingsReadSettings, out misfits)
                : JsonConvert.DeserializeObject<T>(json, StoredReadSettings);
        }

        /// <summary>Parses a sub-object from <c>settings.json</c> with the same settings-only tolerances as <see cref="ParseStored{T}"/>.</summary>
        internal static T? ParseStoredSettings<T>(string json)
            => WhatFitsReader.Read<T>(json, StoredSettingsReadSettings, out _);

        private sealed class StoredContractResolver : Newtonsoft.Json.Serialization.DefaultContractResolver
        {
            private static readonly StoredTagShapeSlotsConverter ShapeSlots = new();

            protected override Newtonsoft.Json.Serialization.JsonProperty CreateProperty(System.Reflection.MemberInfo member, MemberSerialization memberSerialization)
            {
                var property = base.CreateProperty(member, memberSerialization);
                if (member.DeclaringType == typeof(TagShapeLook) && member.Name == nameof(TagShapeLook.Slots))
                    property.Converter = ShapeSlots;
                if (property.PropertyType == typeof(double)) property.ValueProvider = new FiniteNumber(property.ValueProvider!);
                return property;
            }

            // "NaN" is a number for the reader, and no answer can carry it: the whole page load would fail.
            private sealed class FiniteNumber(Newtonsoft.Json.Serialization.IValueProvider field) : Newtonsoft.Json.Serialization.IValueProvider
            {
                public object? GetValue(object target) => field.GetValue(target);

                public void SetValue(object target, object? value)
                {
                    if (value is double number && !double.IsFinite(number)) throw new JsonSerializationException("Not a finite number.");
                    field.SetValue(target, value);
                }
            }
        }

        // Newtonsoft twin of TagShapeSlotsConverter for stored settings files; leaves serialization unchanged.
        private sealed class StoredTagShapeSlotsConverter : JsonConverter<System.Collections.Generic.List<TagLayoutGroupSlot>>
        {
            public override bool CanWrite => false;

            public override void WriteJson(JsonWriter writer, System.Collections.Generic.List<TagLayoutGroupSlot>? value, JsonSerializer serializer)
                => throw new NotSupportedException();

            public override System.Collections.Generic.List<TagLayoutGroupSlot>? ReadJson(JsonReader reader, Type objectType, System.Collections.Generic.List<TagLayoutGroupSlot>? existingValue, bool hasExistingValue, JsonSerializer serializer)
            {
                if (reader.TokenType == JsonToken.Null) return null;
                var token = JToken.Load(reader);
                var result = new System.Collections.Generic.List<TagLayoutGroupSlot>();
                if (token is JObject map)
                {
                    foreach (var property in map.Properties())
                        if (property.Value.Type == JTokenType.String)
                            result.Add(new TagLayoutGroupSlot { Group = property.Name, Slot = (string)property.Value! });
                }
                else if (token is JArray array)
                {
                    foreach (var entry in array)
                    {
                        if (entry is not JObject item) continue;
                        string? group = null, slot = null;
                        foreach (var property in item.Properties())
                        {
                            if (property.Value.Type != JTokenType.String) continue;
                            if (property.Name.Equals("group", StringComparison.OrdinalIgnoreCase)) group = (string?)property.Value;
                            if (property.Name.Equals("slot", StringComparison.OrdinalIgnoreCase)) slot = (string?)property.Value;
                        }

                        if (group != null && slot != null) result.Add(new TagLayoutGroupSlot { Group = group, Slot = slot });
                    }
                }

                return result.Count == 0 ? null : result;
            }
        }

        // Lenient read; returns new T() on missing/empty/unparseable. Write path should use GetUserConfigurationStrict.
        public T GetUserConfiguration<T>(string userId, string fileName) where T : new()
        {
            var configPath = ResolveUserFile(userId, fileName);

            if (File.Exists(configPath))
            {
                try
                {
                    var json = _files.ReadText(configPath);
                    if (string.IsNullOrWhiteSpace(json))
                    {
                        _logger.Warning($"[UserData] Configuration file '{fileName}' for user '{userId}' is empty. Returning default.");
                        return new T();
                    }

                    var settings = ParseStored<T>(json);
                    if (settings == null)
                    {
                        _logger.Warning($"[UserData] Deserialization of {fileName} resulted in null. Returning default.");
                        return new T();
                    }

                    return settings;
                }
                catch (Exception ex)
                {
                    _logger.Error($"[UserData] Error deserializing '{fileName}' for user '{userId}': {ex.Message}. Returning default configuration.");
                    return new T();
                }
            }

            return new T();
        }

        // Strict read for RMW: existing null/garbage is corruption; backs up to .corrupt-{ts} and throws. So is an empty file,
        // except of a document that KeepsWhatFits, where it counts as none. One that StaysWhenDamaged throws each time.
        // Who only reads takes ReadUserConfiguration: this one waits for a save, and a save waits for its listeners' locks.
        public T GetUserConfigurationStrict<T>(string userId, string fileName) where T : new()
        {
            lock (GetUserFileLock(userId, fileName))
            {
                return ReadUserFileStrict<T>(userId, fileName, quarantineCorrupt: true, out _);
            }
        }

        /// <summary>
        /// Reads a document to show or to answer it: a missing file is a new document, one that cannot be read or parsed
        /// throws and stays as it is. It takes no lock, so it never waits for a save; saves replace the file whole.
        /// </summary>
        public T ReadUserConfiguration<T>(string userId, string fileName) where T : new()
            => ReadUserFileStrict<T>(userId, fileName, quarantineCorrupt: false, out _);

        /// <summary>As <see cref="ReadUserConfiguration"/>, for a route: a document that cannot be read is its own answer, never an empty one.</summary>
        /// <typeparam name="T">The document's type.</typeparam>
        /// <param name="userId">The user.</param>
        /// <param name="fileName">The document.</param>
        /// <param name="document">What was read (a new document when there is none).</param>
        /// <returns>False when it cannot be read or parsed; the log says why. A damaged one is put aside, so that is told once.</returns>
        public bool TryReadUserConfiguration<T>(string userId, string fileName, out T document) where T : new()
        {
            try
            {
                document = GetUserConfigurationStrict<T>(userId, fileName);
                return true;
            }
            catch (Exception)
            {
                document = new T();
                return false;
            }
        }

        /// <param name="userId">The user.</param>
        /// <param name="fileName">The document.</param>
        /// <param name="quarantineCorrupt">Whether a damaged file is put aside, unless it <see cref="StaysWhenDamagedAttribute"/>; the caller holds the file's lock then.</param>
        /// <param name="misfits">Whether a value did not fit and counts as its default: a caller that saves keeps the file first.</param>
        /// <param name="emptyIsNone">Whether an empty file counts as none, where the document <see cref="KeepsWhatFitsAttribute"/>.</param>
        private T ReadUserFileStrict<T>(string userId, string fileName, bool quarantineCorrupt, out bool misfits, bool emptyIsNone = true) where T : new()
        {
            var configPath = ResolveUserFile(userId, fileName);
            misfits = false;
            emptyIsNone &= KeepsWhatFitsAttribute.Marks(typeof(T));

            for (var second = false; ; second = true)
            {
                string json;
                try
                {
                    if (!IsThere(configPath)) return new T();
                    json = _files.ReadText(configPath);
                }
                catch (Exception ex)
                {
                    // Not reading says nothing about the content (a lock, a dropped share):
                    // leave the file where it is and fail.
                    _logger.Error($"[UserData] Failed to read '{fileName}' for user '{userId}': {ex.Message}");
                    throw;
                }

                var none = emptyIsNone && string.IsNullOrWhiteSpace(json);
                try
                {
                    if (none && second) return new T();
                    if (!none) return ParseWhole<T>(json, fileName, out misfits);
                }
                catch (Exception) when (quarantineCorrupt && !second) { }
                catch (Exception ex)
                {
                    var stays = StaysWhenDamagedAttribute.Marks(typeof(T));
                    if (!stays || IsNewDamage(configPath)) _logger.Error($"[UserData] Failed to parse '{fileName}' for user '{userId}'{(stays ? ", which is left as it is" : string.Empty)}: {ex.Message}");
                    if (quarantineCorrupt && !stays) BackupCorruptFile(configPath);
                    throw;
                }

                BeforeSecondLook();
            }
        }

        /// <summary>Whether a strict read failed at what the file says, and not at reading it: it will not read the next time either.</summary>
        internal static bool IsDamage(Exception failure) => failure is InvalidDataException or JsonException;

        // The damaged files that stay where they are, as of when: every page load reads them, and the log says it once.
        private readonly Shared.Limits.BoundedMap<string, DateTime> _damageTold = new(4096);

        private bool IsNewDamage(string path)
        {
            var written = File.GetLastWriteTimeUtc(path);
            if (_damageTold.TryGetValue(path, out var told) && told == written) return false;
            _damageTold[path] = written;
            return true;
        }

        /// <summary>What can still be read of a document that a read has just refused.</summary>
        /// <param name="userId">The user.</param>
        /// <param name="fileName">The document.</param>
        /// <returns>Null when it is gone by now, or cannot be opened.</returns>
        internal DamagedDocument? ReadDamaged(string userId, string fileName)
        {
            try
            {
                var path = ResolveUserFile(userId, fileName);
                return IsThere(path) ? DamagedDocument.Read(_files.ReadText(path)) : null;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                return null;
            }
        }

        /// <summary>
        /// Starts a damaged document anew when its owner asks for it: what can still be read is saved, once a copy of the file
        /// as it is lies beside it. A document that reads is left alone.
        /// </summary>
        /// <typeparam name="T">The document's type.</typeparam>
        /// <param name="userId">The user.</param>
        /// <param name="fileName">The document.</param>
        /// <param name="readable">Makes the new document of what can still be read.</param>
        /// <returns>What was saved; null when there was no damage.</returns>
        internal T? StartAnew<T>(string userId, string fileName, Func<DamagedDocument, T> readable) where T : class, new()
        {
            lock (GetUserFileLock(userId, fileName))
            {
                try
                {
                    GetUserConfigurationStrict<T>(userId, fileName);
                    return null;
                }
                catch (Exception ex) when (IsDamage(ex))
                {
                    var path = ResolveUserFile(userId, fileName);
                    var left = readable(DamagedDocument.Read(_files.ReadText(path)));
                    KeepBeforeSave(path, damaged: true);
                    SaveUserConfiguration(userId, fileName, left);
                    return left;
                }
            }
        }

        private static T ParseWhole<T>(string json, string fileName, out bool misfits)
        {
            if (string.IsNullOrWhiteSpace(json) || string.Equals(json.Trim(), "null", StringComparison.Ordinal))
                throw new InvalidDataException($"'{fileName}' is empty or literal null; refusing to overwrite.");
            return ParseStored<T>(json, out misfits) ?? throw new InvalidDataException($"'{fileName}' deserialized to null.");
        }

        // Locked read-modify-write: holds GetUserFileLock, strict-reads, mutates, and saves when the mutator returns > 0.
        public int RmwUserConfiguration<T>(string userId, string fileName, Func<T, int> mutate, bool quarantineCorrupt = true) where T : class, new()
        {
            lock (GetUserFileLock(userId, fileName))
            {
                // A change that leaves damaged files alone (one setting for everybody) leaves an empty one, too: at the next
                // page load its owner gets all of the administrator's defaults.
                var config = ReadUserFileStrict<T>(userId, fileName, quarantineCorrupt, out var misfits, emptyIsNone: quarantineCorrupt);
                var refusal = BeginsWithWhatStandsIn(ResolveUserFile(userId, fileName), fileName);
                var changed = mutate(config);
                if (changed > 0)
                {
                    if (refusal != null) throw refusal;
                    if (misfits) KeepBeforeSave(ResolveUserFile(userId, fileName), damaged: true);
                    SaveUserConfiguration(userId, fileName, config);
                }
                return changed;
            }
        }

        /// <summary>
        /// Saves a document the client sends whole. A stored one that cannot be opened throws and stays as it is, one that
        /// cannot be parsed throws once and is kept beside its place, because it may still hold the user's data (one that
        /// <see cref="StaysWhenDamagedAttribute"/> throws each time); a missing or empty one is a first save.
        /// </summary>
        /// <typeparam name="T">The document's type.</typeparam>
        /// <param name="userId">The user.</param>
        /// <param name="fileName">The document.</param>
        /// <param name="replacement">The new document.</param>
        /// <param name="isUnchanged">Whether the stored document already says the same, so nothing is written.</param>
        /// <returns>The document stored before (a new one when there was none).</returns>
        public T ReplaceUserConfiguration<T>(string userId, string fileName, T replacement, Func<T, bool>? isUnchanged = null) where T : class, new()
        {
            lock (GetUserFileLock(userId, fileName))
            {
                var stored = ReadUserFileStrict<T>(userId, fileName, quarantineCorrupt: true, out var misfits);
                if (misfits) KeepBeforeSave(ResolveUserFile(userId, fileName), damaged: true);
                if (misfits || isUnchanged?.Invoke(stored) != true)
                {
                    SaveUserConfiguration(userId, fileName, replacement);
                }

                return stored;
            }
        }

        // All saves participate in the same lock as strict RMW and revision comparisons.
        public void SaveUserConfiguration(string userId, string fileName, object config)
        {
            lock (GetUserFileLock(userId, fileName))
            {
                try
                {
                    var path = ResolveUserFile(userId, fileName);
                    if (BeginsWithWhatStandsIn(path, fileName) is { } refusal) throw refusal;
                    var token = config is System.Text.Json.JsonElement jsonElement
                        ? JToken.Parse(jsonElement.GetRawText()) : JToken.FromObject(config);
                    var bytes = Encoding.UTF8.GetBytes(JsonConvert.SerializeObject(token, Formatting.Indented));
                    RefuseToOutgrowTheLimit(path, fileName, bytes.Length);
                    KeepBeforeSave(path, damaged: false);
                    WriteUserDocument(path, bytes);
                    NotifyUserConfigurationSaved(userId, fileName, bytes);
                }
                catch (Exception ex)
                {
                    _logger.Error($"[UserData] Failed to save user configuration for user '{userId}' to file '{fileName}'. Exception: {ex.Message}");
                    throw;
                }
            }
        }

        // Called under the document's lock, with the bytes just written.
        private void NotifyUserConfigurationSaved(string userId, string fileName, byte[] written)
        {
            if (string.Equals(fileName, Features.SpoilerGuard.Services.SpoilerBlurImageFilter.SpoilerBlurFileName, StringComparison.OrdinalIgnoreCase))
                Shared.SpoilerGuard.SpoilerUserResolver.StateSaved(userId, written);
            RaiseUserConfigurationSaved(userId, fileName);
        }

        // Swallows subscriber exceptions so a misbehaving handler can never turn
        // a successful save into a reported (and rethrown) save failure.
        private void RaiseUserConfigurationSaved(string userId, string fileName)
        {
            var handler = UserConfigurationSaved;
            if (handler == null) return;
            foreach (Action<string, string> subscriber in handler.GetInvocationList())
            {
                try
                {
                    subscriber((userId ?? string.Empty).Replace("-", "").ToLowerInvariant(), fileName);
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[UserData] User configuration save hook failed for '{fileName}': {ex.Message}");
                }
            }
        }

        private void RaiseReviewsChanged()
        {
            try
            {
                ReviewsChanged?.Invoke();
            }
            catch (Exception ex)
            {
                _logger.Warning($"[UserData] Reviews change hook failed: {ex.Message}");
            }
        }

        /// <summary>
        /// Raw text of a per-user file: null only when the file does not exist; <see cref="string.Empty"/>
        /// when it exists but is empty, whitespace or unreadable (so callers can tell "no file yet" from "a
        /// file that yields nothing", which the typed reads treat differently). For callers that apply their
        /// own per-key defaults and must see which keys the file actually contains (typed reads fill absent
        /// keys with C# initializer values). Never throws.
        /// </summary>
        public string? TryReadUserConfigurationText(string userId, string fileName)
        {
            string configPath;
            try
            {
                configPath = ResolveUserFile(userId, fileName);
                if (!IsThere(configPath)) return null;
            }
            catch (Exception ex)
            {
                // Cannot even resolve/stat the file: treat as present but unreadable.
                _logger.Warning($"[UserData] Could not read '{fileName}' for user '{userId}': {ex.Message}");
                return string.Empty;
            }

            try
            {
                var text = _files.ReadText(configPath);
                return string.IsNullOrWhiteSpace(text) ? string.Empty : text;
            }
            catch (Exception ex)
            {
                _logger.Warning($"[UserData] Could not read '{fileName}' for user '{userId}': {ex.Message}");
                return string.Empty;
            }
        }

        private void BackupCorruptFile(string filePath)
        {
            try
            {
                // MOVE (quarantine), not copy: the strict read that triggers this
                // sits on hot read paths (e.g. the tag-cache strip runs on every
                // poll). If the corrupt original stayed in place, every read would
                // re-throw 503 AND drop another .corrupt-* file — a permanent loop
                // that also makes the client's "reset to defaults" message a lie.
                // Moving it out of the way means the next read finds no file and
                // returns defaults, so the store self-heals after exactly one
                // backup. Unique suffix so multiple quarantines never collide.
                var backupPath = filePath + ".corrupt-"
                    + DateTime.UtcNow.ToString("yyyyMMddHHmmssfff", System.Globalization.CultureInfo.InvariantCulture)
                    + "-" + Guid.NewGuid().ToString("N").Substring(0, 8);
                _files.Replace(filePath, () => File.Move(filePath, backupPath));
                DropOldCopies(filePath, backupPath);
                _logger.Warning($"[UserData] {Path.GetFileName(filePath)} of user {Path.GetFileName(Path.GetDirectoryName(filePath))} is damaged and was put aside. It is kept as {backupPath}; until it is repaired and put back, this user starts without what is in it.");
            }
            catch (Exception ex)
            {
                // Never delete a file that could not be moved aside: its content may still be recoverable by hand.
                _logger.Error($"[UserData] Failed to quarantine corrupt config '{filePath}': {ex.Message}");
            }
        }

        // ─── Case-variant directory migration ────────────────────────────────────
        // Until this fix, GetUserConfigDir / GetUserFileLock only stripped hyphens
        // from the user ID without lowering case. Three call patterns existed:
        //   • Guid.ToString("N")   → 32 hex, lowercase  ← canonical
        //   • Guid.ToString()      → 36 hex, hyphenated lowercase
        //   • {userId} from URL    → whatever case the client sent, sometimes UPPER
        // Each landed in a separate physical folder for one user GUID. Settings
        // written under one casing were invisible when read under another.

        private static readonly Regex CanonicalGuidRe = new Regex("^[0-9a-f]{32}\\z", RegexOptions.Compiled);
        private static readonly Regex GuidShapeRe    = new Regex("^[0-9a-fA-F-]{32,36}\\z", RegexOptions.Compiled);
        // A folder that stopped halfway through a rename: see MigrateCaseVariantUserDirs.
        private static readonly Regex HalfRenamedRe  = new Regex("^([0-9a-fA-F-]{32,36})\\.case-rename-[0-9]+-[0-9a-f]{8}\\z", RegexOptions.Compiled);

        /// <summary>
        /// Scans <c>_configBaseDir</c> for case-variant or hyphenated user
        /// folders and merges each into its canonical lowercase 32-hex
        /// sibling. Idempotent; conflict files are kept (newer wins, older
        /// backed up to <c>{file}.pre-case-merge-{ts}</c>) and the source
        /// folder is renamed to <c>{name}.migrated-{ts}</c> for forensic
        /// recovery rather than deleted outright.
        /// Per-instance unique suffix so multiple migration steps in the same
        /// millisecond produce distinct backup / .migrated- names. Combined
        /// with a millisecond timestamp this is collision-free in practice.
        /// </summary>
        private static string MigrationSuffix() =>
            DateTime.UtcNow.ToString("yyyyMMddHHmmssfff", System.Globalization.CultureInfo.InvariantCulture) + "-" + Guid.NewGuid().ToString("N").Substring(0, 8);

        private void MigrateCaseVariantUserDirs()
        {
            if (!Directory.Exists(_configBaseDir)) return;

            var allDirs = Directory.GetDirectories(_configBaseDir);
            // The names as they are on the disk: Directory.Exists says yes to another casing of the same folder.
            var listed = allDirs.Select(Path.GetFileName).ToHashSet(StringComparer.Ordinal);
            var migrated = 0;
            var renamed  = 0;
            var failed   = 0;

            foreach (var srcDir in allDirs)
            {
                string srcName;
                try { srcName = Path.GetFileName(srcDir); }
                catch { continue; }

                if (string.IsNullOrEmpty(srcName)) continue;
                // Already canonical — skip.
                if (CanonicalGuidRe.IsMatch(srcName)) continue;
                // Earlier versions left a folder in capitals beside the user's own halfway, under a name nothing reads.
                var ownName = HalfRenamedRe.Match(srcName) is { Success: true } half ? half.Groups[1].Value : srcName;
                // Shape gate FIRST so 'foo.migrated-...', 'reviews.json',
                // future top-level dirs, etc. never reach the strip+lower step.
                if (!GuidShapeRe.IsMatch(ownName)) continue;

                var stripped = ownName.Replace("-", "").ToLowerInvariant();
                if (!CanonicalGuidRe.IsMatch(stripped)) continue;

                var dstDir = Path.Combine(_configBaseDir, stripped);

                try
                {
                    if (!Directory.Exists(dstDir))
                    {
                        Directory.Move(srcDir, dstDir);
                        listed.Add(stripped);
                        renamed++;
                        _logger.Info($"[UserData] Migrated user dir '{srcName}' -> '{stripped}'");
                        continue;
                    }

                    // Case-insensitive filesystem (Windows NTFS, default macOS APFS):
                    // src and dst can resolve to the SAME physical directory even
                    // though their string names differ. Don't try to merge — the
                    // merge logic would Directory.Move the only data dir to .migrated-
                    // and the canonical dir would vanish. Instead do a two-step
                    // case-only rename: src -> src.tmp -> dst. Where the canonical
                    // name is in the listing too, they are two folders (Linux).
                    if (string.Equals(srcName, stripped, StringComparison.OrdinalIgnoreCase) && !listed.Contains(stripped))
                    {
                        var tmp = srcDir + ".case-rename-" + MigrationSuffix();
                        Directory.Move(srcDir, tmp);
                        Directory.Move(tmp, dstDir);
                        listed.Add(stripped);
                        renamed++;
                        _logger.Info($"[UserData] Case-only rename on case-insensitive FS: '{srcName}' -> '{stripped}'");
                        continue;
                    }

                    // Both exist as distinct dirs — merge per-file, newer mtime wins,
                    // older backed up. Each per-file step uses its own try/catch so
                    // one bad file doesn't abort the whole dir's merge.
                    var srcFiles = Directory.GetFiles(srcDir);
                    var whole = true;
                    foreach (var srcFile in srcFiles)
                    {
                        var fileName = Path.GetFileName(srcFile);
                        var dstFile  = Path.Combine(dstDir, fileName);

                        try
                        {
                            if (!File.Exists(dstFile))
                            {
                                CopyWhole(srcFile, dstFile);
                                continue;
                            }

                            var srcMtime = File.GetLastWriteTimeUtc(srcFile);
                            var dstMtime = File.GetLastWriteTimeUtc(dstFile);
                            if (srcMtime > dstMtime)
                            {
                                // ms-resolution + GUID suffix prevents collisions
                                // when two case-variants of the same canonical GUID
                                // both have a newer file in the same millisecond.
                                var backup = dstFile + ".pre-case-merge-" + MigrationSuffix();
                                CopyWhole(dstFile, backup);
                                try { CopyWhole(srcFile, dstFile); }
                                catch
                                {
                                    File.Delete(backup); // Nothing was replaced, and every start that fails here would leave one more.
                                    throw;
                                }

                                _logger.Info($"[UserData] Merged '{fileName}' from '{srcName}' (newer) into '{stripped}'");
                            }
                            else
                            {
                                // Source data is dropped from the canonical dir but
                                // preserved under '{srcName}.migrated-{ts}'. Warning
                                // severity so the admin can spot it in logs.
                                _logger.Warning($"[UserData] Kept '{fileName}' from canonical '{stripped}' (newer than '{srcName}'); source-side copy preserved in '.migrated-' sibling");
                            }
                        }
                        catch (Exception fileEx)
                        {
                            whole = false;
                            _logger.Error($"[UserData] Failed to migrate file '{fileName}' in '{srcName}': {fileEx.Message}");
                        }
                    }

                    // A full disk, or a file that can't be read just now: what is copied already is no older than its source.
                    if (!whole)
                    {
                        failed++;
                        _logger.Error($"[UserData] Failed to migrate user dir '{srcName}': not every file could be copied. It stays as it is, and the next start tries again.");
                        continue;
                    }

                    // Rename source rather than delete so forensic recovery is possible.
                    var migratedName = Path.Combine(_configBaseDir, ownName + ".migrated-" + MigrationSuffix());
                    Directory.Move(srcDir, migratedName);
                    migrated++;
                    _logger.Info($"[UserData] Merged user dir '{srcName}' into canonical '{stripped}', source preserved at '{Path.GetFileName(migratedName)}'");
                }
                catch (Exception ex)
                {
                    failed++;
                    _logger.Error($"[UserData] Failed to migrate user dir '{srcName}': {ex}");
                }
            }

            if (renamed + migrated + failed > 0)
            {
                if (failed > 0)
                {
                    _logger.Warning($"[UserData] User-dir case migration done with errors: {renamed} renamed, {migrated} merged, {failed} failed (source dirs left intact).");
                }
                else
                {
                    _logger.Info($"[UserData] User-dir case migration done: {renamed} renamed, {migrated} merged.");
                }
            }
        }

        // Whole or not at all: half a copy would be newer than its source, and the next start would keep it.
        private static void CopyWhole(string from, string to)
        {
            var part = to + ".part-" + MigrationSuffix();
            try
            {
                File.Copy(from, part);
                File.Move(part, to, overwrite: true);
            }
            finally
            {
                File.Delete(part);
            }
        }

        /// <summary>
        /// Gets all canonical user IDs that have configuration directories.
        /// Filters out non-user folders (e.g., <c>.migrated-{ts}</c> forensic
        /// backups, <c>.case-rename-{ts}</c> in-flight rename artifacts)
        /// so admin operations like "Reset to defaults" only iterate real
        /// users. Empty when the folder can't be listed (logged).
        /// </summary>
        public string[] GetAllUserIds() => TryGetAllUserIds(out var userIds) ? userIds : Array.Empty<string>();

        /// <summary>
        /// <see cref="GetAllUserIds"/> without the users deleted from Jellyfin, whose folders stay: what they had
        /// chosen no longer asks for anything.
        /// </summary>
        /// <param name="users">Jellyfin's users; null counts every folder.</param>
        /// <returns>The canonical user IDs.</returns>
        public string[] GetExistingUserIds(MediaBrowser.Controller.Library.IUserManager? users)
            => WithoutDeletedUsers(users, GetAllUserIds());

        /// <summary>
        /// Those of these users Jellyfin still has. Their ids are read once: this runs inside every save of settings, and
        /// Jellyfin loads a user it is asked for with all permissions and preferences. Not knowing (no user manager, a
        /// failed read) keeps them all.
        /// </summary>
        /// <param name="users">Jellyfin's users.</param>
        /// <param name="userIds">The canonical user IDs.</param>
        /// <returns>The canonical user IDs without those of deleted users.</returns>
        internal static string[] WithoutDeletedUsers(MediaBrowser.Controller.Library.IUserManager? users, string[] userIds)
        {
            if (users == null || userIds.Length == 0) return userIds;
            try
            {
                var existing = users.GetUsersIds().ToHashSet();
                return Array.FindAll(userIds, id => !Guid.TryParseExact(id, "N", out var user) || existing.Contains(user));
            }
            catch (Exception)
            {
                return userIds;
            }
        }

        /// <summary>
        /// <see cref="GetAllUserIds"/>, telling "no users" apart from a folder
        /// that could not be listed (permissions, an I/O error on a network
        /// mount): false then, with an empty list (logged).
        /// </summary>
        /// <param name="userIds">The canonical user IDs, or empty on failure.</param>
        /// <returns>Whether the folder was listed.</returns>
        public bool TryGetAllUserIds(out string[] userIds)
        {
            try
            {
                var userDirs = Directory.GetDirectories(_configBaseDir);
                var ids = new System.Collections.Generic.List<string>(userDirs.Length);

                foreach (var dir in userDirs)
                {
                    var name = Path.GetFileName(dir);
                    if (string.IsNullOrEmpty(name)) continue;
                    // Only canonical 32-hex lowercase directories are real users.
                    // Anything else (.migrated-*, .case-rename-*, future top-level
                    // dirs) is filtered out so callers like the Reset-to-defaults
                    // admin endpoint don't iterate it and re-create stale layout.
                    if (!CanonicalGuidRe.IsMatch(name)) continue;
                    ids.Add(name);
                }

                userIds = ids.ToArray();
                return true;
            }
            catch (DirectoryNotFoundException)
            {
                userIds = Array.Empty<string>();
                return true;
            }
            catch (Exception ex)
            {
                _logger.Error($"[UserData] Failed to get all user IDs: {ex.Message}");
                userIds = Array.Empty<string>();
                return false;
            }
        }

        // ─── Shared reviews file ─────────────────────────────────────────────────

        private static readonly object _reviewsFileLock = new object();

        private string ReviewsFilePath => Path.Combine(_configBaseDir, "reviews.json");

        // Every screen of posters asks for the reviews.
        private readonly RememberedFile<AllReviewsStore> _reviews = new();

        /// <summary>
        /// Reads the reviews store. Caller MUST hold _reviewsFileLock.
        /// A missing file is an empty store: nobody has written a review yet. An existing file that cannot be read, or
        /// is no review store, throws: read as "no reviews", the next write would replace everybody's reviews with one,
        /// and until then every page would say that there are none.
        /// </summary>
        private AllReviewsStore ReadStoreUnlocked() => _reviews.Read(ReviewsFilePath, ReadReviewsFile);

        private AllReviewsStore ReadReviewsFile()
        {
            var filePath = ReviewsFilePath;
            string json;
            try
            {
                if (!IsThere(filePath)) return new AllReviewsStore();
                json = File.ReadAllText(filePath);
            }
            catch (Exception ex)
            {
                // Not known to be corrupt, so no copy: a retry may read it.
                _logger.Error($"[UserData] Failed to read shared reviews.json: {ex.Message}");
                throw;
            }

            try
            {
                // Empty or a literal null is what an interrupted write of an older version left behind.
                if (string.IsNullOrWhiteSpace(json) || string.Equals(json.Trim(), "null", StringComparison.Ordinal))
                    throw new InvalidDataException("reviews.json is empty or literal null.");

                // Missing/null collections and null rows are corruption, not an empty store.
                var parsed = new AllReviewsStore { Reviews = null! };
                JsonConvert.PopulateObject(json, parsed, new JsonSerializerSettings { CheckAdditionalContent = true });
                if (parsed.Reviews == null || parsed.Reviews.Values.Any(review => review == null))
                    throw new InvalidDataException("reviews.json contains an invalid review store.");
                KeepDamagedText(filePath, json);
                return parsed;
            }
            catch (Exception ex)
            {
                _logger.Error($"[UserData] Shared reviews.json is damaged and is left as it is: {ex.Message}");
                BackupCorruptFileUnlocked(filePath);
                throw;
            }
        }

        /// <summary>
        /// Bytes that are no text (another encoding, a fault of the disk) read as "\uFFFD", and the next save writes that over
        /// them. The file still reads and every save goes on, but the file as it was stays beside it. Asked before a user's
        /// document is written, and when a shared store is read, which happens only when the file is a new one.
        /// Caller MUST hold the file's lock.
        /// </summary>
        /// <param name="filePath">The file.</param>
        /// <param name="text">What was read from it, where somebody just did: without a sign in it there is nothing to look for.</param>
        /// <returns>False when it has such bytes and no copy could be kept.</returns>
        private bool KeepDamagedText(string filePath, string text = "\uFFFD")
        {
            if (!text.Contains('\uFFFD', StringComparison.Ordinal)) return true;
            try
            {
                if (!File.Exists(filePath)) return true;
                var bytes = File.ReadAllBytes(filePath);
                if (bytes is [0xff, 0xfe, ..] or [0xfe, 0xff, ..]) new UnicodeEncoding(bytes[0] == 0xfe, true, throwOnInvalidBytes: true).GetCharCount(bytes);
                else if (!System.Text.Unicode.Utf8.IsValid(bytes)) return BackupCorruptFileUnlocked(filePath);
            }
            catch (DecoderFallbackException)
            {
                return BackupCorruptFileUnlocked(filePath);
            }
            catch (Exception ex)
            {
                _logger.Warning($"[UserData] Could not check '{Path.GetFileName(filePath)}' for damaged text: {ex.Message}");
            }

            return true;
        }

        /// <summary>
        /// A save writes over what could not be read of a user's file, so a copy of the file as it is comes first, and without
        /// one nothing is saved. Caller MUST hold the file's lock.
        /// </summary>
        /// <param name="filePath">The file.</param>
        /// <param name="damaged">Whether something in it did not fit when it was read.</param>
        /// <param name="text">As for <see cref="KeepDamagedText"/>.</param>
        private void KeepBeforeSave(string filePath, bool damaged, string text = "\uFFFD")
        {
            if (!(damaged ? BackupCorruptFileUnlocked(filePath) : KeepDamagedText(filePath, text)))
                throw new IOException($"No copy of the damaged '{Path.GetFileName(filePath)}' could be kept, so nothing was saved over it.");
        }

        /// <summary>
        /// Preserves a corrupt file for forensic recovery, once: reviews.json
        /// stays corrupt until someone repairs it, so every later read
        /// or write finds the same content again. Caller
        /// MUST hold the file's lock. Never throws — backup failure is
        /// logged separately but doesn't mask the original error.
        /// </summary>
        /// <returns>Whether a copy of the file as it is now lies beside it.</returns>
        private bool BackupCorruptFileUnlocked(string filePath)
        {
            try
            {
                var content = File.ReadAllBytes(filePath);
                if (CopiesOf(filePath).Any(copy => new FileInfo(copy).Length == content.Length && File.ReadAllBytes(copy).AsSpan().SequenceEqual(content))) return true;

                var backupPath = filePath + ".corrupt-" + DateTime.UtcNow.ToString("yyyyMMddHHmmssfff", System.Globalization.CultureInfo.InvariantCulture);
                if (File.Exists(backupPath)) backupPath += "-" + Guid.NewGuid().ToString("N")[..8];
                WriteUserDocument(backupPath, content);
                _logger.Warning($"[UserData] Damaged {Path.GetFileName(filePath)} backed up to {backupPath}");
                DropOldCopies(filePath, backupPath);
                return true;
            }
            catch (Exception backupEx)
            {
                _logger.Error($"[UserData] Failed to back up damaged {Path.GetFileName(filePath)}: {backupEx.Message}");
                return false;
            }
        }

        // How many copies of one damaged file stay. Its owner can damage it again as often as they like, and each is as large as the file.
        private const int KeptCopies = 5;

        private static string[] CopiesOf(string filePath) => Directory.GetFiles(Path.GetDirectoryName(filePath)!, Path.GetFileName(filePath) + ".corrupt-*");

        // Their names end in the time. The one just made stays whatever the clock says.
        private void DropOldCopies(string filePath, string newest)
        {
            try
            {
                foreach (var old in CopiesOf(filePath).Where(copy => copy != newest).OrderDescending(StringComparer.Ordinal).Skip(KeptCopies - 1)) File.Delete(old);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                _logger.Warning($"[UserData] Could not delete the oldest copies of the damaged {Path.GetFileName(filePath)}: {ex.Message}");
            }
        }

        /// <summary>
        /// Writes the reviews store. Caller MUST hold _reviewsFileLock.
        /// Logs the specific failure context before rethrowing so the
        /// server log distinguishes "disk write failed" from generic
        /// controller-level errors.
        /// </summary>
        private void WriteStoreUnlocked(AllReviewsStore store)
        {
            try
            {
                var json = JsonConvert.SerializeObject(store, Formatting.Indented);
                // Write a temporary file and move it into place, so an interrupted write leaves the previous store whole.
                _reviews.Keep(WriteUserDocument(ReviewsFilePath, Encoding.UTF8.GetBytes(json)), store);
            }
            catch (Exception ex)
            {
                _logger.Error($"[UserData] Failed to save shared reviews.json: {ex.Message}");
                throw;
            }
        }

        /// <summary>
        /// Reads the server-wide reviews store from the shared reviews.json file. Throws when the file exists but cannot
        /// be read (already logged): a caller must report that, never show it as "no reviews". Everybody gets the same
        /// store: read it, never change it.
        /// </summary>
        public AllReviewsStore GetAllReviews()
        {
            lock (_reviewsFileLock)
            {
                return ReadStoreUnlocked();
            }
        }

        /// <summary>Most reviews (titles, seasons and episodes together) one user can hold.</summary>
        public const int MaxReviewsPerUser = 10_000;

        /// <summary>Most review text, in characters, one user can hold across all their reviews.</summary>
        public const int MaxReviewTextPerUser = 2_000_000;

        /// <summary>
        /// The key of a user's review of an item. An id is the same user in upper and lower case, and older versions
        /// stored the admin route's spelling: the review stored under exactly this spelling, else under another one,
        /// else the key for a new review, which is lower case like the ids Jellyfin sends. Of two spellings the one last
        /// saved at <paramref name="seen"/> comes first: that is the one somebody saw.
        /// </summary>
        private static string ReviewKey(AllReviewsStore store, string userIdN, string mediaType, string tmdbId, string? seen = null)
        {
            var asked = $"{userIdN}:{mediaType}:{tmdbId}";
            if (!string.IsNullOrEmpty(seen)
                && store.Reviews.FirstOrDefault(review => review.Value?.UpdatedAt == seen && string.Equals(review.Key, asked, StringComparison.OrdinalIgnoreCase)).Key is { } shown) return shown;
            if (store.Reviews.ContainsKey(asked)) return asked;
            return store.Reviews.Keys.FirstOrDefault(key => string.Equals(key, asked, StringComparison.OrdinalIgnoreCase))
                ?? $"{userIdN.ToLowerInvariant()}:{mediaType}:{tmdbId}";
        }

        /// <summary>
        /// A user's review of an item, or null: the one <see cref="UpsertReview"/> writes to. With <paramref name="onlyThisSpelling"/>
        /// a review under another spelling of the id does not count, for who has just deleted the one under this.
        /// </summary>
        public UserReview? GetReview(string userIdN, string mediaType, string tmdbId, bool onlyThisSpelling)
        {
            lock (_reviewsFileLock)
            {
                var store = ReadStoreUnlocked();
                return store.Reviews.GetValueOrDefault(onlyThisSpelling ? $"{userIdN}:{mediaType}:{tmdbId}" : ReviewKey(store, userIdN, mediaType, tmdbId));
            }
        }

        /// <summary>Whether a user's review of an item gives it half a star. Mirrored to Jellyfin, that is the number of a title they do not like.</summary>
        public bool HasGivenHalfAStar(Guid userId, string mediaType, int tmdbId)
            => GetReview(userId.ToString("N"), mediaType, tmdbId.ToString(System.Globalization.CultureInfo.InvariantCulture), onlyThisSpelling: false)?.Rating == 0.5;

        /// <summary>
        /// Throws when what somebody saves or deletes was made from another review than the stored one: another tab or device
        /// saved since. <paramref name="madeFrom"/> is the <see cref="UserReview.UpdatedAt"/> of the one they saw, empty when there
        /// was none, or none with a date (JE always writes one); null (an app, a page from before an update) refuses nothing.
        /// </summary>
        private static void RefuseOlderReview(UserReview? stored, string? madeFrom)
        {
            if (madeFrom != null && madeFrom != (stored?.UpdatedAt ?? string.Empty))
                throw new ReviewChangedException();
        }

        /// <summary>
        /// Atomically creates or updates a user's review for a specific item.
        /// The read-modify-write happens inside a single critical section so
        /// concurrent upserts from different users cannot cause lost updates.
        /// Returns the rating the review had before this call (null for a new
        /// review or one that had no rating). <paramref name="madeFrom"/>: see <see cref="RefuseOlderReview"/>.
        /// </summary>
        public double? UpsertReview(string userIdN, string mediaType, string tmdbId,
                                    string content, double? rating, string nowIso, string? madeFrom = null)
        {
            double? previousRating = null;
            lock (_reviewsFileLock)
            {
                // Throws rather than let an unreadable reviews.json be replaced by a store with this one review.
                var store = new AllReviewsStore { Reviews = new(ReadStoreUnlocked().Reviews) };
                var key = ReviewKey(store, userIdN, mediaType, tmdbId);
                store.Reviews.TryGetValue(key, out var existing);
                RefuseOlderReview(existing, madeFrom);

                // Bounds no honest use reaches, so one account cannot grow the store every user reads.
                var own = store.Reviews.Values.Where(r => string.Equals(r.UserId, userIdN, StringComparison.OrdinalIgnoreCase)).ToList();
                var addedText = content.Length - (existing?.Content?.Length ?? 0);
                if ((existing == null && own.Count >= MaxReviewsPerUser)
                    || (addedText > 0 && own.Sum(r => (long)(r.Content?.Length ?? 0)) + addedText > MaxReviewTextPerUser))
                    throw new ReviewLimitException();

                previousRating = existing?.Rating;
                store.Reviews[key] = new UserReview
                {
                    UserId = existing?.UserId ?? userIdN.ToLowerInvariant(),
                    TmdbId = existing?.TmdbId ?? tmdbId,
                    MediaType = existing?.MediaType ?? mediaType,
                    Content = content,
                    Rating = rating,
                    CreatedAt = existing?.CreatedAt ?? nowIso,
                    UpdatedAt = nowIso
                };

                WriteStoreUnlocked(store);
            }

            RaiseReviewsChanged();
            return previousRating;
        }

        /// <summary>
        /// Atomically deletes a review identified by userIdN + mediaType + tmdbId.
        /// Returns true if a review was removed, false if no matching review existed.
        /// removedRating is the deleted review's rating (null if it had none).
        /// <paramref name="madeFrom"/>: see <see cref="RefuseOlderReview"/>.
        /// </summary>
        public bool DeleteReview(string userIdN, string mediaType, string tmdbId, out double? removedRating, string? madeFrom = null)
        {
            removedRating = null;
            lock (_reviewsFileLock)
            {
                // Same reasoning as UpsertReview — refuse to rewrite a
                // corrupt file.
                var known = ReadStoreUnlocked();
                var key = ReviewKey(known, userIdN, mediaType, tmdbId, madeFrom);
                if (!known.Reviews.TryGetValue(key, out var existing)) return false;
                RefuseOlderReview(existing, madeFrom);
                var store = new AllReviewsStore { Reviews = new(known.Reviews) };
                store.Reviews.Remove(key, out var removed);
                WriteStoreUnlocked(store);
                removedRating = removed!.Rating;
            }

            RaiseReviewsChanged();
            return true;
        }

        // ─── Shared activity file (Activity Feed) ──────────────────────────────

        private static readonly object _activityFileLock = new object();
        private static readonly JsonSerializerSettings _activityReadSettings = new JsonSerializerSettings { CheckAdditionalContent = true };

        // Bounds activity.json's growth on a busy, long-running server -- the
        // Activity Feed only ever shows the newest handful anyway, so entries
        // beyond this are pure dead weight.
        private const int MaxActivityEntries = 500;

        private string ActivityFilePath => Path.Combine(_configBaseDir, "activity.json");

        // Every rating, favorite and finished playback of everybody asks for it.
        private readonly RememberedFile<AllActivityStore> _activity = new();

        private AllActivityStore ReadActivityStoreUnlocked(bool throwOnCorruption = false)
        {
            try
            {
                return _activity.Read(ActivityFilePath, ReadActivityFile);
            }
            catch (Exception ex)
            {
                _logger.Error($"[UserData] Failed to read shared activity.json: {ex.Message}");
                // Keep the original file intact for recovery. A failed read
                // must never turn the next event into a destructive reset.
                if (throwOnCorruption) throw;
                return new AllActivityStore();
            }
        }

        private AllActivityStore ReadActivityFile()
        {
            var filePath = ActivityFilePath;
            if (!IsThere(filePath)) return new AllActivityStore();

            var json = File.ReadAllText(filePath);
            if (string.IsNullOrWhiteSpace(json))
                throw new InvalidDataException("activity.json is empty.");
            // Populate with no default dictionary so a missing Entries
            // property is rejected instead of silently becoming empty.
            var store = new AllActivityStore { Entries = null! };
            JsonConvert.PopulateObject(json, store, _activityReadSettings);
            if (store.Entries == null || store.Entries.Values.Any(entry => entry == null))
                throw new InvalidDataException("activity.json contains an invalid activity store.");
            KeepDamagedText(filePath, json);
            return store;
        }

        private void WriteActivityStoreUnlocked(AllActivityStore store)
        {
            try
            {
                // Prune oldest-first once over the cap, same trim point every
                // write so the file can't creep up unbounded between prunes.
                if (store.Entries.Count > MaxActivityEntries)
                {
                    var toDrop = store.Entries
                        .OrderBy(kvp => kvp.Value.OccurredAt, StringComparer.Ordinal)
                        .Take(store.Entries.Count - MaxActivityEntries)
                        .Select(kvp => kvp.Key)
                        .ToList();
                    foreach (var key in toDrop) store.Entries.Remove(key);
                }

                var json = JsonConvert.SerializeObject(store, Formatting.Indented);
                _activity.Keep(WriteUserDocument(ActivityFilePath, Encoding.UTF8.GetBytes(json)), store);
            }
            catch (Exception ex)
            {
                _logger.Error($"[UserData] Failed to save shared activity.json: {ex.Message}");
                throw;
            }
        }

        /// Reads the server-wide activity store from the shared activity.json file.
        /// With throwOnCorruption a file that cannot be read throws instead of reading as empty. Everybody gets the same
        /// store: read it, never change it.
        public AllActivityStore GetAllActivity(bool throwOnCorruption = false)
        {
            lock (_activityFileLock)
            {
                return ReadActivityStoreUnlocked(throwOnCorruption);
            }
        }

        /// <summary>
        /// Records a watched/favorited activity entry for a user+item.
        /// Re-watching updates OccurredAt. Favorites keep their original
        /// timestamp until removed, so unrelated user-data saves cannot
        /// invent a new favorite event. Re-favoriting after removal resurfaces it.
        /// </summary>
        public void RecordActivity(string userIdN, string itemIdN, string activityType, string nowIso, bool completed = false, double progress = 0)
        {
            lock (_activityFileLock)
            {
                var known = ReadActivityStoreUnlocked(throwOnCorruption: true);
                var key = $"{userIdN}:{itemIdN}:{activityType}";
                // Completed and Progress never downgrade: a later partial
                // re-watch of something already finished (or watched
                // further) once shouldn't erase that.
                known.Entries.TryGetValue(key, out var existing);
                if (existing != null && activityType == Features.Activity.Services.ActivityService.ActivityTypeFavorited) return;
                var wasCompleted = existing?.Completed == true;
                var priorProgress = existing?.Progress ?? 0;
                var store = new AllActivityStore { Entries = new(known.Entries) };
                store.Entries[key] = new ActivityEntry
                {
                    UserId = userIdN,
                    ItemId = itemIdN,
                    ActivityType = activityType,
                    OccurredAt = nowIso,
                    Completed = completed || wasCompleted,
                    Progress = Math.Max(priorProgress, progress)
                };
                WriteActivityStoreUnlocked(store);
            }
        }

        /// <summary>
        /// Removes an activity entry (e.g. on unfavorite, so the feed doesn't
        /// keep showing something the user un-did). No-op if it isn't there.
        /// </summary>
        public void RemoveActivity(string userIdN, string itemIdN, string activityType)
        {
            lock (_activityFileLock)
            {
                var known = ReadActivityStoreUnlocked(throwOnCorruption: true);
                var key = $"{userIdN}:{itemIdN}:{activityType}";
                if (!known.Entries.ContainsKey(key)) return;
                var store = new AllActivityStore { Entries = new(known.Entries) };
                store.Entries.Remove(key);
                WriteActivityStoreUnlocked(store);
            }
        }

        /// <summary>Lets the rows be changed, and saves them if any was. A row is replaced, never changed: others read the same one.</summary>
        internal void ChangeActivity(Func<Dictionary<string, ActivityEntry>, bool> change)
        {
            lock (_activityFileLock)
            {
                var store = new AllActivityStore { Entries = new(ReadActivityStoreUnlocked(throwOnCorruption: true).Entries) };
                if (change(store.Entries)) WriteActivityStoreUnlocked(store);
            }
        }

        /// Gets processed watchlist items for a user: none without a file. A file that cannot be read throws and stays
        /// as it is, so titles the user took off again are not taken for new ones.
        public ProcessedWatchlistItems GetProcessedWatchlistItems(Guid userId)
        {
            return ReadUserConfiguration<ProcessedWatchlistItems>(userId.ToString(), "processed-watchlist-items.json");
        }

        /// Records a processed watchlist item for a user unless the same TMDB id and media
        /// type is already recorded. Runs under the per-user file lock, so the scheduled
        /// sync, a manual sync and the watchlist monitor cannot drop each other's entries.
        /// Returns true when the item was added; a failed write is logged, not thrown, so
        /// one user's unreadable file never stops a sync or monitor pass.
        public bool MarkWatchlistItemProcessed(Guid userId, int tmdbId, string mediaType, string source)
        {
            try
            {
                return RmwUserConfiguration<ProcessedWatchlistItems>(userId.ToString(), "processed-watchlist-items.json", items =>
                {
                    if (items.Items.Any(p => p.TmdbId == tmdbId && p.MediaType == mediaType))
                    {
                        return 0;
                    }

                    items.Items.Add(new ProcessedWatchlistItem
                    {
                        TmdbId = tmdbId,
                        MediaType = mediaType,
                        ProcessedAt = System.DateTime.UtcNow,
                        Source = source
                    });
                    return 1;
                }) > 0;
            }
            catch (Exception ex)
            {
                _logger.Error($"[UserData] Error recording processed watchlist item {mediaType}:{tmdbId} for user {userId}: {ex.Message}");
                return false;
            }
        }

        /// Notes that a requested title waits for its place on a user's watchlist, so that a restart does not forget it.
        /// A failed write is logged, not thrown: it still waits until then.
        public void NoteWaitingWatchlistItem(Guid userId, WaitingWatchlistItem waiting)
            => ChangeWaitingWatchlistItems(userId, items =>
            {
                if (items.Any(item => item.ItemId == waiting.ItemId && item.Recent == waiting.Recent)) return 0;
                items.RemoveAll(item => item.ItemId == waiting.ItemId);
                items.Add(waiting);
                return 1;
            });

        /// Takes the note of <see cref="NoteWaitingWatchlistItem"/> away.
        public void EndWaitingWatchlistItem(Guid userId, Guid itemId)
            => ChangeWaitingWatchlistItems(userId, items => items.RemoveAll(item => item.ItemId == itemId));

        private void ChangeWaitingWatchlistItems(Guid userId, Func<List<WaitingWatchlistItem>, int> change)
        {
            try
            {
                RmwUserConfiguration<ProcessedWatchlistItems>(userId.ToString(), "processed-watchlist-items.json", items => change(items.Waiting));
            }
            catch (Exception ex)
            {
                _logger.Error($"[UserData] Error recording which titles wait for the watchlist of user {userId}: {ex.Message}");
            }
        }

        /// Gets the last-synced watchlist state used by the watchlist syncs. A missing file reads as empty, a first run
        /// (nothing is removed). One that cannot be read throws and stays as it is: taken for a first run, it would lose
        /// the removals still to be followed and bring the removed titles back.
        public WatchlistSyncState GetWatchlistSyncState(Guid userId)
        {
            return ReadUserConfiguration<WatchlistSyncState>(userId.ToString(), "watchlist-sync-state.json");
        }

        /// Saves the last-synced watchlist state for a user.
        public void SaveWatchlistSyncState(Guid userId, WatchlistSyncState state)
        {
            SaveUserConfiguration(userId.ToString(), "watchlist-sync-state.json", state);
        }

        /// Cleans up old processed watchlist items (older than specified days).
        public void CleanupOldProcessedWatchlistItems(Guid userId, int daysToKeep = 365)
        {
            try
            {
                var cutoffDate = System.DateTime.UtcNow.AddDays(-daysToKeep);
                var removed = RmwUserConfiguration<ProcessedWatchlistItems>(userId.ToString(), "processed-watchlist-items.json", items =>
                {
                    var originalCount = items.Items.Count;
                    items.Items = items.Items.Where(item => item.ProcessedAt > cutoffDate).ToList();
                    return originalCount - items.Items.Count;
                });

                if (removed > 0)
                {
                    _logger.Info($"[UserData] Cleaned up {removed} old processed watchlist items for user {userId}");
                }
            }
            catch (Exception ex)
            {
                _logger.Error($"[UserData] Error cleaning up processed watchlist items for user {userId}: {ex.Message}");
            }
        }
    }

    /// <summary>A review save or deletion refused because another one is stored by now than the one it was made from.</summary>
    public sealed class ReviewChangedException : InvalidOperationException
    {
        public ReviewChangedException() : base("This review changed in another tab or on the server. Read it again, then try again.") { }
    }

    /// <summary>A review save refused because the user holds <see cref="UserConfigurationManager.MaxReviewsPerUser"/> reviews or <see cref="UserConfigurationManager.MaxReviewTextPerUser"/> characters of review text.</summary>
    public sealed class ReviewLimitException : InvalidOperationException
    {
        public ReviewLimitException() : base("You have reached the review limit. Delete or shorten some reviews before adding more.") { }
    }
}
