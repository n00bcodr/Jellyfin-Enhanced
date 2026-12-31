using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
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

        // What went and what its guards count for now, by the new title's key and by the number of the old one, with the decision
        // that wrote it (a state read before that names only the old ones, and no stored guard leads to that number; by then a
        // user can have switched the guard off), and the users it could not be written for.
        private readonly BoundedMap<string, Moving> _moving = new(3 * ReplacedFiles.Most, ReplacedFiles.KeepFor, StringComparer.OrdinalIgnoreCase);
        private readonly ReplacedFiles _files;

        // Those that went before their guards were written, with the users that is so for; null for everybody.
        private readonly BoundedMap<Guid, IReadOnlySet<Guid>?> _undecided = new(ReplacedFiles.Most, ReplacedFiles.KeepFor);

        // Those that came and went again. Before the guard one had got is written, no state names it.
        private readonly BoundedMap<string, bool> _wentAgain = new(ReplacedFiles.Most, ReplacedFiles.KeepFor);

        private sealed record Moving(IReadOnlyList<ReplacedFiles.Change> Changes, long Decision, IReadOnlySet<Guid>? Left);

        public ArrivingTitles(ILibraryManager libraryManager, Func<TimeProvider> clock, Action<Exception> failed)
        {
            _libraryManager = libraryManager;
            _clock = clock;
            _failed = failed;
            _files = new ReplacedFiles(change =>
            {
                if (change is { Wrong: true, By: { } wrong })
                {
                    // It is a new title after all.
                    _moving.Remove(wrong.Key);
                    if (_libraryManager.GetItemById(wrong.Id) is { } item)
                    {
                        Arrives(item);
                        Met?.Invoke(item, true);
                    }
                }

                if (change.By == null && _moving.TryGetValue(change.Gone.Key, out _)) _wentAgain[change.Gone.Key] = true;
                foreach (var key in KeysOf(change)) _moving.Update(key, before => new Moving([.. (before?.Changes ?? []).TakeLast(ReplacedFiles.MostAlike - 1), change], long.MaxValue, null));
                Replaced?.Invoke(change);
            });
            _libraryManager.ItemAdded += OnItemAdded;
            _libraryManager.ItemUpdated += OnItemUpdated;
            _libraryManager.ItemRemoved += OnItemRemoved;
        }

        /// <summary>
        /// A title came up that needs looking at although Jellyfin reported nothing: a new one a request saw first (true),
        /// or one that was there at the start while a user still waits for it (false).
        /// </summary>
        public event Action<BaseItem, bool>? Met;

        /// <summary>A series or film left the library, or its guards count for another one. On the scan's thread.</summary>
        public event Action<ReplacedFiles.Change>? Replaced;

        /// <summary>Whether "guard what is added to the library" covers the library a title is in; without an answer it does.</summary>
        public Func<BaseItem, bool>? CoversLibrary { get; set; }

        /// <summary>How many decisions there have been: a state read after one knows it.</summary>
        public long Decisions => Interlocked.Read(ref _decisions);

        /// <summary>
        /// Whether a title Jellyfin has added is an old one for a user, with another file or back again. One that went before
        /// its own guards were written makes no other an old one, but only for those they were not written for.
        /// </summary>
        /// <param name="id">The title.</param>
        /// <param name="user">The user.</param>
        public bool WasThereBefore(Guid id, Guid user)
            => _moving.TryGetValue(id.ToString("N"), out var moving) && moving.Changes.Any(change => !_undecided.TryGetValue(change.Gone.Id, out var users) || users?.Contains(user) == false);

        /// <summary>The titles with this number that went within a day.</summary>
        /// <param name="key">The number (<see cref="KeyOf"/>).</param>
        public IEnumerable<string> Gone(string key) => _moving.TryGetValue(key, out var moving) ? moving.Changes.Select(change => change.Gone.Key).Distinct() : [];

        /// <summary>Stops listening for library changes.</summary>
        public void Dispose()
        {
            _libraryManager.ItemAdded -= OnItemAdded;
            _libraryManager.ItemUpdated -= OnItemUpdated;
            _libraryManager.ItemRemoved -= OnItemRemoved;
        }

        /// <summary>The key a request for this title waits under.</summary>
        /// <param name="item">A library item.</param>
        /// <returns><c>tv:{tmdb}</c> or <c>movie:{tmdb}</c>; null for anything but a series or film with a TMDB id, which 0 is not.</returns>
        public static string? KeyOf(BaseItem item)
        {
            var mediaType = item switch { Series => "tv", Movie => "movie", _ => null };
            return mediaType != null && item.ProviderIds?.TryGetValue("Tmdb", out var tmdbId) == true && int.TryParse(tmdbId, NumberStyles.None, CultureInfo.InvariantCulture, out var number) && number > 0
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
                    if (!arrival.Unreported) _settled.Add(id);
                }
            }
        }

        private static IEnumerable<string> KeysOf(ReplacedFiles.Change change) => change is { Wrong: false, By: { } by } ? change.Gone.Numbers.Append(by.Key) : change.Gone.Numbers;

        /// <summary>Says that the guards of titles that went are written for the others.</summary>
        /// <param name="changes">What happened.</param>
        /// <param name="left">The users they could not be written for.</param>
        public void GuardsMoved(IEnumerable<ReplacedFiles.Change> changes, IReadOnlySet<Guid> left)
        {
            var decision = Interlocked.Increment(ref _decisions);
            var written = changes.ToHashSet();
            foreach (var key in written.SelectMany(KeysOf).Distinct())
            {
                // Not when more has happened meanwhile: that is not written yet. In one step, as titles go and come while this runs.
                // And not anew when it was only tried again, and for nobody with success.
                _moving.UpdateExisting(key, moving => written.Contains(moving.Changes[^1]) && moving.Left?.SetEquals(left) != true ? moving with { Decision = decision, Left = left } : moving);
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
                if (_settled.Remove(item.Id)) _arriving[item.Id] = new Arrival(item) { Undecided = false, Since = clock.GetTimestamp(), Unreported = NeverReadIn(item) };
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
        // was written. One Jellyfin had not read in by then has no TMDB id yet, so it could be any of those waited for. So can one
        // that is saved and not reported yet be one that went.
        private List<BaseItem> ReadWaiting(TimeProvider clock)
        {
            var gone = _moving.ToList().Select(moving => moving.Key).Where(key => key.Contains(':', StringComparison.Ordinal));
            var awaited = SpoilerSeerrPendingPromoter.AwaitedKeys().Concat(gone).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var found = new List<BaseItem>();
            if (awaited.Count == 0) return found;
            found.AddRange(WithKeys(awaited));
            var unread = Titles();
            unread.HasTmdbId = false;
            unread.MinDateLastSaved = clock.GetUtcNow().UtcDateTime.AddDays(-1);
            unread.DtoOptions = NumbersOnly();
            found.AddRange((_libraryManager.GetItemList(unread) ?? []).Where(item => item is Series or Movie && NeverReadIn(item) && KeyOf(item) == null));
            return found;
        }

        private static DtoOptions NumbersOnly() => new(false) { EnableImages = false, Fields = [ItemFields.ProviderIds] };

        /// <summary>The titles of the library with one of these keys (<see cref="KeyOf"/>).</summary>
        public IEnumerable<BaseItem> WithKeys(IReadOnlySet<string> keys)
        {
            foreach (var ids in keys.Select(key => key[(key.IndexOf(':', StringComparison.Ordinal) + 1)..]).Distinct().Chunk(500))
            {
                var query = Titles();
                query.HasAnyProviderIds = new Dictionary<string, string[]>(StringComparer.OrdinalIgnoreCase) { ["Tmdb"] = ids };
                query.DtoOptions = NumbersOnly();
                foreach (var item in _libraryManager.GetItemList(query) ?? []) if (KeyOf(item) is { } key && keys.Contains(key)) yield return item;
            }
        }

        // Jellyfin notes the time when it has read a title in from every source without a failure.
        private static bool NeverReadIn(BaseItem item) => item.DateLastRefreshed == default;

        // Library events fire on the scan thread: constant work here.
        private void OnItemAdded(object? sender, ItemChangeEventArgs e)
        {
            if (e?.Item is not (Series or Movie)) return;
            _files.Saved(e.Item, added: true);
            Arrives(e.Item);
        }

        private void Arrives(BaseItem item)
        {
            var arrival = new Arrival(item);
            lock (_gate)
            {
                _settled.Remove(item.Id);
                arrival.Shown = _arriving.TryGetValue(item.Id, out var before) && before.Shown;
                _arriving[item.Id] = arrival;
            }
        }

        private void OnItemUpdated(object? sender, ItemChangeEventArgs e)
        {
            if (e?.Item is not (Series or Movie)) return;
            _files.Saved(e.Item, added: false);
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
            lock (_gate)
            {
                _settled.Remove(e.Item.Id);
                // While the library is read, it can still be among what that finds.
                if (!_arriving.TryGetValue(e.Item.Id, out var arrival) && !_ready) _arriving[e.Item.Id] = arrival = new Arrival(e.Item) { Undecided = false, Since = _clock().GetTimestamp() };
                if (arrival != null) arrival.Unreported = true;
                if (arrival is { Undecided: true } or { Left: not null }) _undecided[e.Item.Id] = arrival.Undecided ? null : arrival.Left;
                else _undecided.Remove(e.Item.Id);
            }

            _files.Removed(e.Item);
        }

        private static bool GuardsWhatIsAdded(PluginConfiguration? config, bool series)
            => config is { SpoilerAutoEnableOnLibraryAdd: true } && (series ? config.SpoilerAutoEnableSeries : config.SpoilerAutoEnableMovies);

        private bool Guards(Reader reader, Guid id, bool series)
        {
            if (id == Guid.Empty) return false;
            var config = JellyfinEnhanced.Instance?.Configuration;
            var adds = GuardsWhatIsAdded(config, series);
            if (!adds && !reader.Waits(series) && !reader.Misses(series)) return false;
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
                if (arrival.Key is { } key ? reader.WaitsFor(key) || (arrival.Unreported && reader.MissesFor(key)) : arrival.Unidentified && (reader.Waits(series) || reader.Misses(series))) return Show(arrival);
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
                if (isNew) _arriving[id] = new Arrival(item) { Unreported = true };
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

            /// <summary>
            /// It was seen before Jellyfin reported it, or it went and is seen again, so nobody has said yet for which titles that
            /// went it can stand.
            /// </summary>
            public bool Unreported { get; set; }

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
            private volatile Missed? _missed;
            private volatile Chosen? _chosen;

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

            public bool Unknown => _unknown;

            /// <inheritdoc/>
            public bool MayGuardAny => MayGuard(series: true) || MayGuard(series: false);

            /// <inheritdoc/>
            public string? Stamp => _unknown ? "unknown" : _titles._shown && MayGuardAny ? Interlocked.Read(ref _titles._releases).ToString(CultureInfo.InvariantCulture) : null;

            /// <inheritdoc/>
            public bool MayGuard(bool series) => _unknown || Waits(series) || Misses(series) || (_titles._moving.Count > 0 && (series ? _state.Series.Count : _state.Movies.Count) > 0) || GuardsWhatIsAdded(JellyfinEnhanced.Instance?.Configuration, series);

            /// <inheritdoc/>
            public bool Guards(Guid id, bool series) => (_unknown && id != Guid.Empty) || Guards(id.ToString("N")) || _titles.Guards(this, id, series)
                // Again, as it can have been reported in between: then it is only an old title for the second and was none yet for the first.
                || Guards(id.ToString("N"));

            /// <inheritdoc/>
            public bool Guards(string key)
            {
                if (!_titles._moving.TryGetValue(key, out _)) return false;
                var version = _titles._moving.Version; // after that, so what was found is in it
                if (_chosen is not { } chosen || chosen.Version != version) _chosen = chosen = new Chosen(version, new(StringComparer.OrdinalIgnoreCase));
                lock (chosen.At)
                {
                    if (!chosen.At.ContainsKey(key)) Choose(key, chosen.At);
                    return chosen.At[key].Count > 0;
                }
            }

            // Finds out when the user chose the guards a title has got, as long as this state does not say yet what they guard now.
            // One that went can have got its own only since, too, and so on, also in a circle when titles go and come back. So first
            // comes who has them from whom, and then they are handed on until nothing is new: that is the answer for all of them.
            private void Choose(string asked, Dictionary<string, HashSet<string?>> at)
            {
                var ways = new List<(string To, ReplacedFiles.Change Change)>();
                var open = new Queue<string>([asked]);
                while (open.TryDequeue(out var key))
                {
                    if (!at.TryAdd(key, []) || !_titles._moving.TryGetValue(key, out var moving) || !(moving.Decision > ReadAt || moving.Left?.Contains(UserId) == true)) continue;
                    foreach (var change in moving.Changes)
                    {
                        ways.Add((key, change));
                        if (!_state.Movies.ContainsKey(change.Gone.Key) && !_state.Series.ContainsKey(change.Gone.Key)) open.Enqueue(change.Gone.Key);
                    }
                }

                ways.Reverse();
                bool more;
                do
                {
                    more = false;
                    foreach (var (to, change) in ways)
                    {
                        IEnumerable<string?> chosen = _state.Movies.TryGetValue(change.Gone.Key, out var film) ? [film?.EnabledAt]
                            : _state.Series.TryGetValue(change.Gone.Key, out var series) ? [series?.EnabledAt] : at[change.Gone.Key];
                        foreach (var time in chosen.Where(change.Covers).ToList()) more |= at[to].Add(time);
                    }
                }
                while (more);
            }

            internal bool Waits(bool series) => series ? _waitsForSeries : _waitsForFilms;

            internal bool WaitsFor(string key) => _state.PendingTmdb.ContainsKey(key);

            /// <summary>Whether the user guards a title with this number that went and is not back.</summary>
            internal bool MissesFor(string number) => _titles._moving.TryGetValue(number, out var moving)
                && moving.Changes.Any(change => _titles._files.Misses(change.Gone.Key) && (_state.Movies.ContainsKey(change.Gone.Key) || _state.Series.ContainsKey(change.Gone.Key) || Guards(change.Gone.Key)));

            /// <summary>Whether the user guards a title that went, and a new one can be that one until Jellyfin knows its number.</summary>
            internal bool Misses(bool series)
            {
                var version = _titles._files.Version;
                if (_missed is not { } missed || missed.Version != version)
                {
                    _missed = missed = new Missed(version, Any(_state.Series.Keys), Any(_state.Movies.Keys));
                }

                return series ? missed.Series : missed.Films;

                bool Any(IEnumerable<string> guarded) => guarded.Any(_titles._files.Misses) || _titles._wentAgain.ToList().Any(gone => _titles._files.Misses(gone.Key) && Guards(gone.Key));
            }

            private sealed record Missed(long Version, bool Series, bool Films);

            private sealed record Chosen(long Version, Dictionary<string, HashSet<string?>> At);
        }
    }
}
