using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads
{
    // The number on the Requests tab (upstream 18d6f959).
    public partial class JeDownloadsController
    {
        /// <summary>
        /// How many requests wait for approval, for the people who can approve them. Everyone else gets
        /// <c>canApprove: false</c>, and Seerr is asked nothing for them beyond who they are; <c>canApprove: null</c>
        /// says that the caller's Seerr account was not found. A count nobody could read is <c>null</c>, never 0.
        /// </summary>
        [HttpGet("arr/requests/pending-count")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Authorize]
        public async Task<IActionResult> GetPendingRequestCount()
        {
            var generation = SeerrPendingRequestCount.Generation;
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
                return StatusCode(500, "Plugin configuration not available");

            if (!config.DownloadsPageEnabled || !config.DownloadsTabBadgeEnabled || !SeerrIsSetUp(config))
                return PendingCount(false, 0);

            var jellyfinUserId = UserHelper.GetCurrentUserId(User)?.ToString();
            if (string.IsNullOrEmpty(jellyfinUserId))
                return BadRequest(new { message = "Jellyfin User ID was not provided in claims." });

            // A badge that is only looked at never makes an account in Seerr.
            var (account, lookupFailed) = await _seerrUserLookup.FindJellyseerrUser(jellyfinUserId, config, allowAutoImport: false, use: SeerrAccountUse.Shown);
            if (account == null)
                return PendingCount(null, lookupFailed ? null : 0);

            if (!MaySeePendingCount(config, IsAdminUser(), account, jellyfinUserId))
                return PendingCount(false, 0);

            try
            {
                return PendingCount(true, await SeerrPendingRequestCount.ReadAsync(_httpClientFactory, config, generation, _logger, HttpContext.RequestAborted));
            }
            catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
            {
                return StatusCode(499); // browser went away
            }
        }

        private OkObjectResult PendingCount(bool? canApprove, int? count) => Ok(new { canApprove, count });

        /// <summary>
        /// Approvers, but of those who are not Jellyfin administrators only the ones whose Requests page lists every
        /// request: the number is Seerr's total, and would tell the others how many requests are kept from them.
        /// </summary>
        private bool MaySeePendingCount(PluginConfiguration config, bool isAdmin, JellyseerrUser account, string jellyfinUserId)
            => CanApproveRequests(isAdmin, account)
                && (isAdmin || (SeesEveryRequest(config, isAdmin, account)
                    && !_parentalFilter.TryGetRestrictedPolicy(jellyfinUserId, out _, _requestUsers.Get)));
    }
}
