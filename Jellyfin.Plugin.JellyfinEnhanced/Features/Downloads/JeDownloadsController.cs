using System.Text.Json;
using System.Text.Json.Nodes;
using Jellyfin.Database.Implementations;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads
{
    [Route("JellyfinEnhanced")]
    [ApiController]
    public partial class JeDownloadsController : JeControllerBase
    {
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly ILibraryManager _libraryManager;
        private readonly IDbContextFactory<JellyfinDbContext> _dbContextFactory;
        private readonly Shared.Parental.SeerrParentalFilter _parentalFilter;
        private readonly Shared.SpoilerGuard.SpoilerSeerrRedactor _spoilerSeerrRedactor;
        private readonly UserDisplayResolver _userDisplayResolver;
        private readonly ArrInstanceClient _arrInstanceClient;
        private readonly ArrOrphanLookup _orphanLookup;
        private readonly SeerrUserLookup _seerrUserLookup;

        public JeDownloadsController(
            IHttpClientFactory httpClientFactory,
            ILibraryManager libraryManager,
            IDbContextFactory<JellyfinDbContext> dbContextFactory,
            Logger logger,
            IUserManager userManager,
            UserConfigurationManager userConfigurationManager,
            Shared.Parental.SeerrParentalFilter parentalFilter,
            Shared.SpoilerGuard.SpoilerSeerrRedactor spoilerSeerrRedactor)
            : base(userManager, logger, userConfigurationManager)
        {
            _httpClientFactory = httpClientFactory;
            _libraryManager = libraryManager;
            _dbContextFactory = dbContextFactory;
            _parentalFilter = parentalFilter;
            _spoilerSeerrRedactor = spoilerSeerrRedactor;
            _userDisplayResolver = new UserDisplayResolver(_requestUsers);
            _arrInstanceClient = new ArrInstanceClient(httpClientFactory, logger);
            _orphanLookup = new ArrOrphanLookup(_arrInstanceClient);
            _seerrUserLookup = new SeerrUserLookup(httpClientFactory, logger, _userDisplayResolver);
        }

        /// <summary>
        /// <c>last=true</c>: a page opens. It is answered with what the services said last, marked <c>older: true</c>, when that would
        /// otherwise be a wait, and asks without it for the current answer at once. What the caller may see of it is worked
        /// out for each answer, also for such a one.
        /// </summary>
        private bool OpensPage => Request.Query["last"] == "true";

        /// <summary>Whether Seerr may be asked at all: switched on, with an address and a key.</summary>
        private static bool SeerrIsSetUp(PluginConfiguration config)
            => config.JellyseerrEnabled && !string.IsNullOrWhiteSpace(config.JellyseerrUrls) && !string.IsNullOrWhiteSpace(config.JellyseerrApiKey);

        /// <summary>
        /// Non-admin users can only see downloads/history for items they requested via Seerr,
        /// unless the admin has disabled per-user filtering. Returns Blocked=true when the
        /// caller should be shown an empty result (no Seerr link, no linked account, or no
        /// requests to filter by) rather than the unfiltered arr queue/history, and Failed=true
        /// when the caller's Seerr account or requests could not be read, which is not the same as having none.
        /// </summary>
        private async Task<(bool Blocked, HashSet<(string MediaType, int TmdbId)>? Allowed, bool Failed)> GetAllowedRequestsForCurrentUserAsync(PluginConfiguration config, bool callerIsAdmin)
        {
            if (callerIsAdmin || !config.DownloadsFilterByUserRequests)
                return (false, null, false);

            if (!SeerrIsSetUp(config))
                return (true, null, false);

            var jellyfinUserId = UserHelper.GetCurrentUserId(User)?.ToString();
            if (string.IsNullOrEmpty(jellyfinUserId))
                return (true, null, false);

            var (jellyseerrUserId, lookupFailed) = await _seerrUserLookup.FindJellyseerrUserId(jellyfinUserId, config);
            if (string.IsNullOrEmpty(jellyseerrUserId))
                return (true, null, lookupFailed);

            var allowed = await GetAllowedRequestSetAsync(jellyfinUserId, jellyseerrUserId, config);
            if (allowed == null || allowed.Count == 0)
                return (true, null, allowed == null);

            return (false, allowed, false);
        }

        /// <summary>
        /// The Seerr user's requested titles, one Seerr query for the arr/queue and arr/history requests of one poll
        /// (see <see cref="RequestedTitleFetches"/>). With the Seerr cache disabled every caller fetches its own.
        /// </summary>
        private Task<HashSet<(string MediaType, int TmdbId)>?> GetAllowedRequestSetAsync(string jellyfinUserId, string jellyseerrUserId, PluginConfiguration config)
        {
            // Shared between requests, so one caller going away does not stop it.
            Task<HashSet<(string MediaType, int TmdbId)>?> Read() =>
                SeerrOwnRequests.ReadAsync(_httpClientFactory, config, jellyseerrUserId, _logger, CancellationToken.None);

            return config.JellyseerrDisableCache ? Read() : RequestedTitleFetches.ShareAsync(jellyfinUserId, jellyseerrUserId, config, Read);
        }

        private ObjectResult SeerrRequestsUnavailable() => StatusCode(502, new
        {
            error = true,
            code = "seerr_requests_failed",
            message = "Could not read your Seerr requests to filter the downloads.",
        });

        private static TimeSpan GetArrPollCacheTtl(PluginConfiguration config)
        {
            return TimeSpan.FromSeconds(Math.Clamp(config.DownloadsPollIntervalSeconds, 5, 300));
        }

        // Null when the row has no TMDB id (Sonarr sends 0 for one it does not know): then it is nobody's request, and nobody can tell its rating.
        private static (string MediaType, int TmdbId)? TitleOf(dynamic row)
        {
            int? tmdbId = row.tmdbId;
            string mediaType = row.source == nameof(ArrType.Sonarr) ? "tv" : "movie";
            return tmdbId > 0 ? (mediaType, tmdbId.Value) : null;
        }

        // The kind of service a row comes from, and which of them.
        private static (string Kind, int Position) ServiceOf(dynamic row) => (row.source, row.instanceId);

        /// <summary>
        /// The rows this caller may see: their own requests where the ownership filter applies, and nothing above
        /// their parental limit. The rows come from a cache all users share, so this never changes the list it is given.
        /// </summary>
        /// <param name="rows">Every instance's rows.</param>
        /// <param name="ownRequests">The caller's requested titles, or null when they are not limited to those.</param>
        /// <param name="callerIsAdmin">Administrators have no parental limit here, as in the calendar.</param>
        /// <param name="errors">What went wrong so far, from the same shared cache.</param>
        /// <param name="config">The configuration: Dev Mode tells everybody why an instance failed.</param>
        /// <returns>The rows, the kinds of service whose names are to be left out of them (<see cref="ArrServiceNames"/>), and the
        /// errors as this caller may read them, with one more when rows are left out only because they could not be checked.</returns>
        private async Task<(IReadOnlyList<object> Rows, HashSet<string> Unnamed, IReadOnlyList<object> Errors)> VisibleRowsAsync(IReadOnlyList<object> rows, HashSet<(string MediaType, int TmdbId)>? ownRequests, bool callerIsAdmin, IReadOnlyList<object> errors, PluginConfiguration config)
        {
            var callerId = UserHelper.GetCurrentUserId(User);
            var readsNames = ArrServiceNames.ToldTo(callerIsAdmin, !callerIsAdmin && callerId is { } id ? _requestUsers.Get(id) : null);
            var unnamed = readsNames ? [] : ArrServiceNames.KindsWithSeveral(config, rows.Select(row => ServiceOf(row)));
            errors = FailureReasons.For(errors, callerIsAdmin, readsNames, config);
            if (ownRequests != null)
                rows = rows.Where(row => TitleOf(row) is { } title && ownRequests.Contains(title)).ToList();
            if (callerIsAdmin)
                return (rows, unnamed, errors);

            var permitted = await Shared.Parental.ParentalTitleBatch.PermittedAsync(
                _parentalFilter,
                rows.Select(row => ((string MediaType, int TmdbId)?)TitleOf(row)),
                callerId?.ToString(),
                _requestUsers.Get,
                HttpContext.RequestAborted);
            if (permitted == null)
                return (rows, unnamed, errors);

            return (rows.Where(row => permitted.Permits(TitleOf(row))).ToList(),
                unnamed,
                permitted.SomeUnchecked ? [.. errors, Shared.Parental.ParentalTitleBatch.UncheckedError] : errors);
        }

        [HttpGet("arr/queue")]
        [Authorize]
        public async Task<IActionResult> GetDownloadQueue()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
                return StatusCode(500, "Plugin configuration not available");

            // As the calendar does. arr/requests stays open while the page is off: the calendar reads it too.
            var callerIsAdmin = IsAdminUser();
            if (!config.DownloadsPageEnabled && !callerIsAdmin)
                return NotFound();

            try
            {
                // Both at once: the rows are everybody's, and what this caller may see of them is decided once both are there.
                var reading = ArrReads.Queue.GetOrLastAsync(string.Empty, _ => GetArrPollCacheTtl(config), ArrReads.QueueShown(OpensPage), () => ReadAllAsync(FetchSonarrQueue, FetchRadarrQueue), HttpContext.RequestAborted);
                var (blocked, allowedRequests, failed) = await GetAllowedRequestsForCurrentUserAsync(config, callerIsAdmin);
                if (failed)
                    return SeerrRequestsUnavailable();
                if (blocked)
                    return Ok(new { items = new List<object>(), errors = new List<object>() });

                var (all, older) = await reading;
                var (visible, unnamed, problems) = await VisibleRowsAsync(all.Rows, allowedRequests, callerIsAdmin, all.Errors, config);
                return Ok(new { items = await RedactDownloadRowsAsync(visible, unnamed), errors = problems, older });
            }
            catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
            {
                return StatusCode(499); // browser went away; the read goes on for the next one who asks
            }
        }

        /// <summary>Asks every Sonarr and Radarr at once, as configured now, for everybody (see <see cref="ArrReads"/>).</summary>
        private async Task<ArrRows<object>> ReadAllAsync(
            Func<ArrInstance, int, Task<(List<object> Items, string? Error)>> fromSonarr,
            Func<ArrInstance, int, Task<(List<object> Items, string? Error)>> fromRadarr)
        {
            var config = JellyfinEnhanced.Instance?.Configuration ?? new PluginConfiguration();
            var (sonarrs, radarrs) = (config.GetEnabledSonarrInstances(), config.GetEnabledRadarrInstances());
            var sonarr = ArrReads.AllAsync("Sonarr", sonarrs, instance => fromSonarr(instance, sonarrs.IndexOf(instance)));
            var radarr = ArrReads.AllAsync("Radarr", radarrs, instance => fromRadarr(instance, radarrs.IndexOf(instance)));
            await Task.WhenAll(sonarr, radarr).ConfigureAwait(false);
            return new ArrRows<object>(
                sonarr.Result.Rows.Concat(radarr.Result.Rows).SelectMany(rows => rows).ToList(),
                [.. _arrInstanceClient.ReportUnusableServices(config), .. sonarr.Result.Errors, .. radarr.Result.Errors]);
        }

        /// <summary>
        /// Applies the caller's Spoiler Guard to Downloads rows, and leaves out the names of services they may not read. The
        /// rows come from caches shared between users, so a changed row is a copy and the cached ones stay whole.
        /// </summary>
        /// <param name="rows">The rows for this response.</param>
        /// <param name="unnamed">The kinds of service that are not named to this caller.</param>
        /// <returns>The rows to send.</returns>
        private async Task<List<object>> RedactDownloadRowsAsync(IEnumerable<object> rows, HashSet<string> unnamed)
        {
            var guards = _spoilerSeerrRedactor.LoadRows(UserHelper.GetCurrentUserId(User)?.ToString(), HttpContext, _requestUsers);
            if (guards == null && unnamed.Count == 0) return [.. rows];
            var copies = rows.Select(row => (Row: row, Copy: JsonSerializer.SerializeToNode(row, row.GetType())!.AsObject())).ToList();
            var titles = guards == null ? null : await FindInLibraryAsync(copies.Select(row => row.Copy));
            return [.. copies.Select((row, index) => RedactDownloadRow(row.Row, row.Copy, guards, titles?[index], unnamed))];
        }

        /// <summary>
        /// What each row is about, with its copies in the library. The page asks again every few seconds: all rows are looked up
        /// together, and the answer is remembered (<see cref="NumberedTitles"/>).
        /// </summary>
        private async Task<List<ArrItem>> FindInLibraryAsync(IEnumerable<JsonObject> rows)
        {
            var titles = rows.Select(row => row.Deserialize<ArrItem>()!).ToList();
            foreach (var title in titles) title.Type = title.Source == nameof(ArrType.Radarr) ? "Movie" : "Series";
            var numbers = titles.SelectMany(ProviderHelper.GetAllProviders).Distinct().ToList();
            var found = await NumberedTitles.Of(_libraryManager).FindAsync(_dbContextFactory, numbers, HttpContext.RequestAborted);
            foreach (var title in titles) ProviderHelper.FindCopies(title, found);
            return titles;
        }

        private static object RedactDownloadRow(object row, JsonObject copy, Shared.SpoilerGuard.SpoilerSeerrRedactor.GuardedRows? guards, ArrItem? title, HashSet<string> unnamed)
        {
            var source = copy["source"]!.ToString();
            var changed = unnamed.Contains(source) && copy.Remove("instanceName");
            if (guards == null || title == null) return changed ? copy : row;
            if (source == nameof(ArrType.Radarr))
            {
                if (guards.ForFilm(title)?.HidePoster == true && copy["posterUrl"] != null)
                {
                    copy["posterUrl"] = null;
                    changed = true;
                }
            }
            else
            {
                // A season pack's row names no episode, so it has no " - title" to find.
                var subtitle = copy["subtitle"]?.ToString();
                var separator = subtitle?.IndexOf(" - ", StringComparison.Ordinal) ?? -1;
                if (separator > 0 && guards.HidesEpisodeTitle(title))
                {
                    copy["subtitle"] = subtitle!.Substring(0, separator);
                    changed = true;
                }
            }

            return changed ? copy : row;
        }

        private static string? PosterFromImages(dynamic images)
        {
            if (images == null) return null;
            foreach (var img in images)
            {
                if ((string?)img.coverType == "poster")
                    return (string?)img.remoteUrl ?? (string?)img.url;
            }
            return null;
        }

        private Task<(List<object> Items, string? Error)> FetchSonarrQueue(ArrInstance instance, int position)
        {
            return _arrInstanceClient.FetchAndMapAsync<List<object>>(
                instance,
                "/api/v3/queue?includeEpisode=true&includeSeries=true&sortKey=timeleft&sortDirection=ascending&pageSize=1000",
                data =>
                {
                    var items = new List<object>();
                    foreach (var record in ArrInstanceClient.ListIn(data, "records"))
                    {
                        int? tmdbId = record.series?.tmdbId;

                        items.Add(new
                        {
                            id = (string?)record.id?.ToString(),
                            source = nameof(ArrType.Sonarr),
                            instanceName = instance.Name,
                            instanceId = position,
                            title = (string?)record.series?.title ?? "Unknown",
                            subtitle = $"S{record.episode?.seasonNumber:D2}E{record.episode?.episodeNumber:D2} - {record.episode?.title}",
                            tvdbId = (int?)record.series?.tvdbId,
                            imdbId = (string?)record.series?.imdbId,
                            episodeTvdbId = (int?)record.episode?.tvdbId,
                            episodeImdbId = (string?)record.episode?.imdbId,
                            seasonNumber = (int?)record.episode?.seasonNumber,
                            episodeNumber = (int?)record.episode?.episodeNumber,
                            status = ResolveQueueStatus((string?)record.status, (string?)record.trackedDownloadState, (string?)record.trackedDownloadStatus),
                            progress = CalculateProgress((double?)record.size, (double?)record.sizeleft),
                            totalSize = (long?)record.size,
                            sizeRemaining = (long?)record.sizeleft,
                            timeRemaining = (string?)record.timeleft,
                            posterUrl = PosterFromImages(record.series?.images),
                            tmdbId = tmdbId
                        });
                    }
                    return items;
                },
                emptyResult: new List<object>(),
                timeout: TimeSpan.FromSeconds(10),
                contextLabel: "Sonarr queue",
                ct: CancellationToken.None);
        }

        private Task<(List<object> Items, string? Error)> FetchRadarrQueue(ArrInstance instance, int position)
        {
            return _arrInstanceClient.FetchAndMapAsync<List<object>>(
                instance,
                "/api/v3/queue?includeMovie=true&pageSize=1000",
                data =>
                {
                    var items = new List<object>();
                    foreach (var record in ArrInstanceClient.ListIn(data, "records"))
                    {
                        int? tmdbId = record.movie?.tmdbId;

                        items.Add(new
                        {
                            id = (string?)record.id?.ToString(),
                            source = nameof(ArrType.Radarr),
                            instanceName = instance.Name,
                            instanceId = position,
                            title = (string?)record.movie?.title ?? "Unknown",
                            subtitle = (string?)record.movie?.year?.ToString(),
                            seasonNumber = (int?)null,
                            episodeNumber = (int?)null,
                            status = ResolveQueueStatus((string?)record.status, (string?)record.trackedDownloadState, (string?)record.trackedDownloadStatus),
                            progress = CalculateProgress((double?)record.size, (double?)record.sizeleft),
                            totalSize = (long?)record.size,
                            sizeRemaining = (long?)record.sizeleft,
                            timeRemaining = (string?)record.timeleft,
                            posterUrl = PosterFromImages(record.movie?.images),
                            tmdbId = tmdbId,
                            imdbId = (string?)record.movie?.imdbId
                        });
                    }
                    return items;
                },
                emptyResult: new List<object>(),
                timeout: TimeSpan.FromSeconds(10),
                contextLabel: "Radarr queue",
                ct: CancellationToken.None);
        }

        private static double CalculateProgress(double? size, double? sizeleft)
        {
            if (size == null || size == 0) return 0;
            if (sizeleft == null) return 100;
            return Math.Round((1 - (sizeleft.Value / size.Value)) * 100, 1);
        }

        /// <summary>
        /// The Sonarr/Radarr queue "status" field (queued/downloading/paused/completed/...)
        /// only describes the transfer, not the import. Once the transfer finishes it sticks
        /// at "completed" even while Sonarr/Radarr is still importing (or stuck waiting for
        /// manual intervention). trackedDownloadState/trackedDownloadStatus carry that finer
        /// signal — this folds them in so the client sees "importing"/"warning"/"failed"
        /// instead of a frozen "completed".
        /// </summary>
        private static string ResolveQueueStatus(string? status, string? trackedDownloadState, string? trackedDownloadStatus)
        {
            // An explicit failure wins: Sonarr/Radarr mark a failed download "error" + failedPending/failed.
            var state = trackedDownloadState?.ToLowerInvariant();
            if (state is "failedpending" or "failed")
                return "failed";

            // "error" (Sonarr v4 / Radarr v5) and an import the arr has blocked both need the admin's attention;
            // left to the raw status they show as "Completed" although nothing was imported.
            if (string.Equals(trackedDownloadStatus, "warning", StringComparison.OrdinalIgnoreCase)
                || string.Equals(trackedDownloadStatus, "error", StringComparison.OrdinalIgnoreCase)
                || state == "importblocked")
                return "warning";

            if (state is "importpending" or "importing")
                return "importing";

            return status ?? "Unknown";
        }

        // History is intentionally a bounded window, not a full archive browser — pagination
        // is over this fixed-size merged/sorted pool, not the arr instances' entire history.
        private const int HistoryWindowSize = 200;

        [HttpGet("arr/history")]
        [Authorize]
        public async Task<IActionResult> GetDownloadHistory([FromQuery] int take = 20, [FromQuery] int skip = 0)
        {
            take = Math.Clamp(take, 1, 50);
            skip = Math.Max(0, skip);

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
                return StatusCode(500, "Plugin configuration not available");

            var callerIsAdmin = IsAdminUser();
            if (!config.DownloadsPageEnabled && !callerIsAdmin)
                return NotFound();

            // The page shows no history without its downloads, and the settings page holds both switches of the history then.
            if (!config.ShowDownloadsInRequests || !config.DownloadsShowHistory)
                return Ok(new { items = new List<object>(), totalPages = 0, visible = false });

            // A trusted user passes this gate only: the rows are still filtered as for any other non-admin.
            if (config.DownloadsHistoryAdminOnly && !callerIsAdmin
                && !config.IsTrustedUser(UserHelper.GetCurrentUserId(User) ?? Guid.Empty))
                return Ok(new { items = new List<object>(), totalPages = 0, visible = false });

            try
            {
                var reading = ArrReads.History.GetOrLastAsync(string.Empty, _ => GetArrPollCacheTtl(config), ArrReads.HistoryShown(OpensPage), ReadHistoryAsync, HttpContext.RequestAborted);
                var (blocked, allowedRequests, failed) = await GetAllowedRequestsForCurrentUserAsync(config, callerIsAdmin);
                if (failed)
                    return SeerrRequestsUnavailable();
                if (blocked)
                    return Ok(new { items = new List<object>(), totalPages = 0, visible = true });

                var (all, older) = await reading;
                var (filtered, unnamed, problems) = await VisibleRowsAsync(all.Rows, allowedRequests, callerIsAdmin, all.Errors, config);
                var totalPages = filtered.Count == 0 ? 0 : (int)Math.Ceiling(filtered.Count / (double)take);
                var page = await RedactDownloadRowsAsync(filtered.Skip(skip).Take(take), unnamed);

                return Ok(new { items = page, totalPages, visible = true, errors = problems, older });
            }
            catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
            {
                return StatusCode(499); // browser went away; the read goes on for the next one who asks
            }
        }

        private async Task<ArrRows<object>> ReadHistoryAsync()
        {
            var all = await ReadAllAsync(FetchSonarrHistory, FetchRadarrHistory).ConfigureAwait(false);
            return all with
            {
                Rows = all.Rows
                    .OrderByDescending(row => (DateTime?)((dynamic)row).date ?? DateTime.MinValue)
                    .Take(HistoryWindowSize)
                    .ToList(),
            };
        }

        private Task<(List<object> Items, string? Error)> FetchSonarrHistory(ArrInstance instance, int position)
        {
            return _arrInstanceClient.FetchAndMapAsync<List<object>>(
                instance,
                $"/api/v3/history?pageSize={HistoryWindowSize}&sortKey=date&sortDirection=descending&includeSeries=true&includeEpisode=true",
                data =>
                {
                    var entries = new List<(string Title, int? Season, int? Episode, int? TvdbId, string? ImdbId, string? EpisodeTitle, int? EpisodeTvdbId, string? EpisodeImdbId, string EventType, DateTime? Date, string? DownloadId, string? Poster, int? TmdbId)>();
                    foreach (var record in ArrInstanceClient.ListIn(data, "records"))
                    {
                        string? eventType = MapHistoryEventType((string?)record.eventType);
                        if (eventType == null) continue;

                        entries.Add((
                            (string?)record.series?.title ?? "Unknown",
                            (int?)record.episode?.seasonNumber,
                            (int?)record.episode?.episodeNumber,
                            (int?)record.series?.tvdbId,
                            (string?)record.series?.imdbId,
                            (string?)record.episode?.title,
                            (int?)record.episode?.tvdbId,
                            (string?)record.episode?.imdbId,
                            eventType,
                            (DateTime?)record.date,
                            (string?)record.downloadId,
                            PosterFromImages(record.series?.images),
                            (int?)record.series?.tmdbId
                        ));
                    }

                    // Sonarr emits one history record per episode, even for a single season-pack
                    // grab — group them back into one card by the shared downloadId so a partial
                    // import (some episodes imported, some failed) reads as one event, not N. A download
                    // of several seasons is one card for each, as a card names one season and its episodes.
                    var items = new List<object>();
                    var groups = entries
                        .Select((e, idx) => new { Entry = e, Key = string.IsNullOrEmpty(e.DownloadId) ? ($"__single_{idx}", (int?)null) : (e.DownloadId!, e.Season) })
                        .GroupBy(x => x.Key, x => x.Entry);

                    foreach (var group in groups)
                    {
                        var groupEntries = group.ToList();
                        var first = groupEntries[0];

                        if (groupEntries.Count == 1)
                        {
                            items.Add(new
                            {
                                source = nameof(ArrType.Sonarr),
                                instanceName = instance.Name,
                                instanceId = position,
                                title = first.Title,
                                subtitle = $"S{first.Season:D2}E{first.Episode:D2} - {first.EpisodeTitle}",
                                tvdbId = first.TvdbId,
                                imdbId = first.ImdbId,
                                episodeTvdbId = first.EpisodeTvdbId,
                                episodeImdbId = first.EpisodeImdbId,
                                seasonNumber = first.Season,
                                episodeNumber = first.Episode,
                                eventType = first.EventType,
                                date = first.Date,
                                posterUrl = first.Poster,
                                tmdbId = first.TmdbId
                            });
                            continue;
                        }

                        var importedCount = groupEntries.Count(e => e.EventType == "imported");
                        var failedCount = groupEntries.Count(e => e.EventType == "failed");
                        var episodeNumbers = groupEntries.Where(e => e.Episode.HasValue).Select(e => e.Episode!.Value).OrderBy(n => n).ToList();
                        var groupDate = groupEntries.Where(e => e.Date.HasValue).Select(e => e.Date!.Value).DefaultIfEmpty(DateTime.MinValue).Max();

                        items.Add(new
                        {
                            source = nameof(ArrType.Sonarr),
                            instanceName = instance.Name,
                            instanceId = position,
                            title = first.Title,
                            subtitle = episodeNumbers.Count > 0
                                ? $"S{first.Season:D2} · E{episodeNumbers[0]:D2}-E{episodeNumbers[^1]:D2}"
                                : $"S{first.Season:D2}",
                            eventType = importedCount > 0 && failedCount > 0 ? "partial" : (failedCount > 0 ? "failed" : "imported"),
                            date = (DateTime?)groupDate,
                            posterUrl = first.Poster,
                            tmdbId = first.TmdbId,
                            episodeCount = groupEntries.Count,
                            importedCount = importedCount,
                            failedCount = failedCount
                        });
                    }
                    return items;
                },
                emptyResult: new List<object>(),
                timeout: TimeSpan.FromSeconds(10),
                contextLabel: "Sonarr history",
                ct: CancellationToken.None);
        }

        private Task<(List<object> Items, string? Error)> FetchRadarrHistory(ArrInstance instance, int position)
        {
            return _arrInstanceClient.FetchAndMapAsync<List<object>>(
                instance,
                $"/api/v3/history?pageSize={HistoryWindowSize}&sortKey=date&sortDirection=descending&includeMovie=true",
                data =>
                {
                    var items = new List<object>();
                    foreach (var record in ArrInstanceClient.ListIn(data, "records"))
                    {
                        string? eventType = MapHistoryEventType((string?)record.eventType);
                        if (eventType == null) continue;

                        items.Add(new
                        {
                            source = nameof(ArrType.Radarr),
                            instanceName = instance.Name,
                            instanceId = position,
                            title = (string?)record.movie?.title ?? "Unknown",
                            subtitle = (string?)record.movie?.year?.ToString(),
                            eventType = eventType,
                            date = (DateTime?)record.date,
                            posterUrl = PosterFromImages(record.movie?.images),
                            tmdbId = (int?)record.movie?.tmdbId,
                            imdbId = (string?)record.movie?.imdbId
                        });
                    }
                    return items;
                },
                emptyResult: new List<object>(),
                timeout: TimeSpan.FromSeconds(10),
                contextLabel: "Radarr history",
                ct: CancellationToken.None);
        }

        /// <summary>
        /// Only the two terminal, user-relevant history events are surfaced — everything else
        /// (grabbed, renamed, deleted, ignored, ...) is noise for a "recently downloaded" list.
        /// </summary>
        private static string? MapHistoryEventType(string? eventType)
        {
            return eventType?.ToLowerInvariant() switch
            {
                "downloadfolderimported" => "imported",
                "downloadfailed" => "failed",
                _ => null,
            };
        }
    }
}
