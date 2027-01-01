using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Database.Implementations;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Hosting;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services
{
    // "Auto-enable on library add": when a new Series or Movie lands in the
    // library — from a scan, a Seerr download, a manual copy, anything — add
    // it to the Spoiler Guard list of every user who can see its library, so
    // protection is in place BEFORE anyone presses play (the gap the
    // first-play and Seerr-request modes leave, see #801). Gated by the admin
    // toggle SpoilerAutoEnableOnLibraryAdd, the master SpoilerBlurEnabled
    // switch, and the shared SpoilerAutoEnableFilter scope (content type +
    // library allow-list).
    //
    // Load discipline: a full scan of a new library raises thousands of
    // ItemAdded events in a burst, on the scanner's thread. The handler
    // therefore does nothing but cheap type/config checks and an enqueue;
    // all library reads and file writes happen in a batched flush that runs
    // FlushSettleDelayMs after the first event of a burst (the timer is NOT
    // reset per event, so a long scan flushes every settle period instead of
    // hoarding until it ends). Each flush does exactly ONE read-modify-write
    // of spoilerblur.json per user, however many titles arrived — never one
    // write per item.
    //
    // Until the flush has written the guards, the titles count as guarded for
    // everyone (ArrivingTitles in Shared/SpoilerGuard, in memory): the settle
    // delay leaves no moment in which a new title is open. The flush says when
    // that ends, for every title that was added, also those it arms nothing for.
    //
    // Only ItemAdded arms (not ItemUpdated): a title is armed exactly
    // once, when it is new, so a user who later switches Spoiler Guard off
    // for it is never re-armed by a metadata refresh or rescan. Titles that
    // were already in the library are covered on demand by the admin's
    // "apply to existing titles" run (SpoilerExistingTitlesApplier), which
    // shares scope, audience and write path via SpoilerAutoEnableArmer.
    // There is no per-user opt-out beyond that: this applies to every user on
    // the instance. Only first play has a personal choice (AutoEnableOnFirstPlay),
    // and a paused account (Prefs.Enabled == false) is armed here as well, so
    // its list is complete when it resumes. Disabled accounts are included on purpose:
    // maintenance mode's "disable accounts" action disables every non-admin
    // user for exactly the window in which an admin tends to import new
    // media, and skipping them would leave those titles unguarded for good
    // once the accounts come back.
    //
    // Library access is checked via the user's policy (EnableAllFolders or
    // the EnabledFolders allow-list) rather than a per-(user, item)
    // GetItemById visibility probe: that keeps a 5k-item scan at N + U
    // in-memory checks instead of N × U database reads. Parental-rating and
    // tag rules come from one id query per user per flush: an entry names
    // its title, so a title those rules hide is never written to the file.
    public sealed class SpoilerLibraryAddAutoEnabler : IHostedService, IDisposable
    {
        // How long after the FIRST queued event a flush runs. Long enough for
        // the burst of a season import to coalesce and for Jellyfin's metadata
        // refresh to give the item its real name.
        private const int FlushSettleDelayMs = 10_000;

        // How often a batch is tried for a user, one settle delay apart.
        private const int MaxTries = 6;

        private readonly ILibraryManager _libraryManager;
        private readonly IDbContextFactory<JellyfinDbContext> _databases;
        private readonly UserConfigurationManager _configManager;
        private readonly Logger _logger;
        private readonly SpoilerUserResolver _spoilerResolver;

        private readonly ConcurrentQueue<QueuedItem> _queue = new();
        private readonly Timer _flushTimer;
        private readonly object _flushLock = new();

        // Batches that failed for some users, under _flushLock.
        private readonly List<Batch> _retries = new();
        private int _flushScheduled; // 0 = idle, 1 = timer armed
        private volatile bool _stopped;

        // Added: the item is new and the mode is on, so it may be armed. Otherwise it is a version that joined a
        // film, which gets the entry the film's guards lack for it.
        private readonly record struct QueuedItem(Guid Id, bool Added);

        // Users: those still to be written, null for all of them.
        private sealed record Batch(Dictionary<Guid, bool> Items, HashSet<Guid>? Users, int Try);

        // The primary each version named when it was last queued: Jellyfin saves an item on every metadata refresh,
        // and only a version that names another primary has joined a film.
        private readonly ConcurrentDictionary<Guid, Guid> _primaryOf = new();

        public SpoilerLibraryAddAutoEnabler(
            ILibraryManager libraryManager,
            IDbContextFactory<JellyfinDbContext> databases,
            UserConfigurationManager configManager,
            Logger logger,
            SpoilerUserResolver spoilerResolver)
        {
            _libraryManager = libraryManager;
            _databases = databases;
            _configManager = configManager;
            _logger = logger;
            _spoilerResolver = spoilerResolver;
            _flushTimer = new Timer(OnFlushTimer, null, Timeout.Infinite, Timeout.Infinite);
        }

        public Task StartAsync(CancellationToken cancellationToken)
        {
            // Always subscribe; the handler re-checks config per event so an
            // admin toggling the mode on doesn't need a restart.
            _libraryManager.ItemAdded += OnItemAdded;
            _libraryManager.ItemUpdated += OnItemUpdated;
            _spoilerResolver.Arriving.CoversLibrary = CoversLibraryOf;
            _spoilerResolver.Arriving.Met += OnMet;
            return Task.CompletedTask;
        }

        public Task StopAsync(CancellationToken cancellationToken)
        {
            _stopped = true;
            _libraryManager.ItemAdded -= OnItemAdded;
            _libraryManager.ItemUpdated -= OnItemUpdated;
            _spoilerResolver.Arriving.Met -= OnMet;
            // Cancel the pending timer and drain whatever is queued right
            // now: ItemAdded never re-fires for these items, so anything
            // still in the queue at shutdown would otherwise be lost for
            // good. Hosted services stop before the library/user managers
            // are disposed, so the flush can still read the library here.
            _flushTimer.Change(Timeout.Infinite, Timeout.Infinite);
            do RunFlush();
            while (_retries.Count > 0);
            return Task.CompletedTask;
        }

        public void Dispose()
        {
            _flushTimer.Dispose();
        }

        // Whether a title is in a library the mode is on for. One whose library cannot be told may be.
        private bool CoversLibraryOf(BaseItem item)
        {
            var allowed = SpoilerAutoEnableFilter.GetAllowedLibraryIds(JellyfinEnhanced.Instance?.Configuration);
            if (allowed == null) return true;
            var libraries = SpoilerAutoEnableFilter.GetLibraryIds(_libraryManager, item);
            return libraries.Count == 0 || SpoilerAutoEnableFilter.AllowsLibrary(allowed, libraries);
        }

        private void OnItemAdded(object? sender, ItemChangeEventArgs e) => Consider(e?.Item);

        // A new title a request saw before Jellyfin reported it, which for another version of a new film it never does.
        private void OnMet(BaseItem item, bool isNew)
        {
            if (isNew) Consider(item);
        }

        // Runs synchronously on the scanner thread for every item a scan
        // creates — must stay allocation- and I/O-free on the common path.
        private void Consider(BaseItem? item)
        {
            try
            {
                if (item is not Series && item is not Movie) return;
                var cfg = JellyfinEnhanced.Instance?.Configuration;
                var added = false;
                if (cfg?.SpoilerBlurEnabled == true)
                {
                    added = cfg.SpoilerAutoEnableOnLibraryAdd && SpoilerAutoEnableFilter.AllowsType(cfg, item is Series);
                    _primaryOf.TryRemove(item.Id, out _); // a file that was gone in between
                    if (JoinsFilm(item) || added)
                    {
                        Enqueue(new QueuedItem(item.Id, added));
                        return;
                    }
                }

                _spoilerResolver.Arriving.Decided([item.Id], written: false);
            }
            catch (ObjectDisposedException)
            {
                // A handler already in flight when the service was disposed
                // (StopAsync unsubscribes, but can't cancel running calls).
            }
            catch (Exception ex)
            {
                _logger.Warning($"[SpoilerGuard] SpoilerAutoEnableOnLibraryAdd: handler failed before queueing: {ex.Message}");
            }
        }

        // As above. Jellyfin reports a version joining a film (a rescan, or two films merged by hand) as an update of
        // that version; a split is one too, and changes no guard.
        private void OnItemUpdated(object? sender, ItemChangeEventArgs e)
        {
            try
            {
                if (JellyfinEnhanced.Instance?.Configuration?.SpoilerBlurEnabled != true) return;
                if (e?.Item is Movie movie && JoinsFilm(movie)) Enqueue(new QueuedItem(movie.Id, Added: false));
            }
            catch (ObjectDisposedException)
            {
                // As in OnItemAdded.
            }
            catch (Exception ex)
            {
                _logger.Warning($"[SpoilerGuard] SpoilerAutoEnableOnLibraryAdd: handler failed before queueing: {ex.Message}");
            }
        }

        private bool JoinsFilm(BaseItem item)
        {
            if (item is not Movie movie) return false;
            if (movie.PrimaryVersionId is not { } primary || primary == Guid.Empty)
            {
                _primaryOf.TryRemove(movie.Id, out _);
                return false;
            }

            if (_primaryOf.TryGetValue(movie.Id, out var known) && known == primary) return false;
            _primaryOf[movie.Id] = primary;
            return true;
        }

        private void Enqueue(QueuedItem item)
        {
            if (_stopped) return;
            _queue.Enqueue(item);
            ScheduleFlush();
        }

        private void ScheduleFlush()
        {
            if (_stopped) return; // StopAsync tries what is left itself
            if (Interlocked.CompareExchange(ref _flushScheduled, 1, 0) == 0)
            {
                _flushTimer.Change(FlushSettleDelayMs, Timeout.Infinite);
            }
        }

        private void OnFlushTimer(object? state)
        {
            // Clear the armed flag BEFORE draining so an event that arrives
            // mid-flush re-arms the timer instead of being stranded in the
            // queue until the next unrelated add.
            Interlocked.Exchange(ref _flushScheduled, 0);
            if (_stopped) return; // StopAsync drained the queue itself
            RunFlush();
        }

        // Serialises flushes: a timer callback that fires while a previous
        // flush (or the StopAsync drain) is still running waits for it and
        // then finds only what arrived since, so nothing is written twice.
        private void RunFlush()
        {
            lock (_flushLock)
            {
                try
                {
                    Flush();
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[SpoilerGuard] SpoilerAutoEnableOnLibraryAdd: flush failed: {ex.Message}");
                }
            }
        }

        private void Flush()
        {
            // Whether new titles are to be guarded is unknown while the settings cannot be read: they stay guarded in memory until then.
            if (JellyfinEnhanced.Instance?.Configuration is { IsStandIn: true })
            {
                if (_stopped && !_queue.IsEmpty) _logger.Warning($"[SpoilerGuard] SpoilerAutoEnableOnLibraryAdd: Jellyfin stops before its settings could be read; \"apply to existing titles\" arms the {_queue.Count} library change(s) of this time");
                else if (!_queue.IsEmpty) ScheduleFlush();
                return;
            }

            // An item both added and updated was added.
            var batch = new Dictionary<Guid, bool>();
            while (_queue.TryDequeue(out var queued))
            {
                batch[queued.Id] = queued.Added || batch.GetValueOrDefault(queued.Id);
            }

            var due = new List<Batch>(_retries);
            _retries.Clear();
            if (batch.Count > 0) due.Add(new Batch(batch, null, 1));
            foreach (var next in due) Write(next);
        }

        // One batch for its users. For those it fails for (the library is busy, a file is locked) it is kept and tried
        // again: nothing else would arm these titles later.
        private void Write(Batch batch)
        {
            var failed = new HashSet<Guid>();
            try
            {
                var written = Write(batch, failed);
                _spoilerResolver.Arriving.Decided(batch.Items.Keys, written, failed);
            }
            catch (Exception ex)
            {
                // Before any user's turn, so for all of them.
                _logger.Warning($"[SpoilerGuard] SpoilerAutoEnableOnLibraryAdd: batch of {batch.Items.Count} failed: {ex.Message}");
                failed = batch.Users;
            }

            if (failed is { Count: 0 }) return;
            if (batch.Try < MaxTries)
            {
                _retries.Add(new Batch(batch.Items, failed, batch.Try + 1));
                ScheduleFlush();
                return;
            }

            _logger.Warning($"[SpoilerGuard] SpoilerAutoEnableOnLibraryAdd: gave up on a batch of {batch.Items.Count} library change(s) for {(failed == null ? "every user" : failed.Count + " user(s)")} after {MaxTries} tries; \"apply to existing titles\" arms new titles that are still unguarded");
            // The next update of these versions is looked at again.
            foreach (var id in batch.Items.Keys) _primaryOf.TryRemove(id, out _);
        }

        // Whether any user's file was written.
        private bool Write(Batch retry, HashSet<Guid> failed)
        {
            var batch = retry.Items;

            // Re-check config at flush time: the admin may have switched the
            // mode off during the settle window, in which case the queued
            // adds arm nothing.
            var cfg = JellyfinEnhanced.Instance?.Configuration;
            if (cfg?.SpoilerBlurEnabled != true) return false;

            var allowedLibraries = SpoilerAutoEnableFilter.GetAllowedLibraryIds(cfg);

            // Disabled users are armed too (see the class comment: a
            // maintenance-mode window must not leave titles unguarded).
            var users = SpoilerAutoEnableArmer.GetTargetUsers(_databases, out var anyRestrictedUser);
            if (retry.Users != null) users.RemoveAll(user => !retry.Users.Contains(user.Id));
            if (users.Count == 0) return false;

            // Library resolution walks the item's parent chain, so only pay
            // for it when something actually needs the answer.
            var needLibraryIds = allowedLibraries != null || anyRestrictedUser;

            var candidates = new List<SpoilerAutoEnableArmer.Candidate>(batch.Count);
            void Collect(Guid id, bool added)
            {
                // Gone again (scan reverted, item merged) or not what we
                // queued: no candidate, rather than arming a dangling id.
                var item = _libraryManager.GetItemById(id);
                var candidate = SpoilerAutoEnableArmer.TryBuildCandidate(
                    _libraryManager, item, cfg, allowedLibraries, needLibraryIds, _spoilerResolver);
                if (candidate == null && item is Movie version) candidate = SpoilerAutoEnableArmer.CoverOnly(_spoilerResolver, version);
                else if (candidate != null && !added) candidate.Standing = SpoilerAutoEnableArmer.Standing.Settled;
                if (candidate != null) candidates.Add(candidate);
            }

            // An old title with a better file has the guards it had: who switched it off does not get it again.
            foreach (var (id, added) in batch) Collect(id, added && cfg.SpoilerAutoEnableOnLibraryAdd && !users.TrueForAll(user => _spoilerResolver.Arriving.WasThereBefore(id, user.Id)));
            // The versions that were there before say whether their film's guard is already the user's choice.
            foreach (var id in candidates.SelectMany(c => c.Versions).Distinct().Where(id => !batch.ContainsKey(id)).ToList()) Collect(id, added: false);
            candidates.RemoveAll(c => c.Standing != SpoilerAutoEnableArmer.Standing.Arm && c.Versions.Count == 0);
            if (candidates.Count == 0) return false;

            var now = DateTime.UtcNow.ToString("o", System.Globalization.CultureInfo.InvariantCulture);
            var usersWritten = 0;

            // With nothing to arm, only a user who guards one of these films gets anything.
            var arms = candidates.Where(c => c.Standing == SpoilerAutoEnableArmer.Standing.Arm).Select(c => c.Id).ToHashSet();
            var completesOnly = arms.Count == 0;
            var films = candidates.SelectMany(c => c.Versions).Distinct().ToArray();

            var visibleCandidates = new SpoilerAutoEnableArmer.VisibleCandidates(_libraryManager, candidates);
            foreach (var user in users)
            {
                var userKey = user.Id.ToString("N");
                SpoilerAutoEnableArmer.ArmResult result;
                try
                {
                    if (completesOnly && !MovieGuardEntries.HasAny(_configManager.ReadUserConfiguration<UserSpoilerBlur>(userKey, SpoilerBlurImageFilter.SpoilerBlurFileName), films)) continue;
                    var visible = visibleCandidates.To(user);
                    if (visible.Count == 0) continue;

                    // ONE locked read-modify-write per user for the whole
                    // batch. Existing entries are left alone (never clobber
                    // an EnabledAt, never re-add something the user removed
                    // in the settle window).
                    // A title can be new only for those whose guard for the file before could not be written.
                    result = SpoilerAutoEnableArmer.ArmForUser(_configManager, userKey, visible, KnownBefore, dryRun: false, enabledAt: now);
                    SpoilerAutoEnableArmer.SkipReason KnownBefore(SpoilerAutoEnableArmer.Candidate title)
                        => title.Versions.Append(title.Id).Any(id => arms.Contains(id) && _spoilerResolver.Arriving.WasThereBefore(id, user.Id))
                            ? SpoilerAutoEnableArmer.SkipReason.KnownBefore : SpoilerAutoEnableArmer.SkipReason.None;
                }
                catch (Exception ex) when (ex is InvalidDataException or Newtonsoft.Json.JsonException)
                {
                    _logger.Warning($"[SpoilerGuard] SpoilerAutoEnableOnLibraryAdd: skipping user {userKey} due to corrupt spoilerblur.json: {ex.Message}");
                    failed.Add(user.Id);
                    continue;
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[SpoilerGuard] SpoilerAutoEnableOnLibraryAdd: write for user {userKey} failed: {ex.Message}");
                    failed.Add(user.Id);
                    continue;
                }

                if (result.VersionsCovered > 0)
                {
                    usersWritten++;
                    _logger.Info($"[SpoilerGuard] SpoilerAutoEnableOnLibraryAdd: the guards of user {userKey} now name {result.VersionsCovered} more version(s) of their films");
                }

                if (result.Armed > 0)
                {
                    usersWritten++;
                    _logger.Info($"[SpoilerGuard] SpoilerAutoEnableOnLibraryAdd: enabled Spoiler Guard for {result.Series} new series and {result.Movies} new movie(s) for user {userKey} in one write (batch of {batch.Count} library add(s))");
                }
            }

            if (usersWritten == 0 && failed.Count == 0)
            {
                _logger.Info($"[SpoilerGuard] SpoilerAutoEnableOnLibraryAdd: batch of {batch.Count} library add(s) needed no writes ({candidates.Count} in scope, all already armed or not visible)");
            }

            return usersWritten > 0;
        }
    }
}
