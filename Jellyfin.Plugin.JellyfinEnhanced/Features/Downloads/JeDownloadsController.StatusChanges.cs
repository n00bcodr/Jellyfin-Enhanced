using System;
using System.Globalization;
using System.IO;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Newtonsoft.Json.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads
{
    // Own request status updates on the Requests tab (upstream 0542b5051, #1182).
    public partial class JeDownloadsController
    {
        /// <summary>
        /// How many of the caller's own requests were approved, declined or became available since they last
        /// opened the Requests page, for the badge on the Requests tab (#1182). The first call only records
        /// where things stand, so nobody starts with their whole history counted.
        /// <c>tracked</c> is false when the badge is off and null when no Seerr user was found; a Seerr that
        /// cannot be reached answers <c>count: null</c>, which the badge treats as "unknown".
        /// </summary>
        [HttpGet("arr/requests/status-changes")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Authorize]
        public Task<IActionResult> GetRequestStatusChanges() => RequestStatusChangesAsync(markSeen: false);

        /// <summary>
        /// Records the caller's own requests as seen, which clears the badge. Sent while the Requests page is open.
        /// </summary>
        [HttpPost("arr/requests/status-changes/seen")]
        [Authorize]
        public Task<IActionResult> MarkRequestStatusChangesSeen() => RequestStatusChangesAsync(markSeen: true);

        private async Task<IActionResult> RequestStatusChangesAsync(bool markSeen)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
                return StatusCode(500, "Plugin configuration not available");

            if (!config.DownloadsPageEnabled || !config.DownloadsStatusBadgeEnabled || !SeerrIsSetUp(config))
                return StatusChanges(false, 0);

            var jellyfinUserId = UserHelper.GetCurrentUserId(User)?.ToString();
            if (string.IsNullOrEmpty(jellyfinUserId))
                return BadRequest(new { message = "Jellyfin User ID was not provided in claims." });

            // A badge that is only looked at never makes an account in Seerr.
            var (jellyseerrUser, lookupFailed) = await _seerrUserLookup.FindJellyseerrUser(jellyfinUserId, config, allowAutoImport: false);
            if (jellyseerrUser == null)
                return StatusChanges(null, lookupFailed ? null : 0);

            var unknown = StatusChanges(true, null);
            var aborted = HttpContext.RequestAborted;

            try
            {
                // Taken before the list is, so that a request in it is never taken for one of a later database.
                var database = config.JellyseerrDisableCache
                    ? await SeerrDatabases.MarkAsync(_httpClientFactory, config.JellyseerrUrls, config.JellyseerrApiKey, forWrite: false)
                    : SeerrDatabases.MarkOf(config.JellyseerrUrls, config.JellyseerrApiKey);
                var (json, sourceUrl) = await FetchOwnRequestsAsync(config, jellyseerrUser.Id, aborted);
                if (json == null) return unknown;

                // Never trust Seerr or a proxy to have enforced requestedBy: drop other people's rows before anything reads them.
                (json, var dropped) = SeerrOwnRequests.KeepOwn(json, jellyseerrUser.Id.ToString(CultureInfo.InvariantCulture));
                if (dropped > 0)
                    _logger.Warning($"[Requests] Seerr at {sourceUrl} did not limit own request updates to one user; {dropped} requests of other users were left out.");

                // The Requests page drops what a rating limit hides, so the count must not include it.
                // Spoiler Guard on the Requests page only hides posters and release/air dates — never rows or statuses.
                var parental = await _parentalFilter.ApplyAsync(json, "/api/v1/request", jellyfinUserId, aborted, _requestUsers.Get);
                if (parental.Block) return unknown;

                var (hiddenOk, hiddenFilter) = LoadHiddenFilter(jellyfinUserId, config);
                if (!hiddenOk) return unknown;

                var listedJson = parental.Body!;
                if (hiddenFilter?.HasHiddenIds == true)
                {
                    var caller = Guid.TryParse(jellyfinUserId, out var callerId) ? _requestUsers.Get(callerId) : null;
                    listedJson = SeerrLibraryItems.MarkHidden(listedJson, _libraryManager, caller, _logger);
                }

                // The snapshot holds every own request, also those a rating limit or Hidden Content hides: left out,
                // they would count as new once lifted or unhidden later. Only the server reads requests-seen.json.
                var entries = RequestStatusChanges.Read(JObject.Parse(json)["results"] as JArray);
                var parsedListed = RequestStatusChanges.Read(JObject.Parse(listedJson)["results"] as JArray);
                var listed = hiddenFilter != null ? hiddenFilter.KeepVisible(parsedListed) : parsedListed;
                var seerrSource = SeerrCaches.SourceOf(config.JellyseerrUrls, config.JellyseerrApiKey);
                var count = 0;
                lock (_userConfigurationManager.GetUserFileLock(jellyfinUserId, RequestStatusChanges.FileName))
                {
                    var (seen, recovered) = ReadRequestsSeen(jellyfinUserId);
                    var changed = RequestStatusChanges.GoOnIn(ref seen, jellyseerrUser.Id, database) || recovered;
                    var rebaseline = recovered
                        || seen.SeerrUserId != jellyseerrUser.Id
                        || (seen.Seerr != null && !string.Equals(seen.Seerr, seerrSource, StringComparison.Ordinal));
                    if (markSeen || rebaseline)
                        changed |= RequestStatusChanges.MarkSeen(seen, jellyseerrUser.Id, seerrSource, database, entries) != 0;
                    else
                        count = RequestStatusChanges.Count(listed, seen);

                    if (changed)
                        _userConfigurationManager.SaveUserConfiguration(jellyfinUserId, RequestStatusChanges.FileName, seen);
                }

                return StatusChanges(true, count);
            }
            catch (OperationCanceledException) when (aborted.IsCancellationRequested)
            {
                return StatusCode(499); // browser went away
            }
            catch (Exception ex)
            {
                _logger.Warning($"[Requests] Could not work out the request status changes for {_userDisplayResolver.ResolveUserDisplay(jellyfinUserId)}: {ex.Message}");
                return unknown;
            }
        }

        private OkObjectResult StatusChanges(bool? tracked, int? count) => Ok(new { tracked, count });

        /// <summary>
        /// Reads requests-seen.json; a missing, empty or damaged file is harmless and treated as fresh so the next
        /// snapshot replaces it cleanly. Real I/O or permission errors still propagate as unknown.
        /// </summary>
        private (RequestsSeen Seen, bool Recovered) ReadRequestsSeen(string jellyfinUserId)
        {
            try
            {
                return (_userConfigurationManager.ReadUserConfiguration<RequestsSeen>(jellyfinUserId, RequestStatusChanges.FileName), false);
            }
            catch (Exception ex) when (ex is InvalidDataException
                or Newtonsoft.Json.JsonException
                or System.Text.Json.JsonException
                or DecoderFallbackException)
            {
                _logger.Warning($"[Requests] requests-seen.json for {_userDisplayResolver.ResolveUserDisplay(jellyfinUserId)} was empty or damaged ({ex.Message}); starting from the current requests.");
                return (new RequestsSeen(), true);
            }
        }

        /// <summary>Loads the caller's Hidden Content filter for Requests; fails closed when Hidden Content is on and unreadable.</summary>
        private (bool Ok, RequestStatusChanges.HiddenFilter? Filter) LoadHiddenFilter(string jellyfinUserId, PluginConfiguration config)
        {
            if (!config.HiddenContentEnabled)
                return (true, null);

            try
            {
                var doc = _userConfigurationManager.ReadUserConfiguration<UserHiddenContent>(jellyfinUserId, "hidden-content.json");
                return (true, RequestStatusChanges.HiddenFilter.Build(doc, config));
            }
            catch (Exception ex)
            {
                _logger.Warning($"[Requests] Could not read hidden-content.json while counting request updates for {_userDisplayResolver.ResolveUserDisplay(jellyfinUserId)}: {ex.Message}");
                return (false, null);
            }
        }

        /// <summary>The Seerr user's own requests, most recently changed first; null when no configured address answers with a results array.</summary>
        private async Task<(string? Json, string? Address)> FetchOwnRequestsAsync(PluginConfiguration config, int seerrUserId, CancellationToken aborted)
        {
            var client = SeerrHttpHelper.CreateClient(_httpClientFactory);
            client.Timeout = TimeSpan.FromSeconds(10);
            foreach (var address in SeerrAddresses.Parse(config.JellyseerrUrls, SeerrAddressSeparators.LinesAndCommas))
            {
                var uri = $"{address}/api/v1/request?take={RequestStatusChanges.WindowSize}&skip=0&sort=modified&requestedBy={seerrUserId}";
                try
                {
                    using var request = SeerrHttpHelper.BuildRequest(HttpMethod.Get, uri, config.JellyseerrApiKey);
                    using var response = await client.SendAsync(request, aborted).ConfigureAwait(false);
                    var (json, error) = await SeerrHttpHelper.ReadResponseAsync(response, uri, aborted).ConfigureAwait(false);
                    if (error != null || json == null)
                    {
                        _logger.Warning($"[Requests] Seerr own requests fetch failed at {address}: status={error?.HttpStatus} - {error?.Message}");
                        continue;
                    }

                    // An answer without a results array is unusable (would look like 0 requests and wipe requests-seen.json).
                    if (JToken.Parse(json) is JObject root && root["results"] is JArray)
                        return (json, address);

                    _logger.Warning($"[Requests] Seerr own requests fetch at {address} gave no results array.");
                }
                catch (OperationCanceledException) when (aborted.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[Requests] Seerr own requests fetch threw at {address}: {ex.Message}");
                }
            }

            return (null, null);
        }
    }
}
