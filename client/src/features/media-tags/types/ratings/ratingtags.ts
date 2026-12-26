import type { MediaTagsContext } from '../../host';
import { finite, isRecord, own, record, tmdbIdOf, type JsonRecord } from '../../pipeline/dto';
import type { TagCtx, TagSpec } from '../../pipeline/contract';
import type { ScopeId } from '../../pipeline/scopes';

interface RatingScope { userKey: string; pluginKey: string }
/** Values may come from an older stored shape, so they stay unknown until the rating rules read them. */
interface RatingView { tmdb: unknown; critic: unknown; ratings?: unknown }
const SCOPE_OF_KEY: Readonly<Record<string, ScopeId>> = { ratingTagsOnMovies: 'movies', ratingTagsOnSeries: 'series', ratingTagsOnSeasons: 'seasons', ratingTagsOnEpisodes: 'episodes',
    ratingTagsOnContinueWatching: 'continueWatching', ratingTagsOnNextUp: 'nextUp' };
// /js/tags/ratingtags.js
// Jellyfin Rating Tags - Display ordered Jellyfin and MDBList scores on posters.
// A spec over the core tag-renderer factory (js/core/tag-renderer-base.js),
// which owns the cache/ignore/tagged/CSS/reinitialize plumbing. This module
// supplies only the rating-specific parts: rating normalization, the chip
// markup, and the synthetic items handed to the user-review tag module.
export function createRatingTags(ctx: MediaTagsContext) {
    const JE = ctx.core;

    const logPrefix = '🪼 Jellyfin Enhanced: Rating Tags:';
    const containerClass = 'rating-overlay-container';
    const tagClass = 'rating-tag';
    // How long a batch answer given while the server was still fetching named-source scores counts as a hit.
    const PENDING_RETRY_MS = 60 * 1000;
    // A batch answer is never kept past the time the server gave for asking again (RatingsRefreshAt).

    /**
     * Normalize a raw critic rating to a 0-100 integer percentage.
     * @param raw - Raw critic rating value.
     * @returns Normalized percentage or null if invalid.
     */
    function normalizeCriticPercent(raw: unknown): number|null {
        if (raw === null || raw === undefined) return null;
        const num = Number(raw);
        if (!Number.isFinite(num)) return null;
        return Math.max(0, Math.min(100, Math.round(num)));
    }

    // Where rating tags may render. Item types gate on the card's Jellyfin
    // type; the two home rows gate on the row the card sits in (resolved by
    // the Remove-from-Home module's row detector). Each resolves user override
    // -> admin default -> true, so an install that has never touched these
    // renders exactly as before.
    const ITEM_TYPE_SCOPES: Readonly<Record<string, RatingScope>> = {
        Movie: { userKey: 'ratingTagsOnMovies', pluginKey: 'RatingTagsOnMovies' },
        Series: { userKey: 'ratingTagsOnSeries', pluginKey: 'RatingTagsOnSeries' },
        Season: { userKey: 'ratingTagsOnSeasons', pluginKey: 'RatingTagsOnSeasons' },
        Episode: { userKey: 'ratingTagsOnEpisodes', pluginKey: 'RatingTagsOnEpisodes' },
    };
    const HOME_ROW_SCOPES: Readonly<Record<string, RatingScope>> = {
        continuewatching: { userKey: 'ratingTagsOnContinueWatching', pluginKey: 'RatingTagsOnContinueWatching' },
        nextup: { userKey: 'ratingTagsOnNextUp', pluginKey: 'RatingTagsOnNextUp' },
    };
    const HOME_ROW_SCOPE_LIST = Object.values(HOME_ROW_SCOPES);

    /**
     * Resolve one scope switch: user override, then admin default, then on.
     * */
    function isScopeEnabled(scope: {userKey: string, pluginKey: string}): boolean {
        // The shared "Where to show" rule (core/tag-renderer-base.js tagScopes): personal, then the administrator.
        const id = own(SCOPE_OF_KEY, scope.userKey);
        if (id && JE.core?.tagScopes) return JE.core.tagScopes.allows('rating', id);
        const u = JE.currentSettings?.[scope.userKey];
        if (typeof u === 'boolean') return u;
        const a = JE.pluginConfig?.[scope.pluginKey];
        return typeof a === 'boolean' ? a : true;
    }

    /**
     * True when rating tags are switched off for this card, either by its item
     * type or by the home row it is displayed in. Types outside the four
     * scoped ones (BoxSet, Video) and unrecognised rows are never excluded.
     * The card's own data-type wins over the fetched item's type: a Next Up
     * episode card borrows its series artwork, so the pipeline resolves (and
     * caches) the SERIES item for it, yet what the user sees is an episode.
     * @param el - The render target (or any element inside the card).
     * @param type - Fetched item type, used when the card carries no data-type.
     * */
    function isExcludedByScope(el: HTMLElement, type: unknown): boolean {
        const itemType = el.closest('[data-type]')?.getAttribute('data-type') || (typeof type === 'string' ? type : null);
        const typeScope = itemType ? own(ITEM_TYPE_SCOPES, itemType) : null;
        if (typeScope && !isScopeEnabled(typeScope)) return true;
        // Row detection classifies the card's home section and, on native
        // rows, primes the user's home-section preferences with a fetch, so
        // only pay for it once a row switch is actually off.
        if (typeof JE.detectCardRowSurface === 'function'
            && HOME_ROW_SCOPE_LIST.some((scope) => !isScopeEnabled(scope))) {
            const rowScope = own(HOME_ROW_SCOPES, JE.detectCardRowSurface(el));
            if (rowScope && !isScopeEnabled(rowScope)) return true;
        }
        return false;
    }

    // The review chips (userreviewtags.js) update cards outside this renderer
    // when the review averages change; they use the same scope rule so a card
    // this renderer leaves bare never gets a chip.
    JE.isRatingTagExcludedByScope = isExcludedByScope;

    /**
     * True while rating suppression is only the fail-closed default because
     * Spoiler Guard's per-user state request is still in flight (see
     * shouldSuppressRatingTag). Such cards get NOTHING yet — not even the
     * user-review chip, whose overlay would make the card look finished — so
     * the rescan Spoiler Guard runs once its state loads renders them
     * properly. After a FAILED load suppression stays (with the chip) until
     * a retried load succeeds and rescans.
     * */
    function isSuppressionPending(): boolean {
        try {
            const sg = ctx.peer('spoilerBlur');
            if (!sg || JE.pluginConfig?.SpoilerBlurEnabled !== true) return false;
            if (typeof sg.isLoaded === 'function') return sg.isLoaded() !== true;
            return typeof sg.isLoadOk === 'function' && sg.isLoadOk() !== true;
        } catch {
            return false;
        }
    }

    /**
     * True when the community/critic rating tag must be SUPPRESSED because the
     * item is (or belongs to) a Spoiler-Guarded series and ratings are being
     * hidden for this user. Series suppress their own card; Seasons and unwatched
     * Episodes would otherwise leak the series rating via the parent-series
     * fallback (the server strips their own rating). Watched episodes reveal
     * normally, matching the server strip which only strips unwatched. Gated on
     * ratings actually being stripped (SpoilerStripRatings !== false and
     * HideRatings !== false) and on the master switch + JE.spoilerBlur being
     * present; everything else returns false.
     * @param item - Jellyfin item DTO (or synthetic {Type, Id, SeriesId, UserData}).
     * */
    function shouldSuppressRatingTag(item: JsonRecord): boolean {
        try {
            if (!item) return false;
            if (!JE.pluginConfig || JE.pluginConfig.SpoilerBlurEnabled !== true) return false;
            // Only when ratings are truly being hidden for this user.
            if (JE.pluginConfig.SpoilerStripRatings === false) return false;
            const sg = ctx.peer('spoilerBlur');
            if (!sg || typeof sg.isEnabledFor !== 'function') return false;
            if (typeof sg.getUserPrefs === 'function') {
                if (sg.getUserPrefs()?.HideRatings === false) return false; // user opted to keep ratings
            }
            // Fail CLOSED while Spoiler Guard state hasn't authoritatively loaded
            // (initial GET in flight or failed): the enabled-series set isn't
            // trustworthy yet, so suppress on any guardable surface rather than
            // flash a guarded show's rating. Mirrors reviews.js isLoadOk gate.
            const stateReady = typeof sg.isLoadOk === 'function' ? sg.isLoadOk() === true : true;
            if (item.Type === 'Series') {
                if (!item.Id) return false;
                return stateReady ? sg.isEnabledFor(item.Id) === true : true;
            }
            if (item.Type === 'Season') {
                if (!item.SeriesId) return false;
                return stateReady ? sg.isEnabledFor(item.SeriesId) === true : true;
            }
            if (item.Type === 'Episode') {
                // Watched episode is no longer a spoiler — reveal its rating.
                if (record(item.UserData).Played === true) return false;
                if (!item.SeriesId) return false;
                return stateReady ? sg.isEnabledFor(item.SeriesId) === true : true;
            }
            return false;
        } catch (e) {
            // Unexpected failure: fail CLOSED when Spoiler Guard is enabled
            // (suppress) rather than risk revealing a guarded rating.
            return !!(JE.pluginConfig && JE.pluginConfig.SpoilerBlurEnabled === true);
        }
    }

    /**
     * Retrieve a cached rating entry from localStorage or hot cache.
     * @param ctx - Factory context.
     * @param itemId - Jellyfin item ID.
     * @returns Cached rating or null.
     */
    function getCachedEntry(ctx: TagCtx, itemId: string): (JsonRecord & RatingView) | null {
        const entry = ctx.getPersistent(itemId) ?? ctx.hot?.get(itemId);
        if (!entry) return null;
        // An answer counts only until the server said to ask again (scores still on their way, a retry after
        // a failed refresh, or the end of MDBList's lifetime for the scores it has).
        const refreshAt = isRecord(entry) ? finite(entry.refreshAt) : null;
        if (refreshAt !== null && Date.now() >= refreshAt) return null;
        if (typeof entry === 'string' || typeof entry === 'number') {
            return { tmdb: String(entry), critic: null };
        }
        if (isRecord(entry)) {
            // Kept while the user-review chip was off, or by an older version: its series was not looked up.
            if (showsUserReviews() && entry.reviewed !== true && (entry.sgType === 'Season' || entry.sgType === 'Episode')) return null;
            return {
                ...entry,
                tmdb: entry.tmdb ?? null,
                critic: entry.critic ?? null
            };
        }
        return null;
    }

    /**
     * Store a rating entry in both localStorage cache and hot cache.
     * @param ctx - Factory context.
     * @param itemId - Jellyfin item ID.
     * @param rating - Rating data to cache.
     * */
    function setCachedEntry(ctx: TagCtx, itemId: string, rating: JsonRecord): void {
        ctx.setPersistent(itemId, rating);
        ctx.hot?.set(itemId, rating);
    }

    /**
     * Create ordered source chips before the shared layout applies density and caps.
     * @param ctx - Factory context.
     * @param el - The card container to receive the rating overlay.
     * @param rating - Rating data to display.
     * */
    function applyRatingTag(ctx: TagCtx, el: HTMLElement, rating: RatingView): void {
        if (!rating) return;
        const facts = JE.ratingSources.resolve(rating.tmdb, rating.critic, rating.ratings);
        ctx.removeExistingOverlay(el);
        if (!facts.length) return;
        const container = document.createElement('div');
        container.className = containerClass;
        for (const fact of facts) container.appendChild(JE.ratingSources.chip(fact));

        ctx.commitOverlay(el, container);
    }

    const showsUserReviews = (): boolean => !!JE.pluginConfig?.ShowUserReviews && !!JE.pluginConfig?.ShowUserRatingOnPosters;

    /**
     * The item a cached entry was made from, as far as the user-review chip identifies it. A season or episode
     * whose series' TMDB id is not known gets no chip: its own id names something else on TMDB.
     */
    function reviewedItem(cached: JsonRecord): JsonRecord {
        const episode = cached.sgType === 'Episode';
        return {
            Type: cached.sgType,
            ProviderIds: cached.tmdbId ? { Tmdb: cached.tmdbId } : {},
            SeriesProviderIds: cached.seriesTmdbId ? { Tmdb: cached.seriesTmdbId } : {},
            IndexNumber: episode ? cached.episodeNumber : cached.seasonNumber,
            ParentIndexNumber: episode ? cached.parentSeasonNumber : null
        };
    }

    /** Tag host → whether Spoiler Guard withheld the rating when its card was drawn from a server entry. */
    const drawnWithheld: WeakMap<HTMLElement, boolean> = new WeakMap();
    /** Whether Spoiler Guard withholds the rating of an entry's card (entries of episodes lack Played: theirs are stripped by the server). */
    const withheld = (entry: JsonRecord, itemId: string): boolean => (entry.Type === 'Series' || entry.Type === 'Season')
        && shouldSuppressRatingTag({ Type: entry.Type, Id: itemId, SeriesId: entry.SeriesId });

    /** Put the average of an entry's reviews on its card, now or when it is known. */
    function addReviewChip(el: HTMLElement, entry: JsonRecord): void {
        if (typeof JE.appendUserRatingToContainer !== 'function' || !(entry.TmdbId || entry.SeriesTmdbId)) return;
        // A synthetic item, so resolveTmdbKey can derive the key for Movie/Series (TmdbId) and Season/Episode
        // (SeriesTmdbId + numbers): an episode's SeasonNumber is its ParentIndexNumber, its EpisodeNumber its IndexNumber.
        JE.appendUserRatingToContainer(el, {
            Type: entry.Type,
            ProviderIds: entry.TmdbId ? { Tmdb: entry.TmdbId } : {},
            SeriesProviderIds: entry.SeriesTmdbId ? { Tmdb: entry.SeriesTmdbId } : {},
            IndexNumber: entry.Type === 'Episode' ? entry.EpisodeNumber : entry.SeasonNumber,
            ParentIndexNumber: entry.SeasonNumber,
        }, null);
    }

    /** Factory spec — everything rating-specific lives here. */
    const spec: TagSpec = {
        logPrefix,
        settingKey: 'ratingTagsEnabled',
        containerClass,
        taggedAttr: 'jeRatingTagged',
        styleId: 'jellyfin-enhanced-rating-tags-css',
        position: { userKey: 'ratingTagsPosition', pluginKey: 'RatingTagsPosition', fallback: 'bottom-right' },
        cache: {
            key: 'JellyfinEnhanced-ratingTagsCache',
            legacyPrefix: 'ratingTagsCache',
            hotBucket: 'rating',
            // Pre-factory ratingtags only saved via the cache manager (no
            // beforeunload hook) — preserved.
            saveOnUnload: false,
        },
        buildCss() {
            // Placement comes from the layout stylesheet (tags/tag-layout-styles.js).
            return `
                .${containerClass} {
                    display: flex;
                    flex-direction: column;
                    gap: calc(4px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1));
                    align-items: flex-end;
                    z-index: 10;
                    pointer-events: none;
                    max-width: calc(100% - 12px);
                }

                .${tagClass} {
                    display: inline-flex;
                    align-items: center;
                    gap: calc(4px * var(--je-tag-scale, 1));
                    padding: calc(4px * var(--je-tag-scale, 1)) calc(8px * var(--je-tag-scale, 1));
                    background: rgba(0, 0, 0, 0.8);
                    color: #ffc107;
                    font-size: calc(13px * var(--je-tag-scale, 1));
                    font-weight: 600;
                    border-radius: 4px;
                    /* backdrop-filter removed — blur causes jank during hover animations */
                    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.3);
                    white-space: nowrap;
                    line-height: 1;
                    pointer-events: none;
                }

                .${tagClass}.rating-tag-critic { color: #ffffff; }
                .${tagClass}.rating-tag-tmdb { background: rgba(0, 0, 0, 0.85); color: #ffc107; }

                .rating-star-icon { color: #ffc107 !important; font-size: calc(14px * var(--je-tag-scale, 1)); line-height: 1; }
                .rating-tomato-icon { width: calc(14px * var(--je-tag-scale, 1)); height: calc(14px * var(--je-tag-scale, 1)); flex-shrink: 0; background-size: contain; background-repeat: no-repeat; background-position: center; display: inline-block; }
                .rating-tomato-icon.fresh { background-image: url(assets/img/fresh.svg); }
                .rating-tomato-icon.rotten { background-image: url(assets/img/rotten.svg); }
                .rating-text { line-height: 1; }
                .je-rating-source-logo { display: inline-flex; width: calc(14px * var(--je-tag-scale, 1)); height: calc(14px * var(--je-tag-scale, 1)); flex-shrink: 0; }
                .je-rating-source-logo svg, .je-rating-source-logo img { width: 100%; height: 100%; display: block; object-fit: contain; }
                .rating-tag--source { color: #fff; }
                .rating-tag[data-je-rating-compact] > :first-child:where(span) { display: none; }
                .rating-tag[data-je-rating-compact]::before { content: ''; width: calc(2px * var(--je-tag-scale, 1)); height: calc(2px * var(--je-tag-scale, 1)); border-radius: 50%; background: var(--je-rating-source-color); }


                .layout-mobile .${tagClass} {
                    padding: calc(2px * var(--je-tag-scale, 1)) calc(6px * var(--je-tag-scale, 1));
                    font-size: calc(11px * var(--je-tag-scale, 1));
                    border-radius: 3px;
                }
                .layout-mobile .${containerClass} { gap: calc(3px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
                .layout-mobile .rating-star-icon { font-size: calc(12px * var(--je-tag-scale, 1)) !important; }
                .layout-mobile .rating-tomato-icon { width: calc(12px * var(--je-tag-scale, 1)); height: calc(12px * var(--je-tag-scale, 1)); }

                @media (max-width: 768px) {
                    .${tagClass} { padding: calc(3px * var(--je-tag-scale, 1)) calc(6px * var(--je-tag-scale, 1)); font-size: calc(12px * var(--je-tag-scale, 1)); }
                    .${containerClass} { gap: calc(3px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
                }

                @media (max-width: 480px) {
                    .${containerClass} { gap: calc(2px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
                    .${tagClass} { padding: calc(2px * var(--je-tag-scale, 1)) calc(4px * var(--je-tag-scale, 1)); font-size: calc(clamp(10px, 2vw, 11px) * var(--je-tag-scale, 1)); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.4); }
                    .rating-star-icon { font-size: calc(clamp(10px, 2.5vw, 11px) * var(--je-tag-scale, 1)) !important; }
                    .rating-tomato-icon { width: calc(clamp(10px, 2.5vw, 11px) * var(--je-tag-scale, 1)); height: calc(clamp(10px, 2.5vw, 11px) * var(--je-tag-scale, 1)); }
                }
            `;
        },
        pipeline: {
            needsFirstEpisode: false,
            // Its rating where the item has none, and its TMDB id for the user-review chip.
            needsParentSeries: item => (!item.CommunityRating && !item.CriticRating) || showsUserReviews(),
            render(ctx: TagCtx, el, item, extras) {
                if (ctx.shouldIgnore(el)) return;
                if (ctx.isTagged(el)) return;
                if (el.closest('.je-hidden')) return;
                if (isExcludedByScope(el, item.Type)) {
                    ctx.markTagged(el);
                    return;
                }

                const itemId = String(item.Id);

                // Suppress before consulting the cache: a rating cached before
                // Spoiler Guard was enabled must never flash back onto a card.
                if (shouldSuppressRatingTag(item)) {
                    ctx.markTagged(el);
                    // Guarded: hide the rating, keep the user-review chip. Still
                    // loading: add nothing, the post-load rescan decides.
                    if (!isSuppressionPending() && typeof JE.appendUserRatingToContainer === 'function') {
                        JE.appendUserRatingToContainer(el, item, extras);
                    }
                    return;
                }

                // Check hot cache
                const cached = getCachedEntry(ctx, itemId);
                if (cached && cached.tmdb !== undefined) {
                    if (cached.tmdb || cached.critic !== null || cached.ratings) {
                        applyRatingTag(ctx, el, cached);
                    }
                    // Still need to append user rating even on cache hit
                    if (typeof JE.appendUserRatingToContainer === 'function') {
                        JE.appendUserRatingToContainer(el, item, extras);
                    }
                    return;
                }

                // Extract ratings from item, falling back to parent series for Season/Episode
                let sourceItem = item;
                if (extras.ratingParentSeries && !item.CommunityRating && !item.CriticRating) {
                    sourceItem = extras.ratingParentSeries;
                }

                const tmdb = sourceItem.CommunityRating != null
                    ? parseFloat(String(sourceItem.CommunityRating)).toFixed(1)
                    : null;
                const critic = sourceItem.CriticRating != null
                    ? normalizeCriticPercent(sourceItem.CriticRating)
                    : null;

                const rating = { tmdb, critic, ratings: item.Ratings ?? extras.ratingParentSeries?.Ratings };
                // Store tmdbId in cache entry so renderFromCache can call appendUserRatingToContainer
                const providers = record(item.ProviderIds);
                const tmdbId = providers.Tmdb || providers.tmdb || null;
                const seriesTmdbId = tmdbIdOf(extras?.parentSeries);
                // Named-source scores still on their way are asked for again in a minute; otherwise this answer
                // lasts until the server's refresh time (never longer than the Local Storage lifetime).
                const serverRefreshAt = finite(item.RatingsRefreshAt);
                const refreshAt = item.RatingsPending === true ? Date.now() + PENDING_RETRY_MS
                    : serverRefreshAt !== null ? Math.max(serverRefreshAt, Date.now() + PENDING_RETRY_MS) : null;
                setCachedEntry(ctx, itemId, { ...rating, ...(refreshAt !== null ? { refreshAt } : {}), tmdbId, seriesTmdbId, reviewed: showsUserReviews(),
                    seasonNumber: item.IndexNumber ?? null,
                    episodeNumber: item.Type === 'Episode' ? item.IndexNumber : null,
                    parentSeasonNumber: item.Type === 'Episode' ? item.ParentIndexNumber : null,
                    sgType: item.Type,
                    sgSeriesId: item.SeriesId || (item.Type === 'Series' ? item.Id : null),
                    sgPlayed: record(item.UserData).Played === true });

                if (tmdb || critic !== null || rating.ratings) {
                    applyRatingTag(ctx, el, rating);
                    if (typeof JE.appendUserRatingToContainer === 'function') {
                        JE.appendUserRatingToContainer(el, item, extras);
                    }
                } else if (typeof JE.appendUserRatingToContainer === 'function') {
                    JE.appendUserRatingToContainer(el, item, extras);
                }
            },
            renderFromCache(ctx: TagCtx, el, itemId) {
                if (ctx.isTagged(el)) return true;
                if (ctx.shouldIgnore(el)) return true;
                if (el.closest('.je-hidden')) return true;
                const cached = getCachedEntry(ctx, itemId);
                if (isExcludedByScope(el, cached?.sgType)) {
                    ctx.markTagged(el);
                    return true;
                }
                if (!cached) return false;
                if (shouldSuppressRatingTag({
                    Type: cached.sgType,
                    Id: itemId,
                    SeriesId: cached.sgSeriesId,
                    UserData: { Played: cached.sgPlayed === true }
                })) {
                    ctx.markTagged(el);
                    // Still loading Spoiler Guard state: add nothing, the post-load rescan decides.
                    if (isSuppressionPending()) return true;
                    JE.appendUserRatingToContainer?.(el, reviewedItem(cached));
                    return true;
                }
                if (cached.tmdb || cached.critic !== null || cached.ratings) {
                    applyRatingTag(ctx, el, cached);
                }
                JE.appendUserRatingToContainer?.(el, reviewedItem(cached));
                return true; // An authoritative empty rating is a valid fallback hit.
            },
            renderFromServerCache(ctx: TagCtx, el, entry, itemId) {
                if (ctx.isTagged(el)) return;
                if (ctx.shouldIgnore(el)) return;
                if (isExcludedByScope(el, entry.Type)) {
                    ctx.markTagged(el);
                    return;
                }
                // Server-cache episode entries lack Played state, so only apply
                // the parent-series suppression where it is authoritative.
                // (A cache entry carries no Id of its own; the pipeline passes it.)
                // Suppression hides the community/critic rating only: the
                // user-review chip still goes on, as in the batch render path.
                const suppressed = withheld(entry, itemId);
                drawnWithheld.set(el, suppressed);
                if (suppressed) {
                    ctx.markTagged(el);
                    // Still loading Spoiler Guard state: add nothing, not even
                    // the review chip (its overlay would mark the card finished
                    // and keep the rating off after the post-load rescan).
                    if (isSuppressionPending()) return;
                } else {
                    const tmdb = entry.CommunityRating != null
                        ? parseFloat(String(entry.CommunityRating)).toFixed(1)
                        : null;
                    const critic = entry.CriticRating != null
                        ? normalizeCriticPercent(entry.CriticRating)
                        : null;
                    if (tmdb || critic !== null || entry.Ratings) {
                        applyRatingTag(ctx, el, { tmdb, critic, ratings: entry.Ratings });
                    }
                }
                addReviewChip(el, entry);
            },
            returned(ctx: TagCtx, el, entry, itemId) {
                if (isExcludedByScope(el, entry.Type)) return;
                // Spoiler Guard withholds the rating now, or no longer: it can learn that after the card was drawn.
                if (withheld(entry, itemId) !== drawnWithheld.get(el)) {
                    ctx.removeExistingOverlay(el);
                    this.renderFromServerCache?.(ctx, el, entry, itemId);
                } else if (!(withheld(entry, itemId) && isSuppressionPending())) addReviewChip(el, entry);
            },
        },
    };

    JE.initializeRatingTags = function() {
        console.log(`${logPrefix} Starting...`);

        const ctx = JE.core.tagRenderer.register('rating', spec);
        ctx.injectCss();
        // The chips this renderer appends for user reviews: it checks its own conditions and starts once.
        JE.initializeUserReviewTags?.();

        console.log(`${logPrefix} Initialized successfully.`);
    };

    JE.reinitializeRatingTags = function() {
        JE.core.tagRenderer.reinitialize('rating', spec);
    };

    // Previews may enable this group while the signed-in user has it off.
    JE.core.tagRenderer.registerStyles(spec);
}
