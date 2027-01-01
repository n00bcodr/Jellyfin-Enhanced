using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using MediaBrowser.Controller.Chapters;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Trickplay;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using Microsoft.Net.Http.Headers;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Media;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services
{
    // Replaces spoiler-bearing image bytes (parent-art substitution in
    // "hide" mode, or a Gaussian blur in "blur" mode) when Spoiler Guard is
    // enabled server-wide AND the requesting user has opted in for the item,
    // for these protected surfaces:
    //   • Episodes of an opted-in series the user has NOT played
    //   • Season posters for S2+ of an opted-in series with no episode watched
    //     (SpoilerKeepSeasonPosters, or Prefs.HideSeasonPosters=false, exempts
    //     them)
    //   • Movies opted in directly OR via an opted-in collection (until played;
    //     SpoilerKeepMoviePosters can exempt the Primary/Thumb poster)
    //   • Trickplay tile-sheets (unless the admin turned SpoilerBlurTrickplay
    //     off or the user opted out via Prefs.HideTrickplay=false) and (when
    //     SpoilerBlurArtwork is on) backdrops
    // A collection's (BoxSet's) OWN art always passes through — it's a shortcut
    // that protects the movies inside, not itself. Per-user state lives in
    // spoilerblur.json (Series / Movies / Collections / PendingTmdb / Prefs).
    //
    // Runs as an MVC action filter scoped to Jellyfin's image + trickplay
    // controller actions so EVERY client (web, TV, iOS, Android) receives the
    // protected bytes from the native image API. No client-side awareness or
    // DOM manipulation needed.
    public sealed partial class SpoilerBlurImageFilter : IAsyncActionFilter
    {
        private const string ImageController = "Image";
        // Trickplay tile-sheet endpoint (Videos/{id}/Trickplay/{w}/{i}.jpg).
        // Each tile is a sprite-sheet JPEG containing many small thumbnails for
        // timeline scrubbing previews. For Spoiler Guard unwatched items, these
        // thumbnails reveal scenes the user explicitly opted to hide.
        private const string TrickplayController = "Trickplay";
        public const string SpoilerBlurFileName = "spoilerblur.json";

        // Set in HttpContext.Items whenever this filter takes over the response's
        // caching (no-store pass-through registered via OnStarting, or a replaced
        // image). Outer image filters (native poster tags) read it so they never
        // weaken caching, even before the OnStarting callback has run.
        public const string NoStoreHttpContextItem = "JE.Img.SpoilerNoStore";

        // Image controller actions we care about. Jellyfin decorates
        // the same C# methods with both [HttpGet] and [HttpHead(Name="HeadItemImage")];
        // Name= only affects link generation, so RouteValues["action"] for a HEAD
        // request still resolves to the GET method name. We therefore only need
        // the GetItem* names.
        private static readonly HashSet<string> _imageActions = new(StringComparer.OrdinalIgnoreCase)
        {
            "GetItemImage",
            "GetItemImageByIndex",
            "GetItemImage2",
        };

        // Image-type allowlist split into two tiers.
        //
        // Always blur (poster surface — where most spoiler risk lives,
        // typically curated marketing art that conveys plot):
        //   Primary, Thumb, Screenshot
        //
        // Optional blur — admin-toggled via SpoilerBlurArtwork
        // (default false). Backdrops/Art are wider aesthetic images
        // shown on detail pages and collections; many users find blurring
        // those over-aggressive, so they pass through by default.
        private static readonly HashSet<string> _alwaysBlurImageTypes = new(StringComparer.OrdinalIgnoreCase)
        {
            "Primary",
            "Thumb",
            "Screenshot",
            // Chapter thumbnails — the Scenes rail in jellyfin-web's
            // movie/episode detail pages. For movies these are
            // progressive-revealed below in the Movie path (chapters past
            // PlaybackPositionTicks blur, before pass through). For
            // episodes the entire chapter set blurs alongside the rest
            // of the unwatched-episode metadata.
            "Chapter",
        };
        private static readonly HashSet<string> _artworkImageTypes = new(StringComparer.OrdinalIgnoreCase)
        {
            "Backdrop",
            "Art",
        };

        // Re-warn at most once per hour per surface so a real Jellyfin upgrade
        // changing the response shape isn't permanently invisible.
        private static readonly TimeSpan ShapeWarnInterval = TimeSpan.FromHours(1);
        private static readonly BoundedMap<string, bool> _warnedShape = new(64, ShapeWarnInterval);

        private readonly ILibraryManager _libraryManager;
        private readonly IChapterManager _chapterManager;
        private readonly IUserDataManager _userDataManager;
        private readonly SpoilerUserResolver _resolver;
        private readonly ImageBlurService _blurService;
        private readonly SpoilerNextUnwatchedService _nextUnwatched;
        private readonly UserIdentityCache _identities;
        private readonly Logger _logger;
        // Bounds the protected images read, decoded and re-encoded at once; the rest wait their turn.
        private readonly SemaphoreSlim _decodeSlots = new(ImageBlurService.MaxConcurrentDecodes, ImageBlurService.MaxConcurrentDecodes);

        /// <summary>Gets or sets the clock the wait for a file Jellyfin is still writing runs on.</summary>
        internal TimeProvider Clock { get; set; } = TimeProvider.System;

        public SpoilerBlurImageFilter(
            ILibraryManager libraryManager,
            IUserDataManager userDataManager,
            IChapterManager chapterManager,
            SpoilerUserResolver resolver,
            ImageBlurService blurService,
            SpoilerNextUnwatchedService nextUnwatched,
            UserIdentityCache identities,
            Logger logger)
        {
            _libraryManager = libraryManager;
            _userDataManager = userDataManager;
            _chapterManager = chapterManager;
            _resolver = resolver;
            _blurService = blurService;
            _nextUnwatched = nextUnwatched;
            _identities = identities;
            _logger = logger;
        }

        public Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
        {
            // Sync fast-path. The filter runs on every MVC action; for
            // non-image routes we want to add zero overhead by returning
            // the existing Task directly without entering an async state
            // machine.
            if (!IsImageAction(context))
            {
                return next();
            }

            // Plugin-level master switch. Saves the per-user file read on every image.
            var pluginConfig = JellyfinEnhanced.Instance?.Configuration;
            if (pluginConfig?.SpoilerBlurEnabled != true)
            {
                return next();
            }
            return RunImageFilterAsync(context, next, pluginConfig);
        }

        private async Task RunImageFilterAsync(
            ActionExecutingContext context,
            ActionExecutionDelegate next,
            Configuration.PluginConfiguration pluginConfig)
        {
            if (!TryGetItemId(context, out var itemId))
            {
                await next().ConfigureAwait(false);
                return;
            }
            // Trickplay routes don't carry an `imageType` argument —
            // they're sprite-sheet tiles for a video's scrubbing previews.
            // Treat them as always-blur (the entire sheet contains scene
            // previews that the user opted to hide).
            bool isTrickplay = IsTrickplayRoute(context);
            string imageType;
            bool inArtwork;
            if (isTrickplay)
            {
                imageType = "Trickplay";
                inArtwork = false;
            }
            else
            {
                if (!TryGetImageType(context, out imageType))
                {
                    await next().ConfigureAwait(false);
                    return;
                }
                // Always-blur tier (poster surface) vs artwork tier (Backdrop/
                // Art) gated behind SpoilerBlurArtwork. Anything else (logos,
                // banners, etc.) passes through unchanged.
                var inAlways = _alwaysBlurImageTypes.Contains(imageType);
                inArtwork = !inAlways && _artworkImageTypes.Contains(imageType);
                if (!inAlways && !inArtwork)
                {
                    await next().ConfigureAwait(false);
                    return;
                }
            }
            // Do NOT short-circuit Backdrop/Art on SpoilerBlurArtwork=false
            // here — we still need the eligibility check below so
            // spoiler-list artwork can be served with `no-store`. Otherwise
            // Jellyfin's default long-lived public cache headers would let
            // a browser/proxy hold the unblurred bytes; if the admin later
            // toggles SpoilerBlurArtwork on, the client never re-fetches
            // and never sees the blurred response.
            //
            // Decision is deferred to the post-eligibility branch:
            //   inAlways                          → blur (existing path)
            //   inArtwork && SpoilerBlurArtwork   → blur
            //   inArtwork && !SpoilerBlurArtwork  → pass-through w/ no-store

            // Read the item up front so we can pick the effective user by
            // spoiler scope (below) rather than by identity alone.
            var item = _libraryManager.FindItem(itemId);
            if (item == null)
            {
                await next().ConfigureAwait(false);
                return;
            }
            // Part 2 of a split film or episode, a trailer and a deleted scene are protected as their title is, until
            // the title is watched. Their Primary is a frame of their file, not the title's poster, and the title's
            // resume point says nothing about their scenes, so neither the settings that keep a poster nor a
            // progressive reveal apply to them.
            var requested = item;
            item = StackedParts.TitleOf(_libraryManager, item);
            var isPart = !ReferenceEquals(item, requested);
            var isExtra = StackedParts.IsExtra(requested);

            // User identification — handles ClaimsPrincipal first, then falls
            // back to session-by-IP for anonymous browser <img> requests and
            // native-client image fetches. On a shared IP the fallback can
            // yield several candidates; we protect the item if ANY of them
            // opted into it (fail-CLOSED by scope), instead of leaking the
            // original bytes. For the common authenticated request there is
            // exactly one candidate, so this is identical to a direct lookup.
            // Resolution lives in SpoilerUserResolver so both filters share it.
            var candidates = _resolver.ResolveCandidateUserIds(context.HttpContext);
            Guid effectiveUserId = Guid.Empty;
            UserSpoilerBlur? userState = null;
            long seen = -1;
            var shownByChoice = false;
            foreach (var candidate in candidates)
            {
                if (candidate == Guid.Empty) continue;
                var candidateState = _resolver.LoadUserState(context.HttpContext, candidate);
                if (SpoilerUserResolver.GuardsNothing(candidateState))
                {
                    continue; // this candidate protects nothing
                }
                if (IsProtected(candidateState, item, isExtra))
                {
                    // Would see it as it is, so has no say in what the others see.
                    if (ShowsByChoice(candidateState.Prefs, item, isExtra, isTrickplay, imageType))
                    {
                        shownByChoice = true;
                        continue;
                    }

                    // Several people guard it and any of them may be asking: whoever has seen the least of it decides,
                    // or the progress of one shows the others what they have not seen yet.
                    if (userState != null)
                    {
                        if (seen < 0) seen = SeenOf(pluginConfig, userState, effectiveUserId, item, imageType);
                        var less = SeenOf(pluginConfig, candidateState, candidate, item, imageType);
                        if (less >= seen) continue;
                        seen = less;
                    }

                    effectiveUserId = candidate;
                    userState = candidateState;
                }
            }
            if (userState == null)
            {
                // A choice can be taken back, so what it shows is not kept by a browser or a proxy.
                if (shownByChoice) RegisterNoStoreOnStarting(context.HttpContext);
                // Tiles are asked for while the pointer moves along the timeline, where a question each time would show: their address
                // names what is guarded instead (client: seek-previews.ts).
                else if (!isTrickplay && !HasVersion(context)) RegisterAskFirstOnStarting(context.HttpContext);
                await next().ConfigureAwait(false);
                return;
            }

            // Only the user's identity is used (the movie and episode branches pass it
            // to GetUserData, which reads just its Id), so a user that exists is kept
            // across requests instead of read from the database for every guarded image.
            var jUser = _identities.Get(effectiveUserId);
            if (jUser == null)
            {
                await next().ConfigureAwait(false);
                return;
            }

            // Trickplay opt-out (admin SpoilerBlurTrickplay=false). Checked before
            // the movie/episode branches so the progressive-reveal trickplay
            // lookup is skipped. Same rationale as the artwork tier with its
            // toggle OFF: pass the original bytes through BUT with no-store, so
            // turning protection back on takes effect on the next fetch instead
            // of a browser/proxy holding the unprotected sheet.
            if (isTrickplay && !pluginConfig.SpoilerBlurTrickplay)
            {
                RegisterNoStoreOnStarting(context.HttpContext);
                await next().ConfigureAwait(false);
                return;
            }

            // The item is guarded for this user (IsProtected); what is left is whether it is still hidden.
            if (item is MediaBrowser.Controller.Entities.Movies.Movie movie)
            {
                var movieUd = _userDataManager.GetUserData(jUser, movie);
                if (movieUd?.Played == true || _resolver.HasPlayedAnotherVersion(_userDataManager, jUser, movie.Id))
                {
                    RegisterNoStoreOnStarting(context.HttpContext);
                    await next().ConfigureAwait(false);
                    return;
                }
                // Admin opt-out for movie posters: when SpoilerKeepMoviePosters
                // is on, the Primary and Thumb image types (the movie's
                // poster surface) pass through unblurred. Chapter thumbs,
                // Screenshots, and (when SpoilerBlurArtwork is on)
                // Backdrop / Art continue to follow the protection logic.
                if (pluginConfig.SpoilerKeepMoviePosters && !isPart
                    && (string.Equals(imageType, "Primary", StringComparison.OrdinalIgnoreCase)
                        || string.Equals(imageType, "Thumb", StringComparison.OrdinalIgnoreCase)))
                {
                    RegisterNoStoreOnStarting(context.HttpContext, imageType);
                    await next().ConfigureAwait(false);
                    return;
                }
                // Progressive chapter ("Scenes" rail) blur for unwatched
                // movies in the spoiler list: chapters whose
                // StartPositionTicks are BEFORE the user's resume point
                // pass through unblurred (they've already seen those
                // scenes); chapters at-or-after the resume point blur.
                if (!isPart && string.Equals(imageType, "Chapter", StringComparison.OrdinalIgnoreCase)
                    && TryGetImageIndex(context, out var chapterIdx))
                {
                    long? watchedThroughTicks = null;
                    if (movieUd != null)
                    {
                        if (movieUd.Played) watchedThroughTicks = long.MaxValue;
                        else if (movieUd.PlaybackPositionTicks > 0) watchedThroughTicks = movieUd.PlaybackPositionTicks;
                    }
                    if (watchedThroughTicks.HasValue)
                    {
                        try
                        {
                            var chapter = _chapterManager.GetChapter(movie.Id, chapterIdx);
                            if (chapter != null
                                && chapter.StartPositionTicks < watchedThroughTicks.Value)
                            {
                                // Pre-resume-point scene — pass through.
                                // Short-cache (30s) so timeline-hover scrubbing
                                // doesn't round-trip every hover.
                                RegisterNoStoreOnStarting(context.HttpContext, imageType);
                                await next().ConfigureAwait(false);
                                return;
                            }
                        }
                        catch (Exception ex)
                        {
                            // Lookup failure — fail-CLOSED (blur all chapters
                            // by falling through). Rate-limited warn so a
                            // future Jellyfin API change is observable.
                            _resolver.WarnRateLimited(
                                "image-chapter-lookup:" + ex.GetType().FullName,
                                $"Chapter lookup failed for movie {movie.Id} idx {chapterIdx}: {ex.Message}");
                        }
                    }
                }
                // Progressive trickplay reveal, mirroring the chapter reveal
                // above: a scrubbing-preview tile SHEET whose entire timeline
                // range is before the user's resume point holds only
                // already-watched scenes, so pass it through unblurred. The
                // played case is handled earlier, so here the movie is
                // partially watched (PlaybackPositionTicks > 0). Tiles that
                // straddle or lead the resume point still blur (fail-closed).
                if (isTrickplay && !isPart
                    && movieUd != null && !movieUd.Played && movieUd.PlaybackPositionTicks > 0
                    && await TrickplayTileFullyWatchedAsync(context, movie.Id, movieUd.PlaybackPositionTicks).ConfigureAwait(false))
                {
                    RegisterNoStoreOnStarting(context.HttpContext, imageType);
                    await next().ConfigureAwait(false);
                    return;
                }
            }
            else
            {
                if (item is Episode episode)
                {
                    var userData = _userDataManager.GetUserData(jUser, episode);
                    if (userData?.Played == true)
                    {
                        // Pass-through, but force `no-store` so a watched
                        // episode's image isn't cached permanently in the
                        // user's browser. If the user later marks the
                        // episode unwatched again, the next fetch must
                        // re-evaluate through this filter.
                        //
                        // Register on Response.OnStarting BEFORE awaiting
                        // next(). For streaming FileStreamResult paths the
                        // response headers can be flushed inside next()'s
                        // execution, so a post-next() header write would
                        // be a no-op.
                        RegisterNoStoreOnStarting(context.HttpContext);
                        await next().ConfigureAwait(false);
                        return;
                    }
                    // Admin opt-out for episode thumbnails: the episode's own
                    // Primary/Thumb pass; chapter images, screenshots,
                    // backdrops and trickplay stay protected.
                    if (pluginConfig.SpoilerKeepEpisodeThumbnails
                        && !isTrickplay && !isExtra
                        && (string.Equals(imageType, "Primary", StringComparison.OrdinalIgnoreCase)
                            || string.Equals(imageType, "Thumb", StringComparison.OrdinalIgnoreCase)))
                    {
                        RegisterNoStoreOnStarting(context.HttpContext);
                        await next().ConfigureAwait(false);
                        return;
                    }
                    if (!isTrickplay && !isExtra
                        && (string.Equals(imageType, "Primary", StringComparison.OrdinalIgnoreCase)
                            || string.Equals(imageType, "Thumb", StringComparison.OrdinalIgnoreCase))
                        && !pluginConfig.SpoilerNextEpisodeStripImage
                        && _nextUnwatched.CategoryFor(
                            pluginConfig, userState, effectiveUserId, episode.SeriesId, episode.Id, episode.ParentIndexNumber, episode.IndexNumber) == SpoilerEpisodeCategory.NextEpisode)
                    {
                        RegisterNoStoreOnStarting(context.HttpContext);
                        await next().ConfigureAwait(false);
                        return;
                    }

                    // Progressive trickplay reveal for a partially-watched
                    // episode: tile sheets whose whole range is before the
                    // resume point are scenes already seen — pass them through.
                    if (isTrickplay && !isPart
                        && userData != null && userData.PlaybackPositionTicks > 0
                        && await TrickplayTileFullyWatchedAsync(context, episode.Id, userData.PlaybackPositionTicks).ConfigureAwait(false))
                    {
                        RegisterNoStoreOnStarting(context.HttpContext);
                        await next().ConfigureAwait(false);
                        return;
                    }
                }
                else if (item is Season season && !isExtra)
                {
                    // Season path: blur if S2+ and the user has watched zero
                    // episodes from this season; pass-through otherwise.
                    // Always show Season 1 (and Specials S0) so the user has some
                    // entry point. Future seasons get blurred until at least one
                    // episode is watched.
                    if (SpoilerUserResolver.SeasonAlwaysShows(season.IndexNumber))
                    {
                        await next().ConfigureAwait(false);
                        return;
                    }
                    // Poster opt-out by the admin: the season poster (Primary only) passes like a watched season.
                    var posterExempt = pluginConfig.SpoilerKeepSeasonPosters && string.Equals(imageType, "Primary", StringComparison.OrdinalIgnoreCase);
                    if (posterExempt || HasWatchedAnyEpisodeInSeason(effectiveUserId, season))
                    {
                        RegisterNoStoreOnStarting(context.HttpContext);
                        await next().ConfigureAwait(false);
                        return;
                    }
                }
            }

            // Artwork tier with the toggle OFF — pass through the original
            // bytes BUT with no-store so the browser/proxy can't keep them
            // past a future toggle-on. We still want spoiler-list artwork
            // to re-evaluate through this filter on every request.
            if (inArtwork && pluginConfig.SpoilerBlurArtwork != true)
            {
                RegisterNoStoreOnStarting(context.HttpContext);
                await next().ConfigureAwait(false);
                return;
            }

            // Cache key incorporates the blur mode (so toggling between "blur"
            // and "hide" doesn't serve stale entries from the wrong mode) and
            // the intensity; RenderCacheKey adds a digest of the bytes Jellyfin
            // serves, the render's only other input.
            var spoilerMode = string.Equals(pluginConfig.SpoilerBlurMode, "hide", StringComparison.OrdinalIgnoreCase)
                ? "hide" : "blur";
            var cacheKey = pluginConfig.SpoilerBlurIntensity.ToString(System.Globalization.CultureInfo.InvariantCulture)
                + ":" + spoilerMode;

            // The copy a browser asks about may be the clear one from before the guard. Jellyfin must not confirm it: it knows
            // no guard, and east of UTC it takes any copy for new enough (it reads the date as the server's local time).
            context.HttpContext.Request.Headers.Remove(HeaderNames.IfNoneMatch);
            context.HttpContext.Request.Headers.Remove(HeaderNames.IfModifiedSince);

            var executed = await next().ConfigureAwait(false);
            if (executed.Exception != null && !executed.ExceptionHandled) return;

            var originalResult = executed.Result;
            var holdsSlot = false;
            try
            {
                // Before the slot is taken: a wait for Jellyfin's own writer needs none.
                if (originalResult is PhysicalFileResult { FileName: { Length: > 0 } file } && File.Exists(file))
                {
                    await SettledFile.WaitAsync(file, Clock, executed.HttpContext.RequestAborted).ConfigureAwait(false);
                }

                await _decodeSlots.WaitAsync(executed.HttpContext.RequestAborted).ConfigureAwait(false);
                holdsSlot = true;
                if (spoilerMode == "hide")
                {
                    await ReplaceWithStockCardAsync(executed, pluginConfig.SpoilerBlurIntensity, cacheKey, imageType, item, isExtra, userState).ConfigureAwait(false);
                }
                else
                {
                    await ReplaceWithBlurredAsync(executed, pluginConfig.SpoilerBlurIntensity, cacheKey, imageType).ConfigureAwait(false);
                }
            }
            catch (OperationCanceledException) when (!holdsSlot)
            {
                // The client left while waiting for the file or a decode slot: nothing was read. Never the original.
                executed.Result = new FileContentResult(_blurService.HardcodedFallbackJpeg, "image/jpeg");
            }
            catch (Exception ex)
            {
                _logger.Error($"[SpoilerGuard] Post-processing failed for episode {itemId} ({imageType}, {spoilerMode}): {ex.Message}");

                // Fail CLOSED in BOTH modes. An exception thrown before
                // ReplaceWith*Async assigned executed.Result (e.g. ExtractBytesAsync
                // stream-copy IOException, OOM on a 4K backdrop decode, or an
                // ObjectDisposedException on a cancelled request) would otherwise
                // let MVC write the original FileStreamResult body — leaking the
                // spoiler image. Force the hardcoded fallback so the fail-closed
                // invariant holds structurally regardless of mode or where in the
                // pipeline the failure occurred (blur mode is NOT exempt: a
                // best-effort blur must still never serve the original bytes).
                if (!executed.HttpContext.Response.HasStarted)
                {
                    try
                    {
                        executed.Result = new FileContentResult(_blurService.HardcodedFallbackJpeg, "image/jpeg");
                        ApplyNoStoreToResponse(executed.HttpContext);
                    }
                    catch (Exception fallbackEx)
                    {
                        _logger.Error($"[SpoilerGuard] Fail-closed fallback assignment failed for {itemId}: {fallbackEx.Message}");
                    }
                }
            }
            finally
            {
                if (holdsSlot) _decodeSlots.Release();
                // MVC normally disposes FileStreamResult streams while executing the
                // result. Replacing that result transfers ownership to this filter;
                // otherwise every protected stream response leaks its file handle.
                if (!ReferenceEquals(originalResult, executed.Result) && originalResult is FileStreamResult streamResult)
                {
                    try { await streamResult.FileStream.DisposeAsync().ConfigureAwait(false); }
                    catch (Exception ex) { _logger.Warning($"[SpoilerGuard] Source stream cleanup failed: {ex.Message}"); }
                }
            }
        }

        // When an item that SHOULD be considered for blur (user has the
        // series enabled) takes a pass-through code path — watched, blur
        // failed, item not yet resolvable, etc. — strip 1-year public
        // caching. Uses the SAME header set as the blurred-response path
        // (`private, no-store, max-age=0, must-revalidate` + drop ETag /
        // Last-Modified) because `private, no-cache` still permits 304
        // revalidation and reuse of the cached unblurred bytes — defeating
        // the whole point of the pass-through scrub.
        //
        // For paths where the response has already begun streaming (the
        // watched-pass-through case after `next()`), we register on
        // `Response.OnStarting` so the override runs JUST BEFORE headers
        // flush.
        private void ApplyNoStoreToResponse(Microsoft.AspNetCore.Http.HttpContext httpContext)
        {
            try
            {
                if (httpContext.Response.HasStarted)
                {
                    // Response already flushed — too late to mutate
                    // headers. Surface so operators can diagnose when the
                    // cache-scrub silently fails for streaming results.
                    // Rate-limited so a misbehaving response shape doesn't
                    // spam logs on every image fetch.
                    _resolver.WarnRateLimited(
                        "no-store-already-started",
                        "ApplyNoStoreToResponse called after Response.HasStarted=true; cache headers NOT applied. Cache-scrub may not have taken effect for this code path. (For watched-pass-through, use RegisterNoStoreOnStarting BEFORE awaiting next() instead.)");
                    return;
                }
                ApplyNoStoreHeadersDirect(httpContext);
            }
            catch (Exception ex)
            {
                // Don't silently swallow; surface so operators can
                // diagnose when the cache headers aren't actually
                // being applied.
                _logger.Warning($"[SpoilerGuard] ApplyNoStoreToResponse failed: {ex.Message}");
            }
        }

        // Registers an OnStarting callback that overrides the cache headers
        // immediately before MVC writes them. Use this for pass-through
        // paths that occur AFTER awaiting `next()` for streaming results
        // where the response may already be on its way out.
        private void RegisterNoStoreOnStarting(Microsoft.AspNetCore.Http.HttpContext httpContext, string imageType = "")
        {
            try
            {
                httpContext.Items[NoStoreHttpContextItem] = true;
                if (httpContext.Response.HasStarted)
                {
                    return;
                }
                httpContext.Response.OnStarting(() =>
                {
                    try { ApplyNoStoreHeadersDirect(httpContext, imageType); }
                    catch (Exception ex) { _logger.Warning($"[SpoilerGuard] OnStarting no-store override failed: {ex.Message}"); }
                    return Task.CompletedTask;
                });
            }
            catch (Exception ex)
            {
                _logger.Warning($"[SpoilerGuard] RegisterNoStoreOnStarting failed: {ex.Message}");
            }
        }

        private static void ApplyNoStoreHeadersDirect(Microsoft.AspNetCore.Http.HttpContext httpContext, string imageType = "")
        {
            httpContext.Items[NoStoreHttpContextItem] = true;
            var headers = httpContext.Response.Headers;
            // Chapter / scene preview images render in a hover-tooltip on
            // the player timeline. Strict no-store made every hover round-
            // trip and produced a visible "gray box → image swap" jank as
            // the browser had no cached copy. Allow a short private cache
            // (30s) for chapter images so subsequent hovers within the
            // same session are instant. Trade-off: a watched-state change
            // (e.g. user advances past a chapter) re-renders within 30s
            // instead of immediately — acceptable for Spoiler Guard UX.
            // Other image types keep strict no-store: posters / thumbs
            // change blur status on a per-watch event, where caching past
            // a state change would defeat the feature.
            var isChapter = string.Equals(imageType, "Chapter", StringComparison.OrdinalIgnoreCase);
            headers["Cache-Control"] = isChapter
                ? "private, max-age=30, must-revalidate"
                : "private, no-store, max-age=0, must-revalidate";
            headers.Remove("ETag");
            headers.Remove("Last-Modified");
        }

        // Jellyfin's web client puts the image's tag into the address, and that changes with a guard (SpoilerFieldStripFilter
        // marks it wherever an answer names an image that can be covered). Without it the address stays, and Jellyfin calls the
        // picture public: a proxy told to keep pictures for a set time (nginx with proxy_cache_valid) then hands the clear one to
        // whoever guards the title. A browser asks anyway: Jellyfin sends an Age. A version that carries Spoiler Guard's own
        // "sb-" token was handed out with a guarded answer and comes back unchanged when the guard does: the clear picture of
        // a paused account or a switched off title must not be kept under it, or it is shown again once the guard is on.
        private static bool HasVersion(ActionExecutingContext context)
            => context.ActionArguments.TryGetValue("tag", out var tag) && tag is string { Length: > 0 } version
                && ImageTagDecoration.Parse(version).CacheBust == null;

        // Only the browser keeps a copy, and asks whether it still holds: "not modified" for an open image, the protected one once it is guarded.
        private static void RegisterAskFirstOnStarting(Microsoft.AspNetCore.Http.HttpContext httpContext)
            => httpContext.Response.OnStarting(() =>
            {
                httpContext.Response.Headers.CacheControl = "private, no-cache";
                return Task.CompletedTask;
            });

        // User resolution (ClaimsPrincipal, then session-by-IP with shared-IP
        // disambiguation) lives in SpoilerUserResolver — see
        // ResolveCandidateUserIds / ScanActiveSessionUsers.
        private static bool IsImageAction(ActionExecutingContext context)
        {
            var rv = context.ActionDescriptor.RouteValues;
            if (rv == null) return false;
            if (!rv.TryGetValue("controller", out var controller) || controller == null) return false;
            if (!rv.TryGetValue("action", out var action) || action == null) return false;
            if (string.Equals(controller, ImageController, StringComparison.OrdinalIgnoreCase))
            {
                return _imageActions.Contains(action);
            }
            // Trickplay tiles. Same image-mutation pipeline; the tile is
            // just a JPEG of stitched-together thumbnails.
            if (string.Equals(controller, TrickplayController, StringComparison.OrdinalIgnoreCase))
            {
                return string.Equals(action, "GetTrickplayTileImage", StringComparison.OrdinalIgnoreCase);
            }
            return false;
        }

        private static bool IsTrickplayRoute(ActionExecutingContext context)
        {
            var rv = context.ActionDescriptor.RouteValues;
            if (rv == null) return false;
            if (!rv.TryGetValue("controller", out var c) || c == null) return false;
            return string.Equals(c, TrickplayController, StringComparison.OrdinalIgnoreCase);
        }

        private static bool TryGetItemId(ActionExecutingContext context, out Guid itemId)
        {
            itemId = Guid.Empty;
            if (!context.ActionArguments.TryGetValue("itemId", out var raw)) return false;
            switch (raw)
            {
                case Guid g when g != Guid.Empty:
                    itemId = g;
                    return true;
                case string s when Guid.TryParse(s, out var parsed) && parsed != Guid.Empty:
                    itemId = parsed;
                    return true;
                default:
                    return false;
            }
        }

        private static bool TryGetImageType(ActionExecutingContext context, out string imageType)
        {
            imageType = string.Empty;
            if (!context.ActionArguments.TryGetValue("imageType", out var raw) || raw == null) return false;
            // Jellyfin's ImageType is an enum; ToString() yields the member name (Primary, Thumb, etc.).
            imageType = raw.ToString() ?? string.Empty;
            return imageType.Length > 0;
        }

        // Reads the imageIndex action arg for chapter image requests
        // (`/Items/{id}/Images/Chapter/{index}`).
        private static bool TryGetImageIndex(ActionExecutingContext context, out int imageIndex)
        {
            imageIndex = 0;
            if (!context.ActionArguments.TryGetValue("imageIndex", out var raw) || raw == null) return false;
            if (raw is int i) { imageIndex = i; return true; }
            return int.TryParse(raw.ToString(), out imageIndex);
        }

        // Exclusive END time (in ticks) of the trickplay tile SHEET being
        // requested (route GetTrickplayTileImage(itemId, width, index)), or null
        // if it can't be determined. A `width` sheet packs TileWidth*TileHeight
        // thumbnails, each `Interval` ms apart, so tile N covers the timeline
        // range [N*perSheet*Interval, (N+1)*perSheet*Interval) ms. Resolves
        // ITrickplayManager from the request scope (this filter is a singleton;
        // the manager is request-scoped) rather than via constructor injection.
        private static async Task<long?> TryGetTrickplayTileEndTicksAsync(ActionExecutingContext context, Guid itemId)
        {
            if (!context.ActionArguments.TryGetValue("width", out var wRaw) || wRaw == null) return null;
            if (!context.ActionArguments.TryGetValue("index", out var iRaw) || iRaw == null) return null;
            if (!int.TryParse(wRaw.ToString(), out var width)) return null;
            if (!int.TryParse(iRaw.ToString(), out var tileIndex) || tileIndex < 0) return null;

            if (context.HttpContext.RequestServices.GetService(typeof(ITrickplayManager)) is not ITrickplayManager mgr)
                return null;

            var resolutions = await mgr.GetTrickplayResolutions(itemId).ConfigureAwait(false);
            if (resolutions == null || !resolutions.TryGetValue(width, out var info)) return null;

            long perSheet = (long)info.TileWidth * info.TileHeight;
            if (perSheet <= 0 || info.Interval <= 0) return null;
            long endMs = (tileIndex + 1L) * perSheet * info.Interval;
            return endMs * TimeSpan.TicksPerMillisecond;
        }

        // True when the requested trickplay tile sheet's timeline range lies
        // ENTIRELY at or before the user's resume point — i.e. every thumbnail
        // in it is a scene already watched, so it's safe to pass through
        // unblurred. Fail-CLOSED (returns false → blur) on any lookup failure
        // or a tile that straddles / is ahead of the resume point.
        private async Task<bool> TrickplayTileFullyWatchedAsync(ActionExecutingContext context, Guid itemId, long watchedThroughTicks)
        {
            try
            {
                var tileEnd = await TryGetTrickplayTileEndTicksAsync(context, itemId).ConfigureAwait(false);
                return tileEnd.HasValue && tileEnd.Value <= watchedThroughTicks;
            }
            catch (Exception ex)
            {
                _resolver.WarnRateLimited(
                    "image-trickplay-lookup:" + ex.GetType().FullName,
                    $"Trickplay lookup failed for {itemId}: {ex.Message}");
                return false;
            }
        }

        // Does this candidate's spoiler state protect the item's images? Used to
        // pick the effective user when a shared-IP request yields several
        // candidates: of those that protect the item the one who has seen the
        // least of it wins, so an anonymous request never leaks an opted-in user's artwork. A guarded
        // series shows its own art, and so does a collection: they are the way in.
        // Its extras do not.
        private bool IsProtected(UserSpoilerBlur userState, BaseItem item, bool isExtra)
            => (isExtra || item is not Series) && _resolver.IsGuarded(userState, item);

        /// <summary>How much of an item somebody who guards it has seen, only to compare them: nothing, up to a point, all of it.</summary>
        private long SeenOf(PluginConfiguration config, UserSpoilerBlur state, Guid userId, BaseItem item, string imageType)
        {
            if (_identities.Get(userId) is not { } user) return long.MaxValue; // nobody who could be asking
            if (item is Season season) return HasWatchedAnyEpisodeInSeason(userId, season) ? 1 : 0;
            if (item is not (MediaBrowser.Controller.Entities.Movies.Movie or Episode)) return 0;
            var data = _userDataManager.GetUserData(user, item);
            if (data?.Played == true || (item is not Episode && _resolver.HasPlayedAnotherVersion(_userDataManager, user, item.Id))) return long.MaxValue;
            // Having begun it opens chapters and previews up to there, but not the item's own picture.
            var ownPicture = string.Equals(imageType, "Primary", StringComparison.OrdinalIgnoreCase) || string.Equals(imageType, "Thumb", StringComparison.OrdinalIgnoreCase);
            if (!ownPicture && data?.PlaybackPositionTicks > 0) return data.PlaybackPositionTicks;
            // The next one to watch may keep its picture, so somebody who is not that far has seen less.
            return item is Episode episode && !config.SpoilerNextEpisodeStripImage
                && _nextUnwatched.CategoryFor(config, state, userId, episode.SeriesId, episode.Id, episode.ParentIndexNumber, episode.IndexNumber) == SpoilerEpisodeCategory.NextEpisode ? 1 : 0;
        }

        // A personal reveal applies only to its own image types. Null and true follow the administrator.
        private static bool ShowsByChoice(SpoilerBlurUserPrefs? prefs, BaseItem item, bool isExtra, bool isTrickplay, string imageType)
            => isTrickplay
                ? prefs?.HideTrickplay == false
                : item is Episode && !isExtra
                    ? prefs?.HideEpisodeThumbnails == false && (string.Equals(imageType, "Primary", StringComparison.OrdinalIgnoreCase)
                        || string.Equals(imageType, "Thumb", StringComparison.OrdinalIgnoreCase))
                    : prefs?.HideSeasonPosters == false && item is Season season && !isExtra && !SpoilerUserResolver.SeasonAlwaysShows(season.IndexNumber)
                        && string.Equals(imageType, "Primary", StringComparison.OrdinalIgnoreCase);

        // Fail CLOSED (assume not watched → BLUR) when Jellyfin cannot say, e.g. while a burst of season images
        // overwhelms its database. A failed answer is not kept, so the next request asks again.
        private bool HasWatchedAnyEpisodeInSeason(Guid userId, Season season)
            => _resolver.KnownWatched("image filter", season.Id, () => _nextUnwatched.StartedSeasonsOf(userId, [season.SeriesId]).GetValueOrDefault(season.SeriesId)?.Contains(season.Id) == true);

        // Stock-card replacement path. Used when SpoilerBlurMode == "hide".
        // Instead of returning a flat dark-grey rectangle, try a "safe
        // parent" art image first so the user gets a visually-consistent
        // grid of "this show / this franchise" art rather than a sea of
        // blank dark cards. The parent image type is picked by source
        // aspect to avoid distortion:
        //   Episode, extra (16:9 thumb) → Series Backdrop (16:9)
        //   Season (2:3 poster)         → Series Primary (2:3)
        //   Movie via Collection (2:3)  → Collection Primary (2:3)
        // When no safe parent art exists (movie directly opted in, series
        // without a Backdrop, etc.) the fallback chain is: blur the original →
        // a flat dark stock card → the pre-encoded #101010 fallback JPEG (only
        // if Skia itself fails). Mirrors ReplaceWithBlurredAsync's no-store policy.
        private async Task ReplaceWithStockCardAsync(
            ActionExecutedContext executed,
            int sigma,
            string cacheKey,
            string imageType,
            MediaBrowser.Controller.Entities.BaseItem item,
            bool isExtra,
            UserSpoilerBlur userState)
        {
            if (executed.Result == null) return;
            if (string.Equals(executed.HttpContext.Request.Method, "HEAD", StringComparison.OrdinalIgnoreCase))
            {
                ApplyNoStoreToResponse(executed.HttpContext);
                return;
            }

            var (originalBytes, _, tooLarge) = await ExtractBytesAsync(executed.Result).ConfigureAwait(false);
            if (tooLarge)
            {
                ServeTooLargePlaceholder(executed);
                return;
            }
            if (originalBytes == null || originalBytes.Length == 0)
            {
                ServeNoImage(executed);
                return;
            }

            var parentBytes = TryGetParentArtBytes(item, isExtra, userState, originalBytes);
            if (parentBytes != null && parentBytes.Length > 0)
            {
                executed.Result = new FileContentResult(parentBytes, "image/jpeg");
                if (executed.HttpContext.Response.HasStarted) return;
                ApplyNoStoreHeadersDirect(executed.HttpContext, imageType);
                return;
            }

            // No safe parent art available (e.g. movie directly opted in,
            // series without a Backdrop, season without a Series Primary).
            // Fall back to a blur of the original bytes so the card still
            // has content rather than rendering as a flat dark "broken"
            // tile. Visually consistent with what the user would see in
            // blur-mode for the same item.
            var blurred = _blurService.Blur(originalBytes, sigma, RenderCacheKey(cacheKey, originalBytes));
            if (blurred != null)
            {
                executed.Result = new FileContentResult(blurred, "image/jpeg");
                if (executed.HttpContext.Response.HasStarted) return;
                ApplyNoStoreHeadersDirect(executed.HttpContext, imageType);
                return;
            }

            // Not cached (null key), as in blur mode: the blur may have failed
            // for a passing reason (memory), and the render key is shared by
            // every user who gets these bytes, so a cached dark card would
            // stand in for their blur until evicted.
            var stock = _blurService.StockCard(originalBytes, null);
            if (stock == null)
            {
                // Skia render failed on a flat-fill — practically unreachable
                // (Jellyfin's whole image pipeline shares the same Skia copy)
                // but the hide-mode spoiler contract is "never serve original
                // bytes through this path". Fall back to the pre-encoded
                // 16x16 #101010 JPEG so the invariant is structural, not
                // dependent on Skia liveness.
                executed.Result = new FileContentResult(_blurService.HardcodedFallbackJpeg, "image/jpeg");
                ApplyNoStoreToResponse(executed.HttpContext);
                return;
            }

            executed.Result = new FileContentResult(stock, "image/jpeg");
            if (executed.HttpContext.Response.HasStarted) return;
            ApplyNoStoreHeadersDirect(executed.HttpContext, imageType);
        }

        private async Task ReplaceWithBlurredAsync(ActionExecutedContext executed, int sigma, string cacheKey, string imageType = "")
        {
            if (executed.Result == null) return;

            // HEAD requests carry no body — pass through.
            if (string.Equals(executed.HttpContext.Request.Method, "HEAD", StringComparison.OrdinalIgnoreCase))
            {
                ApplyNoStoreToResponse(executed.HttpContext);
                return;
            }

            var (originalBytes, _, tooLarge) = await ExtractBytesAsync(executed.Result).ConfigureAwait(false);
            if (tooLarge)
            {
                ServeTooLargePlaceholder(executed);
                return;
            }
            if (originalBytes == null || originalBytes.Length == 0)
            {
                ServeNoImage(executed);
                return;
            }

            var blurred = _blurService.Blur(originalBytes, sigma, RenderCacheKey(cacheKey, originalBytes));
            if (blurred == null)
            {
                // Blur failed, and we already consumed the source stream during
                // ExtractBytesAsync, so we MUST write a complete body — but it
                // must NEVER be the original spoiler bytes (fail CLOSED, same as
                // hide mode). Fall back to a stock card sized to the original
                // (keeps the grid from shifting), then the hardcoded JPEG if even
                // that fails. Not cached (null key) since this is a transient
                // error path. Force `no-store`.
                var fallback = _blurService.StockCard(originalBytes, null) ?? _blurService.HardcodedFallbackJpeg;
                executed.Result = new FileContentResult(fallback, "image/jpeg");
                ApplyNoStoreToResponse(executed.HttpContext);
                return;
            }

            // We always re-encode as JPEG (the blur service does), so set the
            // content type explicitly. Cache-Control: private, no-store keeps
            // clients from holding the blurred copy after the user marks the
            // episode watched or disables Spoiler Guard for the series.
            // Chapter images get a short browser-cache window via
            // ApplyNoStoreHeadersDirect so timeline-hover preview thumbs
            // don't round-trip on every cursor move.
            executed.Result = new FileContentResult(blurred, "image/jpeg");

            if (executed.HttpContext.Response.HasStarted) return;
            ApplyNoStoreHeadersDirect(executed.HttpContext, imageType);
        }

        // TooLarge: the source is over ImageBlurService.MaxSourceBytes and was not read to its end
        // (Jellyfin 12.4 answers an image request without a size with the original file).
        private static async Task<(byte[]? Bytes, string? ContentType, bool TooLarge)> ExtractBytesAsync(IActionResult result)
        {
            switch (result)
            {
                case FileContentResult fcr:
                    return fcr.FileContents.LongLength > ImageBlurService.MaxSourceBytes
                        ? (null, fcr.ContentType, true)
                        : (fcr.FileContents, fcr.ContentType, false);

                case FileStreamResult fsr:
                    if (fsr.FileStream == null) return (null, fsr.ContentType, false);
                    using (var ms = new MemoryStream())
                    {
                        var buffer = new byte[81920];
                        int read;
                        while ((read = await fsr.FileStream.ReadAsync(buffer).ConfigureAwait(false)) > 0)
                        {
                            if (ms.Length + read > ImageBlurService.MaxSourceBytes) return (null, fsr.ContentType, true);
                            ms.Write(buffer, 0, read);
                        }
                        return (ms.ToArray(), fsr.ContentType, false);
                    }

                case PhysicalFileResult pfr:
                    return await ReadFileAsync(pfr.FileName, pfr.ContentType).ConfigureAwait(false);

                case VirtualFileResult vfr:
                    return await ReadFileAsync(vfr.FileName, vfr.ContentType).ConfigureAwait(false);

                default:
                    return (null, null, false);
            }
        }

        private static async Task<(byte[]? Bytes, string? ContentType, bool TooLarge)> ReadFileAsync(string? path, string? contentType)
        {
            if (string.IsNullOrEmpty(path) || !File.Exists(path)) return (null, contentType, false);
            if (new FileInfo(path).Length > ImageBlurService.MaxSourceBytes) return (null, contentType, true);
            return (await File.ReadAllBytesAsync(path).ConfigureAwait(false), contentType, false);
        }

        // Nothing to blur was read. A file that is missing or empty now can be the whole image by the time MVC
        // sends it (Jellyfin rewrites its resized images in place), and another plugin's redirect leads to the image
        // itself, so a placeholder goes out instead. A result that carries no image (404, 304) stays as it is.
        private void ServeNoImage(ActionExecutedContext executed)
        {
            if (executed.Result is not (IStatusCodeActionResult or EmptyResult))
            {
                _resolver.WarnRateLimited(
                    "image-unreadable",
                    $"A protected image could not be read (its file is empty or missing, or another plugin answered: {executed.Result!.GetType().Name}), so a placeholder is served in its place.");
                executed.Result = new FileContentResult(_blurService.HardcodedFallbackJpeg, "image/jpeg");
            }
            else
            {
                MaybeWarnShapeMismatch(executed.Result!);
            }

            ApplyNoStoreToResponse(executed.HttpContext);
        }

        // A source too large to read is neither decoded nor passed through: a placeholder goes out.
        private void ServeTooLargePlaceholder(ActionExecutedContext executed)
        {
            _resolver.WarnRateLimited(
                "image-too-large",
                $"A protected image is larger than {ImageBlurService.MaxSourceBytes / (1024 * 1024)} MiB, so a placeholder is served in its place.");
            executed.Result = new FileContentResult(_blurService.HardcodedFallbackJpeg, "image/jpeg");
            ApplyNoStoreToResponse(executed.HttpContext);
        }

        // Render-cache key for the blur of one original: the request's mode
        // and intensity key plus a SHA-256 digest of the bytes Jellyfin
        // served. The render is a function of those bytes and the intensity
        // alone, so every user, watched state and JE tag decoration
        // that gets the same bytes shares one entry, while anything that
        // changes the bytes gets its own: another size, format (Jellyfin
        // negotiates it per client), drawn indicator, image version or media
        // source, a replaced image, or a read of a file Jellyfin was still
        // writing.
        private static string RenderCacheKey(string cacheKey, byte[] original)
            => cacheKey + ":" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(original));

        private void MaybeWarnShapeMismatch(IActionResult result)
        {
            var key = result?.GetType().FullName ?? "(null)";
            if (!_warnedShape.TryAdd(key, true)) return;
            _logger.Warning($"[SpoilerGuard] Image action produced an unrecognized result type ({key}); blur is no-op for this shape. Re-warns hourly. Likely a Jellyfin upgrade changed the image controller's return type.");
        }
    }
}
