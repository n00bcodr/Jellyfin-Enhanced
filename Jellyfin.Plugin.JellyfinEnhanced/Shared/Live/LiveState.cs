using System.Collections.Concurrent;
using System.Globalization;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Hosting;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using Jellyfin.Plugin.JellyfinEnhanced.Transport;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Live
{
    /// <summary>
    /// What an open page compares to learn that it is out of date (docs/rewrite/live.md). A stamp is three opaque parts:
    /// the build, the configuration and the caller's own data. They are counters in memory, so one costs neither a file
    /// nor a database read; they start again at random with the server, after which every page looks once. A stamp says
    /// THAT something changed, never what: a page then asks for what it may read, by the routes it always had.
    /// </summary>
    public sealed class LiveState
    {
        /// <summary>The answer header that carries the caller's stamp.</summary>
        public const string Header = "X-JE-Live";

        /// <summary>The usage report's own bookkeeping: nothing a page shows or an answer holds.</summary>
        private static readonly HashSet<string> Bookkeeping = new(StringComparer.Ordinal)
        {
            nameof(PluginConfiguration.AnalyticsInstallId), nameof(PluginConfiguration.AnalyticsInstallSecret),
            nameof(PluginConfiguration.AnalyticsLastReportedAt), nameof(PluginConfiguration.AnalyticsLastPayloadJson),
            nameof(PluginConfiguration.AnalyticsLastReportedPluginVersion), nameof(PluginConfiguration.AnalyticsLastReportedJellyfinTarget),
            nameof(PluginConfiguration.AnalyticsLastReportedJellyfinVersion), nameof(PluginConfiguration.AnalyticsForbiddenSinceLastSuccess),
        };
        private static readonly PropertyInfo[] Settings = typeof(PluginConfiguration)
            .GetProperties(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(p => p.CanRead && p.CanWrite && p.GetIndexParameters().Length == 0 && !Bookkeeping.Contains(p.Name)).ToArray();
        /// <summary>Settings that decide what the server answers. Pages receive them as well, but none shows anything by them.</summary>
        private static readonly string[] InAnswersOnly = [nameof(PluginConfiguration.HideReviewsFromHiddenUsers), nameof(PluginConfiguration.HideReviewsFromDisabledUsers)];
        /// <summary>
        /// The settings every page receives under their own name, and so can compare itself. Not those of Spoiler Guard: they
        /// also decide which titles the server names, so what is on a page may name one it hides now.
        /// </summary>
        private static readonly HashSet<string> OnPages = typeof(BootstrapPublicConfig).GetProperties().Select(p => p.Name).Except(InAnswersOnly)
            .Where(name => !name.StartsWith("Spoiler", StringComparison.Ordinal)).ToHashSet(StringComparer.Ordinal);

        /// <summary>The user files the bootstrap carries whole, so that a page can compare them itself.</summary>
        private static readonly HashSet<string> FilesOnPages = new(StringComparer.Ordinal) { "settings.json", "shortcuts.json", "bookmark.json", "elsewhere.json", "hidden-content.json" };
        /// <summary>What the server notes down for itself in a user's folder.</summary>
        private static readonly HashSet<string> ServerFiles = new(StringComparer.Ordinal) { "processed-watchlist-items.json", "watchlist-sync-state.json", "requests-seen.json" };

        private readonly string _start = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(4));
        private readonly object _gate = new();
        private readonly ConcurrentDictionary<string, long> _users = new(StringComparer.Ordinal);
        private readonly ConcurrentDictionary<string, long> _userAnswers = new(StringComparer.Ordinal);
        private const long RightsMs = 10 * 60_000;
        private readonly ConcurrentDictionary<string, (long Count, long Until, string Digest)> _rights = new(StringComparer.Ordinal);
        private readonly BoundedMap<string, (string Stamp, string Digest)> _titles = new(4096, TimeSpan.FromMilliseconds(RightsMs), StringComparer.Ordinal);
        /// <summary>The devices that opened a page of JE, and whether Jellyfin had a session of theirs since.</summary>
        private readonly BoundedMap<string, bool> _devices = new(4096, comparer: StringComparer.Ordinal);
        private Lazy<Dictionary<string, string>>? _settings;
        private long _config;
        private long _answers;

        /// <summary>The one the server uses; tests make their own.</summary>
        public static LiveState Current { get; } = new();

        /// <summary>Raised after a change, with the user (N format) it is for; null when it is for everybody. Handlers must be cheap.</summary>
        public event Action<string?>? Changed;

        /// <summary>
        /// Changes when something did that this user's pages are not given: what the server answers them may be different,
        /// although a page sees no value of its own change. The counts begin again with the server, so the last part is a
        /// digest of the account's rights: a browser that was closed learns from it that they changed before a restart.
        /// </summary>
        /// <param name="userId">The user, N format.</param>
        /// <param name="rights">
        /// Reads what decides what the account may see, as text; null when it cannot be read. Asked once in ten minutes, and
        /// at once after a change Jellyfin tells of: most page loads cost no look into the user database.
        /// </param>
        public string Answers(string userId, Func<string?> rights)
        {
            var count = _userAnswers.GetValueOrDefault(userId);
            if (!_rights.TryGetValue(userId, out var kept) || kept.Count != count || kept.Until < Environment.TickCount64)
            {
                kept = (count, Environment.TickCount64 + RightsMs, rights() is { } text ? Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)).AsSpan(0, 8)) : "0");
                if (kept.Digest != "0") _rights[userId] = kept;
            }
            return $"{Part(Interlocked.Read(ref _answers))}.{count.ToString(CultureInfo.InvariantCulture)}.{kept.Digest}";
        }

        /// <summary>
        /// What a browser compares before it shows what a page of this user showed last (docs/rewrite/live.md): the same after a
        /// restart, another one as soon as a setting, the build, the account's rights or its lists of titles are different. Settings hold passwords
        /// and keys, so it is keyed: nobody can try out which ones lead to it. Empty while any of that is not known: then
        /// nothing is kept.
        /// </summary>
        /// <param name="userId">The user, N format.</param>
        /// <param name="stamp">What <see cref="For"/> said for this user, before the lists were read.</param>
        /// <param name="answers">What <see cref="Answers"/> said for this user; its last part is about the rights.</param>
        /// <param name="titles">
        /// Makes the digest of the titles this user hides and guards, as the page gets them; null when one of the lists could not
        /// be read. Asked again after a change, and once in ten minutes: with 5,000 titles it takes a third as long as reading them.
        /// </param>
        /// <param name="secret">The plugin's own secret (PluginSecretFile), which outlives a restart.</param>
        public string Kept(string userId, string stamp, string answers, Func<string>? titles, byte[] secret)
        {
            var rights = answers[(answers.LastIndexOf('.') + 1)..];
            Lazy<Dictionary<string, string>>? settings;
            lock (_gate) settings = _settings;
            if (titles is null || settings is null || rights == "0") return string.Empty;
            if (!_titles.TryGetValue(userId, out var listed) || listed.Stamp != stamp) _titles[userId] = listed = (stamp, titles());
            var text = new StringBuilder("kept1|").Append(Build).Append('|').Append(userId).Append('|').Append(rights).Append('|').Append(listed.Digest);
            // (Whoever comes right after a start waits for the digests, which are being read since then.)
            foreach (var (name, digest) in settings.Value) text.Append('|').Append(name).Append('=').Append(digest);
            return Convert.ToHexStringLower(HMACSHA256.HashData(secret, Encoding.UTF8.GetBytes(text.ToString())).AsSpan(0, 16));
        }

        /// <summary>The build this server runs, as the script tag names it.</summary>
        public string Build { get; private set; } = "unknown";

        /// <summary>The stamp of one user (N format).</summary>
        public string For(string userId)
            => $"{Build},{Part(Interlocked.Read(ref _config))},{Part(_users.GetValueOrDefault(userId))}";

        /// <summary>
        /// Whether none of this user's own data was saved since the server gave out that stamp. Files are counted under their lock:
        /// whoever holds it hears of every save of that file.
        /// </summary>
        public bool IsStillAsOf(string userId, string stamp)
            => stamp.EndsWith("," + Part(_users.GetValueOrDefault(userId)), StringComparison.Ordinal);

        private string Part(long count) => _start + "." + count.ToString(CultureInfo.InvariantCulture);

        /// <summary>
        /// Remember the build and the configuration pages get now, without telling anybody. The digests of the settings are
        /// for the first save after this, which waits for them: Jellyfin's start does not.
        /// </summary>
        public void Start(string build, PluginConfiguration configuration)
        {
            Build = build;
            Lazy<Dictionary<string, string>> settings;
            lock (_gate) settings = _settings ??= new(() => Read(configuration));
            // On a thread of its own: at a start the shared ones are taken, and a task of JE saves settings three seconds later.
            _ = OwnThread.Run(() => settings.Value);
        }

        /// <summary>A configuration was saved. A save that changed nothing is no news.</summary>
        public void ConfigurationSaved(PluginConfiguration configuration)
        {
            lock (_gate)
            {
                var before = _settings?.Value;
                var now = Read(configuration);
                _settings = new(now);
                var changed = before is null ? null : now.Where(s => !before.TryGetValue(s.Key, out var old) || old != s.Value).Select(s => s.Key).ToList();
                if (changed is { Count: 0 }) return;
                if (changed is null || changed.Exists(name => !OnPages.Contains(name))) Interlocked.Increment(ref _answers);
                Interlocked.Increment(ref _config);
            }
            Changed?.Invoke(null);
        }

        /// <summary>Something changed for everybody outside the configuration: a picture, the maintenance window.</summary>
        public void EverybodyChanged()
        {
            Interlocked.Increment(ref _answers);
            Interlocked.Increment(ref _config);
            Changed?.Invoke(null);
        }

        /// <summary>A user's account or rights changed: anything the server answers them may be different.</summary>
        public void UserChanged(string userId)
        {
            Count(_userAnswers, userId);
            Count(_users, userId);
            Changed?.Invoke(userId);
        }

        /// <summary>Forgets a user whose account was deleted.</summary>
        /// <param name="userId">The user.</param>
        public void ForgetUser(Guid userId)
        {
            var id = userId.ToString("N");
            _rights.TryRemove(id, out _);
            _titles.Remove(id);
            _userAnswers.TryRemove(id, out _);
            _users.TryRemove(id, out _);
        }

        /// <summary>One of a user's files was written.</summary>
        public void UserFileSaved(string userId, string fileName)
        {
            if (ServerFiles.Contains(fileName)) return;
            if (!FilesOnPages.Contains(fileName)) Count(_userAnswers, userId);
            Count(_users, userId);
            Changed?.Invoke(userId);
        }

        private static void Count(ConcurrentDictionary<string, long> counts, string userId) => counts.AddOrUpdate(userId, 1, (_, count) => count + 1);

        /// <summary>A page of JE is open on this device: only such devices are told of a change.</summary>
        public void Opened(string? device)
        {
            if (!string.IsNullOrEmpty(device)) _devices[device] = false;
        }

        public bool IsOpen(string? device) => !string.IsNullOrEmpty(device) && _devices.TryGetValue(device, out _);

        /// <summary>
        /// Forget the devices that have no session any more. One that has none yet stays: a page asks for what it shows, and
        /// its session begins a moment later, with its socket.
        /// </summary>
        public void Forget(ICollection<string> connected)
        {
            _devices.RemoveWhere((device, hadSession) => hadSession && !connected.Contains(device));
            foreach (var device in connected.Where(IsOpen)) _devices[device] = true;
        }

        // One short digest per setting: some of them are secrets, and none has to be kept a second time.
        private static Dictionary<string, string> Read(PluginConfiguration configuration) => Settings.ToDictionary(
            p => p.Name,
            p => Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(p.GetValue(configuration), p.PropertyType)).AsSpan(0, 12)),
            StringComparer.Ordinal);
    }
}
