using System;
using System.Collections.Concurrent;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Hosting;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// Idle mode: with the Server-Side Tag Cache on but nothing able to read it (every poster
    /// tag type off for the administrator and for every user, native poster tags and the audio
    /// language sync off), the cache is not loaded, built, maintained or kept in memory. It is
    /// separate from the admin switch: the tag-cache route still answers (404 still means only
    /// "switch off"), and the cache comes back live — snapshot load plus the same catch-up as
    /// turning the switch on — the moment anything could read it.
    /// </summary>
    public partial class TagCacheService
    {
        /// <summary>How long the cache stays live after the last thing that could read it went away.</summary>
        internal TimeSpan IdleGrace { get; } = TimeSpan.FromMinutes(10);

        /// <summary>
        /// How long a tag-cache request waits for the cache to come back from idle before it is
        /// answered with what is there (empty while a full build still runs: the browser then uses
        /// the batch route, as it does while a fresh install builds its first cache).
        /// </summary>
        internal TimeSpan WakeReadWait { get; } = TimeSpan.FromSeconds(45);

        /// <summary>How long a look at everybody's settings may take before it goes on without those who are missing.</summary>
        internal TimeSpan SettingsWait { get; } = TimeSpan.FromSeconds(10);

        /// <summary>The time <see cref="IdleGrace"/>, <see cref="WakeReadWait"/>, <see cref="SettingsWait"/> and the retries of failed builds are measured in (tests move their own).</summary>
        internal TimeProvider IdleClock { get; set; } = TimeProvider.System;

        // Milliseconds of IdleClock that a step of the machine's clock doesn't move.
        private long IdleNowMs => (long)IdleClock.GetElapsedTime(0).TotalMilliseconds;

        /// <summary>
        /// The number of series and seasons whose rebuilds cost the delta reconcile about one full build
        /// of the whole cache (see <see cref="WakeBuildsInFull"/>). Each runs its own episode query, and a
        /// season also a sibling query for its episodes. Jellyfin answers both by filtering every episode's
        /// ancestor rows, so their cost grows with the library, as the full build's does. On a 50,445-entry
        /// library they took about 98 ms each and the full build 14 s, so the two meet near 145.
        /// </summary>
        internal const int WakeFullBuildContainers = 128;

        /// <summary>
        /// Movies, episodes and collections to rebuild cost the delta about one full build once they are one
        /// in this many cached entries: about 0.85 ms each on that library (read again by id, then their
        /// streams), on one thread, against 0.28 ms per entry for the full build.
        /// </summary>
        internal const int WakeFullBuildItemShare = 3;

        private const string UserSettingsFile = "settings.json";

        // Guards _idle together with _wakeEpoch and _wakeTask: a wake and an idle transition
        // decide under it, so a request that saw the cache live can't have it released
        // underneath it by an idle transition that decided before the request arrived.
        private readonly object _idleLock = new();
        private volatile bool _idle;

        // Bumped by every wake request and every authorised read: an idle transition only
        // runs when nothing asked for the cache between its timer firing and its turn.
        private long _wakeEpoch;

        // When the cache was last asked for (IdleNowMs, under _idleLock). A grace
        // timer that fires just after a read bumped the epoch, before that read pushed the timer
        // out, sees the read's epoch; this tells the idle transition that the read was just now.
        private long _lastAskedMs;

        // Completes when the cache is published and caught up again after the last wake (the
        // catch-up or manual rebuild that ended idle; the upstream lookups that follow a catch-up
        // are not waited for); already complete when no wake is in progress.
        private Task _wakeTask = Task.CompletedTask;

        // When reads stop waiting for the current wake (IdleNowMs, so a clock step
        // neither stretches nor ends the wait): one bound per wake, set with it, so the pages of a
        // paged full load don't each wait WakeReadWait again.
        private long _wakeReadDeadlineMs;

        // Until StartupService tracks demand, demand is assumed (tests, and the first moments of
        // startup, keep today's always-live behaviour).
        private volatile bool _demandTracked;
        private volatile bool _adminDemand;

        // What each user's settings.json showed when it was last read, and the number of that read. The
        // number is taken before the read, so of two that overlap the later one's answer stays.
        private readonly ConcurrentDictionary<string, (long Read, ShownTags Shown)> _userDemand = new(StringComparer.Ordinal);
        private long _demandReads;

        // Nobody has listed the users' settings folders yet, or the last scan could not: unknown is not
        // "no", so everything counts as shown until a scan lists them.
        private volatile bool _userListUnknown = true;
        private readonly object _demandLock = new(); // never held while a file is read
        private Task _demandScan = Task.CompletedTask;
        private long _demandScanBegan;

        // The scan that did not end in time, to say so once.
        private Task? _overdueDemandScan;
        private UserConfigurationManager? _demandUsers;
        private ITimer? _idleTimer;
        private readonly object _idleTimerLock = new();

        /// <summary>Whether the cache is idle: the switch may be on, but nothing is loaded or maintained.</summary>
        public bool IsIdle => _idle;

        /// <summary>
        /// Whether anything can read the cache: an administrator default or any user's own setting
        /// shows a poster tag type, or native poster tags or the audio language sync are on. True
        /// until <see cref="InitializeDemand"/> has run.
        /// </summary>
        public bool HasReadDemand => !_demandTracked || _adminDemand || AnyUserShows(ShownTags.Any, readAgain: false);

        /// <summary>
        /// The administrator settings that read the cache: the nine poster tag types the web loads
        /// its tag pipeline for (their admin values are every user's default), native poster tags
        /// and the audio language tag sync (both read cached entries).
        /// </summary>
        /// <param name="config">The plugin configuration.</param>
        /// <returns>True when one of them is on.</returns>
        internal static bool AdminReadsCache(PluginConfiguration? config) => config != null
            && (config.QualityTagsEnabled || config.GenreTagsEnabled || config.LanguageTagsEnabled || config.RatingTagsEnabled
                || config.AgeRatingTagsEnabled || config.StatusTagsEnabled || config.AwardsTagsEnabled || config.LogoTagsEnabled
                || config.CustomTagsEnabled || config.NativePosterTagsEnabled || config.AudioLanguageTagSyncEnabled);

        /// <summary>
        /// Whether a user's own settings show a poster tag type: the keys the web loads the tags
        /// group for (POSTER_TAG_SETTINGS in client/src/bootstrap/loader/group-rules.ts) and the tag
        /// pipeline reads the cache for (TAG_SETTING_KEYS in client/src/features/media-tags/pipeline/renderers.ts).
        /// </summary>
        /// <param name="settings">The user's settings as the server reads them.</param>
        /// <returns>True when one of them is on.</returns>
        internal static bool UserReadsCache(JellyfinEnhancedUserSettings settings) =>
            settings.QualityTagsEnabled || settings.GenreTagsEnabled || settings.LanguageTagsEnabled || settings.RatingTagsEnabled
            || settings.AgeRatingTagsEnabled || settings.StatusTagsEnabled || settings.AwardsTagsEnabled || settings.LogoTagsEnabled
            || settings.CustomTagsEnabled;

        /// <summary>What a user's own settings show that somebody has to look up or keep ready.</summary>
        [Flags]
        internal enum ShownTags
        {
            None = 0,
            Any = 1,
            Logos = 2,
            NamedRatings = 4,
            Leaving = 8,
            Unknown = Any | Logos | NamedRatings | Leaving,
        }

        private static ShownTags ShownBy(JellyfinEnhancedUserSettings settings) =>
            (UserReadsCache(settings) ? ShownTags.Any : 0)
            | (settings.LogoTagsEnabled ? ShownTags.Logos : 0)
            | (settings.RatingTagsEnabled && NamesSource(settings.RatingTagsSources) ? ShownTags.NamedRatings : 0)
            | (settings.StatusTagsLeaving ? ShownTags.Leaving : 0);

        /// <summary>
        /// Start tracking demand (StartupService, once): read the administrator settings and every
        /// user's settings.json, and follow every later settings.json save.
        /// </summary>
        /// <param name="users">The plugin's user configuration store (the DI singleton, whose saves raise the event).</param>
        public void InitializeDemand(UserConfigurationManager users)
        {
            ArgumentNullException.ThrowIfNull(users);
            _demandUsers = users;
            users.UserConfigurationSaved -= OnUserConfigurationSaved;
            users.UserConfigurationSaved += OnUserConfigurationSaved;
            ScanDemand(users);
            _demandTracked = true;
        }

        /// <summary>
        /// Re-read the administrator settings and every user's settings.json. A file that does not answer (a sleeping
        /// drive, a network folder that is gone) holds up nobody: the reads have a thread of their own, one scan at a time,
        /// and whoever wants the answer waits <see cref="SettingsWait"/> for it at most, all of them together.
        /// </summary>
        private void ScanDemand(UserConfigurationManager users)
        {
            ReadAdminDemand();
            Task scan;
            TimeSpan left;
            lock (_demandLock)
            {
                if (_demandScan.IsCompleted)
                {
                    var read = ++_demandReads;
                    _demandScanBegan = IdleClock.GetTimestamp();
                    _demandScan = OwnThread.Run(() => ReadEverybodysDemand(users, read));
                }

                scan = _demandScan;
                left = SettingsWait - IdleClock.GetElapsedTime(_demandScanBegan);
            }

            try
            {
                scan.WaitAsync(left > TimeSpan.Zero ? left : TimeSpan.Zero, IdleClock).GetAwaiter().GetResult();
            }
            catch (TimeoutException)
            {
                if (Interlocked.Exchange(ref _overdueDemandScan, scan) == scan) return;
                _logger.Warning($"[TagCache] Not every user's settings could be read within {SettingsWait.TotalSeconds:0} seconds (what is not known of them counts as shown until they are).");
                scan.ContinueWith(_ =>
                {
                    OnDemandChanged();
                    OnLogoSettingsChanged();
                    OnRatingSourceSettingsChanged();
                }, TaskScheduler.Default);
            }
        }

        private void ReadEverybodysDemand(UserConfigurationManager users, long read)
        {
            if (!users.TryGetAllUserIds(out var userIds))
            {
                // Keep every user recorded so far, and the cache wanted.
                _userListUnknown = true;
                _logger.Warning("[TagCache] Could not list the users' settings for the idle check (counted as showing tags).");
                return;
            }

            var existing = new System.Collections.Generic.HashSet<string>(UserConfigurationManager.WithoutDeletedUsers(_userManager, userIds), StringComparer.Ordinal);
            // One file that does not answer holds up the ones after it: until each is read, its user may show anything.
            foreach (var userId in existing) _userDemand.TryAdd(userId, (0, ShownTags.Unknown));
            _userListUnknown = false;
            // A new user whose first settings save lands during the scan has a later number than the scan.
            foreach (var userId in _userDemand.Keys)
            {
                if (!existing.Contains(userId)) RecordUserDemand(userId, read, ShownTags.None);
            }

            foreach (var userId in existing) ReadUserDemand(users, userId, read);
        }

        /// <summary>
        /// Record whether the administrator settings read the cache, under the lock, so a save and a
        /// rescan close together can't record the older answer last.
        /// </summary>
        private void ReadAdminDemand()
        {
            lock (_demandLock)
            {
                _adminDemand = AdminReadsCache(JellyfinEnhanced.Instance?.Configuration);
            }
        }

        /// <summary>Read one user's settings.json and record what it shows. No lock is held meanwhile.</summary>
        /// <param name="users">The plugin's user configuration store.</param>
        /// <param name="userIdN">The user.</param>
        /// <param name="read">The number of this read, taken before it.</param>
        private void ReadUserDemand(UserConfigurationManager users, string userIdN, long read)
        {
            ShownTags? shown = null;
            var otherwise = ShownTags.Any;
            try
            {
                // No file is no tags, but a file that can't be read or parsed throws instead of
                // reading as the defaults. Without the file's own lock: a save holds that one when
                // it calls here.
                shown = ShownBy(users.ReadUserConfiguration<JellyfinEnhancedUserSettings>(userIdN, UserSettingsFile));
            }
            catch (Exception ex)
            {
                // Not reading it says nothing about what is in it (a lock, a network folder that is gone). One that is broken was read.
                if (ex is IOException or UnauthorizedAccessException) otherwise = ShownTags.Unknown;
                _logger.Warning($"[TagCache] Could not read the settings of user {userIdN} for the idle check (counted as showing tags): {ex.Message}");
            }

            RecordUserDemand(userIdN, read, shown, otherwise);
        }

        /// <summary>
        /// Record what a read found, unless a later one, or the user's deletion, was there first. After one that failed (null) what was
        /// read of the user before still counts, and <paramref name="otherwise"/> when nothing ever was.
        /// </summary>
        private void RecordUserDemand(string userIdN, long read, ShownTags? shown, ShownTags otherwise = ShownTags.Any)
        {
            lock (_demandLock)
            {
                _userDemand.TryGetValue(userIdN, out var last);
                if (last.Read <= read) _userDemand[userIdN] = (read, shown ?? ((last.Read == 0 ? otherwise : last.Shown) | ShownTags.Any));
            }
        }

        private long NextDemandRead()
        {
            lock (_demandLock) return ++_demandReads;
        }

        /// <summary>Whether any user's own settings show these tags.</summary>
        /// <param name="tags">The tags.</param>
        /// <param name="readAgain">Read every settings.json again first, for one edited by hand: a save was recorded as it happened.</param>
        /// <returns>True when somebody's do, or may: a file that is not read yet is not a "no".</returns>
        internal bool AnyUserShows(ShownTags tags, bool readAgain)
        {
            // Before the start nobody follows the saves, so the files are asked, through a store made for it.
            if (readAgain || _demandUsers == null) ScanDemand(_demandUsers ?? new UserConfigurationManager(_applicationPaths, _logger));
            if (_userListUnknown) return true;
            foreach (var (_, last) in _userDemand)
            {
                if ((last.Shown & tags) != 0) return true;
            }

            return false;
        }

        private void OnUserConfigurationSaved(string userIdN, string fileName)
        {
            if (!string.Equals(fileName, UserSettingsFile, StringComparison.OrdinalIgnoreCase) || _demandUsers is not { } users) return;
            ReadUserDemand(users, userIdN, NextDemandRead());
            OnDemandChanged();
        }

        /// <summary>A Jellyfin user was deleted: their settings stay on disk but no longer keep the cache wanted.</summary>
        /// <param name="userId">The deleted user.</param>
        internal void OnUserDeleted(Guid userId)
        {
            RecordUserDemand(userId.ToString("N"), NextDemandRead(), ShownTags.None);
            _reviewedTitles.TryRemove(userId, out _);
            OnDemandChanged();
        }

        /// <summary>A plugin configuration save: re-check whether the administrator settings read the cache.</summary>
        internal void OnAdminSettingsChanged()
        {
            // Recorded before demand is tracked too, so a save landing during the startup scan
            // counts; OnDemandChanged itself waits for tracking.
            ReadAdminDemand();
            OnDemandChanged();
        }

        /// <summary>
        /// Demand may have changed: come back live as soon as something can read the cache, and
        /// start the grace period once nothing can.
        /// </summary>
        private void OnDemandChanged()
        {
            if (!_demandTracked || _disposed) return;
            if (HasReadDemand)
            {
                StopIdleTimer();
                // Always through RequestLive, which reads _idle under _idleLock: a switch-on
                // transition deciding to stay idle at this moment either sees the demand recorded
                // above or has already set _idle, which this then clears.
                RequestLive("a tag type, native poster tags or the audio language sync is on");
            }
            else if (!_idle && ServerModeEnabled)
            {
                ArmIdleTimer(IdleGrace);
            }
        }

        /// <summary>
        /// Enter idle at startup instead of loading the snapshot: the switch is on and nothing can
        /// read the cache. Returns false (load as before) otherwise.
        /// </summary>
        /// <returns>Whether the cache is now idle.</returns>
        internal bool TryEnterIdleAtStartup()
        {
            lock (_idleLock)
            {
                if (!_demandTracked || HasReadDemand || !ServerModeEnabled || _disposed) return false;
                if (!_cacheReleased) return false;
                _idle = true;
            }

            _logger.Info("[TagCache] Idle: no poster tag type is on for anyone and native poster tags and the audio language sync are off, so the cache is not loaded. It loads and catches up as soon as one is turned on or a client asks for it.");
            return true;
        }

        /// <summary>
        /// Come back from idle: clear the flag (library events queue again from now on) and queue
        /// the switch-on catch-up — snapshot load, then the reconcile by item save times with the
        /// live-id sweep (a full build when no usable snapshot exists), see
        /// <see cref="CatchUpAfterIdle"/>. Every call also counts as a read, so a pending idle
        /// transition does not run. Returns the catch-up (already complete when the cache was not
        /// idle and nothing is catching up).
        /// </summary>
        /// <param name="reason">Logged with the wake.</param>
        /// <returns>Completes when the cache is published and caught up again.</returns>
        internal Task RequestLive(string reason)
        {
            lock (_idleLock)
            {
                _lastAskedMs = IdleNowMs;
                Interlocked.Increment(ref _wakeEpoch);
                if (!_idle || _disposed) return _wakeTask;
                _idle = false;
                _logger.Info($"[TagCache] Leaving idle ({reason}): loading the snapshot and catching up.");
                var caughtUp = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                _wakeTask = caughtUp.Task;
                Interlocked.Exchange(ref _wakeReadDeadlineMs, IdleNowMs + (long)WakeReadWait.TotalMilliseconds);
                QueueTransition(() =>
                {
                    try
                    {
                        if (_disposed || _idle || !ServerModeEnabled || !_cacheReleased) return;
                        TagCacheMonitor.Instance?.EnsureSubscribed();
                        CatchUpAfterIdle(caughtUp);
                    }
                    finally
                    {
                        // Done, aborted, failed or nothing to do: the reads waiting for it go ahead.
                        caughtUp.TrySetResult();
                    }
                });
                return _wakeTask;
            }
        }

        /// <summary>
        /// The wake's catch-up, the switch-on path (<see cref="OnServerModeEnabled"/>: snapshot load,
        /// then the reconcile by item save times with the live-id sweep and parent repair, or a full
        /// build without a usable snapshot) with one difference: the upstream lookups (MDBList scores,
        /// TMDB logos and scenes, then their republish on every entry) run after the catch-up instead
        /// of before it, and outside the rebuild lock (<see cref="QueueLookupsAfterWake"/>), with or
        /// without a snapshot. <paramref name="caughtUp"/> completes in between, so a waiting reader
        /// gets the caught-up cache without waiting on TMDB or MDBList (every title is due the first
        /// time one of those groups is turned on); what the lookups change then reaches clients as a
        /// delta, as after a settings change on a live cache. The republish sets every entry's logos,
        /// scores and scenes from what is stored, so the result is the warm-first one.
        /// </summary>
        /// <param name="caughtUp">Completed once the cache is published and caught up.</param>
        private void CatchUpAfterIdle(TaskCompletionSource caughtUp)
        {
            var sw = System.Diagnostics.Stopwatch.StartNew();
            if (_cacheReleased || _cache.IsEmpty) LoadFromDisk();
            var published = false;
            _rebuildLock.Wait();
            try
            {
                ReconcileCacheCore(null, CancellationToken.None, fromIdle: true);
                if (ShouldAbortCacheWork || _cacheReleased) return;
                published = true;
                _logger.Info($"[TagCache] Live again after idle: {_cache.Count} entries in {sw.Elapsed.TotalSeconds:F1}s");
                caughtUp.TrySetResult();
            }
            finally
            {
                _rebuildLock.Release();
            }

            if (published) QueueLookupsAfterWake();
        }

        /// <summary>
        /// Whether a wake's catch-up runs the full build instead of the delta reconcile it was about to run:
        /// when the delta's estimated cost, <paramref name="items"/> against a third of the cache plus
        /// <paramref name="containers"/> against <see cref="WakeFullBuildContainers"/>, reaches one full
        /// build. The delta rebuilds one entry at a time on one thread, each read again by id, and every
        /// series and season with its own episode and sibling queries. The full build reads in pages, builds
        /// each page on several workers and files every container's episodes from one ordered query (see
        /// <see cref="BuildContainerEpisodeIndex"/>), and ends with the entries the delta would. It publishes
        /// them in place, as the delta does (see <see cref="PublishBuildInPlace"/>), so browsers get the same
        /// delta either way and only the server's time is weighed here. Never with the audio language sync
        /// on: the delta also writes the audio language tags of each movie and series it rebuilds (see
        /// <see cref="SyncAudioLanguageTags"/>), a full build writes none. The setting is read when this
        /// decides: a sync turned on while that build runs does not tag the titles saved while idle, as a
        /// live cache does not tag titles saved while the sync was off; the Sync Audio Language Tags task,
        /// which the docs give for tagging existing titles, does.
        /// </summary>
        /// <param name="items">Movies, episodes and collections the delta would rebuild.</param>
        /// <param name="containers">Series and seasons it would rebuild (those saved, those of saved episodes, those due).</param>
        /// <returns>True for the full build.</returns>
        private bool WakeBuildsInFull(int items, int containers) =>
            JellyfinEnhanced.Instance?.Configuration?.AudioLanguageTagSyncEnabled != true
            && DeltaCostsAFullBuild(items, containers, _cache.Count);

        /// <summary>
        /// The estimate behind <see cref="WakeBuildsInFull"/>: <paramref name="items"/> against
        /// <paramref name="cached"/> / <see cref="WakeFullBuildItemShare"/>, plus <paramref name="containers"/>
        /// against <see cref="WakeFullBuildContainers"/>, reaches one.
        /// </summary>
        /// <param name="items">Movies, episodes and collections to rebuild.</param>
        /// <param name="containers">Series and seasons to rebuild.</param>
        /// <param name="cached">Entries in the cache.</param>
        /// <returns>True when the delta would cost about a full build or more.</returns>
        internal static bool DeltaCostsAFullBuild(long items, long containers, long cached) =>
            (items * WakeFullBuildItemShare * WakeFullBuildContainers) + (containers * cached) >= cached * WakeFullBuildContainers;

        /// <summary>
        /// Publish the full build a wake runs in place of its catch-up (see <see cref="WakeBuildsInFull"/>) into
        /// the loaded snapshot, the way that delta reconcile publishes (rebuild lock held), so the snapshot's
        /// generation stays: an entry the build made differently, or that is new, is stored with the build's
        /// stamp; one it made the same keeps the snapshot's entry and stamp (the no-op guard of
        /// <see cref="RebuildEntry"/>); a key it does not have is removed and leaves a tombstone. A browser
        /// holding the snapshot's version then gets only what changed, as a delta, instead of downloading the
        /// whole cache again because the version moved. The cache ends with the build's keys and contents, as
        /// after the swap.
        /// </summary>
        /// <param name="built">The full build's entries.</param>
        private void PublishBuildInPlace(ConcurrentDictionary<string, TagCacheEntry> built)
        {
            var stored = 0;
            var removed = 0;
            using (BeginInPlaceWrites())
            {
                foreach (var (key, entry) in built)
                {
                    if (_cache.TryGetValue(key, out var existing) && TagCacheEntry.ContentEquals(existing, entry)) continue;
                    // Raised before the store so no reader can see the entry under a lower maximum (see _maxLastUpdated).
                    RaiseMaxLastUpdated(entry.LastUpdated);
                    StoreEntry(key, entry);
                    stored++;
                }

                foreach (var key in _cache.Keys.Where(key => !built.ContainsKey(key)).ToList())
                {
                    if (TryRemoveEntry(key, out _)) removed++;
                }

                // Damage among the snapshot's tracks was met by now, and is gone. The files still have it: the next save is a whole one.
                if (Interlocked.Exchange(ref _entrySchema, CurrentCacheSchemaVersion) == DamagedSchema) lock (_saveLock) _snapshotId = null;
                NoteCustomTagsPublished();
                // Entries counting an item stored here for the first time ride along with it (as in the delta).
                if (RestampEntriesCountingNewEntries() || stored > 0 || removed > 0)
                {
                    // Access sets first, then the timestamp, as the delta does.
                    InvalidateUserAccess();
                    lock (_saveLock)
                    {
                        lock (_publishLock)
                        {
                            TouchLastModified();
                        }
                    }
                }
            }

            _logger.Info($"[TagCache] Full build published in place at version {Version}: {stored} entries changed or added, {removed} removed");
        }

        /// <summary>
        /// The upstream lookups a wake's catch-up deferred, run the way a settings change on a live
        /// cache runs them (<see cref="OnLogoSettingsChanged"/>), on the same queue: each warm outside
        /// the rebuild lock (they can take minutes on a large library), each republish under it once
        /// the cache is checked to be still live. Library changes, configuration saves and the
        /// transition queue therefore never wait for TMDB or MDBList. Their order is the reconcile's.
        /// </summary>
        private void QueueLookupsAfterWake()
        {
            lock (_logoRefreshLock)
            {
                _logoRefreshQueue = _logoRefreshQueue.ContinueWith(async _ =>
                {
                    try
                    {
                        if (ShouldAbortCacheWork || _cacheReleased) return;
                        if (!await WarmAndRepublishSourceRatingsAsync().ConfigureAwait(false)) return;
                        WarmLogos(CancellationToken.None);
                        WarmScenes(CancellationToken.None);
                        await RepublishWhileLiveAsync(() =>
                        {
                            var logos = RefreshLogos();
                            return RefreshScenes() || logos; // Both, whatever the first one found.
                        }).ConfigureAwait(false);
                    }
                    catch (OperationCanceledException) when (_disposed)
                    {
                        // Shutting down: the next wake looks them up.
                    }
                    catch (Exception ex)
                    {
                        _logger.Warning($"[TagCache] Looking up logos, scores or scenes after coming back from idle failed: {ex.Message}");
                    }
                }, CancellationToken.None, TaskContinuationOptions.None, TaskScheduler.Default).Unwrap();
            }
        }

        /// <summary>
        /// Before an authorised tag-cache read: count it as demand (it ends idle and restarts the
        /// grace period when nothing else reads the cache), and wait for a catch-up in progress, so
        /// the first answer after idle comes from the caught-up cache. Every read of one wake waits
        /// until the same deadline, <see cref="WakeReadWait"/> after the wake started, so a paged
        /// load waits it once, not once per page. Returns at once when the cache is live.
        /// </summary>
        /// <param name="cancellationToken">The request's cancellation.</param>
        /// <returns>Completes when the read may go ahead.</returns>
        public async Task EnsureLiveForReadAsync(CancellationToken cancellationToken)
        {
            var wake = WakeForRead();
            if (wake.IsCompleted) return;
            var remaining = TimeSpan.FromMilliseconds(Interlocked.Read(ref _wakeReadDeadlineMs) - IdleNowMs);
            if (remaining <= TimeSpan.Zero) return;
            try
            {
                // The wake never faults (it completes in a finally), so this only ends early on
                // the deadline or the request going away.
                await wake.WaitAsync(remaining, IdleClock, cancellationToken).ConfigureAwait(false);
            }
            catch (TimeoutException)
            {
                _logger.Info($"[TagCache] The {WakeReadWait.TotalSeconds:F0}s wait for the cache to come back from idle ran out; answering tag cache requests with what is there (the catch-up continues).");
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                // The client went away; the wake continues for the next request.
            }
        }

        /// <summary>
        /// The same for a read that does not wait: a page asking for the posters on its screen draws them from the batch
        /// route meanwhile.
        /// </summary>
        /// <returns>Whether the cache has caught up with what changed while it was idle, or has had the time a waiting read gives it.</returns>
        private bool IsLiveForRead() => WakeForRead().IsCompleted || Interlocked.Read(ref _wakeReadDeadlineMs) <= IdleNowMs;

        private Task WakeForRead()
        {
            var wake = RequestLive("a client asked for the tag cache");
            if (_demandTracked && !HasReadDemand && ServerModeEnabled) ArmIdleTimer(IdleGrace);
            return wake;
        }

        /// <summary>
        /// A manual full rebuild while idle: the rebuild itself brings the cache back (no snapshot
        /// load first). It starts from the transition queue, after an idle transition that may
        /// still be releasing the cache, so that release can never land after the rebuild has
        /// published. Called with the rebuild about to start.
        /// </summary>
        /// <param name="startRebuild">Starts the rebuild and returns it.</param>
        /// <returns>The rebuild (when idle, a task that completes with it).</returns>
        private Task StartRebuildLeavingIdle(Func<Task> startRebuild)
        {
            lock (_idleLock)
            {
                Interlocked.Increment(ref _wakeEpoch);
                if (!_idle) return startRebuild();
                _idle = false;
                TagCacheMonitor.Instance?.EnsureSubscribed();
                _logger.Info("[TagCache] Leaving idle (manual rebuild).");
                var rebuilt = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                _wakeTask = rebuilt.Task;
                Interlocked.Exchange(ref _wakeReadDeadlineMs, IdleNowMs + (long)WakeReadWait.TotalMilliseconds);
                QueueTransition(() => startRebuild().ContinueWith(
                    _ => rebuilt.TrySetResult(), CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default));
                return rebuilt.Task;
            }
        }

        /// <summary>
        /// BuildTagCacheTask while idle: re-read every user's settings (a hand edit raises no
        /// event) and come back live when anything reads the cache. Null when it stays idle.
        /// </summary>
        /// <returns>The catch-up, or null.</returns>
        internal Task? RescanDemandWhileIdle()
        {
            if (_demandTracked && _demandUsers is { } users) ScanDemand(users);
            return HasReadDemand ? RequestLive("the Refresh Tag Cache task found a reader") : null;
        }

        /// <summary>
        /// The switch was turned on: stay idle instead of loading when nothing can read the cache
        /// (the snapshot stays on disk for the first reader). Clears idle otherwise, so the enable
        /// path loads and reconciles as before.
        /// </summary>
        /// <returns>Whether the cache stays idle.</returns>
        private bool StayIdleOnEnable()
        {
            lock (_idleLock)
            {
                Interlocked.Increment(ref _wakeEpoch);
                if (_demandTracked && !HasReadDemand && _cacheReleased && !_disposed)
                {
                    _idle = true;
                    return true;
                }

                _idle = false;
                return false;
            }
        }

        /// <summary>Arm (or push out) the timer that ends the grace period.</summary>
        private void ArmIdleTimer(TimeSpan due)
        {
            lock (_idleTimerLock)
            {
                if (_disposed) return;
                if (_idleTimer == null) _idleTimer = IdleClock.CreateTimer(_ => OnIdleTimer(), null, due, Timeout.InfiniteTimeSpan);
                else _idleTimer.Change(due, Timeout.InfiniteTimeSpan);
            }
        }

        private void StopIdleTimer()
        {
            lock (_idleTimerLock)
            {
                _idleTimer?.Change(Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
            }
        }

        private void DisposeIdleTimer()
        {
            lock (_idleTimerLock)
            {
                _idleTimer?.Dispose();
                _idleTimer = null;
            }

            if (_demandUsers is { } users) users.UserConfigurationSaved -= OnUserConfigurationSaved;
        }

        private void OnIdleTimer()
        {
            var epoch = Interlocked.Read(ref _wakeEpoch);
            QueueTransition(() => EnterIdle(epoch));
        }

        /// <summary>
        /// The grace period ended: go idle if nothing asked for the cache since, nothing reads it
        /// and no full build is running, then release it exactly as turning the switch off does
        /// (unsaved changes saved first, so the snapshot is current for the next wake).
        /// </summary>
        private void EnterIdle(long epoch)
        {
            lock (_idleLock)
            {
                if (_disposed || _idle || !_demandTracked || HasReadDemand || !ServerModeEnabled
                    || Interlocked.Read(ref _wakeEpoch) != epoch)
                {
                    return;
                }

                // The timer fired just as a read arrived (after its epoch bump, before it pushed the
                // timer out): that read is about to use the cache, so look again a grace after it.
                var sinceAsked = TimeSpan.FromMilliseconds(IdleNowMs - _lastAskedMs);
                if (sinceAsked < IdleGrace)
                {
                    ArmIdleTimer(IdleGrace - sinceAsked);
                    return;
                }

                if (IsRebuilding)
                {
                    // Never abort a manual or scheduled full build for idle: look again later.
                    ArmIdleTimer(IdleGrace);
                    return;
                }

                // Set before the release takes the rebuild lock: a flush or reconcile in flight
                // stops at its next gate (ShouldAbortCacheWork), as for the switch going off.
                _idle = true;
            }

            ReleaseCache();
            _logger.Info("[TagCache] Idle: nothing reads the tag cache any more; in-memory cache released (snapshot kept on disk).");
        }

        /// <summary>Run <paramref name="action"/> on the serialized transition queue, after every transition queued before it.</summary>
        private Task QueueTransition(Action action)
        {
            lock (_transitionQueueLock)
            {
                _transitionQueue = _transitionQueue.ContinueWith(
                    _ =>
                    {
                        try
                        {
                            action();
                        }
                        catch (Exception ex)
                        {
                            _logger.Error($"[TagCache] Idle transition failed (tags fall back to batch mode until the next refresh): {ex.Message}");
                        }
                    },
                    CancellationToken.None,
                    TaskContinuationOptions.None,
                    TaskScheduler.Default);
                return _transitionQueue;
            }
        }
    }
}
