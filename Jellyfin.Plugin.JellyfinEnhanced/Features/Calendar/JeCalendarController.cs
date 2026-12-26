using Jellyfin.Data;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Database.Implementations;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Calendar
{
    [Route("JellyfinEnhanced")]
    [ApiController]
    public class JeCalendarController : JeControllerBase
    {
        private readonly Shared.SpoilerGuard.SpoilerSeerrRedactor _spoilerSeerrRedactor;
        private readonly IUserDataManager _userDataManager;
        private readonly ILibraryManager _libraryManager;
        private readonly IDbContextFactory<JellyfinDbContext> _dbContextFactory;
        private readonly ArrInstanceClient _arrInstanceClient;
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly SeerrParentalFilter _parentalFilter;
        private readonly SeerrUserLookup _seerrUserLookup;

        public JeCalendarController(
            IHttpClientFactory httpClientFactory,
            Logger logger,
            IUserManager userManager,
            IUserDataManager userDataManager,
            ILibraryManager libraryManager,
            UserConfigurationManager userConfigurationManager,
            IDbContextFactory<JellyfinDbContext> dbContextFactory,
            Shared.SpoilerGuard.SpoilerSeerrRedactor spoilerSeerrRedactor,
            SeerrParentalFilter parentalFilter)
            : base(userManager, logger, userConfigurationManager)
        {
            _httpClientFactory = httpClientFactory;
            _parentalFilter = parentalFilter;
            _seerrUserLookup = new SeerrUserLookup(httpClientFactory, logger, new UserDisplayResolver(_requestUsers));
            _userDataManager = userDataManager;
            _libraryManager = libraryManager;
            _dbContextFactory = dbContextFactory;
            _spoilerSeerrRedactor = spoilerSeerrRedactor;
            _arrInstanceClient = new ArrInstanceClient(httpClientFactory, logger);
        }

        /// <summary>
        /// Applies the caller's Spoiler Guard to calendar events. Dates stay, because they
        /// are what a calendar is for, and most of these episodes have yet to air.
        /// </summary>
        /// <param name="events">The events built for this response.</param>
        private void RedactCalendarEvents(List<ArrItem> events)
        {
            var guards = _spoilerSeerrRedactor.LoadRows(UserHelper.GetCurrentUserId(User)?.ToString(), HttpContext, _requestUsers);
            if (guards == null) return;
            foreach (var calendarEvent in events)
            {
                var tmdbId = calendarEvent.TmdbId?.ToString(System.Globalization.CultureInfo.InvariantCulture);
                if (calendarEvent.Type == "Movie")
                {
                    var policy = guards.ForTitle(false, tmdbId, null, null);
                    if (policy == null) continue;
                    if (policy.HideOverview) calendarEvent.Overview = null;
                    if (policy.HidePoster) calendarEvent.PosterUrl = null;
                    if (policy.HideBackdrop) calendarEvent.BackdropUrl = null;
                    continue;
                }

                var tvdbId = calendarEvent.TvdbId?.ToString(System.Globalization.CultureInfo.InvariantCulture);
                var shokoId = calendarEvent.ShokoSeriesId?.ToString(System.Globalization.CultureInfo.InvariantCulture);
                var itemEpisodeId = calendarEvent.ItemEpisodeId;
                var episodeTvdbId = calendarEvent.EpisodeTvdbId?.ToString(System.Globalization.CultureInfo.InvariantCulture);
                if (guards.HidesEpisodeOverview(tmdbId, tvdbId, shokoId, itemEpisodeId, episodeTvdbId)) calendarEvent.Overview = null;
                if (!guards.HidesEpisodeTitle(tmdbId, tvdbId, shokoId, itemEpisodeId, episodeTvdbId)) continue;

                var suffix = " - " + calendarEvent.EpisodeTitle;
                if (calendarEvent.Subtitle?.EndsWith(suffix, StringComparison.Ordinal) == true)
                {
                    calendarEvent.Subtitle = calendarEvent.Subtitle.Substring(0, calendarEvent.Subtitle.Length - suffix.Length);
                }

                calendarEvent.EpisodeTitle = null;
            }
        }

        [HttpGet("arr/calendar")]
        [Authorize]
        public async Task<IActionResult> GetCalendarEvents()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
                return StatusCode(500, "Plugin configuration not available");

            // The caller, read once for every check below. An administrator (same rule as IsAdminUser)
            // gets the answer the settings below never narrowed for them.
            var caller = User;
            var calendarUserId = UserHelper.GetCurrentUserId(caller);
            var calendarUser = calendarUserId.HasValue ? _requestUsers.Get(calendarUserId.Value) : null;
            var callerIsAdmin = caller.IsInRole("Administrator") || calendarUser?.HasPermission(PermissionKind.IsAdministrator) == true;
            if (!config.CalendarPageEnabled && !callerIsAdmin)
                return NotFound();

            var todayUtc = DateTime.UtcNow.Date;
            DateTime startDate = todayUtc;
            DateTime endDate = todayUtc.AddDays(90);

            if (Request.Query.TryGetValue("start", out var startValues))
            {
                // Invariant: under a culture with another calendar (th-TH is Buddhist) "2026-10-05"
                // would be read as a different year and the range would miss every event.
                if (DateTime.TryParse(startValues.ToString(), System.Globalization.CultureInfo.InvariantCulture,
                    System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal, out var parsedStart))
                {
                    startDate = parsedStart.Kind == DateTimeKind.Unspecified ? DateTime.SpecifyKind(parsedStart, DateTimeKind.Utc) : parsedStart.ToUniversalTime();
                }
            }

            if (Request.Query.TryGetValue("end", out var endValues))
            {
                if (DateTime.TryParse(endValues.ToString(), System.Globalization.CultureInfo.InvariantCulture,
                    System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal, out var parsedEnd))
                {
                    endDate = parsedEnd.Kind == DateTimeKind.Unspecified ? DateTime.SpecifyKind(parsedEnd, DateTimeKind.Utc) : parsedEnd.ToUniversalTime();
                }
            }

            if (endDate < startDate)
            {
                (startDate, endDate) = (endDate, startDate);
            }

            // cap the requested range to prevent an authed
            // user from passing start=1900..end=2099 and triggering 200 years
            // worth of arr-side calendar fetches + dedup loops.
            const int maxCalendarRangeDays = 365;
            var requestedRange = (endDate - startDate).TotalDays;
            if (requestedRange > maxCalendarRangeDays)
            {
                _logger.Info($"Calendar range capped from {(int)requestedRange} days to {maxCalendarRangeDays} days.");
                endDate = startDate.AddDays(maxCalendarRangeDays);
            }

            // The releases are the same for every caller; from here on this request works on its own copies.
            var ct = HttpContext.RequestAborted;
            var range = FormattableString.Invariant($"{startDate:o}|{endDate:o}");
            // Asked before they are read: what is read now may lack the episodes of a series added a moment ago.
            var settling = ArrReads.ReleasesSettling;
            TimeSpan KeepFor(ArrRows<ArrItem> answer) => answer.Errors.Count == 0 && !settling ? KeepReleases : KeepShortly;
            Task<ArrRows<ArrItem>> Read() => ReadReleasesAsync(startDate, endDate);
            var (releases, older) = Request.Query["anew"] == "true"
                ? (await ArrReads.Calendar.GetAsync(range, KeepFor, Read, ct, anew: true), false)
                : await ArrReads.Calendar.GetOrLastAsync(range, KeepFor, ArrReads.CalendarShown(Request.Query["last"] == "true"), Read, ct);
            var events = releases.Rows.Select(release => release.Copy()).ToList();
            var errors = releases.Errors.ToList();

            // Resolve ItemIds against Jellyfin's library BEFORE dedup so the dedup tie-breaker can
            // prefer candidates that the current user can actually access (H4). Without this, dedup
            // might pick an instance-B candidate with HasFile=true in a root folder the user can't
            // read, and then the subsequent access filter would hide the event entirely — even
            // though instance-A had the same episode in an accessible root folder.
            var providerKeys = events
                .SelectMany(ProviderHelper.GetAllProviders)
                .Distinct()
                .ToList();

            var itemMap = await NumberedTitles.Of(_libraryManager).FindAsync(_dbContextFactory, providerKeys, ct);

            // Asked about together. Jellyfin itself decides on an episode for whom an age limit or a tag may hide its series.
            var openable = new Dictionary<Guid, bool>();
            if (calendarUser != null)
            {
                var limited = VisibleItems.LimitedByTitle(calendarUser);
                var together = itemMap.Values.SelectMany(matches => matches)
                    .Where(match => match.Kind is BaseItemKind.Movie or BaseItemKind.Series || (match.Kind == BaseItemKind.Episode && !limited))
                    .Select(match => match.ItemId).ToHashSet();
                var opened = VisibleItems.Openable(_libraryManager, calendarUser, together);
                foreach (var id in together) openable[id] = opened.Contains(id);
            }

            bool CanOpen(Guid id)
            {
                if (calendarUser == null) return false;
                if (!openable.TryGetValue(id, out var open))
                    openable[id] = open = _libraryManager.GetItemById<BaseItem>(id, calendarUser) != null;
                return open;
            }

            foreach (var evt in events)
            {
                evt.ItemId = ProviderHelper.FindTitle(evt, itemMap, CanOpen);
                evt.ItemEpisodeId = ProviderHelper.FindEpisode(evt, itemMap, CanOpen);
            }

            // Build access info now so the dedup step can consult it. Null while there is no user to ask the library for.
            HashSet<Guid>? accessibleIds = null;
            var rootFolderAccess = new Dictionary<(string Source, int Position, string Path), bool>();
            // Two instances may use the same path for different folders (every container has its own /movies),
            // so what is known about a folder holds for its own instance only.
            static (string Source, int Position, string Path)? RootFolderOf(ArrItem e)
                => string.IsNullOrEmpty(e.RootFolderPath) ? null : (e.Source, e.InstancePosition, e.RootFolderPath.ToUpperInvariant());
            if (config.CalendarFilterByLibraryAccess)
            {
                if (calendarUser != null)
                {
                    accessibleIds = events.Select(e => e.ItemId).OfType<Guid>().Where(CanOpen).ToHashSet();

                    foreach (var evt in events)
                    {
                        if (evt.ItemId is not { } itemId || RootFolderOf(evt) is not { } folder) continue;
                        rootFolderAccess[folder] = accessibleIds.Contains(itemId) || rootFolderAccess.GetValueOrDefault(folder);
                    }
                }
            }

            // An event with neither a library item nor a root folder known from this answer is unknown:
            // shown only to a caller who sees every library (or an administrator), so a date window
            // holding only not-yet-downloaded titles cannot reveal a restricted folder's.
            var unknownIsAccessible = callerIsAdmin || calendarUser?.HasPermission(PermissionKind.EnableAllFolders) == true;

            // Returns true when the filter is off, or when we have positive evidence the user can
            // access this event. "No information" follows unknownIsAccessible. A caller without a user
            // record can open nothing: only an administrator (an API key) sees anything then.
            bool IsAccessible(ArrItem evt)
            {
                if (!config.CalendarFilterByLibraryAccess) return true;
                if (accessibleIds == null) return callerIsAdmin;
                // An open series says nothing about this episode: it can be in another library or rated higher.
                // One the library does not have yet is decided by its series.
                if (!callerIsAdmin && evt.ItemEpisodeId is { } episodeId && !CanOpen(episodeId))
                    return false;
                if (evt.ItemId.HasValue)
                    return accessibleIds.Contains(evt.ItemId.Value);
                if (RootFolderOf(evt) is { } folder && rootFolderAccess.TryGetValue(folder, out var folderIsAccessible))
                    return folderIsAccessible;
                return unknownIsAccessible;
            }

            // The badge says Sonarr or Radarr to somebody who may not read which of several it is.
            var readsServiceNames = ArrServiceNames.ToldTo(callerIsAdmin, calendarUser);
            if (config.CalendarFilterByLibraryAccess && !readsServiceNames)
            {
                var unnamed = ArrServiceNames.KindsWithSeveral(config, events.Select(e => (e.Source, e.InstancePosition)));
                foreach (var evt in events.Where(e => unnamed.Contains(e.Source))) evt.InstanceName = null;
            }

            // Deduplicate events across instances. Tie-break priority:
            //   1. Accessible to the current user (prevents H4 hide-accessible-event bug).
            //   2. HasFile=true (if one instance has the file downloaded, show that).
            // The losing candidate's InstanceName is preserved in AlsoInInstances so the UI
            // can show "also in: X, Y" context instead of silently erasing other instances.
            // normalize ReleaseDate to a calendar-day
            // bucket before using it in the dedup key. Different Sonarr/Radarr
            // versions emit different precision (`...000Z` vs `Z`, airDate vs
            // airDateUtc fallbacks with TZ drift); using the raw string fails
            // dedup and surfaces duplicate events on a per-instance basis.
            static string NormalizeDateForDedup(string? raw)
            {
                if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
                if (DateTimeOffset.TryParse(raw, System.Globalization.CultureInfo.InvariantCulture,
                        System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal,
                        out var dto))
                {
                    return dto.UtcDateTime.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
                }
                // Fallback: strip everything after the first 10 chars when it
                // already looks like an ISO date prefix.
                return raw.Length >= 10 ? raw.Substring(0, 10) : raw;
            }

            var deduped = new Dictionary<string, ArrItem>();
            foreach (var evt in events)
            {
                string dedupeKey;
                var normalizedDate = NormalizeDateForDedup(evt.ReleaseDate);
                if (evt.Source == nameof(ArrType.Sonarr))
                {
                    var seriesKey = evt.TvdbId?.ToString() ?? $"title:{evt.Title}";
                    dedupeKey = $"sonarr|{seriesKey}|S{evt.SeasonNumber}E{evt.EpisodeNumber}|{normalizedDate}";
                }
                else if (evt.Source == nameof(ArrType.Shoko))
                {
                    // Never cross-matched against sonarr|/radarr| keys.
                    dedupeKey = $"shoko|{evt.ShokoSeriesId}|{evt.ShokoEpisodeId}|{normalizedDate}";
                }
                else
                {
                    var movieKey = evt.TmdbId?.ToString() ?? $"title:{evt.Title}";
                    dedupeKey = $"radarr|{movieKey}|{evt.ReleaseType}|{normalizedDate}";
                }

                if (!deduped.TryGetValue(dedupeKey, out var existing))
                {
                    deduped[dedupeKey] = evt;
                    continue;
                }

                var existingAccess = IsAccessible(existing);
                var newAccess = IsAccessible(evt);
                ArrItem winner, loser;
                if (newAccess && !existingAccess)
                {
                    winner = evt; loser = existing;
                }
                else if (newAccess == existingAccess && !existing.HasFile && evt.HasFile)
                {
                    winner = evt; loser = existing;
                }
                else
                {
                    winner = existing; loser = evt;
                }

                if (!ReferenceEquals(winner, existing))
                {
                    deduped[dedupeKey] = winner;
                }

                // Merge loser's instance name into winner's AlsoInInstances (dedup & skip self).
                if (!string.IsNullOrEmpty(loser.InstanceName)
                    && !string.Equals(loser.InstanceName, winner.InstanceName, StringComparison.Ordinal))
                {
                    winner.AlsoInInstances ??= new List<string>();
                    if (!winner.AlsoInInstances.Contains(loser.InstanceName))
                        winner.AlsoInInstances.Add(loser.InstanceName);
                }
                // Preserve loser's own AlsoInInstances entries too.
                if (loser.AlsoInInstances != null)
                {
                    winner.AlsoInInstances ??= new List<string>();
                    foreach (var name in loser.AlsoInInstances)
                    {
                        if (!string.Equals(name, winner.InstanceName, StringComparison.Ordinal)
                            && !winner.AlsoInInstances.Contains(name))
                            winner.AlsoInInstances.Add(name);
                    }
                }
            }
            events = deduped.Values.ToList();

            // Final safety-net access filter (defense in depth — dedup above already respects this,
            // but if the filter is on and a lone candidate is inaccessible, it must still be hidden).
            events = events.Where(IsAccessible).ToList();

            if (!callerIsAdmin)
            {
                // Sonarr sends 0 for an id it does not know.
                static (string MediaType, int TmdbId)? TitleKey(ArrItem e)
                    => e.TmdbId is int id and > 0 ? (e.Type == "Series" ? "tv" : "movie", id) : null;

                // "Force Only Requested Items": the caller's own Seerr requests only. Unknown is not
                // "none requested": a failed lookup shows nothing and says so.
                if (config.CalendarForceOnlyRequested)
                {
                    var requested = await GetRequestedTitlesAsync(config, calendarUserId?.ToString(), ct);
                    if (requested == null)
                        errors.Add(new { instanceName = "Seerr", source = "Seerr", reason = "your requests could not be loaded" });
                    events = events.Where(e => TitleKey(e) is { } key && requested?.Contains(key) == true).ToList();
                }

                // The caller's parental limit, as the Seerr routes apply it, for every title Jellyfin has
                // not already checked for this caller through the library filter. Unchecked is hidden.
                bool CheckedByLibrary(ArrItem e) => accessibleIds != null && e.ItemId.HasValue;
                var permitted = await ParentalTitleBatch.PermittedAsync(
                    _parentalFilter,
                    events.Where(e => !CheckedByLibrary(e)).Select(TitleKey),
                    calendarUserId?.ToString(),
                    _requestUsers.Get,
                    ct);
                if (permitted != null)
                    events = events.Where(e => CheckedByLibrary(e) || permitted.Permits(TitleKey(e))).ToList();
                errors = FailureReasons.For(errors, callerIsAdmin, readsServiceNames, config).ToList();
                if (permitted?.SomeUnchecked == true)
                    errors.Add(ParentalTitleBatch.UncheckedError);
            }

            RedactCalendarEvents(events);
            // "states": what the caller did with these titles comes with them, not with a second request.
            if (Request.Query["states"] != "true")
                return Ok(new { events, errors, older, settling });
            var userData = calendarUser == null ? [] : StatesOf(calendarUser, events.Select(e => (e.Id, (string?)e.Type, e.ItemId, e.ItemEpisodeId)).ToList());
            return Ok(new { events, errors, older, settling, userData });
        }

        // Release dates move by the day, so a finished download that shows a minute late is the whole price; the page's
        // "Try again" asks anew. A service that failed is asked again soon, and so is one that is still reading in what was just added.
        private static readonly TimeSpan KeepReleases = TimeSpan.FromMinutes(1);
        private static readonly TimeSpan KeepShortly = TimeSpan.FromSeconds(5);

        /// <summary>
        /// The releases of a range of days from every configured service, as configured now, for everybody (see
        /// <see cref="ArrReads"/>). What a caller may see of them is decided by the route.
        /// </summary>
        private async Task<ArrRows<ArrItem>> ReadReleasesAsync(DateTime startDate, DateTime endDate)
        {
            var config = JellyfinEnhanced.Instance?.Configuration ?? new PluginConfiguration();

            // Fetch calendar events from all configured instances in parallel
            var sonarr = ArrReads.AllAsync("Sonarr", config.GetEnabledSonarrInstances(), instance => FetchSonarrCalendar(instance, startDate, endDate));
            var radarr = ArrReads.AllAsync("Radarr", config.GetEnabledRadarrInstances(), instance => FetchRadarrCalendar(instance, startDate, endDate));

            // Shoko is single-instance (flat ShokoUrl/ShokoApiKey fields, no JSON instance list),
            // so it is at most one extra read next to theirs. Partial config (only one of URL/key set) surfaces
            // an error without attempting a fetch; both empty means Shoko isn't in use at all —
            // same as zero Sonarr/Radarr instances — and produces no error.
            var shokoUrlSet = !string.IsNullOrWhiteSpace(config.ShokoUrl);
            var shokoKeySet = !string.IsNullOrWhiteSpace(config.ShokoApiKey);
            string? shokoConfigError = (shokoUrlSet != shokoKeySet)
                ? "Shoko URL and API key must both be set"
                : null;
            // Admin-configurable set of AniDB episode types shown on the calendar (Shoko settings).
            var shokoIncludedTypes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (config.ShokoShowEpisodes) shokoIncludedTypes.Add("Episode");
            if (config.ShokoShowSpecials) shokoIncludedTypes.Add("Special");
            if (config.ShokoShowCredits) shokoIncludedTypes.Add("Credits");
            if (config.ShokoShowTrailers) shokoIncludedTypes.Add("Trailer");
            if (config.ShokoShowParodies) shokoIncludedTypes.Add("Parody");
            if (config.ShokoShowOther) shokoIncludedTypes.Add("Other");

            var shoko = config.IsShokoConfigured()
                ? FetchShokoCalendar(
                    new ArrInstance { Name = "Shoko", Url = config.ShokoUrl, ApiKey = config.ShokoApiKey, UrlMappings = config.ShokoUrlMappings ?? "" },
                    startDate, endDate, shokoIncludedTypes)
                : Task.FromResult((Items: new List<ArrItem>(), Error: shokoConfigError));
            await Task.WhenAll(sonarr, radarr, shoko);

            var events = new List<ArrItem>();

            // Every instance numbers its own titles from 1, and two may have the same name: only the position makes an id unique.
            void AddEvents(string source, IEnumerable<List<ArrItem>> instances)
            {
                foreach (var (position, items) in instances.Index())
                {
                    foreach (var item in items)
                    {
                        item.Id = $"{source}:{position}:{item.Id}";
                        item.InstancePosition = position;
                    }

                    events.AddRange(items);
                }
            }

            AddEvents("sonarr", sonarr.Result.Rows);
            AddEvents("radarr", radarr.Result.Rows);
            AddEvents("shoko", [shoko.Result.Items]);

            List<object> errors = [.. _arrInstanceClient.ReportUnusableServices(config), .. sonarr.Result.Errors, .. radarr.Result.Errors];
            if (shoko.Result.Error != null)
                errors.Add(new { instanceName = "Shoko", source = "Shoko", reason = shoko.Result.Error });
            return new ArrRows<ArrItem>(events, errors);
        }

        private static DateTime? ParseDate(object? value)
        {
            if (value == null)
            {
                return null;
            }

            if (value is DateTime dateTimeValue)
            {
                return dateTimeValue.Kind == DateTimeKind.Unspecified
                    ? DateTime.SpecifyKind(dateTimeValue, DateTimeKind.Utc)
                    : dateTimeValue;
            }

            var asString = Convert.ToString(value);
            if (string.IsNullOrWhiteSpace(asString))
            {
                return null;
            }

            // Try parsing with invariant culture and assume UTC to avoid local timezone interpretation
            if (DateTime.TryParse(asString, System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal,
                out var parsed))
            {
                return parsed;
            }

            // Fallback to regular parsing if above fails
            if (DateTime.TryParse(asString, out parsed))
            {
                if (parsed.Kind == DateTimeKind.Unspecified)
                {
                    parsed = DateTime.SpecifyKind(parsed, DateTimeKind.Utc);
                }
                return parsed;
            }

            return null;
        }

        private static void AddRelease(Dictionary<string, DateTime> releases, string type, object? value)
        {
            var parsed = ParseDate(value);
            if (!parsed.HasValue)
            {
                return;
            }

            if (!releases.TryGetValue(type, out var existing) || parsed.Value < existing)
            {
                releases[type] = parsed.Value;
            }
        }

        /// <summary>
        /// The titles the caller requested in Seerr, as ("movie"|"tv", TMDB id): none when Seerr is
        /// off (as the page treats it), null when they could not be read (Seerr unreachable or
        /// failing, caller not linked to a Seerr user).
        /// </summary>
        private async Task<HashSet<(string MediaType, int TmdbId)>?> GetRequestedTitlesAsync(Configuration.PluginConfiguration config, string? jellyfinUserId, CancellationToken ct)
        {
            if (!config.JellyseerrEnabled || string.IsNullOrWhiteSpace(config.JellyseerrUrls) || string.IsNullOrWhiteSpace(config.JellyseerrApiKey))
                return new HashSet<(string MediaType, int TmdbId)>();
            if (string.IsNullOrEmpty(jellyfinUserId))
                return null;
            var (seerrUserId, _) = await _seerrUserLookup.FindJellyseerrUserId(jellyfinUserId, config);
            if (string.IsNullOrEmpty(seerrUserId))
                return null;

            return await SeerrOwnRequests.ReadAsync(_httpClientFactory, config, seerrUserId, _logger, ct);
        }

        private Task<(List<ArrItem> Items, string? Error)> FetchSonarrCalendar(ArrInstance instance, DateTime startDate, DateTime endDate)
        {
            return _arrInstanceClient.FetchAndMapAsync<List<ArrItem>>(
                instance,
                $"/api/v3/calendar?includeSeries=true&unmonitored=true&start={startDate.ToUniversalTime():o}&end={endDate.ToUniversalTime():o}",
                data =>
                {
                    var items = new List<ArrItem>();
                    foreach (var episode in ArrInstanceClient.ListIn(data))
                    {
                        var airDate = ParseDate((string?)episode.airDateUtc ?? (string?)episode.airDate);
                        if (!airDate.HasValue) continue;

                        string? seriesPosterUrl = null;
                        string? seriesBackdropUrl = null;
                        if (episode.series?.images != null)
                        {
                            foreach (var img in episode.series.images)
                            {
                                var coverType = (string?)img.coverType;
                                var imageUrl = (string?)img.remoteUrl ?? (string?)img.url;
                                if (string.IsNullOrWhiteSpace(imageUrl)) continue;
                                if (seriesBackdropUrl == null && (coverType == "fanart" || coverType == "banner"))
                                    seriesBackdropUrl = imageUrl;
                                else if (seriesPosterUrl == null && coverType == "poster")
                                    seriesPosterUrl = imageUrl;
                            }
                        }

                        var seasonNumber = (int?)episode.seasonNumber ?? 0;
                        var episodeNumber = (int?)episode.episodeNumber ?? 0;
                        var episodeTitle = (string?)episode.title ?? "Unknown Episode";

                        items.Add(new ArrItem
                        {
                            Id = (string?)episode.id?.ToString(),
                            Source = nameof(ArrType.Sonarr),
                            InstanceName = instance.Name,
                            Type = "Series",
                            Title = (string?)episode.series?.title ?? "Unknown Series",
                            Subtitle = $"S{seasonNumber:D2}E{episodeNumber:D2} - {episodeTitle}",
                            ReleaseDate = airDate.Value.ToUniversalTime().ToString("o"),
                            ReleaseType = "Episode",
                            HasFile = (bool?)episode.hasFile ?? false,
                            Monitored = (bool?)episode.monitored ?? false,
                            SeriesId = (int?)episode.seriesId,
                            SeasonNumber = seasonNumber,
                            EpisodeNumber = episodeNumber,
                            EpisodeTitle = episodeTitle,
                            FinaleType = (string?)episode.finaleType,
                            Overview = (string?)episode.overview,
                            TvdbId = (int?)episode.series?.tvdbId,
                            ImdbId = (string?)episode.series?.imdbId,
                            TmdbId = (int?)episode.series?.tmdbId,
                            PosterUrl = seriesPosterUrl,
                            BackdropUrl = seriesBackdropUrl,
                            EpisodeTvdbId = (int?)episode.tvdbId,
                            EpisodeImdbId = (string?)episode.imdbId,
                            RootFolderPath = ArrInstanceClient.GetRootFolderFromPath((string?)episode.series?.path)
                        });
                    }
                    return items;
                },
                emptyResult: new List<ArrItem>(),
                // aligned with Radarr (15s) — was 30s, which doubled
                // the worst-case calendar latency under one slow instance.
                timeout: TimeSpan.FromSeconds(15),
                contextLabel: "Sonarr calendar",
                ct: CancellationToken.None);
        }

        private Task<(List<ArrItem> Items, string? Error)> FetchRadarrCalendar(ArrInstance instance, DateTime startDate, DateTime endDate)
        {
            // Radarr's release dates are calendar days at midnight UTC, while the start is the viewer's local midnight
            // (later that same day, west of UTC): take the whole first day. The page leaves out days it does not show.
            startDate = startDate.Date;
            var startIso = startDate.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", System.Globalization.CultureInfo.InvariantCulture);

            return _arrInstanceClient.FetchAndMapAsync<List<ArrItem>>(
                instance,
                $"/api/v3/calendar?unmonitored=true&start={startIso}&end={endDate.ToUniversalTime():o}",
                data =>
                {
                    var items = new List<ArrItem>();
                    foreach (var movie in ArrInstanceClient.ListIn(data))
                    {
                        var releaseDates = new Dictionary<string, DateTime>(StringComparer.OrdinalIgnoreCase);

                        string? posterUrl = null;
                        string? backdropUrl = null;
                        if (movie.images != null)
                        {
                            foreach (var img in movie.images)
                            {
                                var coverType = (string?)img.coverType;
                                var imageUrl = (string?)img.remoteUrl ?? (string?)img.url;
                                if (string.IsNullOrWhiteSpace(imageUrl)) continue;
                                if (posterUrl == null && coverType == "poster") { posterUrl = imageUrl; continue; }
                                if (backdropUrl == null && (coverType == "fanart" || coverType == "backdrop"))
                                    backdropUrl = imageUrl;
                            }
                        }

                        AddRelease(releaseDates, "CinemaRelease", (string?)movie.inCinemas);
                        AddRelease(releaseDates, "PhysicalRelease", (string?)movie.physicalRelease);
                        AddRelease(releaseDates, "DigitalRelease", (string?)movie.digitalRelease);

                        if (movie.releases != null)
                        {
                            foreach (var release in movie.releases)
                            {
                                var releaseDate = (object?)release.releaseDate ?? release.date;
                                var type = Convert.ToString(release.type)?.ToLowerInvariant();
                                var isPhysical = (bool?)release.isPhysical ?? false;
                                if (isPhysical) AddRelease(releaseDates, "PhysicalRelease", releaseDate);
                                else if (type == "digital") AddRelease(releaseDates, "DigitalRelease", releaseDate);
                                else if (type == "theatrical" || type == "cinema" || type == "theater")
                                    AddRelease(releaseDates, "CinemaRelease", releaseDate);
                            }
                        }

                        if (releaseDates.Count == 0) continue;

                        var movieTitle = (string?)movie.title ?? (string?)movie.originalTitle ?? "Unknown";
                        string? movieYear = null;
                        var yearValue = (object?)movie.year;
                        if (yearValue != null) movieYear = Convert.ToString(yearValue);

                        foreach (var kvp in releaseDates)
                        {
                            var releaseUtc = kvp.Value.ToUniversalTime();
                            if (releaseUtc < startDate || releaseUtc > endDate) continue;
                            items.Add(new ArrItem
                            {
                                Id = $"{movie.id}-{kvp.Key}",
                                Source = nameof(ArrType.Radarr),
                                InstanceName = instance.Name,
                                Type = "Movie",
                                Title = movieTitle,
                                Subtitle = movieYear,
                                ReleaseDate = releaseUtc.ToString("o"),
                                ReleaseType = kvp.Key,
                                HasFile = (bool?)movie.hasFile ?? false,
                                Monitored = (bool?)movie.monitored ?? false,
                                PosterUrl = posterUrl,
                                BackdropUrl = backdropUrl,
                                TmdbId = (int?)movie.tmdbId,
                                ImdbId = (string?)movie.imdbId,
                                RootFolderPath = ArrInstanceClient.GetRootFolderFromPath((string?)movie.path)
                            });
                        }
                    }
                    return items;
                },
                emptyResult: new List<ArrItem>(),
                // aligned with Sonarr (15s) — was 10s, which timed
                // out busy Radarr instances behind slow proxies.
                timeout: TimeSpan.FromSeconds(15),
                contextLabel: "Radarr calendar",
                ct: CancellationToken.None);
        }

        // Shoko Server 6 replaced Dashboard/CalendarEpisodes with AiringSchedule/Calendar. Try the
        // new route first and fall back on 404, which is what Shoko 5 answers for it.
        private async Task<(List<ArrItem> Items, string? Error)> FetchShokoCalendar(
            ArrInstance instance, DateTime startDate, DateTime endDate,
            HashSet<string> includedTypes)
        {
            var culture = System.Globalization.CultureInfo.InvariantCulture;
            var startParam = startDate.ToString("yyyy-MM-dd", culture);
            var endParam = endDate.ToString("yyyy-MM-dd", culture);
            // The new route's "to" is exclusive, so ask for the day after the last one wanted.
            var toParam = endDate.Date.AddDays(1).ToString("yyyy-MM-dd", culture);

            var current = await _arrInstanceClient.FetchAndMapAsync<List<ArrItem>>(
                instance,
                $"/api/v3/AiringSchedule/Calendar?from={startParam}T00:00:00Z&to={toParam}T00:00:00Z"
                    + "&include=EpisodeTitle,Series&inCollection=True&includeRestricted=False"
                    + "&preferredOnly=true&everyChannel=false&episodeKind=Normal,Advance",
                data =>
                {
                    var items = new List<ArrItem>();
                    foreach (var day in ArrInstanceClient.ListIn(data))
                    {
                        foreach (var episode in day.Episodes)
                        {
                            var entry = episode.Lead;
                            // MovedTo marks the slot a delayed episode left; it is listed again at its new slot.
                            if ((string?)entry.MovedTo != null) continue;

                            var airing = entry.Airing;
                            // A date-only entry belongs to its calendar day; a timed one carries the real slot.
                            object? airDate = (bool?)entry.IsAllDay == true
                                ? (string?)day.Date
                                : ((Newtonsoft.Json.Linq.JValue?)entry.Time)?.Value;

                            ArrItem? item = CreateShokoCalendarItem(
                                includedTypes, ParseDate(airDate),
                                (string?)airing.Type,
                                (string?)airing.Series?.Title,
                                (string?)airing.EpisodeTitle,
                                (int?)airing.Number,
                                (int?)airing.IDs?.ShokoSeries,
                                (int?)airing.IDs?.ShokoEpisode,
                                ((int?)airing.VideoCount ?? 0) > 0);
                            if (item != null) items.Add(item);
                        }
                    }
                    return items;
                },
                emptyResult: new List<ArrItem>(),
                timeout: TimeSpan.FromSeconds(15),
                contextLabel: "Shoko calendar",
                ct: CancellationToken.None,
                authHeaderName: "apikey",
                quietNotFound: true);

            if (current.Error != "HTTP 404") return current;

            return await _arrInstanceClient.FetchAndMapAsync<List<ArrItem>>(
                instance,
                $"/api/v3/Dashboard/CalendarEpisodes?startDate={startParam}&endDate={endParam}&includeMissing=false&includeRestricted=false",
                data =>
                {
                    var items = new List<ArrItem>();
                    foreach (var episode in ArrInstanceClient.ListIn(data))
                    {
                        ArrItem? item = CreateShokoCalendarItem(
                            includedTypes, ParseDate((string?)episode.AirDate),
                            (string?)episode.Type,
                            (string?)episode.SeriesTitle,
                            (string?)episode.Title,
                            (int?)episode.Number,
                            (int?)episode.IDs?.ShokoSeries,
                            (int?)episode.IDs?.ShokoEpisode,
                            (int?)episode.IDs?.ShokoFile != null);
                        if (item != null) items.Add(item);
                    }
                    return items;
                },
                emptyResult: new List<ArrItem>(),
                timeout: TimeSpan.FromSeconds(15),
                contextLabel: "Shoko calendar",
                ct: CancellationToken.None,
                authHeaderName: "apikey");
        }

        private static ArrItem? CreateShokoCalendarItem(
            HashSet<string> includedTypes, DateTime? airDate, string? episodeType,
            string? seriesTitle, string? episodeTitle, int? number,
            int? shokoSeriesId, int? shokoEpisodeId, bool hasFile)
        {
            // Which AniDB episode types to show is admin-configurable (Shoko settings).
            if (episodeType == null || !includedTypes.Contains(episodeType) || !airDate.HasValue) return null;

            var title = episodeTitle ?? "Unknown Episode";
            var episodeNumber = number ?? 0;

            return new ArrItem
            {
                Id = shokoEpisodeId?.ToString() ?? $"{shokoSeriesId}-{episodeType}-{episodeNumber}",
                Source = nameof(ArrType.Shoko),
                InstanceName = "Shoko",
                Type = "Series",
                Title = seriesTitle ?? "Unknown Series",
                EpisodeTitle = title,
                Subtitle = $"{episodeType} {episodeNumber} - {title}",
                ReleaseDate = airDate.Value.ToUniversalTime().ToString("o"),
                ReleaseType = "Anime",
                HasFile = hasFile,
                Monitored = true,
                SeasonNumber = null,
                EpisodeNumber = episodeNumber,
                ShokoSeriesId = shokoSeriesId,
                ShokoEpisodeId = shokoEpisodeId,
                RootFolderPath = null
            };
        }

        [HttpPost("arr/calendar/user-data")]
        [Authorize]
        [RequestSizeLimit(BodyLimits.CalendarView)]
        public IActionResult GetCalendarUserDataForEvents([FromBody] CalendarUserDataRequest request)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null)
                return Unauthorized("User not found");

            var user = _requestUsers.Get(userId.Value);
            if (user == null)
                return Unauthorized("User not found");

            var events = (request?.Events ?? []).Select(e => (e.Id, e.Type, e.ItemId, e.ItemEpisodeId)).ToList();
            return Ok(new { results = StatesOf(user, events) });
        }

        /// <summary>Whether the caller has each event's title on the watchlist and has watched it. A failure leaves out what could not be read.</summary>
        private List<object> StatesOf(User user, IReadOnlyList<(string? Id, string? Type, Guid? ItemId, Guid? ItemEpisodeId)> events)
        {
            var results = new List<object>();
            try
            {
                var ids = events.SelectMany(e => new[] { e.ItemId, e.ItemEpisodeId }).OfType<Guid>().Distinct().ToArray();
                var items = ids.Length == 0 ? [] : _libraryManager.GetItemList(new InternalItemsQuery
                {
                    User = user,
                    ItemIds = ids,
                    Recursive = true,
                    DtoOptions = LibraryReads.WithProviderIds,
                }).Where(item => item.IsVisibleStandalone(user)).ToList(); // a query that names its titles is not held to the user's libraries
                var visible = items.Select(item => item.Id).ToHashSet();
                var states = items.Count == 0 ? [] : _userDataManager.WatchStates(user, items);
                UserItemData? StateOf(Guid? id) => id is { } known && visible.Contains(known) ? states.GetValueOrDefault(known) : null;
                static bool Watched(UserItemData? state) => state?.Played == true || state?.PlaybackPositionTicks > 0;

                foreach (var evt in events)
                {
                    var title = StateOf(evt.ItemId);
                    results.Add(new
                    {
                        id = evt.Id,
                        isFavorite = title?.Likes == true,
                        isWatched = evt.Type switch { "Movie" => Watched(title), "Series" => Watched(StateOf(evt.ItemEpisodeId)), _ => false }
                    });
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"Failed to get calendar user data: {ex.Message}");
            }

            return results;
        }

        public class CalendarUserDataRequest
        {
            public List<CalendarEventInfo> Events { get; set; } = new();
        }

        public class CalendarEventInfo
        {
            public string? Id { get; set; }
            public string? Type { get; set; }
            public string? Title { get; set; }
            public Guid? ItemId { get; set; }
            public Guid? ItemEpisodeId { get; set; }
            public int? TvdbId { get; set; }
            public string? ImdbId { get; set; }
            public int? TmdbId { get; set; }
            public int? SeasonNumber { get; set; }
            public int? EpisodeNumber { get; set; }
        }

        [Authorize]
        [HttpGet("items/by-providers")]
        public async Task<ActionResult<Guid?>> GetItemIdByProviders(
            [FromQuery] Dictionary<string, string>? providers,
            [FromQuery] string? types = null)
        {
            var kinds = (types ?? string.Empty)
                .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(t => Enum.TryParse<BaseItemKind>(t, true, out var kind) ? kind : (BaseItemKind?)null)
                .Where(k => k.HasValue)
                .ToHashSet();

            // Read from the index on provider ids: Jellyfin's own item query compares every id of the library with
            // these. A request without the `providers[...]` form binds every parameter here, `types` among them.
            var ids = (providers ?? []).Where(p => p.Key != nameof(types)).Select(p => (p.Key, p.Value)).ToList();
            var found = await NumberedTitles.Of(_libraryManager).FindAsync(_dbContextFactory, ids, HttpContext.RequestAborted);
            var itemIds = ids.SelectMany(id => found.GetValueOrDefault(id) ?? [])
                .Where(match => kinds.Count == 0 || kinds.Contains(match.Kind)).Select(match => match.ItemId).Distinct().ToList();
            if (!IsAdminUser())
            {
                // Only an item the caller may see, as Jellyfin's own item routes decide; administrators as before.
                // The checks stop at the first visible match, and at 100 matches: an untyped lookup of an id
                // stamped on many episodes would otherwise load each.
                var userId = UserHelper.GetCurrentUserId(User);
                var user = userId.HasValue ? _requestUsers.Get(userId.Value) : null;
                itemIds = itemIds.Take(100).Where(id => user != null && _libraryManager.GetItemById<BaseItem>(id, user) != null).Take(1).ToList();
            }

            if (itemIds.Count == 0)
                return BadRequest("No provider ids supplied or no items found");

            return Ok(itemIds.FirstOrDefault());
        }
    }
}
