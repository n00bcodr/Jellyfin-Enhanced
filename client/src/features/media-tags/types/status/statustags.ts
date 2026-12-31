import { apiClient, hasApiClient, type TagRuntimeBridge } from '../../host';
import { record } from '../../pipeline/dto';
import { createStatusBadges, RANK_TOKEN, TMDB_ENDED, type SeriesFacts, type StatusBadge, type TrendingList } from './status-badge';
import { getCachedEntry, setCachedEntry } from './status-cache';
import { fromItem, fromServerEntry, normId, readSeriesFacts, type MediaInputs, type StatusData } from './status-facts';
import { statusStyles } from './status-styles';
import type { RefreshInfo, TagCtx, TagSpec } from '../../pipeline/contract';
import { isPageChange } from '../../../../core/dom/own-insides';
import { createCheckWatch } from './check-watch';
import { createSeriesWatch } from './series-watch';
import { createBackdropRequest } from './status-backdrop-request';

interface SeriesInfo { facts: SeriesFacts | null; expires: number; loading?: boolean; retry?: boolean }
interface LiveCard { domId: string | null; id: string | null; data: StatusData; shown: string; rev: number }
interface SeriesCard extends LiveCard { data: StatusData & { seriesId: string } }
// /js/tags/statustags.js
// Jellyfin Status Tags - Badge posters with one status badge: what is new
// ("Just Added", "New Movie" / "New Series" / "New Episode"), popular ("#3
// Today"), a milestone ("New Season", "Season Premiere", "Season Finale",
// "Series Finale", "Complete Season"), on the schedule ("Airing Today",
// "Airs Thursday", "Returns Oct 4", "Coming Soon") or, when switched on, the
// series status ("Returning", "Ended", "Cancelled"), and two opt-in
// families: "Leaving in 5d" / "Leaving soon" (Maintainerr or the
// administrator's leaving collections, resolved by the server into the tag
// cache entry's Leaving) and a "Transcode" / "Won't direct play" warning for
// this browser (tags/tag-direct-play.js). The badge is drawn over
// the card, so the poster image itself (e.g. a custom poster set) is never
// replaced.
// A spec over the core tag-renderer factory (js/core/tag-renderer-base.js),
// which owns the cache/ignore/tagged/CSS/reinitialize plumbing. This module
// supplies only the status-specific parts: reading the item's facts, picking
// the one badge a card shows, the live TMDB data and the badge markup.
//
// One badge per card; status-badge.ts holds the rules and their order.
// Library facts come from the server tag cache (DateCreated, PremiereDate,
// LatestEpisodeAdded/Aired/Index, SeasonPremiere, SeasonAddedSpan, Status;
// Unix ms) or the /tag-data batch fallback. Two live sources come on top:
// trending ranks from /JellyfinEnhanced/status-tags/trending (one shared list,
// refreshed after 30 minutes) and TMDB schedule facts per series from
// /JellyfinEnhanced/status-tags/series (asked for the series cards drawn, and
// the series of season/episode cards, in batches of up to 50; kept for an
// hour). Whenever either brings different data, one pass re-badges the cards
// on the page that depend on it (cards drawn before it arrives get their
// library-fact badge until then). Without a TMDB key only the library-fact
// badges show (and trending through Seerr).
//
// Spoiler Guard: dates are not spoilers (Jellyfin lists Date Added), so a
// guarded item gets the normal date-based evaluation, and a trending rank is
// not plot information, so a guarded Movie/Series keeps it: the server cache's
// strip keeps TmdbId and the /tag-data Series/Movie stubs carry it as TmdbId.
// Season/Episode stubs never get a rank anyway. A guarded Season/Episode
// loses its air dates and numbers (the strip drops them), so it never shows a
// premiere or finale badge. Nothing extra is fetched.
export function createStatusTags(JE: TagRuntimeBridge) {

    const logPrefix = '🪼 Jellyfin Enhanced: Status Tags:';
    const containerClass = 'status-overlay-container';
    const tagClass = 'status-tag';
    const { trackBackdrop, hostOf } = createBackdropRequest(JE, tagClass);
    const TRENDING_TTL_MS = 30 * 60 * 1000;
    // A failed or empty trending fetch is retried sooner than a good list expires.
    const TRENDING_RETRY_MS = 5 * 60 * 1000;
    // TMDB schedule facts per series: kept this long (the server keeps its
    // TMDB answers 6 hours), retried sooner after a failed request.
    const SERIES_TTL_MS = 60 * 60 * 1000;
    const SERIES_RETRY_MS = 5 * 60 * 1000;
    /** Most series ids per /status-tags/series request (the server's cap). */
    const SERIES_BATCH = 50;
    // Ids asked for while cards are drawn are collected this long, then sent together.
    const SERIES_FLUSH_MS = 30;
    /** Parent refreshes use the tag pipeline's 200-id /tag-data limit. */
    const PARENT_FACTS_BATCH = 200;

    /**
     * Trending list shared by every card of this page lifetime.
     */
    const trending: { data: TrendingList | null; fetchedAt: number; retryAt: number; promise: Promise<void> | null } = { data: null, fetchedAt: 0, retryAt: 0, promise: null };

    /**
     * TMDB schedule facts per series item id (normalised, see normId), with
     * when they expire and whether a request for them is running.
     */
    const seriesInfo = new Map<string, SeriesInfo>();
    /** The badge rules, reading the two live sources above and Jellyfin's played check, which the badges it decides follow. */
    const checkWatch = createCheckWatch(() => JE.core.dom, ids => { if (statusCtx) applyLivePass(statusCtx, ids); });
    const { pickBadge, badgeDefinition, dateContext, isTrendingWanted, wantsDirectPlay, wantsSeriesFacts, versionOf, localDay, airDay } = createStatusBadges(JE, {
        trending: () => trending.data,
        series: id => seriesInfo.get(id)?.facts ?? null,
        check: checkWatch,
    });
    JE.getStatusDateContext = dateContext;
    /** series ids waiting for the next batched request */
    const seriesQueue: Set<string> = new Set();
    /** Expired parents waiting for a shared lookup. */
    const parentFactsQueue: Set<string> = new Set();
    /** Parent ids already queued or loading. */
    const parentFactsLoads: Set<string> = new Set();
    let parentFactsTimer: ReturnType<typeof setTimeout>|null = null;
    /** A single drain stays in flight even across reinitialisation. */
    let parentFactsLoading: boolean = false;
    let seriesTimer: ReturnType<typeof setTimeout>|null = null;
    /** One timer for failed visible lookups. */
    let seriesRetryTimer: ReturnType<typeof setTimeout>|null = null;
    /** bumped on a user switch: answers for the previous user are dropped */
    let seriesEpoch: number = 0;
    /** Single local-midnight refresh timer. */
    let midnightTimer: ReturnType<typeof setTimeout>|null = null;
    /** Local day used by the last live pass. */
    let renderedDay: number|null = null;
    let calendarEventsRegistered = false;
    /** False between teardown/user reset/the document's own pagehide (not the bubbling one jellyfin-web dispatches on each view it leaves, nor a bfcache hide) and the next activation. */
    let statusActive: boolean = false;
    /** Shared removal/identity watcher for schedule targets. */
    let seriesTargetObserver: MutationObserver|null = null;
    /** Which schedule-reading cards are under the one viewport observer, and their rests (series-watch.ts). */
    const seriesWatch = createSeriesWatch<TagCtx, LiveCard>({
        card: el => liveCards.get(el),
        current: (el, card) => card?.domId === cardIdentity(el),
        eligible: (el, card) => eligibleSeriesCard(el, card),
        // Only after eligible() said yes for this card.
        request: (ctx, card, retry) => {
            if (card.data.seriesId) requestSeries(ctx, card.data.seriesId);
            if (retry) armSeriesRetry(ctx);
        },
        restUntil: card => seriesRestUntil(card),
        forgetLive: el => { liveCards.delete(el); delete el.dataset[LIVE_ATTR]; },
    });

    /**
     * Every drawn card whose badge live data can change (a Movie/Series with
     * a TMDB id for trending, or a card that reads its series' TMDB schedule),
     * with its item id and data, the badge it shows and the revision it was
     * recorded under. The cards are found again through LIVE_ATTR, so
     * detached ones need no pruning. A record is only trusted while it is
     * current (see isCurrentRecord): a live pass leaves a stale card alone
     * until the pipeline renders it again.
     */
    const liveCards = new WeakMap<HTMLElement, LiveCard>();
    /** Tag host → the badge it shows, as badgeKey names it; stays with a host whose card left the page. */
    const shownOn = new WeakMap<HTMLElement, string>();
    /** bumped whenever recorded data stops being trusted */
    let trackRev: number = 0;
    /** records older than this are stale, whatever their item */
    let staleBelowRev: number = 0;
    /**
     * Item id → revision a delta replaced it at; a record older than that is
     * stale. Cleared whenever everything is marked stale at once, and when it
     * reaches REPLACED_AT_CAP (then everything is simply marked stale instead).
     */
    const replacedAt: Map<string, number> = new Map();
    const REPLACED_AT_CAP = 2000;
    const LIVE_ATTR = 'jeStatusLive';
    const LIVE_SELECTOR = '[data-je-status-live]';

    /** The inputs the server's Revision hashes; without the direct-play module there is no warning. */
    function mediaInputs(): MediaInputs { return JE.tagDirectPlay?.INPUTS || { source: ['Id', 'Path'], stream: [] }; }

    /**
     * Create and append the status badge to a card.
     * @param ctx - Factory context.
     * @param el - The card container to receive the overlay.
     * @param badge - From pickBadge.
     * */
    function applyStatusTag(ctx: TagCtx, el: HTMLElement, badge: StatusBadge | null): void {
        if (!badge) return;

        ctx.removeExistingOverlay(el);

        const container = document.createElement('div');
        container.className = containerClass;

        const tag = document.createElement('div');
        tag.className = `${tagClass} ${tagClass}--${badge.kind}`;
        // Preserve the existing Tag Styles selectors; new vocabulary uses its badge key.
        const status = badgeDefinition(badge.key).style;
        tag.dataset.jeStatus = status;
        // The layout controller shows this instead in compact density.
        if (badge.compact) tag.dataset.jeCompact = badge.compact;
        // The direct-play warning says why (and takes hover for its tooltip).
        if (badge.title) {
            tag.title = badge.title;
            tag.setAttribute('aria-label', badge.title);
            tag.dataset.jeDp = '1';
        }
        if (badge.kind === 'trending') {
            // "#{rank} Today": the "#N" goes in its own span (warmer colour).
            const [before = '', after = ''] = badge.label.split(RANK_TOKEN);
            const hash = before.endsWith('#') ? '#' : '';
            const rank = document.createElement('span');
            rank.className = `${tagClass}-rank`;
            rank.textContent = `${hash}${badge.rank}`;
            tag.append(before.slice(0, before.length - hash.length), rank, after);
        } else {
            tag.textContent = badge.label;
        }
        container.appendChild(tag);

        // The badge's blurred backdrop follows once the card is laid out (status-backdrop-request.ts).
        if (ctx.commitOverlay(el, container)) trackBackdrop(hostOf(el));
    }

    /**
     * A badge as a comparable string ('' for none).
     * */
    function badgeKey(badge: StatusBadge | null): string {
        return `${localDay(Date.now())}|${badge ? `${badge.kind}|${badge.key}|${badge.label}|${badge.rank ?? ''}|${badge.title ?? ''}` : ''}`;
    }

    /**
     * A trending list as a comparable string; an empty list (or none) is ''.
     * */
    function trendingKey(list: TrendingList | null): string {
        if (!list || !list.source) return '';
        return JSON.stringify([list.source, list.movies, list.series]);
    }

    /**
     * Draw a card's badge, and remember a card live data can re-badge (a
     * Movie/Series with a TMDB id for trending, a card reading its series'
     * TMDB schedule) for the pass that runs when that data changes. Asks for
     * the series' schedule when it is not known or has expired.
     * @param ctx - Factory context.
     * @param el - Render target.
     * @param data - Normalized item data.
     * @param [itemId] - Jellyfin item id the data came from.
     * @param [returned] - Its tags are back on the page in a new card: the badge is drawn only when it is another one now.
     * */
    function renderData(ctx: TagCtx, el: HTMLElement, data: StatusData, itemId?: string | null, returned = false): void {
        // Cheap when fresh; refreshes a list that expired during a long session.
        activateStatus(ctx);
        ensureTrending(ctx);
        const readsSeries = wantsSeriesFacts(data);
        const badge = pickBadge(data, itemId, el);
        // All date badges can change when a local day passes.
        const previous = liveCards.get(el);
        if (!readsSeries || (previous && (previous.id !== normId(itemId) || previous.domId !== cardIdentity(el)))) {
            seriesWatch.unobserve(el);
        }
        const shown = badgeKey(badge);
        liveCards.set(el, { domId: cardIdentity(el), id: normId(itemId), data, shown, rev: trackRev });
        el.dataset[LIVE_ATTR] = '1';
        if (readsSeries) observeSeriesCard(ctx, el);
        // A direct-play lookup only for a card that would show nothing else,
        // and only once it is on screen (the module's idle slices).
        if (wantsDirectPlay(data) && itemId && (!badge || badge.kind === 'playback')) JE.tagDirectPlay?.track(el, String(itemId), onDirectPlayAnswer, data.media || '', versionOf(data, String(itemId)));
        else JE.tagDirectPlay?.untrack(el);
        const before = shownOn.get(el);
        shownOn.set(el, shown);
        if (returned && before === shown) return;
        if (returned && !badge) ctx.removeExistingOverlay(el);
        applyStatusTag(ctx, el, badge);
    }

    /** Observe schedule readers through one viewport observer, retaining identity guards (series-watch.ts). */
    function observeSeriesCard(ctx: TagCtx, el: HTMLElement): void {
        if (!seriesWatch.adopted() && typeof IntersectionObserver !== 'undefined') {
            const observer = new IntersectionObserver(entries => seriesWatch.report(ctx, observer, entries));
            seriesWatch.adopt(observer);
            // Only what can have taken a card away or made another of it: every watched card is looked at then.
            seriesTargetObserver = new MutationObserver(records => {
                if (records.some(record => record.type === 'attributes' || (record.removedNodes.length > 0 && isPageChange(record)))) seriesWatch.sweep();
            });
            seriesTargetObserver.observe(document.body, {
                subtree: true, childList: true, attributes: true, attributeFilter: ['data-id', 'data-itemid'],
            });
        }
        seriesWatch.observe(ctx, el);
    }

    /** Release all targets; the next schedule render creates observers lazily. */
    function releaseSeriesObservers(): void {
        seriesWatch.release();
        seriesTargetObserver?.disconnect();
        seriesTargetObserver = null;
    }

    /**
     * Until when nothing can be asked for a schedule-reading card: its series' facts are fresh
     * (not loading, not due a retry) and, for an ended series, the parent facts the finale rules
     * read are held (requestSeries asks for them whenever such a card comes on screen without them).
     * @returns Ms since the epoch, or 0 when something can be asked now.
     */
    function seriesRestUntil(card: LiveCard | undefined): number {
        const id = card?.data.seriesId;
        const known = id ? seriesInfo.get(id) : null;
        if (!id || !known || known.loading || known.retry || !(Date.now() < known.expires)) return 0;
        if (!TMDB_ENDED.has(known.facts?.status ?? '') || !JE.tagPipeline?.lookupItemFacts) return known.expires;
        const parentUntil = JE.tagPipeline.itemFactsExpiry?.(id) || 0;
        return parentUntil > Date.now() ? Math.min(known.expires, parentUntil) : 0;
    }

    /** @param el @returns Current pipeline card identity. */
    function cardIdentity(el: HTMLElement): string|null {
        const card = el.closest('[data-id], [data-itemid]');
        return card?.getAttribute('data-id') || card?.getAttribute('data-itemid') || null;
    }

    /** @param el @param {Object|undefined} card */
    function eligibleSeriesCard(el: HTMLElement, card: LiveCard | undefined): card is SeriesCard {
        return el.isConnected && seriesWatch.intersecting(el) && !!card && isCurrentRecord(card)
            && card.domId === cardIdentity(el)
            && !el.closest('.je-hidden') && wantsSeriesFacts(card.data);
    }

    /** @returns Whether any current visible card still needs an id; one page scan, on first use, per pass. */
    function visibleSeries(): (id: string) => boolean {
        let ids: Set<string> | undefined;
        return id => (ids ??= new Set([...document.querySelectorAll<HTMLElement>(LIVE_SELECTOR)]
            .flatMap(el => { const card = liveCards.get(el); return eligibleSeriesCard(el, card) ? [card.data.seriesId] : []; }))).has(id);
    }

    /**
     * Whether a card's record was made after everything that replaced the
     * data it holds. Checked at use, so a card that was detached while its
     * item was replaced, then put back, is caught as well.
     * */
    function isCurrentRecord(card: LiveCard): boolean {
        if (card.rev < staleBelowRev) return false;
        if (card.id === null) return true;
        const replaced = replacedAt.get(card.id);
        return replaced === undefined || replaced <= card.rev;
    }

    /**
     * React to the pipeline replacing or dropping its server cache, so the
     * live pass never redraws a card from data that is no longer trusted.
     *
     * A delta (id list) marks the records of those items stale: the card keeps
     * the badge it shows, like every other tag group does until the card is
     * rendered again, but a trending refresh no longer re-badges it from the
     * outdated dates.
     *
     * No id list means the whole cache went, and every record is marked stale.
     * Usually the pipeline dropped it ahead of re-rendering everything (a
     * Spoiler Guard or access change, a user switch), which records the cards
     * again. When it instead swapped a replacement download in under the
     * cards (info.replaced: a version change or rollback, possibly to an
     * empty cache) nothing would redraw them, so the status badges are
     * reinitialized: every one is removed and the pipeline is asked to render
     * the cards again from whatever it now has, for every card type.
     *
     * The module's own fallback caches (localStorage and the hot bucket, used
     * when a card has no server entry) hold the same dates and go the same
     * way, so a re-render cannot be served the outdated entry as a hit.
     * @param ctx - Factory context.
     * @param updatedIds - Item ids a delta replaced (info.letGo: only no longer held, no record is stale), or null for everything.
     * @param [info] - What the pipeline did with the cache.
     * */
    function onCacheReplaced(ctx: TagCtx, updatedIds: readonly string[] | null, info?: RefreshInfo): void {
        trackRev++;
        if (updatedIds) {
            for (const id of updatedIds) {
                ctx.deletePersistent(String(id));
                ctx.hot?.delete(String(id));
            }
            if (!info?.letGo && replacedAt.size + updatedIds.length > REPLACED_AT_CAP) {
                staleBelowRev = trackRev;
                replacedAt.clear();
            } else if (!info?.letGo) {
                for (const id of updatedIds) replacedAt.set(normId(id) ?? '', trackRev);
            }
            // A resting card whose parent facts left the cache can ask again.
            seriesWatch.check(ctx);
            return;
        }
        staleBelowRev = trackRev;
        replacedAt.clear();
        seriesEpoch++;
        seriesInfo.clear();
        seriesQueue.clear();
        parentFactsQueue.clear();
        parentFactsLoads.clear();
        // No series is known any more: every resting card can ask again.
        seriesWatch.check(ctx);
        ctx.clearPersistent();
        ctx.hot?.clear();
        if (info?.replaced && JE.currentSettings?.statusTagsEnabled) reinitializeStatusTags();
    }

    /**
     * After a fetch brought different live data (a trending list, or TMDB
     * schedules for some series): re-badge every recorded card on the page
     * whose badge changes with it (a new or changed rank or schedule badge,
     * or a card that falls back to its library badge or none). Each badge
     * goes through the renderer base, which has its card presented again.
     *
     * Data about single items (a direct-play answer) names them: the pass then reads only the
     * cards of those items, and is not the page's pass of the day (renderedDay stays, so the
     * next full pass still runs).
     * @param ctx - Factory context.
     * @param itemIds - The only items whose cards can have changed; omitted, every card.
     * */
    function applyLivePass(ctx: TagCtx, itemIds?: Iterable<string>): void {
        if (!statusActive || !JE.currentSettings?.statusTagsEnabled) return;
        const only = itemIds ? new Set(Array.from(itemIds, normId)) : null;
        if (!only) renderedDay = localDay(Date.now());
        document.querySelectorAll<HTMLElement>(LIVE_SELECTOR).forEach((el) => {
            const card = liveCards.get(el);
            if (!card || (only && !only.has(card.id))) return;
            if (ctx.shouldIgnore(el) || el.closest('.je-hidden')) return;
            if (!isCurrentRecord(card) || card.domId !== cardIdentity(el)) {
                seriesWatch.forget(el);
                return;
            }
            const badge = pickBadge(card.data, card.id, el);
            const key = badgeKey(badge);
            if (key === card.shown) return;
            card.shown = key;
            shownOn.set(el, key);
            // No badge now: removing the overlay is enough, a tagged marker
            // without one counts as untagged (ctx.isTagged).
            if (badge) applyStatusTag(ctx, el, badge);
            else ctx.removeExistingOverlay(el);
        });
    }

    /**
     * Fetch the trending list unless it is fresh, already loading, switched
     * off, or recently failed or empty (retried after TRENDING_RETRY_MS; only a
     * usable list is kept for TRENDING_TTL_MS). Stale data keeps being used
     * while a refresh runs; when the answer differs from the list in use, one
     * pass re-badges the cards on the page.
     * @param ctx - Factory context.
     * */
    function ensureTrending(ctx: TagCtx): void {
        if (!isTrendingWanted() || trending.promise) return;
        const now = Date.now();
        if (now < trending.retryAt) return;
        if (trending.data?.source && now - trending.fetchedAt < TRENDING_TTL_MS) return;
        if (!hasApiClient()) return;

        const previous = trendingKey(trending.data);
        trending.promise = (async () => {
            try {
                const response = record(await apiClient().ajax({
                    type: 'GET',
                    url: apiClient().getUrl('JellyfinEnhanced/status-tags/trending'),
                    dataType: 'json'
                }));
                const movies = record(response.movies);
                const series = record(response.series);
                trending.data = { source: typeof response.source === 'string' ? response.source : null, movies, series };
                trending.fetchedAt = Date.now();
                trending.retryAt = trending.data.source ? 0 : trending.fetchedAt + TRENDING_RETRY_MS;
            } catch (e) {
                console.warn(`${logPrefix} Could not load the trending list; showing date badges only.`, e);
                trending.data = trending.data || { source: null, movies: {}, series: {} };
                trending.retryAt = Date.now() + TRENDING_RETRY_MS;
            } finally {
                trending.promise = null;
            }
            if (trendingKey(trending.data) !== previous) applyLivePass(ctx);
        })();
    }

    /**
     * Queue a series for the next batched schedule request, unless its facts
     * are fresh or already being fetched.
     * @param ctx - Factory context.
     * @param seriesId - Normalised series item id.
     * */
    function requestSeries(ctx: TagCtx, seriesId: string): void {
        if (!statusActive || !JE.currentSettings?.statusTagsEnabled) return;
        const known = seriesInfo.get(seriesId);
        if (known && (known.loading || Date.now() < known.expires)) {
            if (!known.loading && TMDB_ENDED.has(known.facts?.status ?? '') && JE.tagPipeline?.lookupItemFacts
                && !JE.tagPipeline.peekItemFacts(seriesId) && !parentFactsLoads.has(seriesId)) {
                parentFactsLoads.add(seriesId);
                parentFactsQueue.add(seriesId);
                scheduleParentFacts(ctx);
            }
            return;
        }
        if (seriesQueue.has(seriesId) || !hasApiClient()) return;
        seriesInfo.set(seriesId, { facts: known?.facts ?? null, expires: known?.expires ?? 0, loading: true });
        seriesQueue.add(seriesId);
        if (!seriesTimer) seriesTimer = setTimeout(() => { flushSeries(ctx); }, SERIES_FLUSH_MS);
    }

    /**
     * Collect visible expired parents before starting a single serial drain.
     * @param ctx - Factory context.
     * */
    function scheduleParentFacts(ctx: TagCtx): void {
        if (parentFactsLoading || parentFactsTimer !== null || !parentFactsQueue.size || !statusActive) return;
        parentFactsTimer = setTimeout(() => { flushParentFacts(ctx); }, SERIES_FLUSH_MS);
    }

    /**
     * Refresh parents through the pipeline in bounded batches, with one live
     * recomputation per completed batch. New ids join the running drain; ids
     * already queued or loading cannot start duplicate requests. Cleanup drops
     * queued work and stale completions without opening another in-flight drain.
     * @param ctx - Factory context.
     * */
    async function flushParentFacts(ctx: TagCtx): Promise<void> {
        parentFactsTimer = null;
        const epoch = seriesEpoch;
        parentFactsLoading = true;
        try {
            while (parentFactsQueue.size && statusActive && epoch === seriesEpoch) {
                const ids = [...parentFactsQueue].slice(0, PARENT_FACTS_BATCH);
                for (const id of ids) parentFactsQueue.delete(id);
                const visible = new Set<string>();
                for (const el of seriesWatch.observed()) {
                    const card = liveCards.get(el);
                    if (eligibleSeriesCard(el, card)) visible.add(card.data.seriesId);
                }
                const batch = ids.filter(id => visible.has(id));
                if (batch.length) await JE.tagPipeline?.lookupItemFacts(batch);
                if (epoch !== seriesEpoch) return;
                for (const id of ids) parentFactsLoads.delete(id);
                if (batch.some(id => JE.tagPipeline?.peekItemFacts(id))) applyLivePass(ctx);
                seriesWatch.restAnswered(ctx);
            }
        } finally {
            parentFactsLoading = false;
            scheduleParentFacts(ctx);
        }
    }

    /**
     * Send the queued series ids, SERIES_BATCH per request, one request at a
     * time. Every id asked about is kept for SERIES_TTL_MS (an id the server
     * left out has no facts), or SERIES_RETRY_MS after a failed request. When
     * any series' facts changed, one pass re-badges the cards on the page. An
     * answer that lands after a user switch is dropped.
     * @param ctx - Factory context.
     * */
    async function flushSeries(ctx: TagCtx): Promise<void> {
        seriesTimer = null;
        const epoch = seriesEpoch;
        const ids = [...seriesQueue];
        seriesQueue.clear();
        let changed = false;
        for (let i = 0; i < ids.length; i += SERIES_BATCH) {
            const visible = visibleSeries(), batch = ids.slice(i, i + SERIES_BATCH).filter(id => {
                if (visible(id)) return true;
                const known = seriesInfo.get(id);
                if (known) known.loading = false;
                return false;
            });
            if (batch.length === 0) continue;
            for (const id of batch) {
                const known = seriesInfo.get(id);
                seriesInfo.set(id, { facts: known?.facts ?? null, expires: known?.expires ?? 0, loading: true });
            }
            let answer: unknown = null;
            let ok = false;
            try {
                answer = await apiClient().ajax({
                    type: 'GET',
                    url: apiClient().getUrl('JellyfinEnhanced/status-tags/series', { ids: batch.join(',') }),
                    dataType: 'json'
                });
                ok = true;
            } catch (e) {
                console.warn(`${logPrefix} Could not load series schedules; showing library badges only.`, e);
            }
            if (epoch !== seriesEpoch) return;
            const byId = new Map<string | null, unknown>();
            for (const [key, value] of Object.entries(record(answer))) byId.set(normId(key), value);
            const now = Date.now();
            for (const id of batch) {
                const previous = seriesInfo.get(id)?.facts ?? null;
                const failed = !ok || record(byId.get(id)).retry === true;
                const facts = failed ? previous : readSeriesFacts(byId.get(id), airDay);
                seriesInfo.set(id, { facts, expires: now + (failed ? SERIES_RETRY_MS : SERIES_TTL_MS), retry: failed });
                if (JSON.stringify(previous) !== JSON.stringify(facts)) changed = true;
            }
            // A page of episodes asked only for the episodes' tag entries. Get their series' too
            // before resolving the same regular finale as a series card.
            const endedIds = batch.filter(id => TMDB_ENDED.has(seriesInfo.get(id)?.facts?.status ?? ''));
            if (endedIds.length) await JE.tagPipeline?.lookupItemFacts?.(endedIds);
            if (epoch !== seriesEpoch) return;
        }
        if (changed || renderedDay !== localDay(Date.now())) applyLivePass(ctx);
        armSeriesRetry(ctx);
        seriesWatch.restAnswered(ctx);
    }

    /**
     * Retry failed lookups still represented by visible cards, using one shared timer.
     * @param ctx */
    function armSeriesRetry(ctx: TagCtx): void {
        if (seriesRetryTimer) clearTimeout(seriesRetryTimer);
        seriesRetryTimer = null;
        if (!statusActive || !JE.currentSettings?.statusTagsEnabled) return;
        const visible = visibleSeries(), due = [...seriesInfo].filter(([id, value]) => value.retry && !value.loading && visible(id))
            .map(([, value]) => value.expires);
        if (!due.length) return;
        seriesRetryTimer = setTimeout(() => {
            seriesRetryTimer = null;
            const visibleNow = visibleSeries();
            for (const [id, value] of seriesInfo) {
                if (value.retry && Date.now() >= value.expires && visibleNow(id)) requestSeries(ctx, id);
            }
        }, Math.max(0, Math.min(...due) - Date.now()));
    }

    /**
     * Re-evaluate current cards at local midnight, including after suspended tabs return.
     * Date arithmetic uses the local calendar so DST days need not be 24 hours.
     * @param ctx */
    function armMidnight(ctx: TagCtx): void {
        if (midnightTimer) clearTimeout(midnightTimer);
        midnightTimer = null;
        if (!statusActive || !JE.currentSettings?.statusTagsEnabled) return;
        const now = Date.now();
        const next = new Date(now);
        next.setHours(24, 0, 0, 0);
        midnightTimer = setTimeout(() => {
            midnightTimer = null;
            applyLivePass(ctx);
            armMidnight(ctx);
        }, Math.max(1, next.getTime() - now));
    }

    /** @param ctx @returns Refresh a tab returning from background/sleep. */
    function refreshCalendar(ctx: TagCtx): void {
        if (!statusActive || !JE.currentSettings?.statusTagsEnabled) return;
        applyLivePass(ctx);
        // Rests that ended while the tab slept: those cards go back under the observer.
        seriesWatch.wake(ctx);
        for (const id of [...seriesInfo.keys()].filter(visibleSeries())) requestSeries(ctx, id);
        armMidnight(ctx);
        armSeriesRetry(ctx);
    }

    /**
     * Cancel page-owned timers and invalidate pending answers before releasing cards.
     * */
    function stopStatus(): void {
        statusActive = false;
        seriesEpoch++;
        for (const timer of [midnightTimer, seriesTimer, seriesRetryTimer, parentFactsTimer]) {
            if (timer !== null) clearTimeout(timer);
        }
        midnightTimer = seriesTimer = seriesRetryTimer = parentFactsTimer = null;
        seriesWatch.stop();
        checkWatch.stop();
        seriesQueue.clear();
        parentFactsQueue.clear();
        parentFactsLoads.clear();
        for (const value of seriesInfo.values()) value.loading = false;
        releaseSeriesObservers();
        document.querySelectorAll<HTMLElement>(LIVE_SELECTOR).forEach(el => {
            liveCards.delete(el);
            delete el.dataset[LIVE_ATTR];
        });
        renderedDay = null;
    }

    /** @param ctx @returns Arm a new active rendering lifetime once. */
    function activateStatus(ctx: TagCtx): void {
        if (statusActive || !JE.currentSettings?.statusTagsEnabled) return;
        statusActive = true;
        armMidnight(ctx);
    }

    /**
     * One live pass for the direct-play answers a slice applied (one stable callback, so a slice
     * runs it once), over the cards of the items answered (all of them when none are named).
     */
    function onDirectPlayAnswer(itemIds?: Set<string>) {
        if (statusCtx) applyLivePass(statusCtx, itemIds);
    }

    /** Factory spec — everything status-specific lives here. */
    const spec: TagSpec = {
        logPrefix,
        settingKey: 'statusTagsEnabled',
        containerClass,
        taggedAttr: 'jeStatusTagged',
        styleId: 'jellyfin-enhanced-status-tags-css',
        position: { userKey: 'statusTagsPosition', pluginKey: 'StatusTagsPosition', fallback: 'top-right' },
        cache: {
            key: 'JellyfinEnhanced-statusTagsCache',
            legacyPrefix: 'statusTagsCache',
            hotBucket: 'status',
            saveOnUnload: false,
        },
        buildCss() {
            return statusStyles(containerClass, tagClass);
        },
        pipeline: {
            needsFirstEpisode: false,
            // Series/Season "New Episode" and the schedule/milestone facts on
            // the /tag-data fallback path.
            needsLatestEpisode: true,
            render(ctx: TagCtx, el, item) {
                if (ctx.shouldIgnore(el)) return;
                if (ctx.isTagged(el)) return;
                if (el.closest('.je-hidden')) return;

                const itemId = String(item.Id);
                JE.tagPipeline?.rememberItemFacts?.(item);
                const data = { ...fromItem(item, mediaInputs()), fetchedAt: Date.now() };
                // The shared factory stamps this accepted answer with its own strip revision.
                // Empty guarded answers are page-local hits; only unstripped answers persist.
                setCachedEntry(ctx, itemId, data);
                renderData(ctx, el, data, itemId);
            },
            renderFromCache(ctx: TagCtx, el, itemId) {
                if (ctx.isTagged(el)) return true;
                if (ctx.shouldIgnore(el)) return true;
                if (el.closest('.je-hidden')) return true;
                const cached = getCachedEntry(ctx, itemId);
                if (!cached) return false;
                if ((cached.type === 'Series' || cached.type === 'Season') && JE.tagPipeline?.rememberItemFacts
                    && !JE.tagPipeline.peekItemFacts(itemId)) {
                    // Restore the filtered projection with its original age, never the redraw time.
                    JE.tagPipeline.rememberItemFacts({
                        Type: cached.type, SeriesId: cached.seriesId, SeasonNumber: cached.season,
                        Status: cached.status, LatestEpisodeAdded: cached.latest, LatestEpisodeAired: cached.latestAired,
                        LatestEpisodeIndex: cached.latestIndex ? {
                            Season: cached.latestIndex.s, Episode: cached.latestIndex.e, IsLast: cached.latestIndex.isLast,
                        } : null,
                        SeasonPremiere: cached.seasonPremiere ? { Season: cached.seasonPremiere.s, Aired: cached.seasonPremiere.aired } : null,
                        SeasonAddedSpan: cached.addedSpan ? {
                            First: cached.addedSpan.first, Last: cached.addedSpan.last, Count: cached.addedSpan.count, CoveredThrough: cached.addedSpan.coveredThrough,
                        } : null,
                    }, itemId, cached.fetchedAt);
                    // Misses join the pipeline's existing batch instead of renewing stale facts.
                    if (!JE.tagPipeline.peekItemFacts(itemId)) return false;
                }
                renderData(ctx, el, cached, itemId);
                // A cached "no badge" is still a cache hit — nothing to fetch.
                return true;
            },
            renderFromServerCache(ctx: TagCtx, el, entry, itemId) {
                if (ctx.isTagged(el)) return;
                if (ctx.shouldIgnore(el)) return;
                if (el.closest('.je-hidden')) return;
                renderData(ctx, el, fromServerEntry(entry, itemId, mediaInputs()), itemId);
            },
            returned(ctx: TagCtx, el, entry, itemId) {
                // What live data can change is taken up again too: off the page the card was forgotten (sweep).
                if (!ctx.shouldIgnore(el)) renderData(ctx, el, fromServerEntry(entry, itemId, mediaInputs()), itemId, true);
            },
            cleanup() {
                stopStatus();
                JE.tagDirectPlay?.reset();
            },
            onServerCacheRefresh(ctx: TagCtx, updatedIds, info) {
                onCacheReplaced(ctx, updatedIds, info);
            },
        },
    };

    /** ctx handle from the first registration */
    let statusCtx: TagCtx | null = null;
    /** the session user-change hook is registered once per page */
    let userChangeRegistered: boolean = false;

    /**
     * Register the Status Tags renderer with the tag pipeline and start the
     * trending fetch. Idempotent: a repeat call re-registers with fresh settings.
     * */
    JE.initializeStatusTags = function(): void {
        console.log(`${logPrefix} Starting...`);
        stopStatus();

        if (!userChangeRegistered) {
            userChangeRegistered = true;
            // The outgoing user's cards and dates must not be redrawn by a
            // trending or schedule answer that lands during the switch; the
            // pipeline re-renders everything for the incoming user, whose
            // series lookups (resolved through them) start over.
            JE.session?.onUserChange?.('status-tags', () => {
                trackRev++;
                staleBelowRev = trackRev;
                replacedAt.clear();
                stopStatus();
                seriesInfo.clear();
            });
        }
        const registered = JE.core.tagRenderer.register('status', spec);
        statusCtx = registered;
        registered.injectCss();
        activateStatus(registered);
        ensureTrending(registered);
        if (!calendarEventsRegistered) {
            calendarEventsRegistered = true;
            document.addEventListener('visibilitychange', () => {
                if (!document.hidden && statusCtx) refreshCalendar(statusCtx);
            });
            window.addEventListener('focus', () => { if (statusCtx) refreshCalendar(statusCtx); });
            window.addEventListener('pagehide', event => { if ((event.target === window || event.target === document) && !event.persisted) stopStatus(); });
            window.addEventListener('pageshow', event => { if (event.persisted) reinitializeStatusTags(); });
        }

        console.log(`${logPrefix} Initialized successfully.`);
    };

    /**
     * Remove every status badge and redraw them with the current settings
     * (position, badge switches), fetching the trending list and series
     * schedules if now needed.
     * */
    function reinitializeStatusTags(): void {
        JE.core.tagRenderer.reinitialize('status', spec);
        if (statusCtx && JE.currentSettings?.statusTagsEnabled) {
            activateStatus(statusCtx);
            ensureTrending(statusCtx);
        }
    }
    JE.reinitializeStatusTags = reinitializeStatusTags;

    // Previews may enable this group while the signed-in user has it off.
    JE.core.tagRenderer.registerStyles(spec);
}
