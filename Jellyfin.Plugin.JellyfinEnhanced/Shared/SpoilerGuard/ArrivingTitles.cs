using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Querying;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    /// <summary>
    /// The series and films that are only just arriving. Jellyfin shows a new title from the moment its scan has saved it,
    /// also before it reports it, and the guard for it is written seconds later: by "guard what is added to the library",
    /// or for a user who asked for it before it was there. Until then nobody can say whether the user guards it, and
    /// unknown is guarded. Everything is in memory and kept by the library's own events, so a scan waits for nothing here;
    /// the ids of the titles that were there before are read once, so a title nobody has reported yet is known to be new.
    /// </summary>
    internal sealed class ArrivingTitles : IDisposable
    {
        // How long a failed read stands before the next request tries again.
        private static readonly TimeSpan RetryAfter = TimeSpan.FromSeconds(5);

        // How long a decided title is kept: longer than any request or cached state that is older than the decision.
        private static readonly TimeSpan KeepDecided = TimeSpan.FromMinutes(10);

        private readonly ILibraryManager _libraryManager;
        private readonly Func<TimeProvider> _clock;
        private readonly Action<Exception> _failed;

        // Held while the library is read. Library events never wait for it, only for _gate.
        private readonly Lock _readGate = new();
        private readonly Lock _gate = new();

        // Both guarded by _gate; a title is in one of them at most. Settled: its guard is decided, the state alone answers.
        private readonly HashSet<Guid> _settled = [];
        private readonly Dictionary<Guid, Arrival> _arriving = [];
        private volatile bool _ready;
        private long? _failedAt;
        private long _forgotAt;
        private long _decisions;
        private long _releases;
        private volatile bool _shown;

        public ArrivingTitles(ILibraryManager libraryManager, Func<TimeProvider> clock, Action<Exception> failed)
        {
            _libraryManager = libraryManager;
            _clock = clock;
            _failed = failed;
            _libraryManager.ItemAdded += OnItemAdded;
            _libraryManager.ItemUpdated += OnItemUpdated;
            _libraryManager.ItemRemoved += OnItemRemoved;
        }

        /// <summary>
        /// A title came up that needs looking at although Jellyfin reported nothing: a new one a request saw first (true),
        /// or one that was there at the start while a user still waits for it (false).
        /// </summary>
        public event Action<BaseItem, bool>? Met;

        /// <summary>Whether "guard what is added to the library" covers the library a title is in; without an answer it does.</summary>
        public Func<BaseItem, bool>? CoversLibrary { get; set; }

        /// <summary>How many decisions there have been: a state read after one knows it.</summary>
        public long Decisions => Interlocked.Read(ref _decisions);

        /// <summary>Stops listening for library changes.</summary>
        public void Dispose()
        {
            _libraryManager.ItemAdded -= OnItemAdded;
            _libraryManager.ItemUpdated -= OnItemUpdated;
            _libraryManager.ItemRemoved -= OnItemRemoved;
        }

        /// <summary>The key a request for this title waits under.</summary>
        /// <param name="item">A library item.</param>
        /// <returns><c>tv:{tmdb}</c> or <c>movie:{tmdb}</c>; null for anything but a series or film with a TMDB id.</returns>
        public static string? KeyOf(BaseItem item)
        {
            var mediaType = item switch { Series => "tv", Movie => "movie", _ => null };
            return mediaType != null && item.ProviderIds?.TryGetValue("Tmdb", out var tmdbId) == true && !string.IsNullOrEmpty(tmdbId)
                ? $"{mediaType}:{tmdbId}"
                : null;
        }

        /// <summary>Says that the guards of added titles are written, or that there is nothing to write for them.</summary>
        /// <param name="ids">The titles.</param>
        /// <param name="written">Whether a guard was written: a state read before that does not know it.</param>
        /// <param name="left">The users it could not be written for; the titles stay guarded for them.</param>
        public void Decided(IEnumerable<Guid> ids, bool written, IReadOnlySet<Guid>? left = null)
        {
            var clock = _clock();
            lock (_gate)
            {
                var decision = written ? Interlocked.Increment(ref _decisions) : 0;
                var now = clock.GetTimestamp();
                foreach (var id in ids)
                {
                    if (!_arriving.TryGetValue(id, out var arrival)) continue;
                    if (arrival.Undecided && arrival.Shown) Interlocked.Increment(ref _releases);
                    arrival.Undecided = false;
                    arrival.Decision = Math.Max(arrival.Decision, decision);
                    arrival.Left = left is { Count: > 0 } ? left : null;
                    arrival.Since = now;
                }

                if (clock.GetElapsedTime(_forgotAt, now) < KeepDecided / 10) return;
                _forgotAt = now;
                foreach (var (id, arrival) in _arriving)
                {
                    if (arrival.Undecided || arrival.Unidentified || arrival.Left != null || clock.GetElapsedTime(arrival.Since, now) < KeepDecided) continue;
                    if (arrival.Key != null && SpoilerSeerrPendingPromoter.IsAwaited(arrival.Key)) continue;
                    _arriving.Remove(id);
                    _settled.Add(id);
                }
            }
        }

        /// <summary>Reads which titles are in the library, once. A request does it itself when nobody has.</summary>
        /// <returns>False when the library could not be read.</returns>
        public bool Read()
        {
            if (_ready) return true;
            var waiting = new List<BaseItem>();
            lock (_readGate)
            {
                if (_ready) return true;
                var clock = _clock();
                if (_failedAt is { } failedAt && clock.GetElapsedTime(failedAt) < RetryAfter) return false;
                try
                {
                    var ids = _libraryManager.GetItemIds(Titles()) ?? [];
                    waiting.AddRange(ReadWaiting(clock));
                    lock (_gate)
                    {
                        _settled.UnionWith(ids);
                        _settled.ExceptWith(_arriving.Keys);
                        Unsettle(waiting, clock);
                        _ready = true;
                    }
                }
                catch (Exception ex)
                {
                    _failedAt = clock.GetTimestamp();
                    _failed(ex);
                    return false;
                }
            }

            foreach (var item in waiting) Met?.Invoke(item, false);
            return true;
        }

        /// <summary>
        /// Looks for the titles in the library that somebody waits for, as <see cref="Read"/> does: who waits could not all be
        /// read before, and such a title was taken for one nobody asked for.
        /// </summary>
        /// <returns>False when the library could not be read.</returns>
        public bool ReadWaitedFor()
        {
            // A read that was under way may have asked who waits before.
            if (!Read()) return false;
            List<BaseItem> waiting;
            lock (_readGate)
            {
                var clock = _clock();
                try
                {
                    waiting = ReadWaiting(clock);
                }
                catch (Exception ex)
                {
                    _failed(ex);
                    return false;
                }

                lock (_gate) Unsettle(waiting, clock);
            }

            foreach (var item in waiting) Met?.Invoke(item, false);
            return true;
        }

        // Under _gate.
        private void Unsettle(List<BaseItem> waiting, TimeProvider clock)
        {
            foreach (var item in waiting)
            {
                if (_settled.Remove(item.Id)) _arriving[item.Id] = new Arrival(item) { Undecided = false, Since = clock.GetTimestamp() };
            }
        }

        private static InternalItemsQuery Titles() => new()
        {
            IncludeItemTypes = [BaseItemKind.Series, BaseItemKind.Movie],
            Recursive = true,
            // The same show in two libraries is two titles, and another version of a film is one too.
            GroupByPresentationUniqueKey = false,
            IncludeOwnedItems = true,
        };

        // Titles in the library that somebody still waits for: the server stopped after they arrived and before the guard
        // was written. One Jellyfin had not read in by then has no TMDB id yet, so it could be any of those waited for.
        private List<BaseItem> ReadWaiting(TimeProvider clock)
        {
            var awaited = SpoilerSeerrPendingPromoter.AwaitedKeys();
            var found = new List<BaseItem>();
            if (awaited.Count == 0) return found;
            var options = new DtoOptions(false) { EnableImages = false, Fields = [ItemFields.ProviderIds] };
            foreach (var ids in awaited.Select(key => key[(key.IndexOf(':', StringComparison.Ordinal) + 1)..]).Distinct().Chunk(500))
            {
                var query = Titles();
                query.HasAnyProviderIds = new Dictionary<string, string[]>(StringComparer.OrdinalIgnoreCase) { ["Tmdb"] = ids };
                query.DtoOptions = options;
                found.AddRange((_libraryManager.GetItemList(query) ?? []).Where(item => KeyOf(item) is { } key && awaited.Contains(key)));
            }

            var unread = Titles();
            unread.HasTmdbId = false;
            unread.MinDateLastSaved = clock.GetUtcNow().UtcDateTime.AddDays(-1);
            unread.DtoOptions = options;
            found.AddRange((_libraryManager.GetItemList(unread) ?? []).Where(item => item is Series or Movie && NeverReadIn(item) && KeyOf(item) == null));
            return found;
        }

        // Jellyfin notes the time when it has read a title in from every source without a failure.
        private static bool NeverReadIn(BaseItem item) => item.DateLastRefreshed == default;

        // Library events fire on the scan thread: constant work here.
        private void OnItemAdded(object? sender, ItemChangeEventArgs e)
        {
            if (e?.Item is not (Series or Movie)) return;
            var arrival = new Arrival(e.Item);
            lock (_gate)
            {
                _settled.Remove(e.Item.Id);
                arrival.Shown = _arriving.TryGetValue(e.Item.Id, out var before) && before.Shown;
                _arriving[e.Item.Id] = arrival;
            }
        }

        private void OnItemUpdated(object? sender, ItemChangeEventArgs e)
        {
            if (e?.Item is not (Series or Movie)) return;
            var (id, key) = (e.Item.Id, KeyOf(e.Item));
            lock (_gate)
            {
                if (_arriving.TryGetValue(id, out var arrival))
                {
                    var unidentified = key == null && NeverReadIn(e.Item);
                    if (arrival.Unidentified && !unidentified && arrival.Shown) Interlocked.Increment(ref _releases);
                    arrival.Key = key;
                    arrival.Unidentified = unidentified;
                    return;
                }

                // A title that was there before turns out to be one somebody waits for. One never heard of is met by the
                // request that sees it.
                if (key == null || !SpoilerSeerrPendingPromoter.IsAwaited(key)) return;
                if (!_settled.Remove(id) && _ready) return;
                _arriving[id] = new Arrival(e.Item) { Undecided = false, Since = _clock().GetTimestamp() };
            }
        }

        // One that was arriving stays known: an answer that is under way may still name it.
        private void OnItemRemoved(object? sender, ItemChangeEventArgs e)
        {
            if (e?.Item is not (Series or Movie)) return;
            lock (_gate) _settled.Remove(e.Item.Id);
        }

        private static bool GuardsWhatIsAdded(PluginConfiguration? config, bool series)
            => config is { SpoilerAutoEnableOnLibraryAdd: true } && (series ? config.SpoilerAutoEnableSeries : config.SpoilerAutoEnableMovies);

        private bool Guards(Reader reader, Guid id, bool series)
        {
            if (id == Guid.Empty) return false;
            var config = JellyfinEnhanced.Instance?.Configuration;
            var adds = GuardsWhatIsAdded(config, series);
            if (!adds && !reader.Waits(series)) return false;
            if (!Read()) return true;
            try
            {
                if (Look(reader, id, series, adds, config!) is { } known) return known;
                Meet(id);
                return Look(reader, id, series, adds, config!) ?? false;
            }
            catch (Exception ex)
            {
                _failed(ex);
                return true;
            }
        }

        // Null for a title never heard of.
        private bool? Look(Reader reader, Guid id, bool series, bool adds, PluginConfiguration config)
        {
            Arrival? arrival;
            lock (_gate)
            {
                if (_settled.Contains(id)) return false;
                if (!_arriving.TryGetValue(id, out arrival)) return null;
                if (reader.Waits(series) && (arrival.Key is { } key ? reader.WaitsFor(key) : arrival.Unidentified)) return Show(arrival);
                if (!adds || !(arrival.Undecided || arrival.Decision > reader.ReadAt || arrival.Left?.Contains(reader.UserId) == true)) return false;
            }

            // Asks the library, so without the lock. Asked again only when the setting names other libraries.
            var libraries = config.SpoilerAutoEnableLibraryIds ?? string.Empty;
            if (arrival.Covered is not { } covered || !string.Equals(covered.Libraries, libraries, StringComparison.Ordinal))
            {
                covered = new Coverage(libraries, CoversLibrary is not { } covers || _libraryManager.GetItemById(id) is not { } item || covers(item));
                arrival.Covered = covered;
            }

            return covered.Yes && Show(arrival);
        }

        private bool Show(Arrival arrival) => _shown = arrival.Shown = true;

        // A title that is in the library although nobody reported it: Jellyfin saves everything a folder brings before it
        // reports the first of it, and never reports the other versions of a new film. A channel's titles are not guarded
        // when they are added, and one that Jellyfin has read in long ago is not new.
        private void Meet(Guid id)
        {
            if (_libraryManager.GetItemById(id) is not { } item || item is not (Series or Movie)) return;
            var isNew = item.SourceType == SourceType.Library && NeverReadIn(item);
            lock (_gate)
            {
                if (_arriving.ContainsKey(id) || _settled.Contains(id)) return;
                if (isNew) _arriving[id] = new Arrival(item);
                else _settled.Add(id);
            }

            if (isNew) Met?.Invoke(item, true);
        }

        private sealed record Coverage(string Libraries, bool Yes);

        private sealed class Arrival(BaseItem item)
        {
            /// <summary>What a user who asked for it waits under, once Jellyfin knows its TMDB id.</summary>
            public string? Key { get; set; } = KeyOf(item);

            /// <summary>Jellyfin has not found out yet which title it is.</summary>
            public bool Unidentified { get; set; } = KeyOf(item) == null && NeverReadIn(item);

            /// <summary>Its guards for "guard what is added to the library" are not written yet.</summary>
            public bool Undecided { get; set; } = true;

            /// <summary>The decision that wrote them; 0 when nothing was written.</summary>
            public long Decision { get; set; }

            /// <summary>The users they could not be written for.</summary>
            public IReadOnlySet<Guid>? Left { get; set; }

            /// <summary>When it was decided.</summary>
            public long Since { get; set; }

            /// <summary>Somebody was told that it is guarded.</summary>
            public bool Shown { get; set; }

            /// <summary>Whether the setting covers its library, and the setting that was asked about.</summary>
            public Coverage? Covered { get; set; }
        }

        /// <summary>What one user's state, as it was read at one moment, says about arriving titles. The state carries it.</summary>
        internal sealed class Reader : IArrivingGuards
        {
            private readonly ArrivingTitles _titles;
            private readonly UserSpoilerBlur _state;
            private readonly bool _unknown;
            private readonly bool _waitsForSeries;
            private readonly bool _waitsForFilms;

            /// <param name="titles">The arriving titles.</param>
            /// <param name="state">The state.</param>
            /// <param name="userId">Whose it is.</param>
            /// <param name="readAt"><see cref="Decisions"/> from before the state was read.</param>
            /// <param name="unknown">What the user guards is unknown, so they guard everything.</param>
            public Reader(ArrivingTitles titles, UserSpoilerBlur state, Guid userId, long readAt, bool unknown)
            {
                _titles = titles;
                _state = state;
                _unknown = unknown;
                UserId = userId;
                ReadAt = readAt;
                foreach (var key in state.PendingTmdb.Keys)
                {
                    if (key.StartsWith("tv:", StringComparison.OrdinalIgnoreCase)) _waitsForSeries = true;
                    else _waitsForFilms = true;
                }
            }

            public Guid UserId { get; }

            public long ReadAt { get; }

            /// <inheritdoc/>
            public bool MayGuardAny => MayGuard(series: true) || MayGuard(series: false);

            /// <inheritdoc/>
            public string? Stamp => _unknown ? "unknown" : _titles._shown && MayGuardAny ? Interlocked.Read(ref _titles._releases).ToString(CultureInfo.InvariantCulture) : null;

            /// <inheritdoc/>
            public bool MayGuard(bool series) => _unknown || Waits(series) || GuardsWhatIsAdded(JellyfinEnhanced.Instance?.Configuration, series);

            /// <inheritdoc/>
            public bool Guards(Guid id, bool series) => (_unknown && id != Guid.Empty) || _titles.Guards(this, id, series);

            internal bool Waits(bool series) => series ? _waitsForSeries : _waitsForFilms;

            internal bool WaitsFor(string key) => _state.PendingTmdb.ContainsKey(key);
        }
    }
}
