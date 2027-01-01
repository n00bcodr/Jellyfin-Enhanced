using System.Collections.Concurrent;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// The changes since the last whole snapshot, in a file beside it: one changed item writes a few kilobytes, not
    /// every entry of the library again. Each line is one save, in the snapshot's own format with only the entries that
    /// changed, and names the snapshot it belongs to. A line that is damaged, or belongs to another snapshot, ends the
    /// reading; the marker of the last line read (LastReconciledUtcTicks) makes the next reconcile find what is missing.
    /// </summary>
    public partial class TagCacheService
    {
        // Past this share of the snapshot, or this size, the next save writes the snapshot anew: a start reads both.
        private const int JournalShareOfSnapshot = 4;
        private const long MaxJournalBytes = 32L << 20;

        // Keys stored or removed since they were last written (StoreEntry, TryRemoveEntry): noted after the change, and
        // forgotten by a save before it reads the entry, so a change during a save is written by the next one.
        private readonly ConcurrentDictionary<string, byte> _unsavedKeys = new(StringComparer.Ordinal);

        // What the two files hold (all under _saveLock). A dictionary swapped in, a failed save or a journal that could
        // not be read to its end leaves _snapshotId null or _savedCache another one, and the next save is a whole one.
        private ConcurrentDictionary<string, TagCacheEntry>? _savedCache;
        private string? _snapshotId;
        private long _snapshotBytes;
        private long _journalBytes;

        // The collections' member index changed since it was last written.
        private volatile bool _collectionMembersUnsaved;

        private string JournalPath => Path.Combine(Path.GetDirectoryName(CacheFilePath)!, "tag-cache-changes.jsonl");

        /// <summary>
        /// What a save writes besides the entries, read before the dictionary they come from: a change made meanwhile is
        /// saved again, and entries a full build has just published are not called older than they are.
        /// </summary>
        private TagCacheDiskFormat SaveHeader() => new()
        {
            SchemaVersion = _entrySchema + SnapshotLayout,
            Version = Interlocked.Read(ref _version),
            LastModified = Interlocked.Read(ref _lastModified),
            LastReconciledUtcTicks = Interlocked.Read(ref _lastReconciledUtcTicks),
            CustomTagsFingerprint = _customTagsFingerprint,
            CollectionMemberChanges = _collectionMemberChanges.IsEmpty ? null : new Dictionary<string, bool>(_collectionMemberChanges, StringComparer.Ordinal),
        };

        /// <summary>Append what changed since the last save (under _saveLock). False when only a whole snapshot will do.</summary>
        private bool TryAppendChanges()
        {
            var change = SaveHeader();
            var cache = _cache;
            if (_snapshotId == null || _entrySchema == DamagedSchema || !ReferenceEquals(_savedCache, cache) || _unsavedKeys.Count > cache.Count / JournalShareOfSnapshot) return false;
            change.SnapshotId = _snapshotId;
            var members = _collectionMembersUnsaved;
            _collectionMembersUnsaved = false;
            if (members) change.DatedCollectionMembers = CollectionMembersToSave();
            var removed = new List<string>();
            change.Tombstones = new Dictionary<string, long>(StringComparer.Ordinal);
            foreach (var key in _unsavedKeys.Keys)
            {
                _unsavedKeys.TryRemove(key, out _);
                if (cache.TryGetValue(key, out var entry)) change.Items[key] = entry;
                else removed.Add(key);
                if (_tombstones.TryGetValue(key, out var stamp)) change.Tombstones[key] = stamp;
            }

            change.Removed = removed.ToArray();
            (change.StatusLists, change.StatusListRefs) = ShareStatusLists(change.Items);
            using var line = new MemoryStream();
            JsonSerializer.Serialize(line, change, DiskJsonOptions);
            line.WriteByte((byte)'\n');
            if (_journalBytes + line.Length > Math.Min(_snapshotBytes / JournalShareOfSnapshot, MaxJournalBytes)) return false;
            // Tracks nobody asked for are written as they were read. Damaged ones would end the reading of the changes there.
            if (!IsJson(line.GetBuffer().AsSpan(0, (int)line.Length)))
            {
                OnSavedTracksDamaged();
                return false;
            }

            // Met by somebody else since the start of this save: the line may say that their title has none.
            if (_entrySchema == DamagedSchema) return false;

            using (var file = new FileStream(JournalPath, _journalBytes == 0 ? FileMode.Create : FileMode.Open, FileAccess.Write, FileShare.Read))
            {
                // Shorter or longer than it was left: not the file this process wrote.
                if (file.Length != _journalBytes) return false;
                file.Position = _journalBytes;
                line.WriteTo(file);
            }

            _journalBytes += line.Length;
            _logger.Debug($"[TagCache] Saved {change.Items.Count + removed.Count} changed entries to disk");
            return true;
        }

        private static bool IsJson(ReadOnlySpan<byte> text)
        {
            var reader = new Utf8JsonReader(text);
            try
            {
                while (reader.Read()) { }
                return true;
            }
            catch (JsonException) { return false; }
        }

        /// <summary>
        /// The saved index was damaged, which a load does not see among the tracks (<see cref="SavedStreamData"/>). It is shown
        /// until every title was read again, and what is saved of it until then no start shows. Whoever found it may hold any
        /// lock: here it is only marked, and the build waits for the one that may be running, which repairs it as well.
        /// </summary>
        private void OnSavedTracksDamaged()
        {
            if (_cacheReleased || Interlocked.Exchange(ref _entrySchema, DamagedSchema) == DamagedSchema) return;
            _logger.Warning("[TagCache] The saved cache is damaged: a title's tracks cannot be read. Building it again.");
            AfterSave("a damaged cache", () => RepublishWhileLiveAsync(() =>
            {
                if (_entrySchema != DamagedSchema) return false;
                BuildFullCacheCore(null, CancellationToken.None, DateTime.UtcNow);
                return true;
            }), atOnce: true);
        }

        /// <summary>After a whole snapshot was written or read: later changes go beside it.</summary>
        private void NoteSnapshotOnDisk(ConcurrentDictionary<string, TagCacheEntry> cache, string? id, long journalBytes)
        {
            _readAhead = null;
            _savedCache = cache;
            _snapshotId = id;
            _snapshotBytes = new FileInfo(CacheFilePath).Length;
            _journalBytes = journalBytes;
        }

        /// <summary>
        /// Bring a snapshot just read up to its last save. Its own contributor lists are restored already; the ones of
        /// each line share their instances (<paramref name="lists"/>), as siblings do in memory.
        /// </summary>
        /// <returns>The journal's length, or null when it cannot be continued (the next save is a whole one).</returns>
        private long? ReplayChanges(TagCacheDiskFormat data, Dictionary<string[], string[]> lists)
        {
            if (data.SnapshotId == null) return null;
            if (!File.Exists(JournalPath)) return 0;
            var bytes = File.ReadAllBytes(JournalPath);
            var lines = new List<(int From, int Length)>();
            var from = 0;
            for (int length; (length = bytes.AsSpan(from).IndexOf((byte)'\n')) >= 0; from += length + 1) lines.Add((from, length));
            var changes = lines.AsParallel().AsOrdered().WithDegreeOfParallelism(LoadParallelism).Select(line =>
            {
                try
                {
                    var change = JsonSerializer.Deserialize<TagCacheDiskFormat>(bytes.AsSpan(line.From, line.Length), LoadJsonOptions);
                    if (change?.Items != null) SavedStreamData.KeepText(bytes, change.Items.Values.Select(entry => (entry, line.From)), OnSavedTracksDamaged);
                    return change;
                }
                catch (JsonException) { return null; }
            }).ToList();

            var applied = 0;
            foreach (var change in changes)
            {
                if (change?.Items == null || change.SnapshotId != data.SnapshotId || change.SchemaVersion != data.SchemaVersion || !RestoreStatusLists(change, lists)) break;
                Apply(change, data);
                applied++;
            }

            if (applied > 0) _logger.Debug($"[TagCache] Read {applied} later saves with {changes.Take(applied).Sum(change => change!.Items.Count)} entries");
            if (applied == changes.Count && from == bytes.Length) return bytes.Length;
            _logger.Warning("[TagCache] The saved changes could not all be read; the next refresh finds what is missing.");
            return null;
        }

        private static void Apply(TagCacheDiskFormat change, TagCacheDiskFormat data)
        {
            data.Tombstones ??= new Dictionary<string, long>(StringComparer.Ordinal);
            foreach (var key in change.Removed ?? []) data.Items.Remove(key);
            foreach (var (key, entry) in change.Items) data.Items[key] = entry;
            foreach (var (key, stamp) in change.Tombstones ?? []) data.Tombstones[key] = stamp;
            data.Version = change.Version;
            data.LastModified = change.LastModified;
            data.LastReconciledUtcTicks = change.LastReconciledUtcTicks;
            data.CustomTagsFingerprint = change.CustomTagsFingerprint;
            data.DatedCollectionMembers = change.DatedCollectionMembers ?? data.DatedCollectionMembers;
            data.CollectionMemberChanges = change.CollectionMemberChanges;
        }
    }
}
