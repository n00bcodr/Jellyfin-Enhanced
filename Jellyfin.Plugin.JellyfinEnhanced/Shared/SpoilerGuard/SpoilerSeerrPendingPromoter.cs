using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Microsoft.Extensions.Hosting;
using Newtonsoft.Json;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    // Promotes pending Spoiler Guard entries (UserSpoilerBlur.PendingTmdb) into
    // real Series/Movies entries when matching library items land via Seerr or
    // any other source. Hooks ILibraryManager.ItemAdded + ItemUpdated.
    //
    // Load discipline: library events fire in rapid bursts while a season is
    // importing (each episode add refreshes the parent Series, so one download
    // batch can raise dozens of Series ItemUpdated events in under a minute).
    // Everything here is therefore designed to stay OFF the scanner's hot path
    // and OFF the library database during those bursts:
    //
    //   1. _pendingUsersByKey maps "tv:{tmdb}"/"movie:{tmdb}" -> the set of
    //      users who actually have that key pending. A sweep only ever touches
    //      those users (usually exactly one) — never the whole user table.
    //   2. Sweeps are coalesced per key: one in-flight sweep at a time, the
    //      items that arrive meanwhile wait for it (each once, however many
    //      events it raises), and a short settle delay so an import burst
    //      collapses into a single sweep instead of one library read + file
    //      RMW per event.
    //   3. Keys are UNREGISTERED once no user holds them anymore (promotion,
    //      user delete, or pending-DELETE endpoint), so a promoted show stops
    //      costing anything on subsequent library events. The gate is a pure
    //      performance optimization — per-user spoilerblur.json files remain
    //      the source of truth, and sweeps re-verify against them.
    //
    // Per-user library access is checked via GetItemById(id, user) — a user
    // who can't see the new item won't get the Spoiler Guard entry promoted
    // for them (they stay registered and are retried on later events), which
    // would otherwise be a UX bug (entry shows up in their management UI for
    // a title they can't access).
    //
    // A user whose guarded title leaves the library waits for it in the same way, and every title its guard counts for
    // (ReplacedFiles) gets one as soon as that is known.
    public sealed class SpoilerSeerrPendingPromoter : IHostedService
    {
        // Populated on StartAsync from the per-user spoilerblur.json files and
        // kept in sync by ChangeGuards, the document endpoint and the sweeps below.
        // A key is here only while its set has a user. The sets are read and changed
        // under _pendingUsersGate, for nothing but that; whether a key is here at all
        // is asked without it, on every library event.
        private static readonly ConcurrentDictionary<string, HashSet<Guid>> _pendingUsersByKey
            = new(StringComparer.OrdinalIgnoreCase);

        private static readonly Lock _pendingUsersGate = new();

        // The reading of the files at the start, which Jellyfin does not wait for. Who asks whether a title is awaited does,
        // so that one that arrives right after a start is guarded like any other.
        private static volatile Task _read = Task.CompletedTask;

        // Who stopped waiting for a title while the files were read: what the reading saw of them is out of date. Null while
        // nothing is read. Under _pendingUsersGate.
        private static HashSet<(string Key, Guid User)>? _withdrawn;

        private static ConcurrentDictionary<string, HashSet<Guid>> PendingUsers()
        {
            if (!_read.IsCompleted) _read.Wait();
            return _pendingUsersByKey;
        }

        // Per-key sweep coalescing: a key is here while its background sweep is
        // active, with the items (id and name) that arrived and still wait for
        // it. One TMDB id can be several items, a copy per library, and a user
        // may see only one of them, so every item gets its turn. Guarded by a
        // lock on itself; the keys are pending keys, so those are bounded too.
        private readonly Dictionary<string, Dictionary<Guid, string>> _arrivals = new(StringComparer.OrdinalIgnoreCase);

        /// <summary>How many items may wait for one key's sweep; one over it is retried at its next library event.</summary>
        internal const int MaxWaitingItems = 100;

        // How long a scheduled sweep waits before running. Two purposes:
        // lets the burst of ItemAdded/ItemUpdated events a season import
        // fires coalesce into one sweep, and keeps our library reads away
        // from the exact moment the scanner is writing the item that raised
        // the event. Promotion is not latency-sensitive — the entry only
        // needs to flip before the user next browses the title.
        private const int SweepSettleDelayMs = 2000;

        /// <summary>The settle delay before a scheduled sweep runs (tests shorten it).</summary>
        internal TimeSpan SweepSettleDelay { get; set; } = TimeSpan.FromMilliseconds(SweepSettleDelayMs);

        /// <summary>How long until what could not be read at the start, or written later, is tried again (tests shorten it).</summary>
        internal TimeSpan ReadAgainAfter { get; set; } = TimeSpan.FromSeconds(5);

        // Sweeps this instance scheduled and that have not finished yet. StopAsync
        // cancels the waiting ones and awaits the rest, so no sweep reads or writes
        // user files after the service has stopped. The reading at the start is among them, until every file is read.
        private readonly ConcurrentDictionary<Task, byte> _activeSweeps = new();
        private readonly CancellationTokenSource _stopping = new();

        // Files another program held when the server started, by user. Tried again in the background until they are read.
        private readonly ConcurrentDictionary<Guid, string> _unread = new();

        // The folder with the users' folders could not be listed: neither is known who has a file. Tried again as well.
        private volatile bool _unlisted;

        // Gives the guards of titles that left the library to those they count for now.
        private readonly ReplacedFilesWriter<Guid> _replaced;

        // The titles that got the guard of one that went, with the time it was stored with: only such an entry is taken back, and
        // one that is not there any more was switched off. An entry the user had already is noted as it was.
        private readonly BoundedMap<(Guid User, string Title), Given> _given = new(ReplacedFiles.Most, ReplacedFiles.KeepFor);

        private sealed record Given(DateTimeOffset At, string EnabledAt, (string Name, string EnabledAt)? Own);

        /// <summary>Notes that a user waits for a title. Doing it again is harmless.</summary>
        /// <param name="pendingKey">The title, as <c>tv:{tmdb}</c> or <c>movie:{tmdb}</c>.</param>
        /// <param name="userId">The user.</param>
        public static void RegisterPending(string pendingKey, Guid userId)
        {
            if (string.IsNullOrEmpty(pendingKey) || userId == Guid.Empty) return;
            lock (_pendingUsersGate)
            {
                _withdrawn?.Remove((pendingKey, userId));
                _pendingUsersByKey.GetOrAdd(pendingKey, static _ => []).Add(userId);
            }
        }

        /// <summary>Notes that a user no longer waits for a title.</summary>
        /// <param name="pendingKey">The title, as <c>tv:{tmdb}</c> or <c>movie:{tmdb}</c>.</param>
        /// <param name="userId">The user.</param>
        public static void UnregisterPending(string pendingKey, Guid userId)
        {
            if (string.IsNullOrEmpty(pendingKey) || userId == Guid.Empty) return;
            lock (_pendingUsersGate)
            {
                _withdrawn?.Add((pendingKey, userId));
                if (_pendingUsersByKey.TryGetValue(pendingKey, out var users) && users.Remove(userId) && users.Count == 0) _pendingUsersByKey.TryRemove(pendingKey, out _);
            }
        }

        /// <summary>Whether any user waits for a title.</summary>
        /// <param name="pendingKey">The title, as <c>tv:{tmdb}</c> or <c>movie:{tmdb}</c>.</param>
        /// <returns>True when one does.</returns>
        internal static bool IsAwaited(string pendingKey) => PendingUsers().ContainsKey(pendingKey);

        /// <summary>Every title a user waits for.</summary>
        /// <returns>The titles, as <c>tv:{tmdb}</c> or <c>movie:{tmdb}</c>.</returns>
        internal static IReadOnlySet<string> AwaitedKeys() => PendingUsers().Keys.ToHashSet(StringComparer.OrdinalIgnoreCase);

        private static Guid[] UsersWaitingFor(string pendingKey)
        {
            lock (_pendingUsersGate) return _pendingUsersByKey.TryGetValue(pendingKey, out var users) ? [.. users] : [];
        }

        /// <summary>
        /// Changes a user's guards, and with them whether the user waits for a title. Both happen under the file's lock:
        /// otherwise a request that takes the title off the list could undo the registration of one that has just put it
        /// back, and nobody would look for that user until a restart.
        /// </summary>
        /// <param name="configManager">The user files.</param>
        /// <param name="userId">The user.</param>
        /// <param name="pendingKey">The title the change is about.</param>
        /// <param name="change">Changes the state and returns more than 0 to save it.</param>
        /// <returns>What <paramref name="change"/> returned.</returns>
        internal static int ChangeGuards(UserConfigurationManager configManager, Guid userId, string pendingKey, Func<UserSpoilerBlur, int> change)
            => ChangeGuards(configManager, userId, [pendingKey], change);

        private static int ChangeGuards(UserConfigurationManager configManager, Guid userId, HashSet<string> pendingKeys, Func<UserSpoilerBlur, int> change)
        {
            var userKey = userId.ToString("N");
            const string FileName = Features.SpoilerGuard.Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            lock (configManager.GetUserFileLock(userKey, FileName))
            {
                HashSet<string> waits = [];
                var changed = configManager.RmwUserConfiguration<UserSpoilerBlur>(userKey, FileName, state =>
                {
                    var result = change(state);
                    waits = [.. pendingKeys.Where(state.PendingTmdb.ContainsKey)];
                    return result;
                });
                foreach (var pendingKey in waits) RegisterPending(pendingKey, userId);
                foreach (var pendingKey in pendingKeys.Except(waits)) UnregisterPending(pendingKey, userId);
                return changed;
            }
        }

        private readonly ILibraryManager _libraryManager;
        private readonly IUserManager _userManager;
        private readonly UserConfigurationManager _configManager;
        private readonly IApplicationPaths _appPaths;
        private readonly SpoilerUserResolver _spoilerResolver;
        private readonly Logger _logger;

        public SpoilerSeerrPendingPromoter(
            ILibraryManager libraryManager,
            IUserManager userManager,
            UserConfigurationManager configManager,
            IApplicationPaths appPaths,
            Logger logger,
            SpoilerUserResolver spoilerResolver)
        {
            _libraryManager = libraryManager;
            _userManager = userManager;
            _configManager = configManager;
            _appPaths = appPaths;
            _spoilerResolver = spoilerResolver;
            _logger = logger;
            _replaced = new ReplacedFilesWriter<Guid>(
                userManager.GetUsersIds,
                MoveGuards,
                ex => logger.Warning($"[SpoilerGuard] SpoilerSeerrPromoter: could not list the users to move the guards of replaced or deleted titles; trying again: {ex.Message}"),
                () => ReadAgainAfter,
                RunInBackground);
        }

        public Task StartAsync(CancellationToken cancellationToken)
        {
            // Repopulate the in-memory gate from disk so a restart doesn't
            // silently break promotion for users with already-pending entries.
            var read = new Task(() =>
            {
                try
                {
                    ScanExistingPendingKeys();
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[SpoilerGuard] SpoilerSeerrPromoter: startup scan failed (gate may miss already-pending entries until next write): {ex.Message}");
                }
                finally
                {
                    lock (_pendingUsersGate) _withdrawn = null;
                }
            }, TaskCreationOptions.LongRunning); // at once, on a thread of its own: Jellyfin's start needs the shared ones
            lock (_pendingUsersGate) _withdrawn = [];
            _read = read;
            read.Start(TaskScheduler.Default);
            _libraryManager.ItemAdded += OnItemAdded;
            // ItemAdded fires before Jellyfin's TMDB provider has fetched
            // metadata — ProviderIds.Tmdb is typically empty at that moment.
            // ItemUpdated fires after metadata refresh, at which point
            // ProviderIds.Tmdb is populated, so we re-run the same logic.
            // The sweep is idempotent (gate + ContainsKey checks) so the
            // double-fire on items that arrive with metadata already in
            // place is harmless.
            _libraryManager.ItemUpdated += OnItemAdded;
            _spoilerResolver.Arriving.Met += OnMet;
            _spoilerResolver.Arriving.Replaced += _replaced.Add;
            // Which titles are there before anything new arrives, and which of them somebody still waits for because the
            // server stopped before their guard was written.
            RunInBackground(async () =>
            {
                await read.ConfigureAwait(false);
                if (JellyfinEnhanced.Instance?.Configuration is { SpoilerBlurEnabled: true } cfg && (cfg.SpoilerAutoEnableOnLibraryAdd || !_pendingUsersByKey.IsEmpty)) _spoilerResolver.Arriving.Read();
                await ReadTheRestAsync().ConfigureAwait(false);
            });

            return Task.CompletedTask;
        }

        public async Task StopAsync(CancellationToken cancellationToken)
        {
            _libraryManager.ItemAdded -= OnItemAdded;
            _libraryManager.ItemUpdated -= OnItemAdded;
            _spoilerResolver.Arriving.Met -= OnMet;
            _spoilerResolver.Arriving.Replaced -= _replaced.Add;
            _stopping.Cancel();
            RunInBackground(_replaced.StopAsync);
            try
            {
                await WaitForSweepsAsync(cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                // The host gave up waiting; the sweep finishes its current user on its own.
            }
        }

        /// <summary>Completes once no sweep scheduled by this instance is waiting or running.</summary>
        internal async Task WaitForSweepsAsync(CancellationToken cancellationToken = default)
        {
            // A finishing sweep can schedule a follow-up, so wait until none is left.
            while (!_activeSweeps.IsEmpty)
            {
                await Task.WhenAll(_activeSweeps.Keys).WaitAsync(cancellationToken).ConfigureAwait(false);
            }
        }

        // Best-effort startup scan: a damaged or missing file is skipped. Its
        // owner waits for nothing until the next change of their list.
        private int ScanExistingPendingKeys()
        {
            var baseDir = Path.Combine(
                _appPaths.PluginsPath, "configurations", "Jellyfin.Plugin.JellyfinEnhanced");
            string[] folders;
            _unlisted = true;
            try
            {
                folders = Directory.GetDirectories(baseDir);
            }
            catch (DirectoryNotFoundException)
            {
                folders = [];
            }

            int users = 0, keys = 0;
            foreach (var userDir in folders)
            {
                // Per-user dirs are named with the N-format user GUID; skip
                // anything else (stale dirs, unrelated folders).
                var dirName = Path.GetFileName(userDir);
                if (!Guid.TryParseExact(dirName, "N", out var userId)) continue;

                var path = Path.Combine(userDir, Features.SpoilerGuard.Services.SpoilerBlurImageFilter.SpoilerBlurFileName);
                try
                {
                    if (!UserConfigurationManager.IsThere(path)) continue;
                    users++;
                    keys += RegisterFrom(path, userId);
                }
                catch (Exception ex)
                {
                    if (ex is IOException or UnauthorizedAccessException) _unread[userId] = path;
                    _logger.Warning($"[SpoilerGuard] SpoilerSeerrPromoter: skipping unreadable {path}: {ex.GetType().Name}");
                }
            }
            _unlisted = false;
            if (keys > 0)
            {
                _logger.Info($"[SpoilerGuard] SpoilerSeerrPromoter: gate primed with {keys} pending key(s) across {users} user file(s)");
            }

            return keys;
        }

        private static int RegisterFrom(string path, Guid userId)
        {
            // As UserConfigurationManager reads it: a null in another field is an older version's "not set".
            var state = JsonConvert.DeserializeObject<UserSpoilerBlur>(UserConfigurationManager.ReadText(path), new JsonSerializerSettings { NullValueHandling = NullValueHandling.Ignore });
            var keys = state?.PendingTmdb?.Keys.Where(key => !string.IsNullOrEmpty(key)).ToList() ?? [];
            foreach (var key in keys)
            {
                // Requests are answered while the server starts, and one may have taken the title off the list since the file was read.
                lock (_pendingUsersGate) if (_withdrawn?.Contains((key, userId)) != true) RegisterPending(key, userId);
            }

            return keys.Count;
        }

        // Not at the library's events: a folder on a drive that is away can take long to answer, and a scan would wait for it.
        private async Task ReadTheRestAsync()
        {
            var looked = true;
            try
            {
                while (_unlisted || !_unread.IsEmpty || !looked)
                {
                    await Task.Delay(ReadAgainAfter, _stopping.Token).ConfigureAwait(false);
                    // A title may have come before it was known that somebody waits for it.
                    if (ReadTheUnread()) looked = false;
                    if (!looked) looked = _spoilerResolver.Arriving.ReadWaitedFor();
                }
            }
            catch (OperationCanceledException) when (_stopping.IsCancellationRequested)
            {
                // The next start reads them.
            }
        }

        // Whether somebody who was not known before waits for a title.
        private bool ReadTheUnread()
        {
            var keys = 0;
            if (_unlisted)
            {
                try
                {
                    keys = ScanExistingPendingKeys();
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                {
                    return false;
                }
            }

            foreach (var (userId, path) in _unread)
            {
                try
                {
                    keys += RegisterFrom(path, userId);
                    _unread.TryRemove(userId, out _);
                }
                catch (Exception ex)
                {
                    // Still held, or in a folder that does not open: tried again. One that is gone has nothing to say, and a
                    // damaged one is skipped, as at the start: nobody else waits for it.
                    if (ex is FileNotFoundException or DirectoryNotFoundException or not (IOException or UnauthorizedAccessException)) _unread.TryRemove(userId, out _);
                }
            }

            return keys > 0;
        }

        private void OnItemAdded(object? sender, ItemChangeEventArgs e) => Consider(e?.Item);

        private void OnMet(BaseItem item, bool isNew) => Consider(item);

        private void Consider(BaseItem? item)
        {
            try
            {
                var cfg = JellyfinEnhanced.Instance?.Configuration;
                if (cfg?.SpoilerBlurEnabled != true) return;

                if (item == null || ArrivingTitles.KeyOf(item) is not { } pendingKey) return;

                // Fast-path gate: if NO user has this key pending, we're done —
                // this is the path every library event for non-pending items
                // takes, so it must stay allocation- and I/O-free.
                if (!IsAwaited(pendingKey)) return;

                ScheduleSweep(pendingKey, item.Id, item.Name ?? string.Empty, item is Series);
            }
            catch (Exception ex)
            {
                _logger.Warning($"[SpoilerGuard] SpoilerSeerrPromoter: handler failed before scheduling: {ex.Message}");
            }
        }

        private List<Guid> MoveGuards(IReadOnlyDictionary<Guid, List<ReplacedFiles.Change>> due)
        {
            // Now, when a scan has only begun to remove titles: a request would have to look for one in the place of each.
            _spoilerResolver.Arriving.Read();
            var everything = due.Values.Distinct().SelectMany(changes => changes).ToList();
            // The titles with the number of one that went, read once and only for a pass that needs them.
            var copies = new Lazy<ILookup<string?, Guid>>(() => _spoilerResolver.Arriving.WithKeys(NumbersOf(everything)).ToLookup(ArrivingTitles.KeyOf, item => item.Id));
            var failed = new HashSet<Guid>();
            var again = new List<Guid>();
            foreach (var (userId, changes) in due)
            {
                try
                {
                    // The saved list, paused or not: a paused account keeps its guards, and a replaced file must not lose them.
                    var state = _spoilerResolver.StoredState(userId);
                    // Of a file that cannot be read it is not known what it guards.
                    if (state.Arriving is not ArrivingTitles.Reader { Unknown: true } && !changes.Exists(change => EntryOf(state, change.Gone.Key) != null || (change is { Wrong: true, By: { } wrong } && EntryOf(state, wrong.Key) != null))) continue;
                    if (_userManager.GetUserById(userId) is not { } user) continue;
                    var given = new Dictionary<string, Given?>();
                    ChangeGuards(_configManager, userId, NumbersOf(changes), stored => changes.Count(change => MoveGuard(stored, user, change, copies, given)));
                    // Only what is saved counts.
                    foreach (var (key, one) in given)
                    {
                        if (one != null) _given[(userId, key)] = one;
                        else _given.Remove((userId, key));
                    }
                }
                catch (Exception ex)
                {
                    failed.Add(userId);
                    _logger.Warning($"[SpoilerGuard] SpoilerSeerrPromoter: could not move the guards of replaced or deleted titles for user {userId}, who keeps them until it works: {ex.Message}");
                    // A damaged file reads no better the next time.
                    if (!UserConfigurationManager.IsDamage(ex)) again.Add(userId);
                }
            }

            _spoilerResolver.Arriving.GuardsMoved(everything, failed);
            return again;
        }

        private static HashSet<string> NumbersOf(IEnumerable<ReplacedFiles.Change> changes) => changes.SelectMany(change => change.Gone.Numbers).ToHashSet();

        private static (string Name, string EnabledAt)? EntryOf(UserSpoilerBlur state, string key)
            => state.Movies.TryGetValue(key, out var film) ? (film?.MovieName ?? string.Empty, film?.EnabledAt ?? string.Empty)
                : state.Series.TryGetValue(key, out var series) ? (series?.SeriesName ?? string.Empty, series?.EnabledAt ?? string.Empty) : null;

        // Whether the state has changed. The entry of the title that is gone stays: the same file may come back. A user who
        // switches the guard off takes that entry with it, and so nothing here switches it on again.
        private bool MoveGuard(UserSpoilerBlur state, User user, ReplacedFiles.Change change, Lazy<ILookup<string?, Guid>> copies, Dictionary<string, Given?> given)
        {
            Given? GivenTo(string key) => given.TryGetValue(key, out var now) ? now : _given.TryGetValue((user.Id, key), out var before) ? before : null;

            var gone = change.Gone;
            var changed = false;
            if (change is { Wrong: true, By: { } wrong })
            {
                foreach (var key in VersionsOf(wrong, user))
                {
                    // Not one the user has switched off, or made their own since.
                    if (GivenTo(key) is not { } got || EntryOf(state, key)?.EnabledAt != got.EnabledAt) continue;
                    if (got.Own is { } own) MovieGuardEntries.Join(state, [key], own.Name, own.EnabledAt);
                    else if (!state.Movies.Remove(key)) state.Series.Remove(key);
                    given[key] = null;
                    changed = true;
                }
            }

            if (EntryOf(state, gone.Key) is not { } guard) return changed;
            if (change.By is not { } by || change.Wrong)
            {
                // It waits under its number, unless the user sees another copy or version: that one is as they left it. Many that
                // wait leave the rest of that list to what the user asks for.
                foreach (var number in gone.Numbers)
                {
                    if (state.PendingTmdb.Count >= SpoilerPendingService.MaxPendingTmdbPerUser / 2) break;
                    if (copies.Value[number].Any(copy => copy != gone.Id && _libraryManager.GetItemById<BaseItem>(copy, user) != null)) continue;
                    var parts = number.Split(':', 2);
                    changed |= state.PendingTmdb.TryAdd(number, new SpoilerBlurPendingEntry { MediaType = parts[0], TmdbId = parts[1], DisplayName = guard.Name, RequestedAt = guard.EnabledAt });
                }

                return changed;
            }

            // Also for a user who cannot see the new one, as before Jellyfin has read its age rating: nobody tells of it again when
            // they can. Until then it is not in what they are sent (SpoilerTitleVisibility.WithoutHiddenTitles). And for one that has
            // gone again: it goes on to the next.
            if (!change.Covers(guard.EnabledAt)) return false;
            var versions = VersionsOf(by, user);
            // It had the guard, and the user has switched it off there.
            if (versions.Any(key => EntryOf(state, key) == null && GivenTo(key) is { } got && !ReplacedFiles.IsLater(guard.EnabledAt, got.At))) return false;
            var had = versions.Append(gone.Key).Distinct().ToDictionary(key => key, key => EntryOf(state, key));
            // One guard under several titles, with the oldest time: who switches it off switches off all of it.
            guard = had.Values.OfType<(string Name, string EnabledAt)>().Where(entry => entry.EnabledAt.Length > 0).DefaultIfEmpty(guard).MinBy(entry => entry.EnabledAt, StringComparer.Ordinal);
            if (state.Series.ContainsKey(gone.Key)) state.Series.TryAdd(by.Key, new SpoilerBlurSeriesEntry { SeriesId = by.Key });
            else MovieGuardEntries.Add(state, [.. versions.Select(Guid.Parse)], guard.Name, guard.EnabledAt);
            MovieGuardEntries.Join(state, had.Keys, guard.Name, guard.EnabledAt);
            foreach (var key in versions) given[key] = new Given(DateTimeOffset.UtcNow, guard.EnabledAt, had[key] is { } entry && GivenTo(key) is { } got && got.EnabledAt == entry.EnabledAt ? got.Own : had[key]);
            // Who cannot see it goes on waiting, for this one or another.
            if (_libraryManager.GetItemById<BaseItem>(by.Id, user) != null) foreach (var number in gone.Numbers) state.PendingTmdb.Remove(number);
            return true;
        }

        private List<string> VersionsOf(ReplacedFiles.Title title, User user)
            => _spoilerResolver.VisibleMovieVersions(title.Id, user).Append(title.Id).Distinct().Select(version => version.ToString("N")).ToList();

        // Coalesced background sweep scheduler. At most one sweep per key runs
        // at a time; items that arrive while one is running (or settling) are
        // swept by it before it ends. This is what keeps a rapid-fire episode
        // import (Series ItemUpdated storms) from turning into dozens of
        // concurrent library reads + file RMWs racing the scanner.
        private void ScheduleSweep(string pendingKey, Guid itemId, string itemName, bool isSeries)
        {
            var stopping = _stopping.Token;
            if (stopping.IsCancellationRequested) return;
            lock (_arrivals)
            {
                if (_arrivals.TryGetValue(pendingKey, out var waiting))
                {
                    if (waiting.Count < MaxWaitingItems || waiting.ContainsKey(itemId)) waiting[itemId] = itemName;
                    else _logger.Warning($"[SpoilerGuard] SpoilerSeerrPromoter: {MaxWaitingItems} items already wait for {pendingKey}; {itemId} is left for its next library event.");
                    return;
                }

                _arrivals[pendingKey] = new Dictionary<Guid, string> { [itemId] = itemName };
            }

            RunInBackground(async () =>
            {
                try
                {
                    await Task.Delay(SweepSettleDelay, stopping).ConfigureAwait(false);
                    while (TakeArrivals(pendingKey) is { } items)
                    {
                        foreach (var (id, name) in items)
                        {
                            stopping.ThrowIfCancellationRequested();
                            SweepPendingUsers(pendingKey, id, name, isSeries);
                        }
                    }
                }
                catch (OperationCanceledException) when (stopping.IsCancellationRequested)
                {
                    // Stopped; the pending keys stay on disk for the next start, and nothing is scheduled any more.
                }
                catch (Exception ex)
                {
                    lock (_arrivals) _arrivals.Remove(pendingKey);
                    _logger.Warning($"[SpoilerGuard] SpoilerSeerrPromoter: sweep for {pendingKey} failed: {ex.Message}");
                }
            });
        }

        // Work that reports its end only once it is off the list: who waits for it goes on in the thread that ended it, and
        // would go round for ever over a finished one that this thread has yet to take off.
        private void RunInBackground(Func<Task> work)
        {
            var ended = new TaskCompletionSource();
            _activeSweeps.TryAdd(ended.Task, 0);
            _ = Task.Run(async () =>
            {
                try
                {
                    await work().ConfigureAwait(false);
                }
                finally
                {
                    _activeSweeps.TryRemove(ended.Task, out _);
                    ended.SetResult();
                }
            }, CancellationToken.None);
        }

        // The items waiting for a key's sweep, or null when none is left, which ends the sweep: the next item starts another.
        private Dictionary<Guid, string>? TakeArrivals(string pendingKey)
        {
            lock (_arrivals)
            {
                var waiting = _arrivals[pendingKey];
                if (waiting.Count == 0)
                {
                    _arrivals.Remove(pendingKey);
                    return null;
                }

                _arrivals[pendingKey] = new Dictionary<Guid, string>();
                return waiting;
            }
        }

        private void SweepPendingUsers(string pendingKey, Guid itemId, string itemName, bool isSeries)
        {
            foreach (var userId in UsersWaitingFor(pendingKey))
            {
                try
                {
                    PromoteForUser(userId, itemId, pendingKey, itemName, isSeries);
                }
                catch (Exception ex)
                {
                    // Keep the user registered so a later event retries them.
                    _logger.Warning($"[SpoilerGuard] SpoilerSeerrPromoter: per-user promotion failed for user {userId} on {pendingKey}: {ex.Message}");
                }
            }
        }

        // A user who cannot see the item yet keeps waiting and is retried on later events; one whose file no longer
        // has the key (promoted while it was recorded, or removed by the user) stops waiting in ChangeGuards.
        private void PromoteForUser(Guid userId, Guid itemId, string pendingKey, string itemName, bool isSeries)
        {
            var jUser = _userManager.GetUserById(userId);
            if (jUser == null)
            {
                UnregisterPending(pendingKey, userId);
                return;
            }

            // Library-access gate: if the user can't see the item (filtered
            // by library access), don't promote — they'd never see a card
            // for it but would see a stranded entry in management UI.
            BaseItem? visibleItem;
            try
            {
                visibleItem = _libraryManager.GetItemById<BaseItem>(itemId, jUser);
            }
            catch (Exception ex)
            {
                _logger.Warning($"[SpoilerGuard] SpoilerSeerrPromoter: GetItemById({itemId},{userId}) threw {ex.GetType().Name}: {ex.Message}");
                return;
            }
            // A refresh since the event may have made it another title: the request keeps waiting for the real one.
            if (visibleItem == null || ArrivingTitles.KeyOf(visibleItem) != pendingKey) return;

            var itemKey = itemId.ToString("N");
            var versions = isSeries ? [] : _spoilerResolver.VisibleMovieVersions(itemId, jUser);

            try
            {
                var stillHadPending = new[] { false };
                ChangeGuards(
                    _configManager, userId, pendingKey, state =>
                    {
                        if (!state.PendingTmdb.Remove(pendingKey)) return 0;
                        stillHadPending[0] = true;
                        if (isSeries)
                        {
                            if (state.Series.ContainsKey(itemKey)) return 1;
                            state.Series[itemKey] = new SpoilerBlurSeriesEntry
                            {
                                SeriesId = itemKey,
                                SeriesName = itemName,
                                EnabledAt = DateTime.UtcNow.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                            };
                        }
                        else
                        {
                            MovieGuardEntries.Add(state, versions, itemName);
                        }
                        return 1;
                    });
                if (stillHadPending[0])
                {
                    _logger.Info($"[SpoilerGuard] SpoilerSeerrPromoter: promoted {pendingKey} -> {(isSeries ? "series" : "movie")} {itemKey} for user {userId}");
                }
            }
            catch (InvalidDataException ex)
            {
                _logger.Warning($"[SpoilerGuard] SpoilerSeerrPromoter: skipping {userId}/{pendingKey} due to corrupt spoilerblur.json: {ex.Message}");
                // Strict read will keep failing until the file is repaired;
                // keep the user registered so repair + a later event recovers.
            }
        }
    }
}
