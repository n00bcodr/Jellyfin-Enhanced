using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Querying;
using MediaBrowser.Model.Search;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    // Strips spoiler-y metadata fields (Overview, Tags, Chapter names,
    // Taglines, ratings, premiere date, episode title, cast) from
    // BaseItemDto responses for UNWATCHED episodes whose parent series
    // is in the requesting user's Spoiler Guard list. Series-level DTOs
    // use a separate overview policy so admins and users can keep the
    // show's general description without exposing episode plots.
    //
    // Runs as an MVC action filter scoped to the standard item-listing
    // endpoints (Items, NextUp, Episodes, Suggestions, etc.) so every
    // client benefits — not just web. Companion to SpoilerBlurImageFilter
    // which handles the image bytes; this filter handles the metadata.
    //
    // Performance: three string compares + one dict lookup before any
    // expensive work. Per-item strip is O(1) (a handful of property
    // assignments). It goes by the UserData.Played flag Jellyfin puts in the
    // DTO, and asks the library only where a response leaves that out
    // (WatchedState.cs), where a film has other versions or where a season's
    // name is shown.
    public sealed partial class SpoilerFieldStripFilter : IAsyncActionFilter
    {
        // Action-name table built from live observation on Jellyfin:
        // - /Items                        → Items.GetItems
        // - /Items?<filter>               → Items.GetItems (same)
        // - /Items/Resume                 → Items.GetResumeItems / GetResumeItemsLegacy
        // - /Items/{id}                   → UserLibrary.GetItem
        // - /Users/{uid}/Items/{id}       → UserLibrary.GetItemLegacy
        // - /Items/Latest                 → UserLibrary.GetLatestMedia / Legacy
        // - /Shows/{seriesId}/Episodes    → TvShows.GetEpisodes
        // - /Shows/{seriesId}/Seasons     → TvShows.GetSeasons
        // - /Shows/NextUp                 → TvShows.GetNextUp
        // - /Shows/Upcoming               → TvShows.GetUpcomingEpisodes
        // - /Items|Shows|Movies/{id}/Similar → Library.GetSimilarItems (one action, several routes)
        // - /Items/{id}/Ancestors         → Library.GetAncestors
        // - /Items/{id}/Download          → Library.GetDownload (a file: only its name is changed)
        // - /LiveTv/Recordings[/{id}]     → LiveTv.GetRecordings / GetRecording (a recorded episode is an episode)
        // - /Items?<search>               → Items.GetItems with searchTerm
        // - /Search/Hints                 → Search.GetSearchHints
        // - /Users/{uid}/Suggestions      → Suggestions.GetSuggestions / Legacy
        // - /Trailers                     → Trailers.GetTrailers (Jellyfin 12.4 fails to answer it itself)
        // - /HomeScreen/Section/{type}    → HomeScreen.GetSectionContent (Home Screen Sections plugin)
        private static readonly Dictionary<(string, string), bool> _routes
            = new()
            {
                { ("Items",       "GetItems"),               true },
                { ("Items",       "GetItemsByUserIdLegacy"), true },
                { ("Items",       "GetResumeItems"),         true },
                { ("Items",       "GetResumeItemsLegacy"),   true },
                { ("UserLibrary", "GetItem"),                true },
                { ("UserLibrary", "GetItemLegacy"),          true },
                { ("UserLibrary", "GetLatestMedia"),         true },
                { ("UserLibrary", "GetLatestMediaLegacy"),   true },
                // More UserLibrary endpoints that emit episode DTOs.
                { ("UserLibrary", "GetIntros"),              true },
                { ("UserLibrary", "GetIntrosLegacy"),        true },
                { ("UserLibrary", "GetLocalTrailers"),       true },
                { ("UserLibrary", "GetLocalTrailersLegacy"), true },
                { ("UserLibrary", "GetSpecialFeatures"),     true },
                { ("UserLibrary", "GetSpecialFeaturesLegacy"),true },
                { ("TvShows",     "GetEpisodes"),            true },
                { ("TvShows",     "GetSeasons"),             true },
                { ("TvShows",     "GetNextUp"),              true },
                { ("TvShows",     "GetUpcomingEpisodes"),    true },
                { ("Suggestions", "GetSuggestions"),         true },
                { ("Suggestions", "GetSuggestionsLegacy"),   true },
                { ("Search",      "GetSearchHints"),         true },
                { ("Trailers",    "GetTrailers"),            true },
                // "More Like This" rail emits BaseItemDto[] including
                // episode-shaped items — strip those too.
                { ("Library",     "GetSimilarItems"),        true },
                { ("Library",     "GetAncestors"),           true },
                { ("Library",     "GetDownload"),            true },
                { ("LiveTv",      "GetRecordings"),          true },
                { ("LiveTv",      "GetRecording"),           true },
                // /Items/{id}/Images returns IEnumerable<ImageInfo> whose
                // Path is the raw server filesystem path (commonly
                // contains the episode title in user-organized libraries).
                { ("Image",       "GetItemImageInfos"),      true },
                // /Items/{id}/PlaybackInfo returns
                // PlaybackInfoResponse{MediaSources: MediaSourceInfo[]}.
                // MediaSourceInfo carries the same title-bearing fields as
                // BaseItemDto.MediaSources (Path, Name, MediaStreams,
                // MediaAttachments) — emitted as a peer DTO not covered
                // by the BaseItemDto-shape strip. Both GET and POST
                // variants register here.
                { ("MediaInfo",   "GetPlaybackInfo"),        true },
                { ("MediaInfo",   "GetPostedPlaybackInfo"),  true },
                // Surfaces commonly hit by native clients (Streamyfin /
                // Findroid / Swiftfin / Jellyfin Android TV) that
                // previously bypassed the strip.
                //
                // Movies.GetMovieRecommendations powers the "Recommended for
                // You" rail on home screens — wraps BaseItemDto[] inside
                // a RecommendationDto, requires a custom switch arm.
                { ("Movies",      "GetMovieRecommendations"), true },
                // Playlists.GetPlaylistItems returns QueryResult<BaseItemDto>
                // — user-created playlists can include spoiler-list
                // episodes/movies (e.g. "Watch later"), so the items need
                // the same strip as a regular library list.
                { ("Playlists",   "GetPlaylistItems"),       true },
                // Home Screen Sections builds the web home rows from its
                // own endpoint instead of the native ones above, so its
                // combined Continue Watching / Next Up row showed unwatched
                // episode titles. The response is a plain
                // QueryResult<BaseItemDto>, which the existing arm strips.
                // Matching on controller/action name alone means no
                // dependency on that plugin: without it, this never matches.
                { ("HomeScreen",  "GetSectionContent"),      true },
                // GET /Videos/{id}/AdditionalParts: the other files of a
                // multi-part video, named after their files.
                { ("Videos",      "GetAdditionalPart"),      true },
                // GET /Sessions: what each session is playing or viewing, as
                // full item DTOs (remote control, the dashboard's devices).
                { ("Session",     "GetSessions"),            true },
                // GET /System/ActivityLog/Entries: who plays what, in a
                // sentence (ActivityLog.cs).
                { ("ActivityLog", "GetLogEntries"),          true },
            };

        // Per-category reveal mask for the advanced Spoiler Guard mode. Each
        // flag EXEMPTS one field from a strip the base toggles would apply;
        // default (all false) is the uniform full strip. A reveal can only
        // relax an active strip — it never strips anything itself.
        internal readonly record struct CategoryReveal(bool Title, bool Overview, bool Ratings, bool Image = false)
        {
            internal static readonly CategoryReveal None = default;
        }

        private readonly SpoilerUserResolver _resolver;
        private readonly ILibraryManager _libraryManager;
        private readonly IUserManager _userManager;
        private readonly IUserDataManager _userDataManager;
        private readonly SpoilerNextUnwatchedService _nextUnwatched;
        private readonly UserIdentityCache _identities;

        public SpoilerFieldStripFilter(
            SpoilerUserResolver resolver,
            ILibraryManager libraryManager,
            IUserManager userManager,
            IUserDataManager userDataManager,
            SpoilerNextUnwatchedService nextUnwatched,
            UserIdentityCache identities,
            MediaBrowser.Controller.Dto.IDtoService? dtoService = null)
        {
            _resolver = resolver;
            _libraryManager = libraryManager;
            _userManager = userManager;
            _userDataManager = userDataManager;
            _nextUnwatched = nextUnwatched;
            _identities = identities;
            _dtoService = dtoService;
        }

        public Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
        {
            // A metadata save is checked before it runs, so the stripped values the
            // editor was shown are not written over the stored ones (ItemUpdate.cs).
            if (IsItemUpdateRoute(context)) return CheckItemUpdate(context, next);
            // Sync fast-path bail order — three short-circuit checks before
            // we touch anything expensive. Returns the original Task<>
            // unchanged so non-matching routes pay zero overhead.
            if (!IsTargetRoute(context)) return next();

            var cfg = JellyfinEnhanced.Instance?.Configuration;
            if (cfg?.SpoilerBlurEnabled != true) return next();
            // Do NOT short-circuit on AnyStripToggleOn. The pipeline's
            // cache-bust pass (MutateImageTagsForCacheBust) must run on
            // EVERY DTO whenever Spoiler Guard is enabled, so native-client
            // image caches re-fetch when the user flips watched-state or
            // toggles Spoiler Guard itself. ApplyStripping is internally
            // per-toggle gated, so when no strip toggle is on it's a no-op
            // past the cache-bust mutation.

            return RunFieldStripAsync(context, next, cfg);
        }

        private static bool IsTargetRoute(ActionExecutingContext context)
        {
            var rv = context.ActionDescriptor.RouteValues;
            if (rv == null) return false;
            if (!rv.TryGetValue("controller", out var controller) || controller == null) return false;
            if (!rv.TryGetValue("action", out var action) || action == null) return false;
            return _routes.ContainsKey((controller, action));
        }

        private async Task RunFieldStripAsync(
            ActionExecutingContext context,
            ActionExecutionDelegate next,
            PluginConfiguration cfg)
        {
            var userId = _resolver.ResolveUserId(context.HttpContext) ?? Guid.Empty;
            if (userId == Guid.Empty)
            {
                await next().ConfigureAwait(false);
                return;
            }

            var userState = _resolver.LoadUserState(context.HttpContext, userId);
            // A movies-only spoiler user (no series in their list) would
            // short-circuit the entire field-strip pipeline here if we
            // only checked Series, leaving movie /Items,
            // /Items/{id}/PlaybackInfo, and /Items/{id}/Images unstripped
            // despite the Movie branches in StripItem +
            // RouteParentIsSpoilerEpisode. Mirror the GetTagCache /
            // GetTagData / image-filter checks.
            if (SpoilerUserResolver.GuardsNothing(userState))
            {
                await next().ConfigureAwait(false);
                return;
            }

            var executed = await next().ConfigureAwait(false);
            // Surface (rate-limited) when the wrapped action threw — strip
            // silently skipped and operator can correlate "Overview leaked
            // but my toggle is on" reports with the underlying controller
            // exception.
            if (executed.Exception != null && !executed.ExceptionHandled)
            {
                _resolver.WarnRateLimited(
                    "fieldstrip-action-exception:" + executed.Exception.GetType().FullName,
                    $"Spoiler Guard field strip: wrapped action threw — strip not applied. {executed.Exception.GetType().Name}: {executed.Exception.Message}");
                return;
            }

            // Canceled or a handled exception is no reason to stop: another plugin's filter answered in place of the
            // action (Reco+ does for the suggestions), and its answer is stripped like Jellyfin's.
            try
            {
                // The watched checks hand the user to GetUserData, which reads just
                // its Id, so one that exists is not read again for each response.
                StripIfApplicable(executed.Result, userState, cfg, userId, new UserLookupMemo(_identities), context);
            }
            catch (Exception ex)
            {
                // Rate-limit so a persistent strip bug on a 100-item batch
                // doesn't produce 100 log lines. Pattern matches the rest
                // of the filter (resolver.WarnRateLimited keyed by
                // exception type).
                _resolver.WarnRateLimited(
                    "fieldstrip-apply:" + ex.GetType().FullName,
                    $"Spoiler Guard field strip failed: {ex.Message}");
            }
        }

        // Walks the action result and applies StripItem to every Episode
        // whose SeriesId is in the user's spoiler list AND whose
        // UserData.Played != true.
        private void StripIfApplicable(
            IActionResult? result,
            UserSpoilerBlur userState,
            PluginConfiguration cfg,
            Guid userId,
            UserLookupMemo users,
            ActionExecutingContext context)
        {
            // ObjectResult covers most MVC return shapes, but JsonResult /
            // ContentResult / custom IActionResult are siblings (not
            // subclasses). Generalize: log any non-null, non-ObjectResult
            // shape with the type name as the rate-limit key so a future
            // Jellyfin upgrade is observable.
            if (result == null) return;
            if (IsDownloadRoute(context))
            {
                // Anything else is an answer without the file (404, a refusal), which names nothing.
                if (result is FileResult file) StripDownloadName(file, userState, cfg, userId, users, MovieScopeBatch.ForRequest(context.HttpContext, userState), context);
                return;
            }
            if (result is not ObjectResult objectResult)
            {
                _resolver.WarnRateLimited(
                    "fieldstrip-shape:" + result.GetType().FullName,
                    $"Spoiler Guard field strip: action returned {result.GetType().Name}; strip is no-op for that shape. Likely a Jellyfin upgrade — switch to {result.GetType().Name}-aware extraction.");
                return;
            }
            if (objectResult.Value == null) return;

            // One collection-scope batch for every movie in this response, shared with
            // the native poster stamper that runs on the same response.
            var movieScope = MovieScopeBatch.ForRequest(context.HttpContext, userState);
            switch (objectResult.Value)
            {
                case BaseItemDto single:
                    StripItem(single, userState, cfg, userId, users, movieScope);
                    break;
                case QueryResult<BaseItemDto> qr:
                    if (qr.Items != null)
                    {
                        NameSeries(qr.Items, userState, movieScope);
                        foreach (var item in qr.Items) StripItem(item, userState, cfg, userId, users, movieScope);
                        StripAdditionalParts(qr.Items, userState, cfg, userId, users, context);
                    }
                    break;
                case IEnumerable<BaseItemDto> seq:
                    // Many controllers (e.g. UserLibrary.GetLatestMedia,
                    // Items.GetItems via .Select projections) return a
                    // lazy LINQ Select iterator that materializes a NEW
                    // BaseItemDto on every enumeration. If we just
                    // iterate-and-mutate, MVC re-iterates at serialization
                    // time and gets a fresh unstripped DTO — our mutations
                    // are lost. Materialize and write back so MVC
                    // serializes our stripped copies.
                    var list = seq is List<BaseItemDto> alreadyList
                        ? alreadyList
                        : seq.ToList();
                    NameSeries(list, userState, movieScope);
                    foreach (var item in list) StripItem(item, userState, cfg, userId, users, movieScope);
                    if (!ReferenceEquals(list, seq))
                    {
                        objectResult.Value = list;
                    }
                    break;
                case SearchHintResult shr:
                    StripSearchHints(shr, userState, cfg, userId, users, movieScope);
                    break;
                // ImageInfo[] from /Items/{id}/Images. Path is raw
                // filesystem. Look up the parent itemId from the route to
                // determine if its series is in the spoiler list.
                case IEnumerable<MediaBrowser.Model.Dto.ImageInfo> imgs:
                    StripImageInfos(imgs, userState, cfg, userId, users, context);
                    break;
                // Movies.GetMovieRecommendations returns RecommendationDto
                // wrappers, each holding a BaseItemDto[]. Walk both layers.
                // Jellyfin 12 projects them lazily, like the list above.
                case IEnumerable<MediaBrowser.Model.Dto.RecommendationDto> recs:
                    var rows = recs as List<MediaBrowser.Model.Dto.RecommendationDto> ?? recs.ToList();
                    foreach (var rec in rows)
                    {
                        if (rec?.Items == null) continue;
                        foreach (var item in rec.Items) StripItem(item, userState, cfg, userId, users, movieScope);
                    }
                    objectResult.Value = rows;
                    break;
                // PlaybackInfoResponse contains MediaSources[] with the
                // same title-bearing fields as BaseItemDto's MediaSources.
                case MediaBrowser.Model.MediaInfo.PlaybackInfoResponse pbi:
                    StripPlaybackInfo(pbi, userState, cfg, userId, users, context);
                    break;
                // Session.GetSessions builds a new SessionInfoDto per call, but
                // its NowPlayingItem / NowViewingItem are the session's own
                // DTOs, which every other reader gets too (other users'
                // requests, the Sessions web socket): a guarded one is
                // replaced by a stripped copy, never stripped in place.
                case IEnumerable<SessionInfoDto> sessionSeq:
                    var sessions = sessionSeq as List<SessionInfoDto> ?? sessionSeq.ToList();
                    StripSessions(sessions, userState, cfg, userId, users, movieScope);
                    if (!ReferenceEquals(sessions, sessionSeq)) objectResult.Value = sessions;
                    break;
                case QueryResult<MediaBrowser.Model.Activity.ActivityLogEntry> log:
                    StripActivityLog(log.Items, userState, cfg, userId, users, movieScope);
                    break;
                default:
                    // Route was in the allowlist (so we *believed* it
                    // returned a spoilable DTO shape) but the runtime
                    // shape didn't match any case arm. Two common causes:
                    // (a) Jellyfin upgrade introduced a new wrapper shape,
                    // (b) controller's return changed signature
                    // (e.g. ActionResult<X> → Foo). Rate-limited so a hot
                    // route with the new shape doesn't spam logs — one
                    // warn per (Controller, Action, ValueType) per process
                    // lifetime via the resolver's rate-limit map.
                    var rv = context.ActionDescriptor.RouteValues;
                    var ctrl = rv != null && rv.TryGetValue("controller", out var c) ? c : "?";
                    var act = rv != null && rv.TryGetValue("action", out var a) ? a : "?";
                    _resolver.WarnRateLimited(
                        $"fieldstrip-unknown-shape:{ctrl}.{act}:{objectResult.Value.GetType().FullName}",
                        $"Spoiler Guard field strip: route {ctrl}.{act} returned shape {objectResult.Value.GetType().FullName} — no case arm matched, strip silently skipped. Likely a Jellyfin upgrade. Add a case arm in StripIfApplicable to cover this shape.");
                    break;
            }
        }

        // Everything of an item DTO but its trickplay sizes, a type that can be written but not read back.
        private static readonly System.Text.Json.JsonSerializerOptions _copied = new()
        {
            TypeInfoResolver = new System.Text.Json.Serialization.Metadata.DefaultJsonTypeInfoResolver
            {
                Modifiers =
                {
                    static type =>
                    {
                        if (type.Type != typeof(BaseItemDto)) return;
                        var trickplay = type.Properties.First(property => property.Name == nameof(BaseItemDto.Trickplay));
                        type.Properties.Remove(trickplay);
                    },
                },
            },
        };

        /// <summary>The session list Jellyfin pushes over its live connection, as GET /Sessions gives it to this user.</summary>
        /// <param name="sessions">The sessions, built for this one message.</param>
        /// <param name="userId">The user the connection belongs to.</param>
        /// <returns>The sessions to send. What the guard cannot be applied to is sent without what it plays.</returns>
        public IEnumerable<SessionInfoDto> ForLiveConnection(IEnumerable<SessionInfoDto> sessions, Guid userId)
        {
            if (JellyfinEnhanced.Instance?.Configuration is not { SpoilerBlurEnabled: true } cfg) return sessions;
            var list = sessions.ToList();
            try
            {
                var userState = _resolver.LoadUserState(userId);
                if (SpoilerUserResolver.GuardsNothing(userState)) return list;
                StripSessions(list, userState, cfg, userId, new UserLookupMemo(_identities), new MovieScopeBatch(userState));
            }
            catch (Exception ex)
            {
                _resolver.WarnRateLimited("fieldstrip-live:" + ex.GetType().FullName, $"Spoiler Guard field strip: could not check a live session list, so it goes out without what is playing: {ex.Message}");
                foreach (var session in list) session.NowPlayingItem = session.NowViewingItem = null;
            }

            return list;
        }

        /// <summary>Notes, once per kind of failure, that a live connection could not be guarded and gets Jellyfin's own list.</summary>
        /// <param name="ex">What went wrong.</param>
        public void LiveListNotGuarded(Exception ex)
            => _resolver.WarnRateLimited("fieldstrip-live-connection:" + ex.GetType().FullName, $"Spoiler Guard field strip: could not guard a live connection, so its session list goes out as Jellyfin built it. Likely a Jellyfin upgrade: {ex.Message}");

        private void StripSessions(List<SessionInfoDto> sessions, UserSpoilerBlur userState, PluginConfiguration cfg, Guid userId, UserLookupMemo users, MovieScopeBatch movieScope)
        {
            foreach (var session in sessions)
            {
                if (session == null) continue;
                session.NowPlayingItem = StrippedSessionItem(session.NowPlayingItem, userState, cfg, userId, users, movieScope);
                session.NowViewingItem = StrippedSessionItem(session.NowViewingItem, userState, cfg, userId, users, movieScope);
            }
        }

        // A copy of a session's item, stripped as StripItem strips any item
        // DTO; the item itself when it is not in the user's Spoiler Guard
        // scope, so everyone else's session list is left as Jellyfin built it.
        private BaseItemDto? StrippedSessionItem(BaseItemDto? item, UserSpoilerBlur userState, PluginConfiguration cfg, Guid userId, UserLookupMemo users, MovieScopeBatch movieScope)
        {
            if (item == null) return null;
            var guarded = NamesGuardedTitle(item, userState, movieScope) || IsPartOfGuardedTitle(item, userState, movieScope);
            if (!guarded) return item;
            var copy = System.Text.Json.JsonSerializer.Deserialize<BaseItemDto>(System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(item, _copied), _copied)!;
            copy.Trickplay = item.Trickplay;
            StripItem(copy, userState, cfg, userId, users, movieScope);
            return copy;
        }

        // Extractor for /Items/{id}/Images. ImageInfo doesn't carry
        // SeriesId, so we look up the parent item via the route's `itemId`
        // and check its series-list membership.
        private void StripImageInfos(
            IEnumerable<MediaBrowser.Model.Dto.ImageInfo> imgs,
            UserSpoilerBlur userState,
            PluginConfiguration cfg,
            Guid userId,
            UserLookupMemo users,
            ActionExecutingContext context)
        {
            if (!RouteParentIsSpoilerEpisode(context, userState, userId, users, out _)) return;
            // Auxiliary "scrub title-bearing fields" path — only relevant when the
            // title is replaced for this user. Mirror the same admin-cap +
            // user-opt-out semantics as ApplyStripping.
            if (!ShouldStrip(cfg.SpoilerReplaceTitle, userState.Prefs?.ReplaceEpisodeTitles)) return;

            foreach (var info in imgs)
            {
                if (info == null) continue;
                info.Path = null;
            }
        }

        // Extractor for /Items/{id}/PlaybackInfo: its media sources are the
        // ones an item's own DTO carries.
        private void StripPlaybackInfo(
            MediaBrowser.Model.MediaInfo.PlaybackInfoResponse pbi,
            UserSpoilerBlur userState,
            PluginConfiguration cfg,
            Guid userId,
            UserLookupMemo users,
            ActionExecutingContext context)
        {
            if (pbi.MediaSources == null) return;
            if (!RouteParentIsSpoilerEpisode(context, userState, userId, users, out var isMovie)) return;
            // Same scrubbing gate as StripImageInfos — honor the user's opt-outs.
            if (!ShouldStrip(cfg.SpoilerReplaceTitle, userState.Prefs?.ReplaceEpisodeTitles)) return;

            foreach (var source in pbi.MediaSources) ScrubMediaSource(source, keepName: isMovie);
        }

        // Look up the parent item from the route's itemId value and
        // confirm it's an Episode (or Season) of a spoiler-list series
        // the user hasn't watched.
        private bool RouteParentIsSpoilerEpisode(
            ActionExecutingContext context,
            UserSpoilerBlur userState,
            Guid userId,
            UserLookupMemo users,
            out bool isMovie)
        {
            isMovie = false;
            try
            {
                var routeValues = context.HttpContext.Request.RouteValues;
                if (!routeValues.TryGetValue("itemId", out var idObj) || idObj == null)
                {
                    return false;
                }
                if (!Guid.TryParse(idObj.ToString(), out var itemId) || itemId == Guid.Empty)
                {
                    return false;
                }
                var parent = _libraryManager.GetItemById(itemId);
                if (parent == null) return false;
                // A further file or an extra of a title answers as the title, whose watched mark counts.
                var isExtra = StackedParts.IsExtra(parent);
                parent = StackedParts.TitleOf(_libraryManager, parent);

                // A film's name is never hidden, but an extra's is.
                isMovie = parent is MediaBrowser.Controller.Entities.Movies.Movie && !isExtra;
                var hasMark = StackedParts.HasWatchedMark(parent);
                var guarded = isExtra || hasMark || parent is MediaBrowser.Controller.Entities.TV.Season
                    ? _resolver.IsGuarded(userState, parent)
                    : SpoilerUserResolver.GuardsSeries(userState, _resolver.SeriesOf(parent));
                if (!guarded) return false;
                // Only a film and an episode have a watched mark to go by here: looking through a season's episodes
                // costs too much for a list of files, so those stay hidden.
                return !(hasMark && ResolvePlayedServerSide(users, userId, parent.Id));
            }
            catch (Exception ex)
            {
                _resolver.WarnRateLimited(
                    "fieldstrip-route-parent:" + ex.GetType().FullName,
                    $"Spoiler Guard field strip: parent-route lookup failed: {ex.Message}");
                // Fail CLOSED: better to over-strip than leak.
                return true;
            }
        }

        // Whether a DTO names a guarded title: a film and a series by its own
        // id, anything else by the series it carries. Extras (trailers, intros,
        // special features) carry one and no watched mark of their own; a
        // further file of a split title carries none (AdditionalParts.cs), nor
        // does a new episode or season until Jellyfin has read it in.
        private bool NamesGuardedTitle(BaseItemDto item, UserSpoilerBlur userState, MovieScopeBatch movieScope)
            => item.Type switch
            {
                Jellyfin.Data.Enums.BaseItemKind.Movie => _resolver.IsMovieInSpoilerScope(userState, item.Id, movieScope),
                Jellyfin.Data.Enums.BaseItemKind.Series => SpoilerUserResolver.GuardsSeries(userState, item.Id),
                Jellyfin.Data.Enums.BaseItemKind.Episode or Jellyfin.Data.Enums.BaseItemKind.Season when (item.SeriesId ?? Guid.Empty) == Guid.Empty
                    => _resolver.GuardsSeriesOf(userState, item.Id),
                _ => SpoilerUserResolver.GuardsSeries(userState, item.SeriesId ?? Guid.Empty),
            };

        // Per-item strip. Mutates `item` in place when applicable; no-op otherwise. With fullStrip it shows what the user
        // saw before the title was watched, so no watched state is read then, from the DTO or from the library.
        private void StripItem(BaseItemDto item, UserSpoilerBlur userState, PluginConfiguration cfg, Guid userId, UserLookupMemo users, MovieScopeBatch movieScope, bool fullStrip = false)
        {
            if (item == null) return;

            if (MayBePart(item))
            {
                StripPart(item, userState, cfg, userId, users, movieScope, fullStrip);
                return;
            }

            // BoxSet (Collection) DTOs pass through unstripped. The
            // collection itself is the entry point the user just clicked
            // (like Series); blurring its art/Overview would spoil the
            // user's own navigation. The collection toggle's effect is on
            // the MOVIES inside.
            if (!NamesGuardedTitle(item, userState, movieScope)) return;

            // Series path: when the item is the Series itself (Series detail
            // page = /Items/{seriesId}), strip cast / overview / tags / etc.
            // for the series-level DTO when the user has Spoiler Guard on
            // for it. Crucial for the Cast & Crew rail on series detail
            // pages —
            // an unexpected guest star or recurring villain on the series-
            // level cast is a major spoiler. No watched-state check (a
            // series doesn't have one), no Name rewrite (series titles are
            // OK to surface — it's the per-item plot detail that spoils).
            if (item.Type == Jellyfin.Data.Enums.BaseItemKind.Series)
            {
                // Mutate ImageTags so native client image caches refetch
                // on state change. Series has no per-watched semantics so
                // just hash the in-list state.
                MutateImageTagsForCacheBust(item, cfg, watched: false, playbackPositionTicks: 0);
                ApplyStripping(item, userState, cfg, userId, users);
                return;
            }

            if (item.Type == Jellyfin.Data.Enums.BaseItemKind.Movie)
            {
                bool moviePlayed;
                long moviePlayPos = 0;
                if (fullStrip)
                {
                    moviePlayed = false;
                }
                else if (item.UserData != null)
                {
                    moviePlayed = item.UserData.Played
                        || (users.Get(userId) is { } viewer && _resolver.HasPlayedAnotherVersion(_userDataManager, viewer, item.Id));
                    moviePlayPos = item.UserData.PlaybackPositionTicks;
                }
                else
                {
                    moviePlayed = ResolvePlayedServerSide(users, userId, item.Id);
                }
                // Mutate ImageTags BEFORE the watched-skip. We want the
                // URL to flip on watched-state change so an already-cached
                // blurred image gets re-fetched once the user marks the
                // movie played.
                MutateImageTagsForCacheBust(item, cfg, moviePlayed, moviePlayPos);
                if (moviePlayed) return;
                ApplyStripping(item, userState, cfg, userId, users, fullStrip: fullStrip);
                return;
            }

            // Trailer / intro / special-feature DTOs from GetIntros /
            // GetLocalTrailers / GetSpecialFeatures arrive with
            // Type=Trailer/Video. Their Name/Overview/Path/MediaStreams can
            // leak the parent episode's title, and they have no watched flag
            // of their own, so the strip applies unconditionally.
            if (item.Type is not (Jellyfin.Data.Enums.BaseItemKind.Episode or Jellyfin.Data.Enums.BaseItemKind.Season))
            {
                MutateImageTagsForCacheBust(item, cfg, watched: false, playbackPositionTicks: 0);
                ApplyStripping(item, userState, cfg, userId, users);
                return;
            }

            if (item.Type == Jellyfin.Data.Enums.BaseItemKind.Season)
            {
                // Season DTOs leak Overview right next to a blurred Season
                // poster. Strip them too — but mirror the image filter's
                // "S1 always shows" + "any-played => pass-through" logic
                // so the user has an entry point.
                if (SpoilerUserResolver.SeasonAlwaysShows(item.IndexNumber)) return;

                // UserData.UnplayedItemCount is the simplest "any watched?"
                // signal for a Season DTO. > 0 AND total > unplayed = some
                // watched. TvShows.GetSeasons does NOT include ItemCounts
                // in its default fields, so UserData on a Season DTO often
                // lacks UnplayedItemCount/RecursiveItemCount — fail-closed
                // would over-strip every S2+. Fall back to what the image
                // filter goes by.
                bool seasonAnyWatched = false;
                if (fullStrip)
                {
                    // Shown as before its first episode was watched.
                }
                else if (item.UserData != null
                    && item.UserData.UnplayedItemCount.HasValue
                    && item.RecursiveItemCount.HasValue)
                {
                    var unplayed = item.UserData.UnplayedItemCount.Value;
                    var totalIndicator = item.RecursiveItemCount.Value;
                    if (totalIndicator > 0 && unplayed < totalIndicator) seasonAnyWatched = true;
                }
                else if (IsSeasonStarted(item.Id, item.SeriesId ?? Guid.Empty, userId, movieScope))
                {
                    seasonAnyWatched = true;
                }
                // Mutate ImageTags BEFORE the watched-skip so the URL
                // flips when the user starts the season.
                MutateImageTagsForCacheBust(item, cfg, seasonAnyWatched, playbackPositionTicks: 0,
                    seasonPosterVisible: !ShouldStrip(!cfg.SpoilerKeepSeasonPosters, userState.Prefs?.HideSeasonPosters));
                if (seasonAnyWatched) return;
                ApplyStripping(item, userState, cfg, userId, users);
                return;
            }

            // Episode path.
            // Prefer UserData.Played from the DTO; if absent (the client
            // passed enableUserData=false), fall back to IUserDataManager
            // server-side rather than fail-safe to "treat as played, skip
            // strip" — that bypass let lite clients receive full episode
            // metadata silently.
            bool played;
            if (fullStrip)
            {
                played = false;
            }
            else if (item.UserData != null)
            {
                played = item.UserData.Played;
            }
            else
            {
                played = ResolvePlayedServerSide(users, userId, item.Id);
            }
            // Same logic — mutate before watched-skip so the URL flips on
            // watched-state change. Episode has no
            // playback-position-affects-image (chapter rail belongs to the
            // movie path), so pass 0.
            var reveal = played || fullStrip ? CategoryReveal.None : ResolveCategoryReveal(item, userState, cfg, userId, movieScope);
            MutateImageTagsForCacheBust(item, cfg, played, playbackPositionTicks: 0, nextEpisodeVisible: reveal.Image);
            if (played) return;

            StripSeasonName(item, userState, cfg, userId, movieScope, fullStrip);
            ApplyStripping(item, userState, cfg, userId, users, reveal);
        }

        // Advanced-mode category reveal for an unwatched episode of a guarded
        // series. Every failure path — no boundary, missing index numbers,
        // specials — yields CategoryReveal.None, i.e. the full strip.
        private CategoryReveal ResolveCategoryReveal(BaseItemDto item, UserSpoilerBlur userState, PluginConfiguration cfg, Guid userId, MovieScopeBatch request)
            => RevealFor(
                _nextUnwatched.CategoryFor(cfg, userState, userId, item.SeriesId ?? Guid.Empty, item.Id, item.ParentIndexNumber, item.IndexNumber, request.Series),
                cfg);

        internal static CategoryReveal RevealFor(SpoilerEpisodeCategory category, PluginConfiguration cfg)
        {
            return category switch
            {
                SpoilerEpisodeCategory.NextEpisode => new CategoryReveal(
                    Title: !cfg.SpoilerNextEpisodeStripTitle,
                    Overview: !cfg.SpoilerNextEpisodeStripOverview,
                    Ratings: !cfg.SpoilerNextEpisodeStripRatings,
                    Image: !cfg.SpoilerNextEpisodeStripImage),
                SpoilerEpisodeCategory.CurrentSeason => new CategoryReveal(
                    Title: !cfg.SpoilerCurrentSeasonStripTitle,
                    Overview: !cfg.SpoilerCurrentSeasonStripOverview,
                    Ratings: !cfg.SpoilerCurrentSeasonStripRatings),
                _ => CategoryReveal.None,
            };
        }

        private static readonly System.Text.RegularExpressions.Regex _htmlTagRe
            = new System.Text.RegularExpressions.Regex("<[^>]+>", System.Text.RegularExpressions.RegexOptions.Compiled);

        /// <summary>
        /// A file path that names nothing the guarded item's page does not already show:
        /// <c>/{Series} S01E02.{ext}</c> (or just the container for items without a series).
        /// Keeps clients that read the file name from <c>Path</c> (Download, "Download all") working.
        /// </summary>
        /// <param name="item">The guarded item.</param>
        /// <returns>The neutral path.</returns>
        internal static string NeutralPath(BaseItemDto item)
        {
            static string Clean(string? value) => string.IsNullOrWhiteSpace(value)
                ? string.Empty
                : value.Replace('/', ' ').Replace((char)92, ' ').Trim();

            var parts = new List<string>();
            var series = Clean(item.SeriesName);
            if (series.Length > 0) parts.Add(series);
            if (item.ParentIndexNumber.HasValue && item.IndexNumber.HasValue)
            {
                parts.Add($"S{item.ParentIndexNumber.Value:00}E{item.IndexNumber.Value:00}");
            }
            else if (item.IndexNumber.HasValue)
            {
                parts.Add($"E{item.IndexNumber.Value:00}");
            }

            var name = parts.Count > 0 ? string.Join(' ', parts) : "Item";
            // Container can be ffprobe's whole format list ("mov,mp4,m4a,3gp,3g2,mj2" for an .mp4 file): the
            // extension is the name in that list the file itself uses, else the first. Only a name from the
            // list is ever used, never text of the path.
            var containers = Clean(item.Container).Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            var own = System.IO.Path.GetExtension(item.Path ?? string.Empty).TrimStart('.');
            var ext = (Array.Find(containers, c => string.Equals(c, own, StringComparison.OrdinalIgnoreCase))
                ?? (containers.Length > 0 ? containers[0] : string.Empty)).TrimStart('.');
            return ext.Length > 0 ? $"/{name}.{ext}" : $"/{name}";
        }

        // Merge admin strip policy with optional per-user override. The admin
        // policy is the cap: a strip the admin has disabled is never re-enabled
        // by a user override (no client-side knob can broaden server-side
        // protection). When the admin has the strip enabled, the user can
        // opt OUT by setting their override to false.
        //   adminOn=false → never strip (admin gates the feature)
        //   adminOn=true, override=null → strip (default: follow admin)
        //   adminOn=true, override=false → don't strip (user opt-out)
        //   adminOn=true, override=true → strip (explicit user re-affirm)
        internal static bool ShouldStrip(bool adminOn, bool? userOverride)
            => adminOn && (userOverride ?? true);

        // Series descriptions are independently configurable from episode,
        // season, movie, and extra descriptions. The generic ApplyStripping
        // path handles every guarded item kind, so choose the correct policy
        // before touching Overview instead of coupling Series back to the
        // legacy episode-description switch.
        private static bool ShouldStripOverview(
            BaseItemDto item,
            UserSpoilerBlur userState,
            PluginConfiguration cfg)
            => ShouldStripOverview(item.Type == Jellyfin.Data.Enums.BaseItemKind.Series, userState, cfg);

        internal static bool ShouldStripOverview(
            bool isSeries,
            UserSpoilerBlur userState,
            PluginConfiguration cfg)
            => isSeries
                ? ShouldStrip(
                    cfg.SpoilerStripSeriesOverview ?? cfg.SpoilerStripOverview,
                    userState.Prefs?.HideSeriesDescriptions)
                : ShouldStrip(cfg.SpoilerStripOverview, userState.Prefs?.HideEpisodeDescriptions);

        // Server-side sanitizer for the admin-supplied placeholder. The
        // configPage JS already strips tags + brackets on save, but an
        // admin who edited the XML config on disk would bypass that. Cap
        // length too — admin can't make a 1MB placeholder amplify every
        // response. Defense-in-depth: also strip HTML-entity sequences
        // (`&#60;` / `&lt;` etc.) so a future consumer that switches to
        // innerHTML doesn't materialize them as `<`.
        //
        // Scope: this sanitization is HTML-context defense only. It does
        // NOT defend a JS-eval consumer (hex-escape sequences survive
        // intact and are harmless in HTML context but would execute in a
        // JS-eval context). No JE consumer evals Overview today; if that
        // ever changes, the sanitizer must be re-evaluated.
        internal static string SanitizePlaceholder(string? raw)
        {
            if (string.IsNullOrEmpty(raw)) return "Spoiler Guard activated";
            var trimmed = raw.Length > 200 ? raw.Substring(0, 200) : raw;
            var stripped = _htmlTagRe.Replace(trimmed, string.Empty)
                .Replace("<", string.Empty)
                .Replace(">", string.Empty)
                .Replace("\"", string.Empty)
                .Replace("'", string.Empty)
                .Replace("`", string.Empty)
                .Replace("&", string.Empty);
            return string.IsNullOrWhiteSpace(stripped) ? "Spoiler Guard activated" : stripped;
        }

        // A search hint carries its id, type and numbers but not its series,
        // so whether it is guarded takes the item itself. Only hints that can
        // be guarded are looked up, all in one read: a search shows up to a
        // hundred, and each letter typed is a search.
        private void StripSearchHints(SearchHintResult result, UserSpoilerBlur userState, PluginConfiguration cfg, Guid userId, UserLookupMemo users, MovieScopeBatch movieScope)
        {
            if (result?.SearchHints == null) return;
            var replacesTitles = ReplacesTitles(userState, cfg);
            var asked = result.SearchHints.Where(hint => hint != null && hint.Id != Guid.Empty && hint.Type switch
            {
                Jellyfin.Data.Enums.BaseItemKind.Movie => _resolver.IsMovieInSpoilerScope(userState, hint.Id, movieScope),
                Jellyfin.Data.Enums.BaseItemKind.Episode => SpoilerUserResolver.MayGuardSeries(userState),
                Jellyfin.Data.Enums.BaseItemKind.Season => replacesTitles && SpoilerUserResolver.MayGuardSeries(userState),
                _ => false,
            }).ToList();
            // A read that fails is not repeated for every hint: it fails for each of them, which hides it.
            var items = new Lazy<Dictionary<Guid, MediaBrowser.Controller.Entities.BaseItem>>(() => HintItems(asked, userState, movieScope));
            foreach (var hint in asked)
            {
                MediaBrowser.Controller.Entities.BaseItem? item;
                try
                {
                    item = items.Value.GetValueOrDefault(hint.Id) ?? _libraryManager.GetItemById(hint.Id);
                }
                catch (Exception ex)
                {
                    _resolver.WarnRateLimited(
                        "searchhint-lookup:" + ex.GetType().FullName,
                        $"Spoiler Guard field strip: could not look up search result {hint.Id}, so its name is hidden: {ex.Message}");
                    hint.Name = SanitizePlaceholder(cfg.SpoilerOverviewPlaceholder);
                    hint.MatchedTerm = null;
                    continue;
                }

                if (item is MediaBrowser.Controller.Entities.TV.Season season)
                {
                    StripSeasonHint(hint, season, userState, cfg, userId, movieScope);
                    continue;
                }

                if (item is not (MediaBrowser.Controller.Entities.TV.Episode or MediaBrowser.Controller.Entities.Movies.Movie)) continue;
                if (!_resolver.IsGuarded(userState, item, movieScope)) continue;
                if (ResolvePlayedServerSide(users, userId, hint.Id, item)) continue;

                // A movie hint's Name is NOT rewritten (MatchedTerm is still
                // nulled below to suppress autocomplete substring leak of any
                // non-title-bearing match).
                if (item is MediaBrowser.Controller.Entities.TV.Episode && replacesTitles)
                {
                    hint.Name = HiddenEpisodeName(hint.ParentIndexNumber, hint.IndexNumber, cfg);
                }

                // MatchedTerm echoes the substring of the ORIGINAL Name
                // that the search query matched — bypassing the Name
                // rewrite. e.g. user searches "Optimus" → MatchedTerm =
                // "Optimus" from the raw pre-strip title. Null it so
                // autocomplete doesn't surface the substring. Applies to
                // both Episode and Movie hints — but only while titles are
                // replaced for this user, otherwise they explicitly see
                // those substrings anyway.
                if (replacesTitles)
                {
                    hint.MatchedTerm = null;
                }
            }
        }

        // The hints' items by id. One the query leaves out (another version of a film) is looked up by itself.
        private Dictionary<Guid, MediaBrowser.Controller.Entities.BaseItem> HintItems(List<SearchHint> hints, UserSpoilerBlur userState, MovieScopeBatch request)
        {
            var items = _libraryManager.GetItemList(new MediaBrowser.Controller.Entities.InternalItemsQuery
            {
                ItemIds = hints.Select(hint => hint.Id).Distinct().ToArray(),
                GroupByPresentationUniqueKey = false,
                DtoOptions = new MediaBrowser.Controller.Dto.DtoOptions(false) { EnableImages = false },
            }).ToDictionary(item => item.Id);
            foreach (var season in items.Values.OfType<MediaBrowser.Controller.Entities.TV.Season>())
            {
                if (_resolver.IsGuarded(userState, season)) request.Series.Add(season.SeriesId);
            }

            return items;
        }

        // Mutate the DTO's `ImageTags` so the URL the client constructs
        // differs whenever the user's spoiler-state for this item changes.
        // Native image caches (Glide, Coil, SDWebImage) cache strictly by
        // URL and routinely ignore Cache-Control: no-store. By tying the
        // tag to a state-hash, a watched-state flip immediately
        // invalidates the cached blurred image without the user having to
        // clear app cache.
        //
        // Called from EVERY StripItem branch (not just ApplyStripping)
        // because we want the cache-bust even when no field-strip toggles
        // are on — the user opted into Spoiler Guard, the image bytes
        // depend on watched-state, the URL must reflect that.

        public static void MutateImageTagsForCacheBust(
            BaseItemDto item,
            PluginConfiguration cfg,
            bool watched,
            long playbackPositionTicks,
            bool seasonPosterVisible = false,
            bool nextEpisodeVisible = false)
        {
            if (item == null) return;
            var hasPrimaryTags = item.ImageTags != null && item.ImageTags.Count > 0;
            // Backdrops live in a SEPARATE BaseItemDto.BackdropImageTags string[]
            // (never in ImageTags), and are only re-served blurred when the admin
            // enabled SpoilerBlurArtwork — so only they need busting, and only then.
            var hasBackdropTags = cfg?.SpoilerBlurArtwork == true
                && item.BackdropImageTags != null && item.BackdropImageTags.Length > 0;
            if (!hasPrimaryTags && !hasBackdropTags) return;

            // Hash the inputs that affect blur OUTPUT bytes. Same shape
            // as the API's imageCacheToken so a client integrating with
            // the API ends up with the SAME URL as one that doesn't.
            var inputs = $"{item.Id:N}|{cfg?.SpoilerBlurEnabled == true}|{watched}|{cfg?.SpoilerBlurMode ?? "blur"}|{cfg?.SpoilerBlurIntensity ?? 40}|{cfg?.SpoilerBlurArtwork == true}|{cfg?.SpoilerKeepMoviePosters == true}|{playbackPositionTicks}";
            if (seasonPosterVisible) inputs += "|ksp";
            if (cfg?.SpoilerKeepEpisodeThumbnails == true && item.Type == Jellyfin.Data.Enums.BaseItemKind.Episode) inputs += "|ket";
            if (nextEpisodeVisible) inputs += "|nep";
            var token = ShortHash(inputs);

            // Prefix the existing tag rather than replace it — preserves
            // Jellyfin's own image-version semantics (tag changes when
            // image bytes change). Final URL: ?tag={our-token}-{jellyfin-tag}
            if (hasPrimaryTags)
            {
                var keys = item.ImageTags!.Keys.ToArray();
                foreach (var k in keys)
                {
                    var orig = item.ImageTags[k] ?? string.Empty;
                    if (!orig.StartsWith("sb-", StringComparison.Ordinal))
                    {
                        item.ImageTags[k] = "sb-" + token + "-" + orig;
                    }
                }
            }

            // Bust the backdrop tags too, or a native client keeps requesting
            // the pre-toggle backdrop URL (cached strictly by tag) and never
            // refetches the now-blurred bytes.
            if (hasBackdropTags)
            {
                for (var i = 0; i < item.BackdropImageTags!.Length; i++)
                {
                    var orig = item.BackdropImageTags[i] ?? string.Empty;
                    if (!orig.StartsWith("sb-", StringComparison.Ordinal))
                    {
                        item.BackdropImageTags[i] = "sb-" + token + "-" + orig;
                    }
                }
            }
        }

        // 8-hex-char SHA1 prefix. Sub-microsecond per call; fine for
        // 200-item batches.
        private static string ShortHash(string s)
        {
            using var sha = System.Security.Cryptography.SHA1.Create();
            var bytes = sha.ComputeHash(System.Text.Encoding.UTF8.GetBytes(s));
            return Convert.ToHexString(bytes).Substring(0, 8).ToLowerInvariant();
        }

        // Field-stripping body. SpoilerSeerrRedactor applies the same rules to
        // Seerr and TMDB data, so a change here belongs there too. Each block
        // is gated on its own admin toggle. All strip toggles default ON (strict-by-default posture,
        // matching PluginConfiguration.cs / configPage.html / the docs); an
        // admin relaxes individual categories rather than opting into them.
        // Instance (was static) so it can call the server-side fallback
        // for PlaybackPositionTicks when item.UserData is null
        // (enableUserData=false response shape). The userId arg is used
        // only by that fallback path.
        private void ApplyStripping(BaseItemDto item, UserSpoilerBlur userState, PluginConfiguration cfg, Guid userId, UserLookupMemo users, CategoryReveal reveal = default, bool fullStrip = false)
        {
            // Effective per-item toggles: the base admin+user decision, minus
            // any advanced-mode category reveal for this specific episode.
            // reveal is default(None) on every non-episode path and whenever
            // advanced mode is off, so these reduce to the base toggles.
            var stripOverview = ShouldStripOverview(item, userState, cfg) && !reveal.Overview;
            var stripRatings = ShouldStrip(cfg.SpoilerStripRatings, userState.Prefs?.HideRatings) && !reveal.Ratings;
            var replaceTitle = ShouldStrip(cfg.SpoilerReplaceTitle, userState.Prefs?.ReplaceEpisodeTitles) && !reveal.Title;

            // Overview (episode / item synopsis) — single biggest spoiler vector.
            // Series uses its own policy; every other guarded DTO keeps the
            // established episode-description policy for compatibility.
            // Replace with the admin-configured placeholder so clients
            // don't render an empty "Description" header. We *replace*
            // rather than null because a literal null causes some clients
            // to fall back to the series description, which can also leak
            // ("the season everyone dies").
            //
            // Defense-in-depth: sanitize the placeholder server-side
            // even though the configPage save handler also strips tags.
            // Defends against a config XML that was edited directly on
            // disk bypassing the JS save path.
            if (stripOverview && !string.IsNullOrEmpty(item.Overview))
            {
                item.Overview = SanitizePlaceholder(cfg.SpoilerOverviewPlaceholder);
            }

            // Tags — TMDB tags often contain spoiler phrases like
            // "Death of a main character" or "Wedding". Empty array
            // (not null) matches what Jellyfin returns for an item
            // legitimately without tags.
            if (ShouldStrip(cfg.SpoilerStripTags, userState.Prefs?.HideTags) && item.Tags != null && item.Tags.Length > 0)
            {
                item.Tags = Array.Empty<string>();
            }

            // Chapter NAMES — a chapter named "X reveals Y" is a major
            // spoiler. Strip the name but KEEP the timestamp (StartPositionTicks)
            // so the player's seek bar still shows the chapter divider; the
            // user can navigate via timestamp without the spoiler text.
            //
            // Progressive-strip for Movies: only strip chapters whose
            // StartPositionTicks is AFTER the user's current playback
            // position. Already-watched chapters retain their names so a
            // half-finished movie shows scene names + thumbnails up to the
            // user's resume point, then hides everything after. For
            // Episodes (binary watched/unwatched semantics) the full strip
            // still applies — no "half-watched" episode mode.
            if (ShouldStrip(cfg.SpoilerStripChapters, userState.Prefs?.HideChapterNames) && item.Chapters != null)
            {
                var watchedThroughTicks = fullStrip ? null : WatchedThroughTicks(item, userId, users);
                int chapterNumber = 0;
                foreach (var ch in item.Chapters)
                {
                    if (ch == null) continue;
                    chapterNumber++;
                    // Strict-less-than. At the exact resume boundary, the
                    // chapter that STARTS at that tick has not been
                    // watched yet — its name is still a future spoiler.
                    // Use `<` so the current chapter is hidden until
                    // playback advances past its start.
                    if (watchedThroughTicks.HasValue
                        && ch.StartPositionTicks < watchedThroughTicks.Value)
                    {
                        // Pre-resume-point chapter — keep its name and
                        // ImagePath visible.
                        continue;
                    }
                    // Replace with a generic number rather than null.
                    // Some Jellyfin clients render `null` Name as the
                    // literal string "undefined" (web client's chapter
                    // rail observed). "Chapter N" gives the user a stable
                    // label without leaking the original spoilery name.
                    ch.Name = $"Chapter {chapterNumber}";
                }
            }

            // Taglines — TMDB taglines like "Everything changes tonight"
            // are pure spoiler bait. Empty array, same reasoning as Tags.
            if (ShouldStrip(cfg.SpoilerStripTaglines, userState.Prefs?.HideTaglines) && item.Taglines != null)
            {
                item.Taglines = Array.Empty<string>();
            }

            // Ratings — a 9.8/10 community rating or a critic rating on a
            // specific episode implies a major event. Both are covered by the
            // single SpoilerStripRatings toggle. On by default (admins can
            // relax it). Setting to null is the right call — empty/zero would
            // render as "0/10" in some clients.
            if (stripRatings)
            {
                item.CommunityRating = null;
                item.CriticRating = null;
            }

            // PremiereDate (air date) — a multi-month gap before an episode
            // can imply "season finale" / "long-anticipated reveal". On by
            // default (admins can relax it). Clearing this also helps with calendar
            // surfaces that show "airs on YYYY-MM-DD" — though those
            // surfaces are mostly unaired (i.e. the user has no chance to
            // watch yet) and would not be in the spoiler list anyway.
            if (ShouldStrip(cfg.SpoilerStripPremiereDate, userState.Prefs?.HideAirDate))
            {
                item.PremiereDate = null;
            }

            // Cast stripping. Two modes:
            //   - "GuestStars" (default when SpoilerStripCast on): drop only
            //     People whose Type matches the GuestStar enum value.
            //     Leaves the regular cast in place — they appear in every
            //     episode anyway, so they don't reveal anything new about
            //     this one.
            //   - "All": drop the entire People array. Strict mode for
            //     paranoid Spoiler Guard users; some shows leak via the
            //     regular cast appearing or not appearing in a given
            //     episode (e.g. a recurring villain return).
            // Always uses BaseItemPerson.Type string comparison so we don't
            // pull in a hard reference to PersonKind enum from elsewhere.
            if (ShouldStrip(cfg.SpoilerStripCast, userState.Prefs?.HideCast) && item.People != null && item.People.Length > 0)
            {
                if (string.Equals(cfg.SpoilerStripCastMode, "All", StringComparison.OrdinalIgnoreCase))
                {
                    item.People = Array.Empty<BaseItemPerson>();
                }
                else
                {
                    // GuestStars-only mode (default). Pre-scan for any
                    // GuestStar entry before allocating — avoids list
                    // allocation on every cast-bearing item when no
                    // GuestStars are present (typical for cartoon series).
                    bool hasGuest = false;
                    foreach (var p in item.People)
                    {
                        if (p != null && p.Type == Jellyfin.Data.Enums.PersonKind.GuestStar)
                        {
                            hasGuest = true;
                            break;
                        }
                    }
                    if (hasGuest)
                    {
                        var kept = new List<BaseItemPerson>(item.People.Length);
                        foreach (var p in item.People)
                        {
                            if (p == null) continue;
                            if (p.Type == Jellyfin.Data.Enums.PersonKind.GuestStar) continue;
                            kept.Add(p);
                        }
                        item.People = kept.ToArray();
                    }
                }
            }

            // Title replacement — "The Death of X" → "Season 2, Episode 6"
            // for Episodes, "Season N" for Seasons; one without numbers gets
            // the placeholder. On by default (admins can relax it) — the
            // trade-off is that some clients use Name in navigation tooltips,
            // breadcrumbs, and "now playing" overlays where the synthesized
            // title can look jarring.
            if (replaceTitle)
            {
                if (item.Type == Jellyfin.Data.Enums.BaseItemKind.Episode)
                {
                    item.Name = HiddenEpisodeName(item.ParentIndexNumber, item.IndexNumber, cfg);
                    item.SortName = null;
                    item.OriginalTitle = null;
                }
                else if (item.Type == Jellyfin.Data.Enums.BaseItemKind.Season)
                {
                    item.Name = HiddenSeasonName(item.IndexNumber, cfg);
                    item.SortName = null;
                    item.OriginalTitle = null;
                }
                // Movie titles intentionally NOT rewritten — the movie
                // title is OK to surface (it's already in URLs / library
                // nav anyway), only the synopsis / chapter / cast /
                // artwork content needs spoiler treatment for movies.
            }

            // When title replacement is on, aggressively sanitize ALL
            // title-bearing fields. Description hiding alone must not: with
            // the title visible there is nothing here to protect, and this
            // would rewrite track names, paths and links (#1134). The BaseItemDto has many
            // nested surfaces that can leak the episode title in practice
            // (MediaSources[].Path → tag-cache StreamData → /Items
            // endpoint MediaStreams → nested MediaSources MediaStreams →
            // MediaAttachments → RemoteTrailers → People[].Role →
            // ChapterInfo.ImagePath → EpisodeTitle / ...). Treat this as
            // deny-by-default: aggressively null every field that COULD
            // carry the episode title. Future BaseItemDto fields added by
            // Jellyfin must be assumed-leaky until proven otherwise.
            if (replaceTitle)
            {
                // Top-level title-bearing string fields.
                // Path is replaced, not removed: jellyfin-web reads a filename from it for Download
                // (item.Path.replace(...)) and throws when it is missing (#1039). A browser saves
                // under the response's own name instead (Download.cs).
                if (!string.IsNullOrEmpty(item.Path)) item.Path = NeutralPath(item);
                item.EpisodeTitle = null;
                item.ForcedSortName = null;
                item.CustomRating = null;

                // External link arrays whose Url slug or Name commonly
                // contains the episode title.
                item.RemoteTrailers = null;
                // Series and Movie names are never replaced (see the title
                // block above), so their links reveal nothing the page does
                // not already show. Web builds the external-links row from
                // them, and the Arr, Seerr, Letterboxd and Elsewhere links
                // anchor on that row or read the TMDB id from it.
                if (item.Type != Jellyfin.Data.Enums.BaseItemKind.Series
                    && item.Type != Jellyfin.Data.Enums.BaseItemKind.Movie)
                {
                    item.ExternalUrls = null;
                }

                // Top-level + nested MediaStreams + MediaAttachments. Movies keep a source's name.
                ScrubMediaStreams(item.MediaStreams);
                if (item.MediaSources != null)
                {
                    foreach (var source in item.MediaSources) ScrubMediaSource(source, keepName: item.Type == Jellyfin.Data.Enums.BaseItemKind.Movie);
                }

                // People[].Role (the character name) is an episode-level
                // spoiler regardless of cast strip mode. The cast strip
                // toggles drop the array entirely or filter GuestStars; in
                // BOTH cases this loop is a no-op (kept people are
                // removed elsewhere) or strips Role on the remaining
                // People to plug "recurring villain in role 'Resurrected
                // Optimus'" leaks.
                if (item.People != null)
                {
                    foreach (var p in item.People)
                    {
                        if (p == null) continue;
                        p.Role = null;
                    }
                }

                // ChapterInfo.ImagePath leaks server filesystem path.
                // Strip whenever title-strip is on, BUT respect the same
                // progressive-strip carve-out for movies — already-watched
                // chapter thumbnails stay visible (the user already saw
                // those scenes).
                if (item.Chapters != null)
                {
                    var watchedThroughTicksForImg = fullStrip ? null : WatchedThroughTicks(item, userId, users);
                    foreach (var ch in item.Chapters)
                    {
                        if (ch == null) continue;
                        // Strict-less-than (boundary).
                        if (watchedThroughTicksForImg.HasValue
                            && ch.StartPositionTicks < watchedThroughTicksForImg.Value)
                        {
                            continue;
                        }
                        ch.ImagePath = null;
                    }
                }
            }
        }

    }
}
