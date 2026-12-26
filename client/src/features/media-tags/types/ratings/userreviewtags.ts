import type { TagRuntimeBridge, TagRuntimeCore } from '../../host';
import { isRecord, record, tmdbIdOf, type JsonRecord } from '../../pipeline/dto';
import type { RenderExtras } from '../../pipeline/contract';

type Rating = number | null | undefined;
type LayoutApi = NonNullable<TagRuntimeCore['tagLayout']>;
interface QueuedRating { promise: Promise<Rating> | null; resolve(value: Rating): void }
// /js/tags/userreviewtags.js
// Adds the current user's personal rating (person_heart icon) to the rating
// tag overlay on poster cards. Piggybacks on the ratingTagsEnabled setting —
// no separate toggle needed. Shows X when rated, "—" when not (unless
// ShowUserRatingDash is false in admin config).
//
// Where the ratings come from: with the server-side tag cache on, the average
// for every item with a visible rated review rides on the tag-cache payload
// (JE.tagPipeline.getReviewRatings — full loads and deltas alike), so a page
// of cards needs no request at all; otherwise every key requested within one
// short window goes out as a single GET /reviews/ratings?keys=… (the batch
// path below), which also answers for a key the viewer just re-rated until the
// next refresh of the averages.
export function createUserReviewTags(JE: TagRuntimeBridge) {

    const logPrefix = '🪼 Jellyfin Enhanced: User Review Tags:';

    // Per-session cache: "mediaType:tmdbKey" → rating (1-5 or null). The media
    // type is part of the key because a movie and a series can share a TMDB id.
    // Filled by the batch path only; the server cache's averages are read live
    // so a refreshed map is used as soon as it lands.
    const _reviewCache = new Map<string, number | null>();
    // performance.now() when the request behind each _reviewCache value
    // started: a server-cache averages map requested later supersedes it (see
    // hasFreshCached), whether or not the key's card is on screen.
    const _reviewCacheAt = new Map<string, number>();
    // In-flight deduplication, same keys
    const _inFlight = new Map<string, Promise<Rating>>();
    // Keys whose batch failed (not aborted) → time (ms) until which they
    // resolve to null without a request. Stops a persistently failing server
    // (e.g. a corrupt reviews.json) from getting a new, transport-retried
    // batch on every tag-pipeline render; after the window they refetch.
    const _failedUntil: Map<string, number> = new Map();
    const FAILURE_BACKOFF_MS = 60 * 1000;
    // Keys whose value in the server cache's averages must not be trusted
    // until averages requested after the edit arrive: the viewer just saved or
    // deleted their own review. Maps key → performance.now() of the edit; a map
    // whose request started later (a navigation's delta) is trusted again.
    const _staleInMap: Map<string, number> = new Map();
    let _staleAllAt = -1;           // performance.now() of an invalidate-all: maps requested before it are stale for every key

    // Ratings are fetched in batches: every key requested within one short
    // window goes out as a single GET /reviews/ratings?keys=… instead of one
    // GET /reviews/{mediaType}/{tmdbKey} per poster card.
    const BATCH_MAX_KEYS = 200; // server-side limit per request
    const BATCH_WINDOW_MS = 30;
    // Same shape the server validates (IsValidTmdbKey); anything else could
    // never have a review, so it resolves to null without a request.
    const TMDB_KEY_RE = /^\d+(:s\d+(:e\d+)?)?$/;
    /** Keyed like _reviewCache. */
    const _queue = new Map<string, QueuedRating>();
    let _flushTimer: ReturnType<typeof setTimeout>|null = null;
    const _batchControllers: Set<AbortController> = new Set();

    /**
     * Send every queued key in one request and settle each key's promise.
     * On failure the keys resolve to null (a dash) without being cached and
     * are backed off for FAILURE_BACKOFF_MS before a retry. An abort (user
     * switch, or the low-priority queue dropping the request) resolves them
     * to undefined so nothing is rendered; the next render refetches.
     */
    async function flushQueue() {
        if (_flushTimer !== null) {
            clearTimeout(_flushTimer);
            _flushTimer = null;
        }
        if (_queue.size === 0) return;

        const batch = Array.from(_queue.entries());
        _queue.clear();

        // Ratings are filtered per viewer (hidden/disabled authors, self
        // reviews, admin moderation), so a batch that settles after a user
        // switch must not write into the new user's cache.
        const epoch = JE.session ? JE.session.getEpoch() : 0;
        const isCurrent = () => !JE.session || JE.session.isCurrent(epoch);
        const controller = new AbortController();
        _batchControllers.add(controller);
        const requestedAt = performance.now();

        /**
         * @param cacheKey - "mediaType:tmdbKey"
         */
        const settle = (cacheKey: string, entry: QueuedRating, value: Rating, cacheable: boolean) => {
            if (isCurrent()) {
                if (cacheable && value !== undefined) {
                    _reviewCache.set(cacheKey, value);
                    _reviewCacheAt.set(cacheKey, requestedAt);
                    _failedUntil.delete(cacheKey);
                }
                if (_inFlight.get(cacheKey) === entry.promise) _inFlight.delete(cacheKey);
            }
            // The previous viewer's rating: nothing to render.
            entry.resolve(isCurrent() ? value : undefined);
        };

        try {
            const keys = batch.map(([cacheKey]) => cacheKey).join(',');
            const data = await JE.core.api.plugin(`/reviews/ratings?keys=${encodeURIComponent(keys)}`, {
                signal: controller.signal,
                priority: 'low'
            });
            const ratings = record(record(data).ratings);
            for (const [cacheKey, entry] of batch) {
                // The response is keyed by the same "mediaType:tmdbKey" strings.
                const hit = record(Object.prototype.hasOwnProperty.call(ratings, cacheKey) ? ratings[cacheKey] : null);
                // Average across all users, stored as a 1-5 float
                const avg = typeof hit.average === 'number' && Number.isFinite(hit.average)
                    ? hit.average
                    : null;
                settle(cacheKey, entry, avg, true);
            }
        } catch (e) {
            // An abort is not a server failure: no backoff and no chip, so
            // the next render refetches immediately.
            const aborted = isRecord(e) && e.name === 'AbortError';
            if (!aborted) {
                console.warn(`${logPrefix} rating batch failed; retrying these ratings after ${FAILURE_BACKOFF_MS / 1000}s.`, e);
                if (isCurrent()) {
                    const until = Date.now() + FAILURE_BACKOFF_MS;
                    for (const [cacheKey] of batch) _failedUntil.set(cacheKey, until);
                }
            }
            for (const [cacheKey, entry] of batch) settle(cacheKey, entry, aborted ? undefined : null, false);
        } finally {
            _batchControllers.delete(controller);
        }
    }

    // Visibility is per viewer, so nothing cached or queued for the previous
    // user may be served to the next one.
    JE.session?.onUserChange('user-review-tags', () => {
        for (const controller of _batchControllers) controller.abort();
        _batchControllers.clear();
        if (_flushTimer !== null) {
            clearTimeout(_flushTimer);
            _flushTimer = null;
        }
        const orphaned = Array.from(_queue.values());
        _queue.clear();
        _reviewCache.clear();
        _reviewCacheAt.clear();
        _inFlight.clear();
        _failedUntil.clear();
        _staleInMap.clear();
        _staleAllAt = -1;
        // Queued for the previous user: nothing to render.
        for (const entry of orphaned) entry.resolve(undefined);
    });

    /**
     * The server cache's review averages, when they are loaded and may be
     * used for this key: not for a key the viewer edited a review of until a
     * map whose request STARTED after the edit arrives (an older request can
     * still land after the edit, carrying the old average).
     * @param cacheKey - "mediaType:tmdbKey"
     * */
    /**
     * Whether this session's looked-up value for a key may be used: it exists
     * and no usable server-cache averages map was requested after it (the map
     * would then be the fresher answer, so the value is dropped).
     * @param cacheKey - "mediaType:tmdbKey"
     * */
    function hasFreshCached(cacheKey: string): boolean {
        if (!_reviewCache.has(cacheKey)) return false;
        const pipeline = JE.tagPipeline;
        if (usableRatingMap(cacheKey)
            && typeof pipeline?.getReviewRatingsRequestedAt === 'function'
            && pipeline.getReviewRatingsRequestedAt() > (_reviewCacheAt.get(cacheKey) ?? 0)) {
            _reviewCache.delete(cacheKey);
            _reviewCacheAt.delete(cacheKey);
            return false;
        }
        return true;
    }

    function usableRatingMap(cacheKey: string): Map<string, number> | null {
        const pipeline = JE.tagPipeline;
        if (!pipeline || typeof pipeline.peekReviewRatings !== 'function') return null;
        const map = pipeline.peekReviewRatings();
        if (!map) return null;
        const requestedAt = pipeline.getReviewRatingsRequestedAt();
        const staleAt = _staleInMap.get(cacheKey);
        if (requestedAt <= _staleAllAt || (staleAt !== undefined && requestedAt <= staleAt)) return null;
        return map;
    }

    /**
     * The rating for a key without waiting: from the session cache, or from
     * the server cache's averages when they are loaded (an absent key there
     * means no visible rated review). `undefined` when it has to be looked up
     * (see fetchUserRating).
     * @param mediaType - 'movie' or 'tv'
     * */
    function peekUserRating(tmdbKey: string, mediaType: string): Rating {
        if (!JE.pluginConfig?.ShowUserReviews) return null;
        const cacheKey = `${mediaType}:${tmdbKey}`;
        if (hasFreshCached(cacheKey)) return _reviewCache.get(cacheKey) ?? null;
        if ((mediaType !== 'movie' && mediaType !== 'tv') || !TMDB_KEY_RE.test(tmdbKey)) return null;
        const map = usableRatingMap(cacheKey);
        if (map) return map.get(cacheKey) ?? null;
        return undefined;
    }

    /**
     * Fetch the average rating across all users for a given tmdbKey: from
     * the server cache's averages once the load in flight settles, else via
     * the batched /reviews/ratings request.
     * Returns null if no reviews with ratings exist, undefined when the
     * lookup was aborted (nothing to render).
     * */
    async function fetchUserRating(tmdbKey: string, mediaType: string): Promise<Rating> {
        if (!JE.pluginConfig?.ShowUserReviews) return null;
        const cacheKey = `${mediaType}:${tmdbKey}`;
        if (hasFreshCached(cacheKey)) return _reviewCache.get(cacheKey) ?? null;
        if (_inFlight.has(cacheKey)) return _inFlight.get(cacheKey);
        const failedUntil = _failedUntil.get(cacheKey);
        if (failedUntil !== undefined) {
            if (Date.now() < failedUntil) return null;
            _failedUntil.delete(cacheKey);
        }

        if ((mediaType !== 'movie' && mediaType !== 'tv') || !TMDB_KEY_RE.test(tmdbKey)) {
            _reviewCache.set(cacheKey, null);
            _reviewCacheAt.set(cacheKey, Infinity); // never in the averages map
            return null;
        }

        // Server cache path: the averages arrive with the tag cache (a page
        // load's restore + delta, or the full download). Wait for that rather
        // than send a request the answer to which is already on its way.
        if (typeof JE.tagPipeline?.getReviewRatings === 'function') {
            const epoch = JE.session ? JE.session.getEpoch() : 0;
            try {
                await JE.tagPipeline.getReviewRatings();
            } catch {
                // Fall through to the batch path.
            }
            if (JE.session && !JE.session.isCurrent(epoch)) return undefined;
            const map = usableRatingMap(cacheKey);
            if (map) return map.get(cacheKey) ?? null;
            // A batch may have settled or started this key while waiting.
            if (hasFreshCached(cacheKey)) return _reviewCache.get(cacheKey) ?? null;
            if (_inFlight.has(cacheKey)) return _inFlight.get(cacheKey);
        }
        const entry: QueuedRating = { promise: null, resolve: () => {} };
        _queue.set(cacheKey, entry);
        const pending = new Promise<Rating>((resolve) => { entry.resolve = resolve; });
        entry.promise = pending;
        _inFlight.set(cacheKey, pending);

        if (_queue.size >= BATCH_MAX_KEYS) {
            flushQueue(); // never rejects: failures settle the batch to null
        } else if (_flushTimer === null) {
            _flushTimer = setTimeout(flushQueue, BATCH_WINDOW_MS);
        }
        return pending;
    }

    /** What the chip says: the 1-5 float average as a mark out of 10 without a trailing .0, or a dash. */
    function chipText(rating: number | null): string {
        if (rating === null) return '—';
        const raw = rating * 2;
        const number = Number.isInteger(raw) ? `${raw}` : `${raw.toFixed(1)}`;
        return JE.core?.mediaLanguage?.formatNumberText?.(number) ?? number;
    }

    /**
     * Append a person_heart chip to a rating overlay container.
     */
    function appendUserRatingChip(container: Element, rating: number | null): void {
        container.querySelector('.je-userreview-tag')?.remove();

        const showDash = JE.pluginConfig?.ShowUserRatingDash !== false;
        if (rating === null && !showDash) return;

        const tag = document.createElement('div');
        tag.className = 'rating-tag rating-tag-userreview je-userreview-tag';

        const icon = document.createElement('span');
        icon.className = 'je-userreview-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.setAttribute('translate', 'no');
        icon.textContent = 'person_heart';

        const text = document.createElement('span');
        text.className = 'rating-text';
        text.textContent = chipText(rating);

        tag.appendChild(icon);
        tag.appendChild(text);
        container.appendChild(tag);
    }

    /**
     * Put the chip on a card's rating group through the layout controller:
     * the chip joins the group's master copy (creating a review-only group
     * when the card has no TMDB/RT rating) and the group is committed again,
     * so its slot, cap, density and summary copies follow — late chips
     * included. A "no rating" with dashes off removes the chip, and the group
     * with it when that was its only chip.
     * @param layout - JE.core.tagLayout.
     * @param target - The card's render target.
     */
    function applyChipToGroup(layout: LayoutApi, target: HTMLElement, rating: number | null): void {
        const existing = layout.getGroup(target, 'rating');
        // (Tags carried over from an earlier page mostly have it already.)
        const chip = existing?.querySelector('.je-userreview-tag');
        if (chip && chip.querySelector('.rating-text')?.textContent === chipText(rating)) return;
        if (rating === null && JE.pluginConfig?.ShowUserRatingDash === false) {
            const stale = existing?.querySelector('.je-userreview-tag');
            if (!existing || !stale) return;
            stale.remove();
            if (existing.childElementCount === 0) layout.removeGroup(target, 'rating');
            else layout.commitGroup(target, 'rating', existing);
            return;
        }
        let master = existing;
        if (!master) {
            master = document.createElement('div');
            master.className = 'rating-overlay-container';
        }
        appendUserRatingChip(master, rating);
        layout.commitGroup(target, 'rating', master);
    }

    /**
     * Put the chip for a resolved rating on a card, creating the rating
     * overlay container when the card has no TMDB/RT rating of its own.
     * @param containerOrEl - .rating-overlay-container or the render target.
     */
    function applyChip(containerOrEl: HTMLElement, rating: number|null) {
        if (!containerOrEl.isConnected) return; // card gone while the rating was looked up
        const layout = JE.core?.tagLayout;
        if (layout && !containerOrEl.classList.contains('rating-overlay-container')) {
            applyChipToGroup(layout, containerOrEl, rating);
            return;
        }
        if (rating === null && JE.pluginConfig?.ShowUserRatingDash === false) {
            // No chip for "no rating"; drop one an earlier value left behind,
            // and the rating container with it when that was its only chip.
            const stale = containerOrEl.classList.contains('je-userreview-tag')
                ? containerOrEl
                : containerOrEl.querySelector('.je-userreview-tag');
            if (!stale) return;
            const staleContainer = stale.closest('.rating-overlay-container');
            const host = staleContainer?.parentElement || null;
            stale.remove();
            if (staleContainer && staleContainer.childElementCount === 0) staleContainer.remove();
            // The corner shrank: re-measure whatever shares it (e.g. the age badge).
            JE.core?.tagRenderer?.scheduleCornerStacking?.(host);
            return;
        }

        // Accept either the overlay container itself or the cardImageContainer
        let container: HTMLElement | null = containerOrEl;
        if (!container.classList.contains('rating-overlay-container')) {
            container = containerOrEl.querySelector<HTMLElement>('.rating-overlay-container');
            if (!container) {
                container = document.createElement('div');
                container.className = 'rating-overlay-container';
                // Same corner marker commitOverlay() sets, so corner stacking
                // treats a review-only container like any other rating overlay.
                const pos = JE.core?.tagRenderer?.resolvePosition?.('ratingTagsPosition', 'RatingTagsPosition', 'bottom-right');
                if (pos) container.dataset.jeCorner = pos.pos;
                containerOrEl.appendChild(container);
            }
        }

        appendUserRatingChip(container, rating);

        // The bottom-anchored container grows upward with the chip.
        JE.core?.tagRenderer?.scheduleCornerStacking?.(container.parentElement);
    }

    /** render target → its latest appendUserRatingToContainer call */
    const _renderGeneration: WeakMap<HTMLElement, number> = new WeakMap();
    /** render target → item id its data-je-review-key was set for */
    const _reviewKeyOwner: WeakMap<HTMLElement, string> = new WeakMap();

    /**
     * Normalised id of the item a card shows (its data-id / data-itemid,
     * which a virtualised list rewrites when it reuses the card).
     * @param el - Render target or anything inside the card.
     * */
    function cardIdentity(el: HTMLElement): string {
        const holder = el.closest('[data-id]') || el.closest('[data-itemid]');
        const raw = holder?.getAttribute('data-id') || holder?.getAttribute('data-itemid') || '';
        return raw.replace(/-/g, '').toLowerCase();
    }

    /**
     * Whether a card's review key was set for the item it shows now (not
     * for the item a virtualised list showed in it before).
     * @param el - Render target carrying data-je-review-key.
     * */
    function reviewKeyBelongs(el: HTMLElement): boolean {
        return _reviewKeyOwner.get(el) === cardIdentity(el);
    }

    /**
     * Resolve the tmdbKey and mediaType for a Jellyfin item.
     * Returns null if the item type is unsupported or TMDB ID is missing.
     * @param item - Jellyfin item from tag pipeline batch response.
     * @param [extras] - Pipeline extras containing parentSeries.
     */
    function resolveTmdbKey(item: JsonRecord, extras?: RenderExtras | null): { tmdbKey: string; mediaType: string } | null {
        const type = item.Type || '';
        const providers = record(item.ProviderIds);
        if (type === 'Movie') {
            const id = providers.Tmdb || providers.tmdb;
            return id ? { tmdbKey: String(id), mediaType: 'movie' } : null;
        }
        if (type === 'Series') {
            const id = providers.Tmdb || providers.tmdb;
            return id ? { tmdbKey: String(id), mediaType: 'tv' } : null;
        }
        if (type === 'Season' || type === 'Episode') {
            // The batch path supplies the parent series in extras; the server-cache path puts its
            // TMDB id on the item itself (SeriesProviderIds, from the entry's SeriesTmdbId).
            const seriesTmdbId = tmdbIdOf(extras?.parentSeries) ?? tmdbIdOf({ ProviderIds: item.SeriesProviderIds });
            if (!seriesTmdbId) return null;

            if (type === 'Season') {
                if (item.IndexNumber == null) return null;
                return { tmdbKey: `${seriesTmdbId}:s${String(item.IndexNumber)}`, mediaType: 'tv' };
            } else {
                if (item.ParentIndexNumber == null || item.IndexNumber == null) return null;
                return { tmdbKey: `${seriesTmdbId}:s${String(item.ParentIndexNumber)}:e${String(item.IndexNumber)}`, mediaType: 'tv' };
            }
        }
        return null;
    }

    JE.initializeUserReviewTags = function() {
        if (!JE.pluginConfig?.ShowUserReviews) {
            console.log(`${logPrefix} User reviews disabled, skipping.`);
            return;
        }
        if (!JE.pluginConfig?.ShowUserRatingOnPosters) {
            console.log(`${logPrefix} User rating on posters disabled, skipping.`);
            return;
        }
        if (!JE.currentSettings?.ratingTagsEnabled) {
            console.log(`${logPrefix} Rating tags disabled, skipping.`);
            return;
        }

        const css = `
            .je-userreview-tag { color: #e91e8c !important; }
            .je-userreview-icon {
                font-family: 'JE Material Symbols Rounded';
                font-size: calc(14px * var(--je-tag-scale, 1)) !important;
                font-weight: normal;
                font-style: normal;
                line-height: 1;
                letter-spacing: normal;
                text-transform: none;
                display: inline-block;
                /* The glyph's own width, also before the font is there. */
                width: 1em;
                overflow: hidden;
                white-space: nowrap;
                word-wrap: normal;
                direction: ltr;
                -webkit-font-feature-settings: 'liga';
                font-feature-settings: 'liga';
                -webkit-font-smoothing: antialiased;
                color: #e91e8c !important;
                vertical-align: middle;
            }
            /* The font is there (layout/fonts-refit.ts): nothing to clip. */
            html[data-je-glyphs~="rounded"] .je-tag-host .je-userreview-icon,
            html[data-je-glyphs~="rounded"] .je-tag-caption .je-userreview-icon { overflow: visible; }
        `;
        JE.core.ui.injectCss('je-userreview-tags-css', JE.core.tagLayout?.preserveLegacySizing?.(css) || css);

        if (!_listening && typeof JE.tagPipeline?.onReviewRatingsChanged === 'function') {
            _listening = true;
            JE.tagPipeline.onReviewRatingsChanged(refreshChangedChips);
        }

        console.log(`${logPrefix} Initialized.`);
    };

    let _listening = false;

    /**
     * Update chips already on cards when the server cache's averages change
     * (a navigation's delta, another viewer's review): cards rendered before
     * the change would otherwise keep the old value until they are rebuilt.
     * Only cards whose key changed are touched. When an answer came without
     * averages (the server still looks for the titles they belong to), each
     * card's own is asked for.
     * @param changed - Changed "mediaType:tmdbKey" keys, or null for all.
     */
    function refreshChangedChips(changed: Set<string> | null): void {
        // Same gates as rendering: with the chips (or rating tags) switched
        // off there is nothing to update, and nothing may be re-created.
        if (!JE.pluginConfig?.ShowUserReviews || !JE.pluginConfig?.ShowUserRatingOnPosters || !JE.currentSettings?.ratingTagsEnabled) return;
        // Keys to refresh: those whose average changed, plus any this session
        // looked up on its own that the newer map now supersedes (its value can
        // be on a chip even when the map's own value didn't change).
        let keys = changed;
        if (keys) {
            for (const key of Array.from(_reviewCache.keys())) {
                if (!hasFreshCached(key)) keys.add(key);
            }
            if (keys.size === 0) return;
        }
        const hosts = document.querySelectorAll<HTMLElement>('[data-je-review-key]');
        for (const host of hosts) {
            const key = host.dataset.jeReviewKey;
            if (key === undefined || (keys && !keys.has(key))) continue;
            // Left by the item this card showed before it was reused.
            if (!reviewKeyBelongs(host)) {
                delete host.dataset.jeReviewKey;
                continue;
            }
            // Per-type / home-row scope: a card the rating renderer leaves
            // bare never gets a chip from here either.
            if (typeof JE.isRatingTagExcludedByScope === 'function' && JE.isRatingTagExcludedByScope(host, null)) continue;
            const sep = key.indexOf(':');
            const [mediaType, tmdbKey] = [key.slice(0, sep), key.slice(sep + 1)];
            const rating = peekUserRating(tmdbKey, mediaType);
            if (rating !== undefined) applyChip(host, rating);
            else if (!changed) lookUpChip(host, tmdbKey, mediaType, true);
        }
    }

    /**
     * Look a card's average up and show it when it arrives.
     * @param el - Render target whose data-je-review-key is this key.
     * @param drawn - The card may already show an average: a failed lookup leaves it.
     */
    function lookUpChip(el: HTMLElement, tmdbKey: string, mediaType: string, drawn = false): void {
        const reviewKey = `${mediaType}:${tmdbKey}`;
        const generation = _renderGeneration.get(el);
        fetchUserRating(tmdbKey, mediaType).then((rating) => {
            if (rating === undefined || (drawn && _failedUntil.has(reviewKey))) return; // lookup aborted or failed — render nothing
            // The card may have been rendered again, cleared, or reused for
            // another item (a virtualised list) while the lookup was out: the
            // answer only belongs on the card if it still shows this item,
            // with this key, from this render.
            if (_renderGeneration.get(el) !== generation || el.dataset.jeReviewKey !== reviewKey || !reviewKeyBelongs(el)) return;
            // Averages that arrived while this lookup was out are newer than
            // its answer (and may already be on the chip): resolve again.
            const current = peekUserRating(tmdbKey, mediaType);
            applyChip(el, current !== undefined ? current : rating);
        });
    }

    /**
     * Called by ratingtags.js after applying a rating overlay, OR directly
     * for items with no TMDB/RT rating. Creates the overlay container if needed.
     * Adds the chip synchronously when the rating is already known (the
     * server cache's averages, or the session cache); otherwise looks it up
     * and adds it when it arrives.
     * @param containerOrEl - .rating-overlay-container or cardImageContainer.
     * @param item - The Jellyfin item object.
     * @param [extras] - Pipeline extras (parentSeries, etc.).
     */
    JE.appendUserRatingToContainer = function(containerOrEl: HTMLElement, item: JsonRecord, extras?: RenderExtras | null) {
        if (!JE.pluginConfig?.ShowUserReviews) return;
        if (!JE.pluginConfig?.ShowUserRatingOnPosters) return;
        if (!JE.currentSettings?.ratingTagsEnabled) return;

        // A newer render of this card supersedes any lookup still out for it.
        _renderGeneration.set(containerOrEl, (_renderGeneration.get(containerOrEl) || 0) + 1);
        const resolved = resolveTmdbKey(item, extras);
        if (!resolved) {
            // This item has no review key: drop the previous item's, so a
            // change to the averages no longer updates this card.
            delete containerOrEl.dataset.jeReviewKey;
            return;
        }

        const { tmdbKey, mediaType } = resolved;
        const reviewKey = `${mediaType}:${tmdbKey}`;
        // Remember the key on the card so a later change to the averages can
        // update this chip in place (see refreshChangedChips), and which item
        // it belongs to.
        containerOrEl.dataset.jeReviewKey = reviewKey;
        _reviewKeyOwner.set(containerOrEl, cardIdentity(containerOrEl));
        const known = peekUserRating(tmdbKey, mediaType);
        if (known !== undefined) {
            applyChip(containerOrEl, known);
            return;
        }

        lookUpChip(containerOrEl, tmdbKey, mediaType);
    };

    /**
     * Invalidate cache for a specific tmdbKey (called after review save/delete).
     * Callers pass the bare tmdbKey, so both media types for it are dropped.
     * The server cache's averages still hold the old value for the key until
     * their next refresh, so the key is answered by the batch path meanwhile.
     * @param [mediaType] - 'movie' or 'tv' to drop only that entry.
     */
    JE.invalidateUserReviewTagCache = function(tmdbKey?: string, mediaType?: string) {
        const now = performance.now();
        if (!tmdbKey) {
            _reviewCache.clear();
            _reviewCacheAt.clear();
            _failedUntil.clear();
            _staleAllAt = now;
            return;
        }
        for (const type of mediaType ? [mediaType] : ['movie', 'tv']) {
            _reviewCache.delete(`${type}:${tmdbKey}`);
            _reviewCacheAt.delete(`${type}:${tmdbKey}`);
            _failedUntil.delete(`${type}:${tmdbKey}`);
            _staleInMap.set(`${type}:${tmdbKey}`, now);
        }
    };
}
