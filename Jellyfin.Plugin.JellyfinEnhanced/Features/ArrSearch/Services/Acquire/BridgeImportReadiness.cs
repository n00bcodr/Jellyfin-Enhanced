using System;
using System.Collections.Generic;
using System.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services.Acquire
{
    /// <summary>One import the readiness gate holds, as the artwork progress reads it.</summary>
    public sealed class ImportReadinessEntry
    {
        /// <summary>The imported file as Jellyfin sees it.</summary>
        public string Path { get; init; } = string.Empty;

        /// <summary>The import it came from (instance and arr history record), so a newer import of the same path is told apart.</summary>
        public string Generation { get; init; } = string.Empty;

        /// <summary>The title key of the import (movie, or the episode's key), when known.</summary>
        public string? Key { get; init; }

        /// <summary>First episode in the imported file, when the history record identified it.</summary>
        public int? Episode { get; init; }

        /// <summary>Last episode covered by the imported file.</summary>
        public int? EpisodeEnd { get; init; }

        /// <summary>The season number from import history.</summary>
        public int? Season { get; init; }

        /// <summary>The import adds an episode Jellyfin had no playable file for (not an upgrade of an existing one).</summary>
        internal bool NewFile { get; init; }
    }

    /// <summary>A just-imported item was published Ready (its metadata read back, or the bounded wait ended).</summary>
    /// <param name="Key">The import's title key, when known.</param>
    /// <param name="ItemIds">The Jellyfin items it became.</param>
    /// <param name="Verified">True when its metadata was read back complete; false when published with something missing.</param>
    /// <param name="Reason">What was missing (null when verified).</param>
    public sealed record ImportReadyRelease(string? Key, IReadOnlyList<Guid> ItemIds, bool Verified, string? Reason);

    /// <summary>
    /// Holds imports from before Jellyfin's targeted refresh until media and metadata are read back.
    /// Entries are bounded in number and expire if pickup stops following them.
    /// </summary>
    public sealed class BridgeImportReadiness
    {
        private const int MaxEntries = 500;
        private readonly object _lock = new();
        private readonly Func<DateTimeOffset> _now;
        private readonly Dictionary<string, Entry> _byPath = new(StringComparer.Ordinal);
        private readonly Dictionary<Guid, Entry> _byItem = new();
        private long _revision;

        /// <summary>The gate (DI).</summary>
        public BridgeImportReadiness()
            : this(null)
        {
        }

        /// <summary>The gate with an explicit clock (tests).</summary>
        internal BridgeImportReadiness(Func<DateTimeOffset>? now)
        {
            _now = now ?? (() => DateTimeOffset.UtcNow);
        }

        /// <summary>How long an entry gates at most, whatever happens to its follow-up (window plus margin; the bridge sets it).</summary>
        public TimeSpan MaxHold { get; set; } = TimeSpan.FromMinutes(15);

        /// <summary>Changes whenever an import starts or stops gating.</summary>
        public long Revision
        {
            get
            {
                lock (_lock)
                {
                    Prune();
                    return Interlocked.Read(ref _revision);
                }
            }
        }

        /// <summary>
        /// Raised once per import when it is published Ready. Handlers must be quick and never throw back. Nothing in the
        /// plugin subscribes: the tests use it to see that an import was published, and with what missing, not dropped.
        /// </summary>
        public event Action<ImportReadyRelease>? Released;

        /// <summary>
        /// True while the item (by id, or by its file path before the bridge knows its id) is a just-imported copy
        /// whose metadata isn't confirmed yet: nothing may call it Ready. False for every other item.
        /// </summary>
        public bool Pending(Guid itemId, string? path)
        {
            lock (_lock)
            {
                if (_byPath.Count == 0) return false;
                var now = _now();
                if (!itemId.Equals(Guid.Empty) && _byItem.TryGetValue(itemId, out var byItem) && Holds(byItem, now)) return true;
                return !string.IsNullOrEmpty(path) && _byPath.TryGetValue(BridgePaths.PathKey(path), out var byPath) && Holds(byPath, now);
            }
        }

        /// <summary>
        /// Starts gating an import of <paramref name="path"/>: before Jellyfin is asked to refresh anything, so the item it
        /// adds is awaiting metadata from its first moment. A newer import of the same path replaces the older one (whose
        /// follow-up can then no longer publish it).
        /// </summary>
        public void Begin(string path, string generation, string? key, int? season = null, int? episode = null, int? episodeEnd = null)
            => Begin(path, generation, key, season, episode, episodeEnd, newFile: false);

        internal void Begin(string path, string generation, string? key, int? season, int? episode, int? episodeEnd, bool newFile)
        {
            var p = BridgePaths.PathKey(path);
            lock (_lock)
            {
                if (_byPath.TryGetValue(p, out var old))
                {
                    if (old.Generation == generation) return;
                    Forget(old);
                }
                if (_byPath.Count >= MaxEntries) Prune();
                if (_byPath.Count >= MaxEntries) return;
                _byPath[p] = new Entry(BridgePaths.Norm(path), generation, key, _now()) { Season = season, Episode = episode, EpisodeEnd = episodeEnd, NewFile = newFile };
            }
            Bump();
        }

        /// <summary>The Jellyfin items the import became (its movie or episode, a new series), so the gate holds them by id too.</summary>
        public void Attach(string path, string generation, params Guid[] itemIds)
        {
            var changed = false;
            lock (_lock)
            {
                if (!_byPath.TryGetValue(BridgePaths.PathKey(path), out var e) || e.Generation != generation) return;
                foreach (var id in itemIds)
                {
                    if (id.Equals(Guid.Empty) || e.Items.Contains(id)) continue;
                    // An item another import still holds stays that one's (the newer import's own entry attaches its own file).
                    if (_byItem.TryGetValue(id, out var other) && !ReferenceEquals(other, e) && Holds(other, _now())) continue;
                    e.Items.Add(id);
                    _byItem[id] = e;
                    changed = true;
                }
            }
            if (changed) Bump();
        }

        /// <summary>
        /// Publishes the import Ready: verified (<paramref name="missing"/> null), or with what is still missing. Only the
        /// import that is still the path's current one is published, once; returns false otherwise.
        /// </summary>
        public bool Release(string path, string generation, string? missing)
        {
            ImportReadyRelease release;
            lock (_lock)
            {
                if (!_byPath.TryGetValue(BridgePaths.PathKey(path), out var e) || e.Generation != generation) return false;
                Forget(e);
                release = new ImportReadyRelease(e.Key, e.Items.ToList(), missing == null, missing);
            }
            Bump();
            var handlers = Released;
            if (handlers != null)
            {
                foreach (Action<ImportReadyRelease> handler in handlers.GetInvocationList())
                {
                    try
                    {
                        handler(release);
                    }
                    catch (Exception)
                    {
                        // One listener never keeps the others from waking.
                    }
                }
            }
            return true;
        }

        /// <summary>Stops gating an import without publishing it (its file never reached Jellyfin; nothing to call Ready).</summary>
        public void Drop(string path, string generation)
        {
            lock (_lock)
            {
                if (!_byPath.TryGetValue(BridgePaths.PathKey(path), out var e) || e.Generation != generation) return;
                Forget(e);
            }
            Bump();
        }

        /// <summary>Whether any import still has an active hold.</summary>
        internal bool HasActive
        {
            get
            {
                lock (_lock)
                {
                    var now = _now();
                    return _byPath.Values.Any(e => Holds(e, now));
                }
            }
        }

        /// <summary>Returns active holds for a response snapshot.</summary>
        internal IReadOnlyList<ImportReadinessEntry> Active()
        {
            lock (_lock)
            {
                var now = _now();
                return _byPath.Values.Where(e => Holds(e, now)).Select(Snapshot).ToArray();
            }
        }

        private bool Holds(Entry e, DateTimeOffset now) => now - e.Began < MaxHold;

        private static ImportReadinessEntry Snapshot(Entry e)
            => new() { Path = e.Path, Generation = e.Generation, Key = e.Key, Season = e.Season, Episode = e.Episode, EpisodeEnd = e.EpisodeEnd, NewFile = e.NewFile };

        // Under the lock.
        private void Forget(Entry e)
        {
            _byPath.Remove(BridgePaths.PathKey(e.Path));
            foreach (var id in e.Items)
            {
                if (_byItem.TryGetValue(id, out var held) && ReferenceEquals(held, e)) _byItem.Remove(id);
            }
        }

        // Under the lock: entries past their hold go first.
        private void Prune()
        {
            var now = _now();
            var expired = _byPath.Values.Where(e => !Holds(e, now)).ToArray();
            foreach (var e in expired) Forget(e);
            if (expired.Length > 0) Interlocked.Increment(ref _revision);
        }

        private void Bump() => Interlocked.Increment(ref _revision);

        private sealed class Entry
        {
            public Entry(string path, string generation, string? key, DateTimeOffset began)
            {
                Path = path;
                Generation = generation;
                Key = key;
                Began = began;
            }

            public string Path { get; }

            public string Generation { get; }

            public string? Key { get; }

            public DateTimeOffset Began { get; }
            public int? Season { get; init; }
            public int? Episode { get; init; }
            public int? EpisodeEnd { get; init; }
            public bool NewFile { get; init; }

            public List<Guid> Items { get; } = new();
        }
    }
}
