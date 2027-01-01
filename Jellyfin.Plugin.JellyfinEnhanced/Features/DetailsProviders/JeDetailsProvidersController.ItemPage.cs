using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PublicApi;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Model.Entities;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders
{
    public partial class JeDetailsProvidersController
    {
        /// <summary>
        /// What JE knows about an item for its page, in one answer, so that the page asks once instead of once per part.
        /// <c>answers</c> holds, under the address the client would ask, the body that route gives this caller. Only what
        /// is known here and now is in it: no outside service is waited for or asked. <c>missing</c> holds the addresses of
        /// what the page will ask for and is not known here, so that it can ask as it opens and not once it is drawn.
        /// <c>seriesTmdb</c> is the TMDB id of a season's or an episode's series, by which its parts go.
        /// </summary>
        /// <param name="itemId">The item; one the caller may not see reads as a missing one.</param>
        /// <param name="stats">Whether the caller shows its size or watch progress.</param>
        /// <param name="audio">Whether the caller shows its audio languages.</param>
        /// <param name="cancellationToken">The request's.</param>
        [HttpGet("item-page/{itemId}")]
        [Authorize]
        [Produces("application/json")]
        public async Task<IActionResult> GetItemPage(Guid itemId, [FromQuery] bool stats, [FromQuery] bool audio, CancellationToken cancellationToken)
        {
            var callerId = UserHelper.GetCurrentUserId(User);
            var user = callerId.HasValue ? _requestUsers.Get(callerId.Value) : null;
            if (user == null) return Forbid();
            var item = _libraryManager.FindItem(itemId, user);
            if (item == null) return NotFound();

            var answers = new Dictionary<string, object>(StringComparer.Ordinal);
            var missing = new List<string>();
            void Add(string address, IActionResult answer)
            {
                if (answer is OkObjectResult { Value: { } body }) answers[address] = body;
            }

            async Task AddOutside(string service, bool shown, Func<string, string, bool> needsFetch, Func<string, string, CancellationToken, Task<IActionResult>> route, string mediaType, string tmdbId)
            {
                var address = $"/{service}/{mediaType}/{tmdbId}";
                if (!shown) return;
                if (needsFetch(mediaType, tmdbId)) missing.Add(address);
                else Add(address, await route(mediaType, tmdbId, cancellationToken).ConfigureAwait(false));
            }

            if (stats)
            {
                // Under the version the page has selected: a title with a single file has its own id there.
                var version = item is Video ? item.Id.ToString("N") : null;
                Add($"/item-stats/{user.Id:N}/{item.Id:N}{(version == null ? string.Empty : "?mediaSourceId=" + version)}", GetItemStatsByItemId(user.Id, item.Id, version));
            }

            var languages = audio ? MediaTagsApi.TagCache.AudioLanguages(item, user, shown => !IsTagGuarded(user, shown)) : null;
            var (mediaType, tmdbId, season, episode) = TmdbTitleOf(item, user);
            if (mediaType != null && TmdbId.IsUsable(tmdbId))
            {
                var config = JellyfinEnhanced.Instance!.Configuration;
                // Not a person: Jellyfin opens the page of every one of them to everybody.
                if (item is not Person) _openTitle = (mediaType, tmdbId);
                // A person has awards only. A season and an episode show what is recorded about their series.
                if (item is not Person) Add($"/reviews/{mediaType}/{tmdbId}{season}{episode}", await GetItemReviews(mediaType, tmdbId + season + episode).ConfigureAwait(false));
                // In the order the page is to ask in: TMDB answers fastest, for several parts, and Wikidata slowest.
                if (item is not Person) AddTmdbAnswers(answers, missing, user, item, $"{mediaType}/{tmdbId}", config);
                await AddOutside("mdblist-ratings", item is not Person && config.MdblistRatingsEnabled && config.MdblistRatingsShowOnItemDetails, _mdblistService.NeedsFetch, GetMdblistRatings, mediaType, tmdbId).ConfigureAwait(false);
                await AddOutside("ddd", item is not Person && config.DoesTheDogDieEnabled && !string.IsNullOrWhiteSpace(config.DoesTheDogDieApiKey), _doesTheDogDieService.NeedsFetch, GetDoesTheDogDie, mediaType, tmdbId).ConfigureAwait(false);
                // Whether a limit keeps a person's awards from the caller can mean asking TMDB: their own address does that.
                var personIsChecked = item is Person && _parentalFilter.TryGetRestrictedPolicy(user.Id.ToString(), out _, _requestUsers.Get);
                await AddOutside("awards", config.ShowAwards, (type, id) => personIsChecked || _wikidataAwardsService.NeedsFetch(type, id), GetAwards, mediaType, tmdbId).ConfigureAwait(false);
            }

            // Last: the parts' own actions above set how long a browser may keep their answers.
            Response.Headers.CacheControl = "no-store";
            return Ok(new { answers, missing, languages, seriesTmdb = item is Season or Episode ? tmdbId : null });
        }

        /// <summary>The TMDB title an item's page is about, and its place in it as the review keys write it (":s1", ":e2").</summary>
        private (string? MediaType, string TmdbId, string Season, string Episode) TmdbTitleOf(BaseItem item, JUser user)
        {
            string Id(BaseItem? title) => title?.GetProviderId(MediaBrowser.Model.Entities.MetadataProvider.Tmdb) ?? string.Empty;
            BaseItem? SeriesOf(Guid id) => _libraryManager.FindItem(id, user);
            return item switch
            {
                Movie => ("movie", Id(item), string.Empty, string.Empty),
                Person => ("person", Id(item), string.Empty, string.Empty),
                Series => ("tv", Id(item), string.Empty, string.Empty),
                Season { IndexNumber: { } number } season => ("tv", Id(SeriesOf(season.SeriesId)), $":s{number}", string.Empty),
                Episode { ParentIndexNumber: { } number, IndexNumber: { } index } episode => ("tv", Id(SeriesOf(episode.SeriesId)), $":s{number}", $":e{index}"),
                _ => (null, string.Empty, string.Empty, string.Empty),
            };
        }

        /// <summary>
        /// The title's TMDB answers that are on record, redacted for this caller as the TMDB route does. For a user with
        /// parental limits all are missing: that route checks each title for them, which can mean asking TMDB.
        /// </summary>
        private void AddTmdbAnswers(Dictionary<string, object> answers, List<string> missing, JUser user, BaseItem item, string title, Configuration.PluginConfiguration config)
        {
            if (string.IsNullOrWhiteSpace(config.TMDB_API_KEY))
            {
                // Without a TMDB key the streaming services come from Seerr.
                if (config.ElsewhereEnabled && config.JellyseerrEnabled) missing.Add("/jellyseerr/" + title);
                return;
            }

            var callerId = user.Id.ToString();
            var limited = _parentalFilter.TryGetRestrictedPolicy(callerId, out _, _requestUsers.Get);
            var paths = new List<string>();
            if (config.ElsewhereEnabled) paths.Add(title + "/watch/providers");
            if (config.ElsewhereEnabled && config.ElsewhereSeasonProviders && item is Season { IndexNumber: { } number }) paths.AddRange([title, $"{title}/season/{number}/watch/providers"]);
            if (config.ShowReviews && item is Movie or Series) paths.Add(title + "/reviews?language=en-US&page=1");
            // An episode with a date of its own shows that one.
            if (config.ShowReleaseDates && item is not Episode { PremiereDate: not null })
            {
                paths.Add(item switch
                {
                    Season season => $"{title}/season/{season.IndexNumber}",
                    Episode episode => $"{title}/season/{episode.ParentIndexNumber}/episode/{episode.IndexNumber}",
                    Movie => title + "/release_dates",
                    _ => title,
                });
            }

            foreach (var path in paths)
            {
                var address = "/tmdb/" + path;
                var query = path.IndexOf('?', StringComparison.Ordinal);
                var (apiPath, parameters) = query < 0 ? (path, string.Empty) : (path[..query], path[query..]);
                if (limited || !_tmdbResponseCache.TryGetFresh(apiPath, parameters, config.TMDB_API_KEY, out var known) || !known.IsSuccess)
                {
                    missing.Add(address);
                    continue;
                }

                try
                {
                    var body = _spoilerSeerrRedactor.TryRedactTmdb(known.Content, apiPath, callerId, HttpContext, out var redacted, _requestUsers) ? redacted : known.Content;
                    answers[address] = JsonSerializer.Deserialize<JsonElement>(body);
                }
                catch (Exception ex) when (ex is JsonException or InvalidDataException)
                {
                    // Not checked, so not sent: the TMDB route answers it, or says why not.
                    _logger.Warning($"[TMDB] Left TMDB's '{apiPath}' out of an item page: {ex.Message}");
                }
            }
        }

        /// <summary>Whether Spoiler Guard keeps parts of this item's media facts from this user, so that tag-data has to answer.</summary>
        private bool IsTagGuarded(JUser user, BaseItem item)
        {
            var policy = SpoilerTagDataStripper.CreatePolicy(JellyfinEnhanced.Instance?.Configuration, _spoilerUserResolver.LoadUserState(HttpContext, user.Id));
            return policy != null && _spoilerTagDataStripper.GetTagDataStub(policy, user, item) != SpoilerTagDataStub.None;
        }
    }
}
