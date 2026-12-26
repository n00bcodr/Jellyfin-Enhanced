using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Querying;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags
{
    // Backend of the Leaving soon page (upstream da0ea773's LeavingSoonController, here as a partial of the feature's
    // one controller): what is leaving (the facts of whichever removal tool is on) for the items the signed-in user can
    // see, soonest first, and for Reclaimerr the deletion requests (every pending one for an administrator, the
    // caller's own for anyone else), which administrators approve or deny through reclaimerr/requests. Answers 404
    // while the page is off or no removal tool can be read.
    public partial class JeMediaTagsController
    {
        /// <summary>Most items one Leaving soon answer lists.</summary>
        public const int LeavingSoonMaxItems = 500;

        /// <summary>
        /// What is leaving, soonest first (undated last): <c>{provider, admin, canRequest, actions, items[], requests[], mine[],
        /// requestsUnavailable, requestsError, graceDays, source}</c>. Items the user cannot open (their library included) are left
        /// out; each says what leaving frees (<c>size</c>). <c>graceDays</c> is the delay Reclaimerr gives an approval that names no
        /// day (administrators; null when unknown), <c>requestsError</c> why the requests could not be read and <c>source</c> which
        /// Reclaimerr they came from (both administrators only; upstream da3d9ee9). A page that opens asks with <c>last=true</c>: it
        /// gets everything at once, with the requests as they were last read (or none yet), and <c>older</c> when that is not the
        /// current answer: it then asks again without it.
        /// </summary>
        /// <param name="leaving">The Leaving soon facts.</param>
        /// <param name="reclaimerr">The Reclaimerr actions (deletion requests).</param>
        /// <param name="token">The request's cancellation.</param>
        /// <returns>The page's list.</returns>
        [HttpGet("leaving-soon/list")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Produces("application/json")]
        public async Task<IActionResult> GetLeavingSoonList([FromServices] LeavingSoonService leaving, [FromServices] ReclaimerrActions reclaimerr, CancellationToken token)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.LeavingSoonPageEnabled || !LeavingSoonSources.ApiConfigured(config)) return NotFound();
            var user = CallerUser();
            if (user == null) return Forbid();

            // Standalone: the library the item is in must be one the user may open, not only its rating (as the item list route does).
            bool CanOpen(BaseItem item) => LeavingFilms.CanOpen(item, user, leaving.Find);
            leaving.ReadMissingFilms(config);
            var listed = new List<(BaseItem Item, LeavingTitle Title)>();
            foreach (var title in leaving.Listed(config, CanOpen))
            {
                var item = _libraryManager.GetItemById(title.ItemId);
                if (item == null || !CanOpen(item)) continue;
                listed.Add((item, title));
                if (listed.Count >= LeavingSoonMaxItems) break;
            }

            // An episode or season is named as the caller's Spoiler Guard lets Jellyfin's own lists name it. One outside any series has
            // the empty id, which Jellyfin refuses to look up.
            var guards = _spoilerSeerrRedactor.LoadRows(user.Id.ToString(), HttpContext, _requestUsers);
            string? Detail(BaseItem item) => item switch
            {
                Episode e when guards != null => guards.ShownEpisodeTitle(e, _libraryManager.FindItem(e.SeriesId)),
                Season s when guards != null => guards.ShownSeasonName(s, _libraryManager.FindItem(s.SeriesId)),
                Episode or Season => item.Name,
                _ => null,
            };
            var listedIds = listed.Select(l => l.Item.Id).ToHashSet();
            // What leaving frees: the removal tool's own figure (Reclaimerr's, which alone knows which copy goes), else the library's.
            var library = new LeavingSoonLibraryFacts(_libraryManager, _logger, user, listed.Where(l => !l.Title.OneVersion && l.Title.Size == null).Select(l => l.Item),
                listed.Where(l => !l.Title.OneVersion).Select(l => l.Item));
            var usesReclaimerr = LeavingSoonSources.UsesReclaimerr(config);
            var admin = IsAdminUser();
            var actions = admin && (MaintainerrActions.Enabled(config) || ReclaimerrActions.Enabled(config));
            var items = listed.Select(l =>
            {
                var (item, (_, deleteAt, versionOnly, size)) = l;
                // A season or episode listed beside its series (or season) is already in that one's size: the page's total skips it.
                var within = item switch
                {
                    Episode e => listedIds.Contains(e.SeasonId) || listedIds.Contains(e.SeriesId),
                    Season s => listedIds.Contains(s.SeriesId),
                    _ => false,
                };
                return DescribeLeaving(item, Detail(item), deleteAt, versionOnly || library.IsOneCopy(item), versionOnly ? size : size ?? library.SizeOf(item), within,
                    actions && leaving.Get(item.Id, config)?.DeleteAt is { } first && first != deleteAt ? first : null);
            }).ToList();

            IReadOnlyList<LeavingSoonRequestDto> requests = Array.Empty<LeavingSoonRequestDto>();
            IReadOnlyList<LeavingSoonRequestDto> mine = Array.Empty<LeavingSoonRequestDto>();
            var requestsUnavailable = false;
            string? requestsError = null;
            int? graceDays = null;
            var opens = Request.Query["last"] == "true";
            var older = false;
            if (usesReclaimerr && ReclaimerrActions.Enabled(config))
            {
                // Both lists and the grace period are read at once under one short budget: a slow Reclaimerr leaves them short instead
                // of holding the page, and the page is told so it can say the requests could not be read (rather than showing none),
                // and an administrator why (Reclaimerr's own reason, such as a scope the token lacks).
                using var budget = CancellationTokenSource.CreateLinkedTokenSource(token);
                budget.CancelAfter(reclaimerr.ListBudget);
                async Task<IReadOnlyList<LeavingSoonRequestDto>> Load(bool pending)
                {
                    if (opens)
                    {
                        var (last, current) = reclaimerr.LastRequests(config, user.Id, mine: !pending);
                        older |= !current;
                        return last == null ? Array.Empty<LeavingSoonRequestDto>() : DescribeRequests(last, user);
                    }

                    try
                    {
                        var (rows, error) = await reclaimerr.RequestsAsync(config, user.Id, mine: !pending, budget.Token).ConfigureAwait(false);
                        if (rows == null) { requestsUnavailable = true; requestsError ??= error; return Array.Empty<LeavingSoonRequestDto>(); }
                        return DescribeRequests(rows, user);
                    }
                    catch (OperationCanceledException) when (!token.IsCancellationRequested) { requestsUnavailable = true; requestsError ??= "Reclaimerr did not answer in time"; return Array.Empty<LeavingSoonRequestDto>(); }
                }

                // The delay an approval gets when no day is named, so the page can say what "Reclaimerr's grace period" means (only
                // asked for administrators, who are the ones who approve). Read alongside the lists, never ahead of them.
                async Task<int?> Grace()
                {
                    // (Never remembered: it says when an approval deletes.)
                    if (opens) { older = true; return null; }
                    try { return await reclaimerr.GracePeriodDaysAsync(config, budget.Token).ConfigureAwait(false); }
                    catch (OperationCanceledException) when (!token.IsCancellationRequested) { return null; }
                }

                var graceTask = admin ? Grace() : Task.FromResult<int?>(null);
                var pendingTask = admin ? Load(true) : Task.FromResult<IReadOnlyList<LeavingSoonRequestDto>>(Array.Empty<LeavingSoonRequestDto>());
                // A user's own requests go with Request removal: while requests are off there is no list of them to read.
                var mineTask = ReclaimerrActions.RequestsEnabled(config) ? Load(false) : Task.FromResult<IReadOnlyList<LeavingSoonRequestDto>>(Array.Empty<LeavingSoonRequestDto>());
                requests = await pendingTask.ConfigureAwait(false);
                mine = await mineTask.ConfigureAwait(false);
                if (!admin) mine = mine.Select(request => request.ForRequester(FailureReasons.ShownTo(admin, config))).ToList();
                graceDays = await graceTask.ConfigureAwait(false);
            }

            return Ok(new
            {
                provider = usesReclaimerr ? "reclaimerr" : "maintainerr",
                admin,
                canRequest = usesReclaimerr && ReclaimerrActions.RequestsEnabled(config),
                actions,
                items,
                requests,
                mine,
                requestsUnavailable,
                // Why, for administrators (Reclaimerr's own reason, such as a scope the token lacks); others only learn that they could not be read.
                requestsError = admin ? requestsError : null,
                graceDays,
                // Which Reclaimerr the requests came from: a review sends it back, so a card read from one is never approved at another.
                // Administrators only (they are the ones who review): it is a digest of the address, which nobody else needs.
                source = usesReclaimerr && admin ? ReclaimerrApi.SourceId(config) : null,
                older,
            });
        }

        /// <summary>
        /// The leaving titles as a standard Jellyfin item list (<c>{Items, TotalRecordCount}</c>), for other home screen
        /// plugins such as KefinTweaks, whose custom sections read any path that answers like <c>/Items</c> (upstream
        /// 6c922d10): the home row's items (movies and series the user can see, a leaving season or episode as its
        /// series, soonest removal first, at most <see cref="LeavingSoonHomeSection.Limit"/>), cut to
        /// <paramref name="limit"/> when one is given. Needs neither the home row nor the page switch, only a removal
        /// tool with an address; 404 without one. Without <paramref name="userId"/> it is the signed-in user's list; an
        /// administrator or API key can name another user (an API key has no user of its own, so it must; upstream 103fbcb7).
        /// </summary>
        /// <param name="leaving">The Leaving soon facts.</param>
        /// <param name="dtoService">Jellyfin's item DTOs.</param>
        /// <param name="limit">The most items to list (none or not positive: the row's limit).</param>
        /// <param name="userId">Whose list (default: the signed-in user's).</param>
        /// <returns>The item list.</returns>
        [HttpGet("leaving-soon/items")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Produces("application/json")]
        public ActionResult<QueryResult<BaseItemDto>> GetLeavingSoonItems([FromServices] LeavingSoonService leaving, [FromServices] IDtoService dtoService, [FromQuery] int? limit, [FromQuery] Guid? userId = null)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !LeavingSoonSources.ApiConfigured(config)) return NotFound();
            var targetId = UserHelper.GetUserId(User, userId);
            var user = targetId.HasValue && targetId.Value != Guid.Empty ? _userManager.GetUserById(targetId.Value) : null;
            if (user == null) return Forbid();

            bool CanOpen(BaseItem item) => LeavingFilms.CanOpen(item, user, leaving.Find);
            var items = LeavingSoonSectionResults.Pick(leaving.Listed(config, CanOpen), id => _libraryManager.GetItemById(id), CanOpen);
            if (limit is > 0) items = items.Take(limit.Value).ToList();
            // Wholphin cannot decode the track lists of some 4K files (VideoRangeType DOVIWithHDR10Plus), so it gets the list without them (upstream 8328c6d4).
            var options = new DtoOptions();
            if (string.Equals(UserHelper.GetClaimValue(User, "Jellyfin-Client"), "Wholphin", StringComparison.OrdinalIgnoreCase))
                options.Fields = options.Fields.Where(f => f != ItemFields.MediaSources && f != ItemFields.MediaStreams).ToArray();
            return new QueryResult<BaseItemDto>(dtoService.GetBaseItemDtos(items, options, user));
        }

        /// <summary>
        /// Requests with the Jellyfin title and person they are about, both by the ids Reclaimerr gives (upstream da3d9ee9): the first
        /// item it names that the viewer can open (its library included; none: the card neither links nor shows the item's own poster),
        /// and the Jellyfin user the requester's Reclaimerr account is linked to (none: the card shows the Reclaimerr name).
        /// </summary>
        private IReadOnlyList<LeavingSoonRequestDto> DescribeRequests(IReadOnlyList<ReclaimerrRequestRow> rows, JUser viewer)
        {
            var list = new List<LeavingSoonRequestDto>(rows.Count);
            foreach (var r in rows)
            {
                var itemId = (r.ItemIds ?? Array.Empty<Guid>()).Select(id => _libraryManager.GetItemById(id)).FirstOrDefault(i => i != null && LeavingFilms.CanOpen(i, viewer, id => _libraryManager.GetItemById(id)))?.Id.ToString("N");
                var person = (r.RequesterIds ?? Array.Empty<Guid>()).Select(id => _userManager.GetUserById(id)).FirstOrDefault(u => u != null);
                list.Add(new LeavingSoonRequestDto(r.Id, r.Title, r.Year, r.MediaType, r.Status, r.CreatedAt, r.RequestedBy, string.IsNullOrWhiteSpace(r.Reason) ? null : r.Reason.Trim(), person?.Username, person?.Id.ToString("N"), itemId, r.PosterPath,
                    r.Scope, r.SeasonNumber, r.EpisodeNumber, r.VersionResolution, r.VersionSize, r.AdminNotes, r.ExecutionError, r.Deferred, r.ScheduledAt, r.ScheduleState));
            }

            return list;
        }

        /// <summary>The page's view of one item. <paramref name="movesFrom"/>: the day Change date moves, where that is another one (a film of which two files leave).</summary>
        private static object DescribeLeaving(BaseItem item, string? detail, long? deleteAt, bool versionOnly, long? size, bool within, long? movesFrom) => new
        {
            id = item.Id.ToString("N"),
            name = item is Episode episode ? (episode.SeriesName ?? item.Name) : item is Season season ? (season.SeriesName ?? item.Name) : item.Name,
            detail,
            type = item.GetBaseItemKind().ToString(),
            year = item.ProductionYear,
            deleteAt,
            versionOnly,
            size,
            within,
            movesFrom,
        };
    }
}
