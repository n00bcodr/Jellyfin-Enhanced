using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Data;
using Jellyfin.Data.Events;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Session;
using MediaBrowser.Model.Users;
using Newtonsoft.Json;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance
{
    public class MaintenanceState
    {
        public bool IsActive { get; set; }
        public string Message { get; set; } = string.Empty;
        /// <summary>Popup text for active sessions (broadcast on enable, re-sent by the playback reminder).</summary>
        public string NotificationMessage { get; set; } = string.Empty;
        /// <summary>"none" | "disable_accounts" | "disable_remote" | "both"</summary>
        public string Action { get; set; } = "disable_accounts";
        /// <summary>"manual" (admin toggle / API) or "schedule" (MaintenanceScheduleService window).</summary>
        public string Source { get; set; } = "manual";
        public DateTime StartedAt { get; set; }
        public DateTime? EndsAt { get; set; }
        /// <summary>Duration the last manual enable asked for (0 = open-ended). Lets a repeat save with the
        /// same duration keep the running clock instead of restarting it.</summary>
        public int RequestedDurationMinutes { get; set; }
        /// <summary>Users whose accounts were disabled by maintenance mode (so we know what to restore).</summary>
        public List<string> AccountDisabledUserIds { get; set; } = new();
        /// <summary>Users whose remote access was disabled by maintenance mode.</summary>
        public List<string> RemoteDisabledUserIds { get; set; } = new();
        /// <summary>Only on disk, and only while this user is given their access back (they are on the lists above too).</summary>
        public string? RestoringUserId { get; set; }
        /// <summary>How often Jellyfin had saved their account before that (<c>User.RowVersion</c>).</summary>
        public uint RestoringUserSaves { get; set; }
        /// <summary>Users the open window should restrict and Jellyfin could not store that for; tried again while it is open.</summary>
        public List<string> NotAppliedUserIds { get; set; } = new();
        /// <summary>The affected-user selection last requested (null/empty = all non-admin users). Compared
        /// against on a re-enable call so a changed Action/selection while already active is actually
        /// re-applied instead of silently ignored.</summary>
        public List<string>? RequestedAffectedUserIds { get; set; }
        /// <summary>Set on the inactive state when an admin ended a scheduled window early: the end of
        /// that occurrence, so the schedule does not reopen it on the next tick.</summary>
        public DateTime? SkippedScheduledWindowEnd { get; set; }
    }

    public class MaintenanceModeService
    {
        public const string DefaultHeader = "Server Maintenance";
        public const string DefaultNotificationText = "Server maintenance is starting. Please finish up and try again later.";

        private readonly IUserManager _userManager;
        private readonly ISessionManager _sessionManager;
        private readonly Logger _logger;
        private readonly string _stateFilePath;
        // Serializes every state change (enable, reconcile, disable + restore). The config page save,
        // the schedule tick and the expiry path can all run at once; without this an overlapping
        // reconcile/restore could record the wrong disabled-user list and leave accounts locked.
        private readonly SemaphoreSlim _gate = new(1, 1);
        // In-memory copy of the state file. public-config (every page load, anonymous) and the
        // playback reminder now read the state, so it must not cost a file read per request.
        private MaintenanceState? _cached;
        // Held while the file is read into _cached. Every save follows a load, so a read that
        // overlaps the first enable can never put the older file back over what that enable saved.
        private readonly object _loadLock = new();
        // Set while maintenance-state.json exists but cannot be read or parsed. That file may be the
        // only record of whom to restore, so nothing writes over it and enable refuses until an admin
        // repairs or removes it. Cleared by the next successful load.
        private volatile string? _stateLoadError;
        // The failure last reported (message plus file size/time), so a broken file is logged and
        // backed up once rather than on every status read.
        private volatile string? _reportedLoadFailure;

        // A restore that keeps failing leaves users locked out, so the schedule tick keeps retrying it,
        // but with backoff: the first retry runs on the next tick, then the wait doubles from 30 s up
        // to an hour. Tracked in memory only; a restart retries at once. Each failure streak is logged
        // at Error once, later attempts at Warning (per-user detail at Debug).
        private static readonly TimeSpan RestoreRetryBaseDelay = TimeSpan.FromSeconds(30);
        private static readonly TimeSpan RestoreRetryMaxDelay = TimeSpan.FromHours(1);
        private readonly TimeProvider _timeProvider;
        // 1 while an expiry that a status read started is running: a burst of reads starts one.
        private int _expiryStarted;
        // Each kind has pauses of its own: whom Jellyfin cannot switch off makes nobody wait who is to be let in.
        private readonly Pauses _restoring = new();
        private readonly Pauses _restricting = new();

        // Set when a fail-open checkpoint (or the enable journal) could not be written, so the file is
        // behind the in-memory state. A stale active journal left there would act again after a
        // restart, so the schedule tick keeps rewriting the in-memory state, with the same backoff as
        // restores, until a save lands. Every successful save clears it. Changed under _gate.
        private volatile bool _journalDirty;
        // Whom the file read at the start was giving their access back when the server stopped or the drive
        // was full, with the number of saves noted then. Changed under _gate, or by that read.
        private (string UserId, uint Saves)? _cutShort;
        // The lists may name somebody who has their access again, or who has become an administrator without getting it back:
        // before this start, or because Jellyfin could not store it. Looking reads everybody on them, so the tick does so
        // only then.
        private volatile bool _lookAtLists = true;
        // Consecutive tick rewrites of a dirty journal that failed; changed under _gate.
        private int _journalFailureStreak;
        // UTC ticks before which the schedule tick skips the dirty-journal rewrite; 0 = retry now.
        private long _journalRetryNotBeforeTicks;

        public MaintenanceModeService(IUserManager userManager, ISessionManager sessionManager, IApplicationPaths appPaths, Logger logger)
            : this(userManager, sessionManager, appPaths, logger, TimeProvider.System)
        {
        }

        internal MaintenanceModeService(IUserManager userManager, ISessionManager sessionManager, IApplicationPaths appPaths, Logger logger, TimeProvider timeProvider)
        {
            _timeProvider = timeProvider;
            _userManager = userManager;
            _sessionManager = sessionManager;
            _logger = logger;
            var dir = Path.Combine(appPaths.PluginsPath, "configurations", "Jellyfin.Plugin.JellyfinEnhanced");
            Directory.CreateDirectory(dir);
            _stateFilePath = Path.Combine(dir, "maintenance-state.json");
            // Both live as long as the server.
            _userManager.OnUserUpdated += OnUserUpdated;
        }

        /// <summary>
        /// Jellyfin saved an account. Somebody on the lists who has their access again was let in by an administrator: from
        /// then on it is not JE's to give back, or a later ban would be undone when the window ends. Somebody who was made
        /// an administrator gets back what JE took. This runs inside every save, JE's own under <see cref="_gate"/> too, so
        /// it only looks, and a task does the rest.
        /// </summary>
        private void OnUserUpdated(object? sender, GenericEventArgs<User> e)
        {
            if (NoLongerTaken(LoadState(), e.Argument) != default) _ = Task.Run(() => FollowUserAsync(e.Argument.Id));
        }

        private static (bool Account, bool Remote) NoLongerTaken(MaintenanceState state, User user)
        {
            var id = user.Id.ToString();
            var administrator = user.HasPermission(PermissionKind.IsAdministrator);
            return (state.AccountDisabledUserIds.Contains(id) && (administrator || !user.HasPermission(PermissionKind.IsDisabled)),
                state.RemoteDisabledUserIds.Contains(id) && (administrator || user.HasPermission(PermissionKind.EnableRemoteAccess)));
        }

        private async Task FollowUserAsync(Guid userId)
        {
            await _gate.WaitAsync().ConfigureAwait(false);
            try
            {
                var state = LoadState();
                var id = userId.ToString();
                if (!state.AccountDisabledUserIds.Contains(id) && !state.RemoteDisabledUserIds.Contains(id)) return;
                // As they are now: JE may have had its turn since.
                if (_userManager.GetUserById(userId) is not { } user) return;
                var (account, remote) = NoLongerTaken(state, user);
                if (account || remote) await RestoreUsersAsync(state, account ? [id] : [], remote ? [id] : [], failOpen: true).ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                _lookAtLists = true;
                _logger.Warning($"[Maintenance] Could not follow a change of user {userId}: {ex.Message}");
            }
            finally
            {
                _gate.Release();
            }
        }

        public MaintenanceState GetStatus()
        {
            var state = LoadState();
            if (IsExpired(state))
            {
                if (Interlocked.Exchange(ref _expiryStarted, 1) == 0) _ = Task.Run(ExpireFromStatusAsync);
                return new MaintenanceState { IsActive = false };
            }
            return state;
        }

        private async Task ExpireFromStatusAsync()
        {
            try
            {
                await ExpireIfDueAsync().ConfigureAwait(false);
            }
            finally
            {
                Volatile.Write(ref _expiryStarted, 0);
            }
        }

        /// <summary>The pauses between the tries of something Jellyfin could not store.</summary>
        private sealed class Pauses
        {
            /// <summary>Consecutive passes over the users that left somebody out; changed under <see cref="_gate"/>.</summary>
            public int Failures;

            /// <summary>UTC ticks before which the schedule tick does not try again; 0 = at once.</summary>
            public long NotBeforeTicks;
        }

        private bool IsDue(Pauses pauses)
            => _timeProvider.GetUtcNow().UtcTicks >= Interlocked.Read(ref pauses.NotBeforeTicks);

        // While the settings cannot be read no window ends by itself, and nobody is given their access back.
        private static bool AreSettingsUnknown => JellyfinEnhanced.Instance?.Configuration is { IsStandIn: true };

        private static bool IsExpired(MaintenanceState state)
            => state.IsActive && state.EndsAt.HasValue && DateTime.UtcNow >= state.EndsAt.Value && !AreSettingsUnknown;

        private static bool HasPendingRestores(MaintenanceState state)
            => state.AccountDisabledUserIds.Count > 0 || state.RemoteDisabledUserIds.Count > 0;

        /// <summary>
        /// Same expiry check as <see cref="GetStatus"/>, but awaits the disable so the caller
        /// (the schedule tick) sees the settled state instead of racing the background restore.
        /// </summary>
        public async Task<MaintenanceState> ExpireIfDueAsync()
        {
            if (AreSettingsUnknown) return LoadState();
            if (_journalDirty) await RetryDirtyJournalAsync().ConfigureAwait(false);
            var current = LoadState();
            // A window that ran out always ends; a pending restore waits out its retry backoff.
            if (IsExpired(current) || (!current.IsActive && HasPendingRestores(current) && IsDue(_restoring)))
            {
                // Re-checked under the gate: an admin may have re-enabled with a new end time meanwhile.
                await DisableCoreAsync(state => IsExpired(state) || !state.IsActive, "Timed window reached its end or restoration pending", false).ConfigureAwait(false);
            }
            else if (Unfinished(current, atOnce: false) != default)
            {
                await _gate.WaitAsync().ConfigureAwait(false);
                try
                {
                    // Read again: the end of the window or another tick may have been first.
                    await FinishOpeningAsync(LoadState(), atOnce: false).ConfigureAwait(false);
                }
                finally
                {
                    _gate.Release();
                }
            }
            return LoadState();
        }

        /// <summary>
        /// Those on the restore lists from whom the open window takes nothing: giving their access back failed when it
        /// opened, and it can stay open for good.
        /// </summary>
        /// <param name="state">The state with the lists.</param>
        /// <param name="look">Whether to add those who are <see cref="NoLongerTaken(string)"/>.</param>
        private (List<string> Accounts, List<string> Remote) Leftovers(MaintenanceState state, bool look = false)
        {
            if (!state.IsActive) return (new(), new());
            var (accounts, remote) = Takes(state.Action);
            bool Spared(string id) => !Guid.TryParse(id, out var userId) || !IsUserAffected(state, userId);
            var seen = look ? state.AccountDisabledUserIds.Union(state.RemoteDisabledUserIds).ToDictionary(id => id, NoLongerTaken) : [];
            return (state.AccountDisabledUserIds.Where(id => !accounts || Spared(id) || seen.GetValueOrDefault(id).Account).ToList(),
                state.RemoteDisabledUserIds.Where(id => !remote || Spared(id) || seen.GetValueOrDefault(id).Remote).ToList());
        }

        /// <summary>What a user on the lists has again, as Jellyfin has them now; an administrator is to have it all.</summary>
        private (bool Account, bool Remote) NoLongerTaken(string id)
        {
            try
            {
                if (!Guid.TryParse(id, out var userId) || _userManager.GetUserById(userId) is not { } user) return default;
                if (user.HasPermission(PermissionKind.IsAdministrator)) return (true, true);
                return _userManager.GetUserDto(user, string.Empty).Policy is { } policy ? (!policy.IsDisabled, policy.EnableRemoteAccess) : default;
            }
            catch (Exception ex)
            {
                _lookAtLists = true;
                _logger.Debug($"[Maintenance] Could not read user {id}: {ex.Message}");
                return default;
            }
        }

        private bool HasLeftovers(MaintenanceState state)
        {
            if (_lookAtLists && HasPendingRestores(state)) return true;
            var (accounts, remote) = Leftovers(state);
            return accounts.Count > 0 || remote.Count > 0;
        }

        private static (bool Accounts, bool Remote) Takes(string action)
            => (action is "disable_accounts" or "both", action is "disable_remote" or "both");

        /// <summary>Whether there is access to give back or to take away in the open window, and it is time to try.</summary>
        private (bool Restore, bool Restrict) Unfinished(MaintenanceState state, bool atOnce)
            => !state.IsActive ? default
                : ((atOnce || IsDue(_restoring)) && HasLeftovers(state), (atOnce || IsDue(_restricting)) && state.NotAppliedUserIds.Count > 0);

        /// <summary>
        /// Does what Jellyfin could not store when the window opened. Runs under <see cref="_gate"/>. Nobody else is
        /// looked at: somebody an administrator let in during the window stays in.
        /// </summary>
        private async Task FinishOpeningAsync(MaintenanceState state, bool atOnce)
        {
            var (restore, restrict) = Unfinished(state, atOnce);
            if (restore)
            {
                var look = _lookAtLists;
                _lookAtLists = false;
                var (accounts, remote) = Leftovers(state, look);
                await RestoreUsersAsync(state, accounts, remote, failOpen: true).ConfigureAwait(false);
            }

            if (!restrict) return;
            var left = state.NotAppliedUserIds.Count;
            try
            {
                var (accounts, remote) = Takes(state.Action);
                state.NotAppliedUserIds = await TakeAccessAsync(state, state.NotAppliedUserIds.Where(id => Guid.TryParse(id, out _)).Select(Guid.Parse), accounts, remote).ConfigureAwait(false);
                left = state.NotAppliedUserIds.Count;
                Checkpoint(state, failOpen: true);
            }
            finally
            {
                RecordRetryOutcome(_restricting, left, "restricted");
            }
        }

        /// <param name="action">"none" | "disable_accounts" | "disable_remote" | "both"</param>
        /// <param name="affectedUserIds">Specific user IDs to affect; null or empty = all non-admin users.</param>
        /// <param name="notificationMessage">Popup text kept on the state for the playback reminder.</param>
        public Task EnableAsync(string message, int durationMinutes, string action, List<string>? affectedUserIds, string? notificationMessage = null)
            => EnableCoreAsync(message, notificationMessage, action, affectedUserIds, "manual", durationMinutes, null);

        /// <summary>
        /// Enable (or keep enabled) on behalf of the daily schedule; the window end is absolute rather
        /// than a duration from now, so a tick that runs mid-window still ends at the configured time.
        /// Safe to call every tick: when nothing changed it is a no-op. A manual window always wins:
        /// when one is active (checked under the gate) nothing happens.
        /// </summary>
        /// <returns>True when this call opened a new window (the caller announces it).</returns>
        public Task<bool> EnableScheduledAsync(string message, string? notificationMessage, string action, List<string>? affectedUserIds, DateTime windowEndUtc)
            => EnableCoreAsync(message, notificationMessage, action, affectedUserIds, "schedule", 0, windowEndUtc);

        /// <returns>True when maintenance was inactive before this call and is now active.</returns>
        private async Task<bool> EnableCoreAsync(string message, string? notificationMessage, string action, List<string>? affectedUserIds,
            string source, int durationMinutes, DateTime? fixedEndsAtUtc)
        {
            await _gate.WaitAsync().ConfigureAwait(false);
            try
            {
                var current = LoadState();
                var wasActive = current.IsActive;
                if (source == "schedule")
                {
                    // Manual always wins; an occurrence an admin ended early stays ended.
                    if (wasActive && current.Source != "schedule") return false;
                    if (!wasActive && current.SkippedScheduledWindowEnd == fixedEndsAtUtc) return false;
                }
                await EnableLockedAsync(message, notificationMessage, action, affectedUserIds, source, durationMinutes, fixedEndsAtUtc).ConfigureAwait(false);
                return !wasActive;
            }
            finally
            {
                _gate.Release();
            }
        }

        private async Task EnableLockedAsync(string message, string? notificationMessage, string action, List<string>? affectedUserIds,
            string source, int durationMinutes, DateTime? fixedEndsAtUtc)
        {
            message ??= string.Empty;
            notificationMessage ??= string.Empty;
            action ??= "disable_accounts";

            var currentState = LoadState();
            var loadError = _stateLoadError;
            if (loadError != null)
                throw new InvalidOperationException($"Maintenance state could not be loaded ({loadError}); repair or remove maintenance-state.json before enabling maintenance.");
            if (!currentState.IsActive && HasPendingRestores(currentState))
            {
                await RestoreUsersAsync(currentState, failOpen: false).ConfigureAwait(false);
                LogCarriedRestores(currentState);
            }
            if (currentState.IsActive)
            {
                bool sameAction = currentState.Action == action;
                bool sameTargets = AffectedUserSetsEqual(currentState.RequestedAffectedUserIds, affectedUserIds);
                if (sameAction && sameTargets)
                {
                    // An administrator who asks again does not wait for the next retry. The schedule asks on every tick.
                    if (source == "manual") await FinishOpeningAsync(currentState, atOnce: true).ConfigureAwait(false);

                    // Nothing about who's affected changed - just update message/duration/source.
                    DateTime? newEndsAt;
                    if (fixedEndsAtUtc.HasValue)
                    {
                        newEndsAt = fixedEndsAtUtc;
                    }
                    else if (currentState.Source == "manual" && currentState.RequestedDurationMinutes == durationMinutes)
                    {
                        // Same duration as last time: keep the running clock. The config page
                        // re-sends Enable on every save, and an unrelated setting change must
                        // not silently extend the window.
                        newEndsAt = currentState.EndsAt;
                    }
                    else
                    {
                        newEndsAt = durationMinutes > 0 ? DateTime.UtcNow.AddMinutes(durationMinutes) : null;
                    }

                    bool changed = currentState.Message != message
                        || currentState.NotificationMessage != notificationMessage
                        || currentState.EndsAt != newEndsAt
                        || currentState.Source != source
                        || currentState.RequestedDurationMinutes != durationMinutes;
                    if (!changed) return;

                    currentState.Message = message;
                    currentState.NotificationMessage = notificationMessage;
                    currentState.EndsAt = newEndsAt;
                    currentState.Source = source;
                    currentState.RequestedDurationMinutes = durationMinutes;
                    SaveState(currentState);
                    _logger.Info("[Maintenance] Message/duration updated (already active).");
                    return;
                }

                // Action or affected-user selection changed while already active - a save-only
                // "update the message" shortcut here previously left this permanently stuck at
                // whatever was first applied, silently ignoring every checkbox change afterward.
                // Undo whatever this instance previously applied, then fall through to re-apply
                // fresh against the new action/target below.
                _logger.Info("[Maintenance] Action/targets changed while active - reconciling.");
                // Until restoration completes this is a pending transition, not
                // a fully applied active window. A retry of the old selection
                // must reapply it rather than take the same-target shortcut.
                currentState.IsActive = false;
                SaveState(currentState);
                _restoring.Failures = 0; // A first try for most of them, as at the end of a window.
                await RestoreUsersAsync(currentState, failOpen: false).ConfigureAwait(false);
                LogCarriedRestores(currentState);
            }

            var (doAccounts, doRemote) = Takes(action);

            // Build the target user set: all non-admin users, filtered to the selection
            var allNonAdmin = _userManager.GetUsers()
                .Where(u => !u.HasPermission(PermissionKind.IsAdministrator))
                .ToList();

            IEnumerable<User> targetUsers;
            if (affectedUserIds == null || affectedUserIds.Count == 0)
            {
                targetUsers = allNonAdmin;
            }
            else
            {
                var idSet = affectedUserIds
                    .Select(s => Guid.TryParse(s, out var g) ? g : Guid.Empty)
                    .Where(g => g != Guid.Empty)
                    .ToHashSet();
                targetUsers = allNonAdmin.Where(u => idSet.Contains(u.Id));
            }

            // The journal is the still-inactive state. Any restores carried over from an earlier window
            // stay on it, and each user is added and saved before Jellyfin is asked to disable them, so a
            // failure or crash part-way leaves an inactive state listing everyone to restore.
            var accountDisabled = currentState.AccountDisabledUserIds;
            var remoteDisabled  = currentState.RemoteDisabledUserIds;

            // Refuse policy mutations if the restoration journal is already
            // unwritable. Host policy commits and this file cannot share a
            // transaction, but an existing filesystem failure is detectable.
            SaveState(currentState);

            var notApplied = await TakeAccessAsync(currentState, targetUsers.Select(u => u.Id), doAccounts, doRemote).ConfigureAwait(false);
            _restricting.Failures = 0; // A new window does not go on with the pauses of the one before.
            RecordRetryOutcome(_restricting, notApplied.Count, "restricted");

            var newState = new MaintenanceState
            {
                IsActive = true,
                Message  = message,
                NotificationMessage = notificationMessage,
                Action   = action,
                Source   = source,
                StartedAt = DateTime.UtcNow,
                EndsAt   = fixedEndsAtUtc ?? (durationMinutes > 0 ? DateTime.UtcNow.AddMinutes(durationMinutes) : null),
                RequestedDurationMinutes = durationMinutes,
                AccountDisabledUserIds = accountDisabled,
                RemoteDisabledUserIds  = remoteDisabled,
                NotAppliedUserIds = notApplied,
                RequestedAffectedUserIds = affectedUserIds
            };

            try
            {
                SaveState(newState);
            }
            catch (Exception)
            {
                // No window then: the next tick gives everybody on the journal their access back.
                KeepInMemory(currentState);
                throw;
            }

            _logger.Info($"[Maintenance Mode] Enabled. Source={source}, Action={action}, " +
                $"AccountsDisabled={accountDisabled.Count}, RemoteDisabled={remoteDisabled.Count}" +
                (newState.EndsAt.HasValue ? $", EndsAt={newState.EndsAt.Value:u}" : string.Empty));
        }

        /// <summary>
        /// Takes the access of these users away, one after the other. Each is put on the lists of <paramref name="state"/>
        /// and saved before Jellyfin is asked: when the server stops in between, the lists name somebody too many, whom a
        /// restore finds unchanged, and never somebody too few, who would stay locked out.
        /// </summary>
        /// <returns>The users Jellyfin could not do it for.</returns>
        private async Task<List<string>> TakeAccessAsync(MaintenanceState state, IEnumerable<Guid> userIds, bool accounts, bool remote)
        {
            var notApplied = new List<string>();
            void Failed(string id, string message)
            {
                notApplied.Add(id);
                // While the window is open these are retries, which are counted in one line.
                if (state.IsActive) _logger.Debug(message);
                else _logger.Error(message);
            }

            foreach (var userId in userIds)
            {
                var id = userId.ToString();
                string name;
                bool account, remoteAccess;
                try
                {
                    if (LeftToTake(userId, accounts, remote) is not { } found) continue;
                    (name, _, account, remoteAccess) = found;
                }
                catch (Exception ex)
                {
                    Failed(id, $"[Maintenance] Failed to read user {id}: {ex.Message}");
                    continue;
                }

                AddToLists(state, id, account, remoteAccess);
                try
                {
                    SaveState(state);
                }
                catch (Exception)
                {
                    // Nobody is locked out without a record. Those before are on the one in memory, and the next tick restores them.
                    TakeOffLists(state, id, account, remoteAccess);
                    KeepInMemory(state);
                    throw;
                }

                try
                {
                    // Again, as saving took a moment and the write replaces the whole policy: what an administrator saved
                    // meanwhile is kept. Only changes JE makes itself may be undone later.
                    if (LeftToTake(userId, account, remoteAccess) is not { } now)
                    {
                        TakeOffLists(state, id, account, remoteAccess);
                        continue;
                    }

                    TakeOffLists(state, id, account && !now.Account, remoteAccess && !now.Remote);
                    if (now.Account) now.Policy.IsDisabled = true;
                    if (now.Remote) now.Policy.EnableRemoteAccess = false;
                    await _userManager.UpdatePolicyAsync(userId, now.Policy).ConfigureAwait(false);
                    _logger.Info($"[Maintenance] Updated user '{name}'" +
                        $"{(now.Account ? " (account disabled)" : "")}" +
                        $"{(now.Remote ? " (remote disabled)" : "")}");
                }
                catch (Exception ex)
                {
                    Failed(id, $"[Maintenance] Failed to update user '{name}': {ex.Message}");
                    // A failed update must not grant access on a later disable. But Jellyfin can have stored
                    // the policy and failed after that: only who is seen to have kept their access comes off.
                    if (HasKeptAccess(userId, account, remoteAccess)) TakeOffLists(state, id, account, remoteAccess);
                }
            }

            return notApplied;
        }

        /// <summary>
        /// What there is to take from a user as Jellyfin has them now, with their policy; null when there is nothing, or
        /// when they are gone or an administrator. A list of users does not follow what is saved after it was read.
        /// </summary>
        private (string Name, UserPolicy Policy, bool Account, bool Remote)? LeftToTake(Guid userId, bool accounts, bool remote)
        {
            var user = _userManager.GetUserById(userId);
            if (user == null || user.HasPermission(PermissionKind.IsAdministrator)) return null;
            var policy = _userManager.GetUserDto(user, string.Empty).Policy;
            if (policy == null) return null;
            accounts &= !policy.IsDisabled;
            remote &= policy.EnableRemoteAccess;
            return accounts || remote ? (user.Username, policy, accounts, remote) : null;
        }

        private bool HasKeptAccess(Guid userId, bool account, bool remote)
        {
            try
            {
                return LeftToTake(userId, account, remote) != null;
            }
            catch (Exception)
            {
                return false;
            }
        }

        private static void AddToLists(MaintenanceState state, string id, bool account, bool remote)
        {
            if (account && !state.AccountDisabledUserIds.Contains(id)) state.AccountDisabledUserIds.Add(id);
            if (remote && !state.RemoteDisabledUserIds.Contains(id)) state.RemoteDisabledUserIds.Add(id);
        }

        private static void TakeOffLists(MaintenanceState state, string id, bool account, bool remote)
        {
            if (account) state.AccountDisabledUserIds.Remove(id);
            if (remote) state.RemoteDisabledUserIds.Remove(id);
        }

        /// <param name="includeScheduled">
        /// False when the caller means "manual maintenance off" (the config page toggle while the
        /// schedule is on): a window the schedule started keeps running, otherwise saving any
        /// unrelated setting would end it. True ends a scheduled window too, and the schedule then
        /// skips the rest of that occurrence instead of reopening it on the next tick.
        /// </param>
        public Task DisableAsync(bool includeScheduled = true)
            => DisableCoreAsync(state =>
            {
                if (includeScheduled || state.Source != "schedule") return true;
                _logger.Info("[Maintenance] Active window was started by the schedule - leaving it running (turn the schedule off to end it early).");
                return false;
            }, null, true);

        /// <summary>
        /// Ends the active window only if the schedule started it. The schedule tick decides from a
        /// snapshot, so the source is re-checked under the gate: a manual enable that landed in
        /// between must not be switched off by the schedule.
        /// </summary>
        public Task DisableScheduledWindowAsync(string reason)
            => DisableCoreAsync(state => state.Source == "schedule", reason, false);

        /// <param name="shouldDisable">Evaluated under the gate against the current active state.</param>
        /// <param name="reason">Logged when the disable goes ahead; null for none.</param>
        /// <param name="explicitEnd">An admin ended it (API / config page): a scheduled occurrence ended
        /// this way is remembered so the schedule does not reopen it until the next day.</param>
        private async Task DisableCoreAsync(Func<MaintenanceState, bool> shouldDisable, string? reason, bool explicitEnd)
        {
            await _gate.WaitAsync().ConfigureAwait(false);
            try
            {
                var state = LoadState();
                // An administrator must not hear that everybody has their account back when it is not known who is locked.
                if (explicitEnd && _stateLoadError is { } loadError)
                    throw new InvalidOperationException($"Maintenance state could not be loaded ({loadError}), so nobody was given their account back.");
                if (!state.IsActive)
                {
                    // Callers that saw the window expire while another ended it arrive here too; only
                    // an administrator's disable skips the retry backoff.
                    if (HasPendingRestores(state) && (explicitEnd || IsDue(_restoring)))
                        await RestoreUsersAsync(state, failOpen: true).ConfigureAwait(false);
                    _logger.Info("[Maintenance] Already inactive - skipping disable.");
                    return;
                }
                if (!shouldDisable(state)) return;
                if (reason != null) _logger.Info($"[Maintenance] {reason} - disabling.");
                // For most this is the first try: they do not go on with the pauses of somebody left over from before.
                _restoring.Failures = 0;
                // Persist restoration intent before touching policies. Failed users
                // remain on this inactive state so the next tick/restart retries.
                // An unwritable state file must not keep users locked out: the
                // pending list is then kept in memory and restoration goes ahead.
                state.IsActive = false;
                state.SkippedScheduledWindowEnd = explicitEnd && state.Source == "schedule" ? state.EndsAt : null;
                Checkpoint(state, failOpen: true);

                // A timed manual window that ran out must also clear the admin toggle, or the config
                // page would still show it checked and the next save would re-enable it. Cleared before
                // the restore so public-config stops reporting maintenance as soon as the state flips.
                if (state.Source == "manual")
                {
                    ClearManualConfigFlag();
                }

                await RestoreUsersAsync(state, failOpen: true).ConfigureAwait(false);
                _logger.Info($"[Maintenance Mode] Disabled (was {state.Source}).");
            }
            finally
            {
                _gate.Release();
            }
        }

        private void ClearManualConfigFlag()
        {
            try
            {
                var plugin = JellyfinEnhanced.Instance;
                if (plugin == null) return;
                // Read, cleared and saved inside the configuration write lock, so a save or Media Tags patch
                // swapping the configuration at the same moment cannot put the toggle back (or lose this write).
                // Lock order: _gate, then the configuration lock; no configuration write waits for _gate.
                var cleared = plugin.UpdateConfiguration(
                    cfg =>
                    {
                        if (!cfg.MaintenanceModeEnabled) return null;
                        cfg.MaintenanceModeEnabled = false;
                        return cfg;
                    },
                    fullSave: false);
                if (cleared) _logger.Info("[Maintenance] Cleared the 'Enable Maintenance Mode' setting.");
                else if (AreSettingsUnknown) _logger.Warning("[Maintenance] The 'Enable Maintenance Mode' setting is still on in the settings file, which cannot be read. Switch it off once it can: until then every page shows that maintenance is on.");
            }
            catch (Exception ex)
            {
                _logger.Warning($"[Maintenance] Could not clear the enable setting: {ex.Message}");
            }
        }

        /// <summary>
        /// True when <paramref name="userId"/> falls inside the state's affected-user selection
        /// (null/empty selection = every non-admin user). Admin checks are the caller's job.
        /// </summary>
        public static bool IsUserAffected(MaintenanceState state, Guid userId)
        {
            var selection = state.RequestedAffectedUserIds;
            if (selection == null || selection.Count == 0) return true;
            foreach (var id in selection)
            {
                if (Guid.TryParse(id, out var g) && g == userId) return true;
            }
            return false;
        }

        /// <summary>
        /// Parses the stored MaintenanceModeAffectedUsers setting ("all" or a JSON array of user id
        /// strings) into the shape EnableAsync expects (null = all non-admin users).
        /// </summary>
        /// <returns>False when it says neither: that is no permission to lock out everybody.</returns>
        public static bool TryParseAffectedUsersSetting(string? value, out List<string>? userIds)
        {
            userIds = null;
            if (string.IsNullOrWhiteSpace(value) || value.Trim().Equals("all", StringComparison.OrdinalIgnoreCase)) return true;
            try
            {
                var ids = JsonConvert.DeserializeObject<List<string>>(value);
                if (ids == null) return false;
                if (ids.Count > 0) userIds = ids;
                return true;
            }
            catch (JsonException)
            {
                return false;
            }
        }

        // ── Message formatting (countdown tokens) ──────────────────────────────

        /// <summary>"1h 05m" / "12m"; minutes are rounded up so the last minute never reads "0m".</summary>
        public static string FormatCountdown(TimeSpan remaining)
        {
            var totalMinutes = Math.Max(0, (int)Math.Ceiling(remaining.TotalMinutes));
            var h = totalMinutes / 60;
            var m = totalMinutes % 60;
            return h > 0 ? $"{h}h {m:D2}m" : $"{m}m";
        }

        /// <summary>
        /// Replaces {countdown} (time remaining) and {ends_at} (server-local end time) in a message.
        /// With an end time but no {countdown} token the remaining time is appended, so the plain
        /// default messages still tell the user when maintenance ends. Mirrored client-side in
        /// plugin.js (formatMaintenanceText) for the banner.
        /// </summary>
        public static string FormatMessage(string? text, DateTime? endsAtUtc)
        {
            text ??= string.Empty;
            if (!endsAtUtc.HasValue)
            {
                return ReplaceToken(ReplaceToken(text, "{countdown}", string.Empty), "{ends_at}", string.Empty).Trim();
            }
            var countdown = FormatCountdown(endsAtUtc.Value - DateTime.UtcNow);
            var endsAtLocal = endsAtUtc.Value.ToLocalTime().ToString("HH:mm", CultureInfo.InvariantCulture);
            bool hasToken = text.Contains("{countdown}", StringComparison.OrdinalIgnoreCase);
            var result = ReplaceToken(ReplaceToken(text, "{countdown}", countdown), "{ends_at}", endsAtLocal).Trim();
            return hasToken ? result : $"{result} Time remaining: {countdown}.".Trim();
        }

        private static string ReplaceToken(string text, string token, string value)
            => text.Replace(token, value, StringComparison.OrdinalIgnoreCase);

        // ── Session messaging ─────────────────────────────────────────────────

        /// <summary>
        /// Sends the maintenance popup to every signed-in session. Shared by the admin Broadcast
        /// endpoint and the schedule's window-start announcement; tokens are resolved against the
        /// current state's end time.
        /// </summary>
        public async Task<(int Sent, int Skipped, List<string> Errors)> BroadcastAsync(string? header, string text, long timeoutMs, string controllingSessionId)
        {
            var state = LoadState();
            var command = new MessageCommand
            {
                Header = string.IsNullOrWhiteSpace(header) ? DefaultHeader : header,
                Text = FormatMessage(text, state.IsActive ? state.EndsAt : null),
                TimeoutMs = timeoutMs > 0 ? timeoutMs : 30000
            };

            var sent = 0; var skipped = 0; var errors = new List<string>();
            foreach (var session in _sessionManager.Sessions)
            {
                if (string.IsNullOrWhiteSpace(session.UserName) ||
                    string.Equals(session.UserName, "Unknown", StringComparison.OrdinalIgnoreCase))
                { skipped++; continue; }
                try
                {
                    await _sessionManager.SendMessageCommand(controllingSessionId, session.Id, command, CancellationToken.None).ConfigureAwait(false);
                    sent++;
                }
                catch (Exception ex)
                {
                    skipped++;
                    errors.Add($"{session.UserName}: {ex.Message}");
                }
            }
            return (sent, skipped, errors);
        }

        /// <summary>Sends the maintenance popup to one session, with tokens resolved. Used by the playback reminder.</summary>
        public Task SendToSessionAsync(string sessionId, string text, DateTime? endsAtUtc, long timeoutMs)
        {
            var command = new MessageCommand
            {
                Header = DefaultHeader,
                Text = FormatMessage(text, endsAtUtc),
                TimeoutMs = timeoutMs
            };
            return _sessionManager.SendMessageCommand(string.Empty, sessionId, command, CancellationToken.None);
        }

        /// <summary>
        /// Reverts whatever account/remote-access changes a given state recorded as applied.
        /// Used both by DisableAsync (turning maintenance mode off entirely) and by EnableAsync
        /// (reconciling a changed Action/target selection while still active) - callers own
        /// updating IsActive/persisting the resulting state themselves.
        /// </summary>
        /// <param name="failOpen">
        /// True on the disable/expiry path: a journal write failure is logged and restoration carries
        /// on with the pending list kept in memory. False on the enable path, where it aborts the
        /// transition before a new window can be applied.
        /// </param>
        private Task RestoreUsersAsync(MaintenanceState state, bool failOpen)
            => RestoreUsersAsync(state, state.AccountDisabledUserIds, state.RemoteDisabledUserIds, failOpen);

        /// <summary>The same for some of those on the lists: whose account and whose remote access to give back.</summary>
        private async Task RestoreUsersAsync(MaintenanceState state, IEnumerable<string> accountIds, IEnumerable<string> remoteIds, bool failOpen)
        {
            var failed = 0;
            void Failed(string id, Exception ex)
            {
                failed++;
                _lookAtLists = true;
                var message = $"[Maintenance] Failed to restore user {id}: {ex.Message}";
                if (_restoring.Failures == 0) _logger.Error(message);
                else _logger.Debug(message);
            }

            var accountSet = new HashSet<string>(accountIds);
            var remoteSet  = new HashSet<string>(remoteIds);
            var ids = accountSet.Union(remoteSet).ToList();

            foreach (var idStr in ids)
            {
                bool account = accountSet.Contains(idStr), remote = remoteSet.Contains(idStr);
                if (Guid.TryParse(idStr, out var userId))
                {
                    uint? saves;
                    try
                    {
                        saves = LeftToRestore(userId, account, remote)?.User.RowVersion;
                    }
                    catch (Exception ex)
                    {
                        Failed(idStr, ex);
                        continue;
                    }

                    if (_cutShort?.UserId == idStr)
                    {
                        // Jellyfin counts the saves of an account. The first after that note gave the access back, so
                        // with a second one it was taken away again since, and not by JE.
                        if (saves > _cutShort.Value.Saves + 1)
                        {
                            _logger.Warning($"[Maintenance] User {idStr} had their access back before the server stopped, and it was taken away since - leaving it.");
                            saves = null;
                        }

                        _cutShort = null;
                    }

                    if (saves != null)
                    {
                        // Saved before Jellyfin is asked, with those restored so far off the lists. On the enable path
                        // persistence failures abort the transition rather than being swallowed as policy failures.
                        (state.RestoringUserId, state.RestoringUserSaves) = (idStr, saves.Value);
                        Checkpoint(state, failOpen);
                        (state.RestoringUserId, state.RestoringUserSaves) = (null, 0);
                        try
                        {
                            // Again, as saving took a moment and the write replaces the whole policy.
                            if (LeftToRestore(userId, account, remote) is { } now)
                            {
                                if (account) now.Policy.IsDisabled = false;
                                if (remote) now.Policy.EnableRemoteAccess = true;
                                await _userManager.UpdatePolicyAsync(userId, now.Policy).ConfigureAwait(false);
                                _logger.Info($"[Maintenance] Restored user '{now.User.Username}'");
                            }
                        }
                        catch (Exception ex)
                        {
                            Failed(idStr, ex);
                            continue;
                        }
                    }
                }

                TakeOffLists(state, idStr, account, remote);
            }

            if (ids.Count > 0) Checkpoint(state, failOpen);
            RecordRetryOutcome(_restoring, failed, "restored");
        }

        /// <summary>
        /// A user from whom something of this is still taken, with their policy. Null when they have it all: it was never
        /// taken, or given back already. A deleted user or one without a policy has nothing left to restore either; that
        /// keeps them from staying on the list forever.
        /// </summary>
        private (User User, UserPolicy Policy)? LeftToRestore(Guid userId, bool account, bool remote)
        {
            var user = _userManager.GetUserById(userId);
            if (user == null)
            {
                _logger.Warning($"[Maintenance] User {userId} no longer exists - dropping it from the restore list.");
                return null;
            }

            var policy = _userManager.GetUserDto(user, string.Empty).Policy;
            if (policy == null)
            {
                _logger.Warning($"[Maintenance] User '{user.Username}' has no policy - dropping it from the restore list.");
                return null;
            }

            return (account && policy.IsDisabled) || (remote && !policy.EnableRemoteAccess) ? (user, policy) : null;
        }

        /// <summary>
        /// Updates the failure streak and the next automatic retry time after a pass over the users.
        /// A clean pass resets both; a failing one doubles the wait (none for the first retry, then
        /// 30 s up to an hour) and, after the first failure of the streak, logs one Warning.
        /// </summary>
        /// <param name="pauses">The pauses of this kind of pass.</param>
        /// <param name="failed">Users this pass could not change.</param>
        /// <param name="what">What was to be done with them, for the log.</param>
        private void RecordRetryOutcome(Pauses pauses, int failed, string what)
        {
            if (failed == 0)
            {
                pauses.Failures = 0;
                Interlocked.Exchange(ref pauses.NotBeforeTicks, 0);
                return;
            }

            pauses.Failures++;
            var delay = TimeSpan.Zero;
            if (pauses.Failures > 1)
            {
                delay = RetryDelay(pauses.Failures - 2);
                _logger.Warning($"[Maintenance] {failed} user(s) still could not be {what} (attempt {pauses.Failures}); " +
                    $"retrying in {delay.TotalMinutes.ToString("0.#", CultureInfo.InvariantCulture)} min.");
            }

            Interlocked.Exchange(ref pauses.NotBeforeTicks, (_timeProvider.GetUtcNow() + delay).UtcTicks);
        }

        /// <summary>The retry wait after <paramref name="doublings"/> doublings of 30 s, capped at an hour.</summary>
        private static TimeSpan RetryDelay(int doublings)
            => TimeSpan.FromTicks(Math.Min(RestoreRetryBaseDelay.Ticks << Math.Min(doublings, 20), RestoreRetryMaxDelay.Ticks));

        /// <summary>
        /// Rewrites the in-memory state after a fail-open checkpoint could not save it, so a stale
        /// journal on disk cannot re-disable or re-restore users after a restart. The first rewrite
        /// runs on the next tick, then the wait doubles from 30 s up to an hour. The original write
        /// failure was already logged at Error, so each failed rewrite logs one Warning.
        /// </summary>
        private async Task RetryDirtyJournalAsync()
        {
            if (_timeProvider.GetUtcNow().UtcTicks < Interlocked.Read(ref _journalRetryNotBeforeTicks)) return;
            await _gate.WaitAsync().ConfigureAwait(false);
            try
            {
                var cached = _cached;
                if (!_journalDirty || cached == null) return;
                try
                {
                    WriteState(cached);
                }
                catch (Exception ex)
                {
                    _journalFailureStreak++;
                    var delay = RetryDelay(_journalFailureStreak - 1);
                    Interlocked.Exchange(ref _journalRetryNotBeforeTicks, (_timeProvider.GetUtcNow() + delay).UtcTicks);
                    _logger.Warning($"[Maintenance] The maintenance state still could not be saved (attempt {_journalFailureStreak}): {ex.Message}; " +
                        $"retrying in {delay.TotalMinutes.ToString("0.#", CultureInfo.InvariantCulture)} min.");
                    return;
                }
                _logger.Info("[Maintenance] Saved the maintenance state that a failed write had left only in memory.");
            }
            finally
            {
                _gate.Release();
            }
        }

        /// <summary>
        /// Restores that still failed stay on the journal and are carried into the window being
        /// opened, so they are tried again instead of blocking every future window.
        /// </summary>
        private void LogCarriedRestores(MaintenanceState state)
        {
            if (!HasPendingRestores(state)) return;
            _logger.Warning($"[Maintenance] {state.AccountDisabledUserIds.Union(state.RemoteDisabledUserIds).Count()} user(s) could not be restored; " +
                "they stay on the restore list and are tried again.");
        }

        /// <summary>Order-independent comparison; null/empty both mean "all non-admin users".</summary>
        private static bool AffectedUserSetsEqual(List<string>? a, List<string>? b)
        {
            var setA = new HashSet<string>(a ?? new List<string>());
            var setB = new HashSet<string>(b ?? new List<string>());
            return setA.SetEquals(setB);
        }

        private MaintenanceState LoadState()
        {
            var cached = Volatile.Read(ref _cached);
            if (cached != null) return CopyState(cached);
            lock (_loadLock) return LoadStateLocked();
        }

        private MaintenanceState LoadStateLocked()
        {
            var cached = _cached;
            if (cached != null) return CopyState(cached);
            // Only a missing file means "no maintenance state". An unreadable or corrupt one reads as
            // inactive but is not cached, so the next read retries, and nothing may overwrite it.
            string? json;
            try
            {
                json = UserConfigurationManager.IsThere(_stateFilePath) ? File.ReadAllText(_stateFilePath) : null;
            }
            catch (Exception ex)
            {
                ReportLoadFailure($"could not read maintenance-state.json: {ex.Message}", backup: false);
                return new MaintenanceState();
            }

            if (json != null)
            {
                string? parseError = null;
                try
                {
                    cached = JsonConvert.DeserializeObject<MaintenanceState>(json);
                }
                catch (Exception ex)
                {
                    parseError = ex.Message;
                }

                if (cached == null)
                {
                    ReportLoadFailure($"maintenance-state.json is corrupt ({parseError ?? "empty or null"})", backup: true);
                    return new MaintenanceState();
                }
            }
            _stateLoadError = null;
            _reportedLoadFailure = null;
            cached ??= new MaintenanceState();
            cached.AccountDisabledUserIds = (cached.AccountDisabledUserIds ?? new()).Distinct().ToList();
            cached.RemoteDisabledUserIds = (cached.RemoteDisabledUserIds ?? new()).Distinct().ToList();
            cached.NotAppliedUserIds ??= new();
            if (cached.RestoringUserId != null) _cutShort = (cached.RestoringUserId, cached.RestoringUserSaves);
            _cached = cached;
            return CopyState(cached);
        }

        /// <summary>
        /// Records why the state file could not be loaded (enable refuses while it is set). A given
        /// failure on a given file version is logged, and a corrupt file backed up, only once.
        /// </summary>
        private void ReportLoadFailure(string message, bool backup)
        {
            _stateLoadError = message;
            var key = message;
            try
            {
                var info = new FileInfo(_stateFilePath);
                key += "|" + info.Length.ToString(CultureInfo.InvariantCulture) + "|" + info.LastWriteTimeUtc.Ticks.ToString(CultureInfo.InvariantCulture);
            }
            catch (Exception)
            {
                // The message alone still deduplicates.
            }

            if (key == _reportedLoadFailure) return;
            _reportedLoadFailure = key;
            _logger.Error($"[Maintenance] Failed to load state: {message}. Maintenance cannot be enabled and the file will not be " +
                "overwritten until it is repaired or removed; users it lists as disabled by maintenance are not restored automatically.");
            if (backup) BackupCorruptStateFile();
        }

        /// <summary>Copies a corrupt state file aside for recovery, like the reviews store does. Never throws.</summary>
        private void BackupCorruptStateFile()
        {
            try
            {
                var backupPath = _stateFilePath + ".corrupt-" + DateTime.UtcNow.ToString("yyyyMMddHHmmss", CultureInfo.InvariantCulture);
                if (!File.Exists(backupPath))
                {
                    File.Copy(_stateFilePath, backupPath);
                    OwnerOnlyFile.Tighten(backupPath);
                }

                _logger.Warning($"[Maintenance] Corrupt maintenance-state.json backed up to {backupPath}");
            }
            catch (Exception ex)
            {
                _logger.Error($"[Maintenance] Failed to back up corrupt maintenance-state.json: {ex.Message}");
            }
        }

        // Callers stage mutations privately; a failed disk checkpoint must not
        // silently change the authoritative cached state. RestoringUserId is only for a later start.
        private static MaintenanceState CopyState(MaintenanceState state) => new()
        {
            IsActive = state.IsActive, Message = state.Message, NotificationMessage = state.NotificationMessage,
            Action = state.Action, Source = state.Source, StartedAt = state.StartedAt, EndsAt = state.EndsAt,
            RequestedDurationMinutes = state.RequestedDurationMinutes,
            AccountDisabledUserIds = new(state.AccountDisabledUserIds),
            RemoteDisabledUserIds = new(state.RemoteDisabledUserIds),
            NotAppliedUserIds = new(state.NotAppliedUserIds),
            RequestedAffectedUserIds = state.RequestedAffectedUserIds == null ? null : new(state.RequestedAffectedUserIds),
            SkippedScheduledWindowEnd = state.SkippedScheduledWindowEnd
        };

        /// <summary>
        /// Saves a restore-path checkpoint. A write failure is already logged by <see cref="SaveState"/>.
        /// The restore it records has happened either way, so the in-memory state takes the change and
        /// the schedule tick rewrites the file (a stale entry would restore that user again later, even
        /// after an admin disabled them by hand). With <paramref name="failOpen"/> restoration carries
        /// on; otherwise the failure propagates and aborts the enable-path transition.
        /// </summary>
        private void Checkpoint(MaintenanceState state, bool failOpen)
        {
            try
            {
                SaveState(state);
            }
            catch (Exception)
            {
                KeepInMemory(state);
                if (!failOpen) throw;
            }
        }

        /// <summary>The state could not be saved: it counts all the same, and the schedule tick saves it later.</summary>
        private void KeepInMemory(MaintenanceState state)
        {
            _cached = CopyState(state);
            _journalDirty = true;
        }

        private void SaveState(MaintenanceState state)
        {
            try
            {
                WriteState(state);
            }
            catch (Exception ex)
            {
                _logger.Error($"[Maintenance] Failed to save state: {ex.Message}");
                throw;
            }
        }

        /// <summary>
        /// Atomically replaces the state file and the cache with <paramref name="state"/>, and ends any
        /// dirty-journal retry. Throws without logging; <see cref="SaveState"/> logs for its callers.
        /// </summary>
        private void WriteState(MaintenanceState state)
        {
            var loadError = _stateLoadError;
            if (loadError != null)
            {
                // Writing now would erase the only record of whom to restore.
                throw new InvalidOperationException($"Maintenance state could not be loaded ({loadError}); refusing to overwrite it.");
            }

            // On disk before it replaces the old file: after a power cut this is the only record of whom to restore.
            Configuration.UserConfigurationManager.WriteUserDocument(
                _stateFilePath, System.Text.Encoding.UTF8.GetBytes(JsonConvert.SerializeObject(state, Formatting.Indented)));
            var shown = _cached;
            _cached = CopyState(state);
            if (shown is null || shown.IsActive != state.IsActive || shown.Message != state.Message || shown.Action != state.Action || shown.EndsAt != state.EndsAt)
            {
                Live.LiveState.Current.EverybodyChanged(); // The banner of every open page.
            }

            _journalDirty = false;
            _journalFailureStreak = 0;
            Interlocked.Exchange(ref _journalRetryNotBeforeTicks, 0);
        }
    }
}
