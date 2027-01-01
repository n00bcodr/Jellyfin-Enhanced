using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Common.Api;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard
{
    [Route("JellyfinEnhanced")]
    [ApiController]
    public class JeSpoilerGuardController : JeControllerBase
    {
        private readonly ILibraryManager _libraryManager;
        private readonly SpoilerUserResolver _spoilerResolver;
        private readonly IUserDataManager _userDataManager;
        private readonly Services.SpoilerExistingTitlesApplier _spoilerExistingApplier;
        private readonly MediaBrowser.Model.Tasks.ITaskManager _taskManager;
        private readonly UserDisplayResolver _userDisplayResolver;
        private readonly LibraryItemLookup _libraryItemLookup;
        private readonly SpoilerPendingService _spoilerPendingService;

        public JeSpoilerGuardController(
            Logger logger,
            IUserManager userManager,
            ILibraryManager libraryManager,
            UserConfigurationManager userConfigurationManager,
            SpoilerUserResolver spoilerResolver,
            Services.SpoilerExistingTitlesApplier spoilerExistingApplier,
            MediaBrowser.Model.Tasks.ITaskManager taskManager,
            IUserDataManager userDataManager)
            : base(userManager, logger, userConfigurationManager)
        {
            _libraryManager = libraryManager;
            _spoilerResolver = spoilerResolver;
            _spoilerExistingApplier = spoilerExistingApplier;
            _taskManager = taskManager;
            _userDataManager = userDataManager;
            _userDisplayResolver = new UserDisplayResolver(_requestUsers);
            _libraryItemLookup = new LibraryItemLookup(libraryManager, logger);
            _spoilerPendingService = new SpoilerPendingService(userConfigurationManager, logger, _libraryItemLookup, spoilerResolver);
        }

        // Self-or-admin accessor pair for spoilerblur.json, mirroring the other
        // per-user files — otherwise it would be the only per-user JE file an
        // administrator cannot inspect or repair remotely.
        [HttpGet("user-settings/{userId}/spoilerblur.json")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Produces("application/json")]
        public IActionResult GetUserSpoilerBlur(string userId)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            try
            {
                // Never an empty list in place of one that cannot be read: it would say that nothing is guarded.
                var state = _userConfigurationManager.ReadUserConfiguration<UserSpoilerBlur>(
                    authorizedUserId, Services.SpoilerBlurImageFilter.SpoilerBlurFileName);
                // Never name a title the file's owner may not see, as GET spoiler-blur/series does not.
                return Ok(SpoilerTitleVisibility.WithoutHiddenTitles(_libraryManager, () => _userManager.GetUserById(Guid.ParseExact(authorizedUserId, "N")), state));
            }
            catch (Exception ex)
            {
                return GuardFileFailure(ex, authorizedUserId, "read Spoiler Guard state", "Failed to read Spoiler Guard state.");
            }
        }

        // Hard cap per spoiler-list dict on the raw full-state save endpoint:
        // the image/field-strip filters iterate this file every request
        // (IsMovieInSpoilerScope does a library lookup per Collections key), so
        // an unbounded payload amplifies into millions of GetItemById calls per
        // library view. Mirrors the pending path's MaxPendingTmdbPerUser cap
        // this endpoint would otherwise bypass.
        private const int MaxSpoilerEntriesPerDict = 1000;

        // The 413 answer when a list passes MaxSpoilerEntriesPerDict, else null. A list that is already longer in the stored
        // file (auto-enable has no cap) may keep its length, so that such a file can still be repaired.
        private ObjectResult? RejectOversizedSpoilerState(UserSpoilerBlur state, string userId, UserSpoilerBlur stored)
        {
            static bool Fits(int count, int storedCount) => count <= Math.Max(MaxSpoilerEntriesPerDict, storedCount);
            if (Fits(state.Series.Count, stored.Series.Count)
                && Fits(state.Movies.Count, stored.Movies.Count)
                && Fits(state.Collections.Count, stored.Collections.Count)
                && Fits(state.PendingTmdb.Count, stored.PendingTmdb.Count))
            {
                return null;
            }

            _logger.Warning($"[SpoilerGuard] Rejecting oversized Spoiler Guard payload for {_userDisplayResolver.ResolveUserDisplay(userId)} (series={state.Series.Count}, movies={state.Movies.Count}, collections={state.Collections.Count}, pending={state.PendingTmdb.Count}; cap {MaxSpoilerEntriesPerDict}).");
            return StatusCode(413, new { success = false, message = $"Spoiler Guard list exceeds the maximum of {MaxSpoilerEntriesPerDict} entries per category." });
        }

        [HttpPost("user-settings/{userId}/spoilerblur.json")]
        [Authorize]
        [Produces("application/json")]
        [Consumes("application/json")]
        // Cap the body: 4×1000 entries is a few hundred KB even with long names.
        // 2 MB leaves headroom while removing Kestrel's ~28 MB default as a DoS lever.
        [RequestSizeLimit(2 * 1024 * 1024)]
        public IActionResult SaveUserSpoilerBlur(string userId, [FromBody] UserSpoilerBlur userConfiguration)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            if (userConfiguration == null)
            {
                return BadRequest(new { success = false, message = "Invalid Spoiler Guard payload." });
            }

            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            try
            {
                // The promoter's gate changes under the file's lock too, so it says what the file says.
                lock (_userConfigurationManager.GetUserFileLock(authorizedUserId, fileName))
                {
                    if (userConfiguration.StartAnew)
                    {
                        if (_userConfigurationManager.StartAnew(authorizedUserId, fileName, DamagedSpoilerGuard.Read) is { } left)
                        {
                            foreach (var key in left.PendingTmdb.Keys) SpoilerSeerrPendingPromoter.RegisterPending(key, Guid.ParseExact(authorizedUserId, "N"));
                            _logger.Info($"[SpoilerGuard] Started the damaged {fileName} of {_userDisplayResolver.ResolveUserDisplay(authorizedUserId)} anew with what could still be read");
                        }

                        return Ok(new { success = true, file = fileName });
                    }

                    // A damaged file throws here, before anything is written over it.
                    var stored = _userConfigurationManager.GetUserConfigurationStrict<UserSpoilerBlur>(authorizedUserId, fileName);

                    // The GET left out what the owner may not see now, so this document cannot name those entries: keep them.
                    // They count towards the cap, or repeated posts of ids the owner cannot see would grow the file without end.
                    // A list over the cap is refused rather than cut short, which would drop entries in silence.
                    SpoilerTitleVisibility.KeepHiddenTitles(_libraryManager, () => _userManager.GetUserById(Guid.ParseExact(authorizedUserId, "N")), stored, userConfiguration);
                    if (RejectOversizedSpoilerState(userConfiguration, authorizedUserId, stored) is { } grown)
                    {
                        return grown;
                    }

                    _userConfigurationManager.SaveUserConfiguration(authorizedUserId, fileName, userConfiguration);

                    var owner = Guid.ParseExact(authorizedUserId, "N");
                    foreach (var key in stored.PendingTmdb.Keys)
                    {
                        if (!userConfiguration.PendingTmdb.ContainsKey(key)) Shared.SpoilerGuard.SpoilerSeerrPendingPromoter.UnregisterPending(key, owner);
                    }

                    // Registering a key again is harmless.
                    foreach (var key in userConfiguration.PendingTmdb.Keys)
                    {
                        Shared.SpoilerGuard.SpoilerSeerrPendingPromoter.RegisterPending(key, owner);
                    }
                }

                _logger.Info($"[SpoilerGuard] Saved Spoiler Guard state for {_userDisplayResolver.ResolveUserDisplay(authorizedUserId)} to {fileName}");
                return Ok(new { success = true, file = fileName });
            }
            catch (Exception ex)
            {
                return GuardFileFailure(ex, authorizedUserId, "save Spoiler Guard state", "Failed to save Spoiler Guard state.");
            }
        }

        // Returns a snapshot of any spoilerblur.json corruption events
        // that have been logged this process-lifetime. Diagnostic endpoint:
        // there is no UI consumer yet — it exists so an admin (or a user,
        // for their own events) can check whether a Spoiler Guard file was
        // found damaged, without shell access.
        // Per-user — each user only sees their OWN corruption events.
        // Admins see all users (so they can advise affected users).
        [HttpGet("spoiler-blur/health")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetSpoilerBlurHealth()
        {
            // Role-first admin check so Administrator API keys (role claim,
            // no user id) work — same pattern as IsAdminUser() everywhere else.
            var isAdmin = IsAdminUser();
            var userId = UserHelper.GetCurrentUserId(User);
            if (!isAdmin && (userId == null || userId == Guid.Empty)) return Forbid();
            var userKey = userId.HasValue && userId.Value != Guid.Empty
                ? userId.Value.ToString("N")
                : null; // admin API key: no user identity, sees all events

            var log = Shared.SpoilerGuard.SpoilerUserResolver.GetCorruptionLog();
            var events = new List<object>();
            foreach (var kvp in log)
            {
                if (!isAdmin && kvp.Key != userKey) continue; // non-admin: only own
                events.Add(new
                {
                    userId = kvp.Key,
                    userDisplay = kvp.Value.UserDisplay,
                    at = kvp.Value.At.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                    reason = kvp.Value.Reason,
                });
            }
            return Ok(new
            {
                healthy = events.Count == 0,
                corruptionEvents = events,
            });
        }

        // Admin acks any corruption event (clears the banner); users ack their own.
        [HttpDelete("spoiler-blur/health/{targetUserId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult AckSpoilerBlurCorruption(string targetUserId)
        {
            // Role-first admin check: Administrator API keys can ack any user's
            // events; non-admins need a user identity and ack only their own.
            var isAdmin = IsAdminUser();
            var userId = UserHelper.GetCurrentUserId(User);
            if (!isAdmin && (userId == null || userId == Guid.Empty)) return Forbid();
            var userKey = userId.HasValue && userId.Value != Guid.Empty
                ? userId.Value.ToString("N")
                : null;

            if (!Guid.TryParse(targetUserId, out var tGuid)
                && !Guid.TryParseExact(targetUserId, "N", out tGuid))
            {
                return BadRequest(new { success = false, message = "Invalid userId." });
            }
            var tKey = tGuid.ToString("N");
            if (!isAdmin && tKey != userKey) return Forbid();
            Shared.SpoilerGuard.SpoilerUserResolver.ClearCorruption(tKey);
            return Ok(new { success = true });
        }

        // ─── Spoiler Guard: apply auto-enable scope to existing titles ───
        // Admin-only. Library-add auto-enable never re-arms on rescans (so a
        // user's opt-out sticks); these routes back the config page's explicit
        // "Apply to existing titles now" action instead. Preview is a dry run
        // with the SAVED scope; start hands the options to the scheduled task
        // (so progress/cancel also show in Dashboard > Scheduled Tasks).

        private MediaBrowser.Model.Tasks.IScheduledTaskWorker? GetSpoilerApplyExistingWorker()
        {
            return _taskManager.ScheduledTasks.FirstOrDefault(w => w.ScheduledTask is ScheduledTasks.SpoilerApplyExistingTitlesTask);
        }

        // The titles and libraries to guard are in the settings.
        private ConflictObjectResult? NothingToApply()
        {
            var unknown = JellyfinEnhanced.Instance?.WhySettingsAreUnknown;
            return unknown == null && JellyfinEnhanced.Instance?.Configuration?.SpoilerBlurEnabled == true
                ? null
                : Conflict(new { success = false, message = unknown ?? "Spoiler Guard is disabled." });
        }

        [HttpGet("spoiler-blur/apply-existing/preview")]
        [Authorize, Authorize(Policy = Policies.RequiresElevation)]
        [Produces("application/json")]
        public IActionResult PreviewSpoilerApplyExisting([FromQuery] bool skipStarted = false)
        {
            if (!IsAdminUser()) return Forbid();
            if (NothingToApply() is { } none) return none;
            var worker = GetSpoilerApplyExistingWorker();
            if (worker != null && worker.State != MediaBrowser.Model.Tasks.TaskState.Idle)
            {
                return Conflict(new { success = false, message = "A run is already in progress." });
            }
            try
            {
                var summary = _spoilerExistingApplier.Preview(new Services.SpoilerExistingTitlesApplier.Options { SkipStarted = skipStarted }, HttpContext.RequestAborted);
                if (summary.Error != null) return StatusCode(500, new { success = false, message = summary.Error });
                return Ok(summary);
            }
            catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
            {
                return StatusCode(499); // browser went away
            }
        }

        [HttpPost("spoiler-blur/apply-existing")]
        [Authorize, Authorize(Policy = Policies.RequiresElevation)]
        [Produces("application/json")]
        public IActionResult StartSpoilerApplyExisting([FromQuery] bool skipStarted = false)
        {
            if (!IsAdminUser()) return Forbid();
            if (NothingToApply() is { } none) return none;
            var worker = GetSpoilerApplyExistingWorker();
            if (worker == null) return StatusCode(503, new { success = false, message = "The scheduled task is not registered." });
            if (worker.State != MediaBrowser.Model.Tasks.TaskState.Idle)
            {
                return Conflict(new { success = false, message = "A run is already in progress." });
            }
            var completedRuns = _spoilerExistingApplier.CompletedRuns;
            var options = new Services.SpoilerExistingTitlesApplier.Options { SkipStarted = skipStarted };
            _spoilerExistingApplier.SetPendingOptions(options);
            // If a dashboard start wins the race between the state check and
            // here, the worker rejects this start inside its own Task: drop
            // these options then so a later dashboard run keeps the defaults
            // (they also expire after a minute as a backstop).
            var start = _taskManager.Execute(worker, new MediaBrowser.Model.Tasks.TaskOptions());
            start.ContinueWith(
                _ => _spoilerExistingApplier.ClearPendingOptions(options),
                CancellationToken.None,
                TaskContinuationOptions.OnlyOnFaulted,
                TaskScheduler.Default);
            _logger.Info($"[SpoilerGuard] SpoilerApplyExisting: run started from the config page by {_userDisplayResolver.ResolveUserDisplay(UserHelper.GetCurrentUserId(User)?.ToString("N") ?? string.Empty)} (skip started: {skipStarted})");
            return Accepted(new { success = true, taskId = worker.Id, completedRuns });
        }

        [HttpGet("spoiler-blur/apply-existing/status")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Authorize, Authorize(Policy = Policies.RequiresElevation)]
        [Produces("application/json")]
        public IActionResult GetSpoilerApplyExistingStatus()
        {
            if (!IsAdminUser()) return Forbid();
            var worker = GetSpoilerApplyExistingWorker();
            return Ok(new
            {
                taskId = worker?.Id,
                state = worker?.State.ToString() ?? "Unavailable",
                progress = worker?.CurrentProgress,
                completedRuns = _spoilerExistingApplier.CompletedRuns,
                lastRun = _spoilerExistingApplier.LastRun,
            });
        }

        /// <summary>
        /// Whether the caller's Spoiler Guard covers a movie, directly or through a
        /// collection. Client state lists collection ids, not the movies inside them.
        /// </summary>
        /// <param name="movieId">The movie's Jellyfin id.</param>
        /// <returns><c>{inScope}</c>, for the caller's own state only.</returns>
        [HttpGet("spoiler-blur/movies/{movieId}/in-scope")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetSpoilerMovieScope(string movieId)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();
            if (!Guid.TryParse(movieId, out var id) || id == Guid.Empty)
            {
                return BadRequest(new { success = false, message = "Invalid movie id." });
            }

            var state = _spoilerResolver.LoadUserState(HttpContext, userId.Value);
            if (!_spoilerResolver.TryGetMovieScope(state, id, out var inScope))
            {
                // Unknown isn't "out of scope": the client keeps its protection on a failure.
                return StatusCode(503, new { success = false, message = "Could not resolve Spoiler Guard scope." });
            }

            // An entry can name a title that is not open to the caller yet: they are told of it as little as in their list.
            inScope = inScope && NamedVersions(userId.Value, [id.ToString("N")]) is not { Count: 0 };
            // In any of its versions, as for the film's own answers: the one the page shows can be without a mark of its own.
            var watched = inScope && _spoilerResolver.KnownWatched("film scope", id, () =>
                _requestUsers.Get(userId.Value) is { } user && _libraryManager.GetItemById(id) is { } film && _spoilerResolver.HasPlayed(_userDataManager, user, film));
            return Ok(new { inScope, watched });
        }

        [HttpGet("spoiler-blur/series")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetSpoilerBlurSeries()
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();
            var userKey = userId.Value.ToString("N");
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;

            // Distinguish "file missing" (empty + 200, normal first-time state)
            // from "corrupt/unreadable" (503). A lenient read
            // silently returns empty on parse error — the user would think their
            // spoiler list was wiped.
            if (!_userConfigurationManager.UserConfigurationExists(userKey, fileName))
            {
                return Ok(new UserSpoilerBlur());
            }
            try
            {
                var state = _userConfigurationManager.GetUserConfigurationStrict<UserSpoilerBlur>(
                    userKey, fileName);
                return Ok(SpoilerTitleVisibility.WithoutHiddenTitles(_libraryManager, () => _userManager.GetUserById(userId.Value), state));
            }
            catch (Exception ex)
            {
                return GuardFileFailure(ex, userKey, "read spoiler blur state", "Failed to read spoiler blur state.");
            }
        }

        // Per-user override toggles for the admin's strip categories. Nullable
        // bools where null means "inherit admin policy"; SkipDisableConfirm is a
        // permanent flag replacing the per-session "Don't ask for 15 minutes" snooze.
        [HttpGet("spoiler-blur/user-prefs")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetSpoilerBlurUserPrefs()
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();
            var userKey = CallersOwn(userId.Value);
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;

            SayStampBeforeRead(userKey);
            if (!_userConfigurationManager.UserConfigurationExists(userKey, fileName))
            {
                return Ok(new SpoilerBlurUserPrefs());
            }
            try
            {
                var state = _userConfigurationManager.GetUserConfigurationStrict<UserSpoilerBlur>(
                    userKey, fileName);
                return Ok(state.Prefs ?? new SpoilerBlurUserPrefs());
            }
            catch (Exception ex)
            {
                return GuardFileFailure(ex, userKey, "read Spoiler Guard user prefs", "Failed to read user prefs.");
            }
        }

        [HttpPost("spoiler-blur/user-prefs")]
        [Authorize]
        [Produces("application/json")]
        [Consumes("application/json")]
        [RequestSizeLimit(8 * 1024)]
        public IActionResult SetSpoilerBlurUserPrefs([FromBody] SpoilerBlurUserPrefs? body)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();
            if (body == null) return BadRequest(new { success = false, message = "Missing body." });

            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            var userKey = CallersOwn(userId.Value);

            try
            {
                lock (_userConfigurationManager.GetUserFileLock(userKey, fileName))
                {
                    if (RefuseOlder(userKey) is { } refused) return refused;
                    _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                        userKey, fileName, state =>
                    {
                        state.Prefs = new SpoilerBlurUserPrefs
                        {
                            HideSeriesDescriptions = body.HideSeriesDescriptions,
                            HideEpisodeDescriptions = body.HideEpisodeDescriptions,
                            HideTags = body.HideTags,
                            HideChapterNames = body.HideChapterNames,
                            HideTaglines = body.HideTaglines,
                            HideRatings = body.HideRatings,
                            HideAirDate = body.HideAirDate,
                            ReplaceEpisodeTitles = body.ReplaceEpisodeTitles,
                            HideCast = body.HideCast,
                            HideReviews = body.HideReviews,
                            HideTrickplay = body.HideTrickplay,
                            Enabled = body.Enabled,
                            AutoEnableOnFirstPlay = body.AutoEnableOnFirstPlay,
                            HideEpisodeThumbnails = body.HideEpisodeThumbnails,
                            HideSeasonPosters = body.HideSeasonPosters,
                            UseAdvancedCategories = body.UseAdvancedCategories,
                            SkipDisableConfirm = body.SkipDisableConfirm,
                        };
                        return 1;
                    });
                }

                return Ok(new { success = true, prefs = body });
            }
            catch (Exception ex)
            {
                return GuardFileFailure(ex, userKey, "save Spoiler Guard user prefs", "Failed to save user prefs.");
            }
        }

        [HttpPost("spoiler-blur/series/{seriesId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult EnableSpoilerBlurForSeries(string seriesId)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();

            if (!Guid.TryParse(seriesId, out var seriesGuid)
                && !Guid.TryParseExact(seriesId, "N", out seriesGuid))
            {
                return BadRequest(new { success = false, message = "Invalid seriesId." });
            }

            // Confirm the item exists and is a series the user can access.
            // GetItemById returns null when filtered out by library access — 404
            // so we don't leak existence. Also treat any lookup throw as 404:
            // arbitrary GUIDs hitting a partially-stored row make Jellyfin's
            // deserializer throw ("Cannot deserialize unknown type").
            var jUser = _userManager.GetUserById(userId.Value);
            if (jUser == null) return Forbid();
            MediaBrowser.Controller.Entities.BaseItem? item = null;
            try
            {
                item = _libraryManager.GetItemById<MediaBrowser.Controller.Entities.BaseItem>(seriesGuid, jUser);
            }
            catch (Exception ex)
            {
                _logger.Warning($"[SpoilerGuard] GetItemById<BaseItem> threw for {seriesGuid}: {ex.GetType().Name}: {ex.Message}");
            }
            if (item is not MediaBrowser.Controller.Entities.TV.Series series)
            {
                return NotFound(new { success = false, message = "Series not found or not accessible." });
            }

            var key = seriesGuid.ToString("N");
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            var userKey = userId.Value.ToString("N");

            try
            {
                // RmwUserConfiguration reads strict: it refuses corrupt JSON
                // instead of returning empty + clobbering other opt-ins.
                _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                    userKey, fileName, state =>
                {
                    // Preserve original EnabledAt on re-toggle; refresh SeriesName
                    // opportunistically (covers renames). Return 0 (no-write) when
                    // truly unchanged so we don't burn a disk write on each re-toggle.
                    if (state.Series.TryGetValue(key, out var existing))
                    {
                        var newName = series.Name ?? existing.SeriesName;
                        if (string.Equals(existing.SeriesName, newName, StringComparison.Ordinal))
                        {
                            return 0;
                        }
                        existing.SeriesName = newName;
                        return 1;
                    }
                    state.Series[key] = new SpoilerBlurSeriesEntry
                    {
                        SeriesId = key,
                        SeriesName = series.Name ?? string.Empty,
                        EnabledAt = DateTime.UtcNow.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                    };
                    return 1;
                });
                _logger.Info($"[SpoilerGuard] Enabled for series '{series.Name}' ({key}) by {_userDisplayResolver.ResolveUserDisplay(userKey)}");
                return Ok(new { success = true, seriesId = key, name = series.Name });
            }
            catch (Exception ex)
            {
                return GuardFileFailure(ex, userKey, $"enable spoiler blur for series {key}", "Failed to save spoiler blur state.");
            }
        }

        [HttpDelete("spoiler-blur/series/{seriesId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult DisableSpoilerBlurForSeries(string seriesId)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();

            if (!Guid.TryParse(seriesId, out var seriesGuid)
                && !Guid.TryParseExact(seriesId, "N", out seriesGuid))
            {
                return BadRequest(new { success = false, message = "Invalid seriesId." });
            }

            var key = seriesGuid.ToString("N");
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            var userKey = userId.Value.ToString("N");

            try
            {
                bool removed = false;
                _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                    userKey, fileName, state =>
                {
                    removed = state.Series.Remove(key, out var entry);
                    if (removed) MovieGuardEntries.RemoveGone(state, entry?.SeriesName, entry?.EnabledAt, _spoilerResolver.LibraryHasItem);
                    return removed ? 1 : 0;
                });
                if (!removed)
                {
                    // Log so a client/server desync (two tabs, stale cache) is
                    // observable instead of silently returning success.
                    _logger.Info($"[SpoilerGuard] Disable was a no-op for series {key} by {_userDisplayResolver.ResolveUserDisplay(userKey)} — series was not in the user's spoiler-blur list.");
                    return Ok(new { success = true, seriesId = key, removed = false });
                }
                _logger.Info($"[SpoilerGuard] Disabled for series {key} by {_userDisplayResolver.ResolveUserDisplay(userKey)}");
                return Ok(new { success = true, seriesId = key, removed = NamedVersions(userId.Value, [key]) is not { Count: 0 } });
            }
            catch (Exception ex)
            {
                return GuardFileFailure(ex, userKey, $"disable spoiler blur for series {key}", "Failed to save spoiler blur state.");
            }
        }

        public class SpoilerBlurMovieRequest
        {
            public string? MovieName { get; set; }
        }

        // Per-movie Spoiler Guard opt-in — stored in the same spoilerblur.json
        // (UserSpoilerBlur.Movies dict). Blurs the movie's poster/backdrop and
        // field-strips its metadata until the user marks it Played.
        [HttpPost("spoiler-blur/movies/{movieId}")]
        [Authorize]
        [RequestSizeLimit(8 * 1024)]
        [Produces("application/json")]
        public IActionResult EnableSpoilerBlurForMovie(string movieId, [FromBody] SpoilerBlurMovieRequest? body = null)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();

            if (!Guid.TryParse(movieId, out var movieGuid)
                && !Guid.TryParseExact(movieId, "N", out movieGuid))
            {
                return BadRequest(new { success = false, message = "Invalid movieId." });
            }

            // Same protection as the Series endpoint: bogus GUID can throw
            // InvalidOperationException from Jellyfin's deserializer.
            var jUser = _userManager.GetUserById(userId.Value);
            if (jUser == null) return Forbid();
            MediaBrowser.Controller.Entities.BaseItem? item = null;
            try
            {
                item = _libraryManager.GetItemById<MediaBrowser.Controller.Entities.BaseItem>(movieGuid, jUser);
            }
            catch (Exception ex)
            {
                _logger.Warning($"[SpoilerGuard] GetItemById<BaseItem> threw for {movieGuid}: {ex.GetType().Name}: {ex.Message}");
            }
            if (item is not MediaBrowser.Controller.Entities.Movies.Movie movie)
            {
                return NotFound(new { success = false, message = "Movie not found or not accessible." });
            }

            // A guard is on the film, so every version the user may see gets an entry: it stands when Jellyfin removes
            // one of them. The first, the primary unless that one is hidden from the user, stands for the film.
            var versions = _spoilerResolver.VisibleMovieVersions(movieGuid, jUser);
            if (versions[0] != movieGuid && _libraryManager.GetItemById<MediaBrowser.Controller.Entities.BaseItem>(versions[0], jUser) is MediaBrowser.Controller.Entities.Movies.Movie primary)
            {
                movie = primary;
            }

            var key = movie.Id.ToString("N");
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            var userKey = userId.Value.ToString("N");

            // Sanitize provided MovieName: strip HTML tags + angle brackets, cap
            // length. Do NOT strip apostrophes/quotes/backticks — titles legitimately
            // contain them (e.g. "Don't Look Up") and stripping mangles the display
            // value. Consumers render via textContent, so the <>/HTML strip is enough
            // defense-in-depth at the storage layer.
            string movieNameSanitized = (movie.Name ?? string.Empty);
            if (body?.MovieName is string clientName && !string.IsNullOrEmpty(clientName))
            {
                var cleaned = System.Text.RegularExpressions.Regex.Replace(clientName, "<[^>]+>", string.Empty);
                cleaned = cleaned.Replace("<", string.Empty).Replace(">", string.Empty);
                if (cleaned.Length > 200) cleaned = cleaned.Substring(0, 200);
                if (!string.IsNullOrWhiteSpace(cleaned)) movieNameSanitized = cleaned;
            }

            try
            {
                _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                    userKey, fileName, state =>
                {
                    var changed = MovieGuardEntries.Add(state, versions, movieNameSanitized) > 0;
                    foreach (var version in versions)
                    {
                        var entry = state.Movies[version.ToString("N")];
                        if (string.Equals(entry.MovieName, movieNameSanitized, StringComparison.Ordinal)) continue;
                        entry.MovieName = movieNameSanitized;
                        changed = true;
                    }
                    return changed ? 1 : 0;
                });
                _logger.Info($"[SpoilerGuard] Enabled for movie '{movie.Name}' ({key}) by {_userDisplayResolver.ResolveUserDisplay(userKey)}");
                return Ok(new { success = true, movieId = key, name = movie.Name });
            }
            catch (Exception ex)
            {
                return GuardFileFailure(ex, userKey, $"enable spoiler blur for movie {key}", "Failed to save spoiler blur state.");
            }
        }

        [HttpDelete("spoiler-blur/movies/{movieId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult DisableSpoilerBlurForMovie(string movieId)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();

            if (!Guid.TryParse(movieId, out var movieGuid)
                && !Guid.TryParseExact(movieId, "N", out movieGuid))
            {
                return BadRequest(new { success = false, message = "Invalid movieId." });
            }

            var key = movieGuid.ToString("N");
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            var userKey = userId.Value.ToString("N");

            try
            {
                // The guard is on the film: the entry of every version goes, or none does.
                if (!_spoilerResolver.TryGetMovieVersions(movieGuid, out var versions)) return VersionsUnknown();
                List<string> removedKeys = [];
                _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                    userKey, fileName, state => (removedKeys = MovieGuardEntries.Remove(state, versions, _spoilerResolver.LibraryHasItem)).Count);
                if (removedKeys.Count == 0)
                {
                    _logger.Info($"[SpoilerGuard] Disable was a no-op for movie {key} by {_userDisplayResolver.ResolveUserDisplay(userKey)} — movie was not in the user's spoiler-blur list.");
                    return Ok(new { success = true, movieId = key, removed = false });
                }
                _logger.Info($"[SpoilerGuard] Disabled for movie {key} by {_userDisplayResolver.ResolveUserDisplay(userKey)}");
                return NamedVersions(userId.Value, removedKeys) is not { } movieIds ? Ok(new { success = true, movieId = key, removed = true })
                    : movieIds.Count == 0 ? Ok(new { success = true, movieId = key, removed = false })
                    : Ok(new { success = true, movieId = key, removed = true, movieIds });
            }
            catch (Exception ex)
            {
                return GuardFileFailure(ex, userKey, $"disable spoiler blur for movie {key}", "Failed to save spoiler blur state.");
            }
        }

        // Clearing only the version that was asked about would leave the film guarded by its others.
        private ObjectResult VersionsUnknown()
            => StatusCode(503, new { success = false, message = "Could not resolve Spoiler Guard scope." });

        /// <summary>
        /// The titles an answer may name, as versions that were removed: those the user may see, as in GET spoiler-blur/series.
        /// Null when that cannot be told; the answer then leaves the ids out and the client reads its list again.
        /// </summary>
        private IReadOnlyList<string>? NamedVersions(Guid userId, IReadOnlyList<string> removedKeys)
        {
            try
            {
                return _userManager.GetUserById(userId) is { } user ? SpoilerTitleVisibility.VisibleKeys(_libraryManager, user, removedKeys) : null;
            }
            catch (Exception ex)
            {
                _spoilerResolver.WarnRateLimited("removed-versions-visible:" + ex.GetType().FullName, $"Could not tell which removed versions {userId} may see, so the answer names none. {ex.Message}");
                return null;
            }
        }

        public class SpoilerBlurCollectionRequest
        {
            public string? CollectionName { get; set; }
        }

        // Per-collection Spoiler Guard opt-in. A collection (BoxSet) is a SHORTCUT:
        // toggling here protects every movie inside (each until watched), while the
        // collection's OWN art/DTO pass through clear — it's the entry point clicked.
        [HttpPost("spoiler-blur/collections/{collectionId}")]
        [Authorize]
        [RequestSizeLimit(8 * 1024)]
        [Produces("application/json")]
        public IActionResult EnableSpoilerBlurForCollection(string collectionId, [FromBody] SpoilerBlurCollectionRequest? body = null)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();

            if (!Guid.TryParse(collectionId, out var collGuid)
                && !Guid.TryParseExact(collectionId, "N", out collGuid))
            {
                return BadRequest(new { success = false, message = "Invalid collectionId." });
            }

            var jUser = _userManager.GetUserById(userId.Value);
            if (jUser == null) return Forbid();
            MediaBrowser.Controller.Entities.BaseItem? item = null;
            try
            {
                item = _libraryManager.GetItemById<MediaBrowser.Controller.Entities.BaseItem>(collGuid, jUser);
            }
            catch (Exception ex)
            {
                _logger.Warning($"[SpoilerGuard] GetItemById<BaseItem> threw for {collGuid}: {ex.GetType().Name}: {ex.Message}");
            }
            if (item is not MediaBrowser.Controller.Entities.Movies.BoxSet boxSet)
            {
                return NotFound(new { success = false, message = "Collection not found or not accessible." });
            }

            var key = collGuid.ToString("N");
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            var userKey = userId.Value.ToString("N");

            string collNameSanitized = (boxSet.Name ?? string.Empty);
            if (body?.CollectionName is string clientName && !string.IsNullOrEmpty(clientName))
            {
                var cleaned = System.Text.RegularExpressions.Regex.Replace(clientName, "<[^>]+>", string.Empty);
                cleaned = cleaned.Replace("<", string.Empty).Replace(">", string.Empty);
                if (cleaned.Length > 200) cleaned = cleaned.Substring(0, 200);
                if (!string.IsNullOrWhiteSpace(cleaned)) collNameSanitized = cleaned;
            }

            try
            {
                _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                    userKey, fileName, state =>
                {
                    if (state.Collections.TryGetValue(key, out var existing))
                    {
                        if (string.Equals(existing.CollectionName, collNameSanitized, StringComparison.Ordinal))
                        {
                            return 0;
                        }
                        existing.CollectionName = collNameSanitized;
                        return 1;
                    }
                    state.Collections[key] = new SpoilerBlurCollectionEntry
                    {
                        CollectionId = key,
                        CollectionName = collNameSanitized,
                        EnabledAt = DateTime.UtcNow.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                    };
                    return 1;
                });
                _logger.Info($"[SpoilerGuard] Enabled for collection '{boxSet.Name}' ({key}) by {_userDisplayResolver.ResolveUserDisplay(userKey)}");
                return Ok(new { success = true, collectionId = key, name = boxSet.Name });
            }
            catch (Exception ex)
            {
                return GuardFileFailure(ex, userKey, $"enable spoiler blur for collection {key}", "Failed to save spoiler blur state.");
            }
        }

        [HttpDelete("spoiler-blur/collections/{collectionId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult DisableSpoilerBlurForCollection(string collectionId)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();

            if (!Guid.TryParse(collectionId, out var collGuid)
                && !Guid.TryParseExact(collectionId, "N", out collGuid))
            {
                return BadRequest(new { success = false, message = "Invalid collectionId." });
            }

            var key = collGuid.ToString("N");
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            var userKey = userId.Value.ToString("N");

            try
            {
                bool removed = false;
                _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                    userKey, fileName, state =>
                {
                    removed = state.Collections.Remove(key);
                    return removed ? 1 : 0;
                });
                if (!removed)
                {
                    _logger.Info($"[SpoilerGuard] Disable was a no-op for collection {key} by {_userDisplayResolver.ResolveUserDisplay(userKey)} — collection was not in the user's spoiler-blur list.");
                    return Ok(new { success = true, collectionId = key, removed = false });
                }
                _logger.Info($"[SpoilerGuard] Disabled for collection {key} by {_userDisplayResolver.ResolveUserDisplay(userKey)}");
                return Ok(new { success = true, collectionId = key, removed = true });
            }
            catch (Exception ex)
            {
                return GuardFileFailure(ex, userKey, $"disable spoiler blur for collection {key}", "Failed to save spoiler blur state.");
            }
        }

        // ─── Pre-acquisition pending Spoiler Guard (Seerr / not-yet-downloaded) ───
        // Registers Spoiler Guard intent for a TMDB id that may not yet be in the
        // library. Two sources: (a) the Seerr modal's manual "Enable spoiler" button
        // (allowed whenever SpoilerBlurEnabled, even when the Request button is
        // disabled), (b) auto on Seerr request (SpoilerAutoEnableOnSeerrRequest).
        // If the id resolves to an accessible library item we promote straight into
        // Series/Movies; otherwise we record into PendingTmdb and
        // SpoilerSeerrPendingPromoter promotes it on ItemAdded.
        [HttpPost("spoiler-blur/pending/{mediaType}/{tmdbId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult EnableSpoilerBlurPending(string mediaType, string tmdbId, [FromQuery] string? displayName = null)
        {
            var cfg = JellyfinEnhanced.Instance?.Configuration;
            if (cfg?.SpoilerBlurEnabled != true)
            {
                return StatusCode(503, new { success = false, message = "Spoiler Guard is disabled by the administrator." });
            }

            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();

            var normalizedType = (mediaType ?? string.Empty).ToLowerInvariant();
            if (normalizedType != "tv" && normalizedType != "movie")
            {
                return BadRequest(new { success = false, message = "mediaType must be 'tv' or 'movie'." });
            }
            // TMDB ids are positive integers; reject anything else so we don't
            // store junk keys that the promoter would never match.
            if (string.IsNullOrWhiteSpace(tmdbId)
                || !int.TryParse(tmdbId, System.Globalization.NumberStyles.Integer,
                                 System.Globalization.CultureInfo.InvariantCulture, out var tmdbInt)
                || tmdbInt <= 0)
            {
                return BadRequest(new { success = false, message = "Invalid tmdbId." });
            }
            var canonicalTmdb = tmdbInt.ToString(System.Globalization.CultureInfo.InvariantCulture);

            // Library lookup: if the TMDB id already resolves to a Series /
            // Movie the user can access, promote straight into the real
            // Series / Movies dict and skip pending. This handles the
            // "already in library" case (Seerr returns "already available"
            // or the user opens the modal for an existing title) cleanly.
            var jUser = _userManager.GetUserById(userId.Value);
            if (jUser == null) return Forbid();

            try
            {
                var summary = _spoilerPendingService.AddSpoilerBlurPendingInternal(userId.Value, jUser, normalizedType, canonicalTmdb, displayName);
                if (summary.Promoted == "cap-exceeded")
                {
                    return StatusCode(429, new
                    {
                        success = false,
                        code = "pending_cap_exceeded",
                        message = $"You already have the maximum of {SpoilerPendingService.MaxPendingTmdbPerUser} pending spoiler-blur entries. Remove some via the management UI before adding more."
                    });
                }
                if (summary.Promoted == SpoilerPendingService.Withdrawn)
                {
                    return Conflict(new
                    {
                        success = false,
                        code = "pending_withdrawn",
                        message = "Spoiler Guard for this title was changed by another request at the same time. Check it and try again."
                    });
                }
                return Ok(new { success = true, promoted = summary.Promoted, jellyfinId = summary.JellyfinId, name = summary.Name });
            }
            catch (Exception ex)
            {
                return GuardFileFailure(ex, userId.Value.ToString("N"), $"record spoiler-blur pending {normalizedType}:{canonicalTmdb}", "Failed to save spoiler-blur pending state.");
            }
        }

        [HttpDelete("spoiler-blur/pending/{mediaType}/{tmdbId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult DisableSpoilerBlurPending(string mediaType, string tmdbId)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();

            var normalizedType = (mediaType ?? string.Empty).ToLowerInvariant();
            if (normalizedType != "tv" && normalizedType != "movie")
            {
                return BadRequest(new { success = false, message = "mediaType must be 'tv' or 'movie'." });
            }
            if (string.IsNullOrWhiteSpace(tmdbId)
                || !int.TryParse(tmdbId, System.Globalization.NumberStyles.Integer,
                                 System.Globalization.CultureInfo.InvariantCulture, out var tmdbInt)
                || tmdbInt <= 0)
            {
                return BadRequest(new { success = false, message = "Invalid tmdbId." });
            }
            var canonicalTmdb = tmdbInt.ToString(System.Globalization.CultureInfo.InvariantCulture);
            var pendingKey = $"{normalizedType}:{canonicalTmdb}";
            var userKey = userId.Value.ToString("N");

            // Mirror the POST abstraction: the modal's "Disable spoiler" click needn't
            // know whether the entry is pending or in Series/Movies. Resolve TMDB ->
            // Jellyfin id and remove from whichever side holds it. Pre-compute the id
            // outside the RMW so we don't capture mutated locals into the lambda.
            var jUser = _userManager.GetUserById(userId.Value);
            try
            {
                var existingItem = jUser != null
                    ? _libraryItemLookup.FindLibraryItemByTmdb(jUser, normalizedType, canonicalTmdb)
                    : null;
                var seriesKeyToRemove = (existingItem as MediaBrowser.Controller.Entities.TV.Series)?.Id.ToString("N");
                var movieKeyToRemove = (existingItem as MediaBrowser.Controller.Entities.Movies.Movie)?.Id.ToString("N");
                IReadOnlyList<Guid> movieVersions = [];
                if (movieKeyToRemove != null && !_spoilerResolver.TryGetMovieVersions(existingItem!.Id, out movieVersions)) return VersionsUnknown();
                List<string> removedKeys = [];
                var resultBox = new[] { (Removed: false, From: "none", JellyfinId: (string?)null) };
                SpoilerSeerrPendingPromoter.ChangeGuards(
                    _userConfigurationManager, userId.Value, pendingKey, state =>
                    {
                        bool pendingRemoved = state.PendingTmdb.Remove(pendingKey, out var waiting);
                        // One that waits because its title was deleted, or because the user cannot see the new file yet. Only one of
                        // several copies waits, and each can have been guarded for itself.
                        bool Sees(Guid id) => _spoilerResolver.LibraryHasItem(id) && NamedVersions(userId.Value, [id.ToString("N")]) is not { Count: 0 };
                        if (pendingRemoved) MovieGuardEntries.RemoveGone(state, waiting?.DisplayName, waiting?.RequestedAt, Sees);
                        foreach (var gone in pendingRemoved ? _spoilerResolver.Arriving.Gone(pendingKey) : [])
                        {
                            var (film, show) = (state.Movies.GetValueOrDefault(gone), state.Series.GetValueOrDefault(gone));
                            MovieGuardEntries.RemoveGone(state, film?.MovieName ?? show?.SeriesName, film?.EnabledAt ?? show?.EnabledAt, Sees);
                        }

                        SpoilerBlurSeriesEntry? series = null;
                        bool seriesRemoved = seriesKeyToRemove != null && state.Series.Remove(seriesKeyToRemove, out series);
                        if (seriesRemoved) MovieGuardEntries.RemoveGone(state, series?.SeriesName, series?.EnabledAt, _spoilerResolver.LibraryHasItem);
                        removedKeys = MovieGuardEntries.Remove(state, movieVersions, _spoilerResolver.LibraryHasItem);
                        if (seriesRemoved) resultBox[0] = (true, "series", seriesKeyToRemove);
                        else if (removedKeys.Count > 0) resultBox[0] = (true, "movie", movieKeyToRemove);
                        else if (pendingRemoved) resultBox[0] = (true, "pending", null);
                        return resultBox[0].Removed ? 1 : 0;
                    });
                var (removedAnything, removedFrom, removedJellyfinId) = resultBox[0];
                if (!removedAnything)
                {
                    return Ok(new { success = true, removed = false, removedFrom = "none" });
                }
                _logger.Info($"[SpoilerGuard] Pending DELETE removed {pendingKey} ({removedFrom}) for {_userDisplayResolver.ResolveUserDisplay(userKey)}");
                return NamedVersions(userId.Value, removedKeys) is { } movieIds
                    ? Ok(new { success = true, removed = true, removedFrom, jellyfinId = removedJellyfinId, movieIds })
                    : Ok(new { success = true, removed = true, removedFrom, jellyfinId = removedJellyfinId });
            }
            catch (Exception ex)
            {
                return GuardFileFailure(ex, userKey, $"remove spoiler-blur pending {pendingKey}", "Failed to save spoiler-blur pending state.");
            }
        }

        /// <summary>
        /// The answer when an action could not read or write the caller's spoilerblur.json, which stays as it is. A damaged
        /// file will not read the next time either: the page says so and offers to start it anew, and GET spoiler-blur/health
        /// lists it. Anything else is a plain failure.
        /// </summary>
        private ObjectResult GuardFileFailure(Exception ex, string userKey, string attempt, string message)
        {
            var user = _userDisplayResolver.ResolveUserDisplay(userKey);
            if (UserConfigurationManager.IsDamage(ex))
            {
                // The strict read has logged why.
                SpoilerUserResolver.RecordCorruption(userKey, user, ex.Message);
                return StatusCode(503, new { success = false, damaged = true, message = "The Spoiler Guard data is damaged and was left as it is. What was guarded stays guarded, and other titles can be guarded too. It can be repaired on the server or started anew in the settings under Spoiler Guard." });
            }

            _logger.Error($"[SpoilerGuard] Failed to {attempt} for {user}: {ex.GetType().Name}: {ex.Message}");
            return StatusCode(500, new { success = false, message });
        }
    }
}
