import type { RenderExtras } from './contract';
import { idText, isRecord, type JsonRecord, memberRecord, members, normalizeItemId, record, stringList } from './dto';
import { neededSeriesId } from './lookup-needs';
import { CARD_IMAGE_SELECTOR, isMediaType, logPrefix, SERVER_BATCH_LIMIT, type PipelineFns, type PipelineState, type QueuedCard } from './state';
import type { TagRuntimeBridge } from './tag-pipeline';

const FETCH_DEBOUNCE_MS = 50; // Debounce only the batch API call, not the scan
/** How long the next cards wait for a batch that is not answered. It still can be: its cards are drawn then. */
const BATCH_WAIT_MS = 20_000;
// Separate, much larger threshold for yielding during batch render (see processBatch).
const RENDER_YIELD_CHUNK = 40;
// ── Queue Processing ───────────────────────────────────────────────

/**
 * The fetch queue: debounced scheduling and the batched /tag-data requests that render queued cards.
 * @param s - The pipeline's shared mutable state (state.ts).
 * @param JE - The tag runtime bridge.
 * @param deps - The other pipeline modules' functions, filled in by createTagPipeline before any of them runs.
 */
export function createQueue(s: PipelineState, JE: TagRuntimeBridge, deps: PipelineFns) {
    /** The batch that was last not waited for any longer: two are on their way at most, not counting what a page that was left (another generation) still waits for. */
    let stalled = { generation: -1, done: Promise.resolve() };

    /** Card image → the answer it shows: when that was asked for, and when it came. */
    const answers = new WeakMap<HTMLElement, { readonly asked: number; readonly came: number }>();
    /** Whether an earlier question, one that was given up perhaps, was answered since the card was queued. */
    const isAnswered = (card: QueuedCard): boolean => (answers.get(card.el)?.came ?? -Infinity) >= card.queuedAt;

    /**
     * Debounce a drain of the request queue. No-op while a drain is running:
     * that drain picks the queued cards up itself, or, when it was cancelled
     * by a generation bump, schedules the next one as it exits.
     * */
    function scheduleFetch(): void {
        if (s.requestQueue.length === 0 || s.isProcessing) return;
        if (s.fetchTimer) clearTimeout(s.fetchTimer);
        s.fetchTimer = setTimeout(() => {
            s.fetchTimer = null;
            processQueue();
        }, FETCH_DEBOUNCE_MS);
    }


    /**
     * Put the queued cards in document order. The sort is stable: cards no longer
     * on the page keep their order, after the others (the drain drops them).
     */
    function queueInDocumentOrder(): void {
        const rank = new Map<Element, number>();
        for (const el of document.querySelectorAll(CARD_IMAGE_SELECTOR)) rank.set(el, rank.size);
        const gone = rank.size;
        s.requestQueue.sort((a, b) => (rank.get(a.el) ?? gone) - (rank.get(b.el) ?? gone));
    }


    /**
     * The server said what a card shows: its old tags go, for the new ones to be drawn or for good.
     * @param item - The tag data its tags are from now, if Spoiler Guard can hide it later.
     * @param asked - When that was asked for.
     * @returns False when the card has the answer to a newer question: this one came late, and changes nothing.
     */
    function settle(card: QueuedCard, item: JsonRecord | null, asked: number): boolean {
        if ((answers.get(card.el)?.asked ?? -Infinity) > asked) return false;
        const since = isAnswered(card);
        card.answered = true;
        s.failed.delete(card.el);
        s.processedCards.add(card.el);
        answers.set(card.el, { asked, came: performance.now() });
        if (card.clear) card.clear();
        // It had no tags when it was queued.
        else if (since) deps.wipe(card.el);
        deps.noteMadeFrom(card.el, item);
        return true;
    }


    /**
     * Drain the request queue in SERVER_BATCH_LIMIT-sized chunks.
     * */
    async function processQueue(): Promise<void> {
        if (s.isProcessing || s.requestQueue.length === 0) return;
        s.isProcessing = true;
        let cancel: () => void = () => {};
        const cancelled = new Promise<void>(resolve => { cancel = resolve; });
        s.cancelBatchWait = cancel;

        try {
            const myGeneration = s.batchGeneration;

            // Chunk into batches of SERVER_BATCH_LIMIT to avoid 400 errors
            while (s.requestQueue.length > 0) {
                if (myGeneration !== s.batchGeneration) break; // navigation happened
                // More than one batch's worth is split in document order, not in the order the scan
                // drew them (the visible ones first): which cards share a batch decides
                // which series its response already carries, and so which parent-series lookups
                // follow (and what a card shows if one fails).
                if (s.requestQueue.length > SERVER_BATCH_LIMIT) queueInDocumentOrder();
                const batch = s.requestQueue.splice(0, SERVER_BATCH_LIMIT)
                    // Drop cards invalidated or removed from the DOM since they were queued (e.g. a
                    // page like search re-renders its whole result set on every
                    // keystroke, on the same generation). Skipping them here avoids
                    // fetching and rendering tag data nobody will ever see.
                    .filter((entry) => entry.el.isConnected && deps.stillShows(entry));
                if (batch.length === 0) continue;
                s.activeBatch = batch;
                // The transport can finish in the background, but a retired
                // generation must not hold fresh guard/user work behind it.
                // processBatch checks its generation after every await and before writes.
                const done = processBatch(batch, myGeneration);
                let givenUp = false, timer: ReturnType<typeof setTimeout> | undefined;
                const late = new Promise<void>(resolve => {
                    timer = setTimeout(() => void (stalled.generation === myGeneration ? stalled.done : Promise.resolve()).then(() => { givenUp = true; resolve(); }), BATCH_WAIT_MS);
                });
                await Promise.race([done, cancelled, late]).finally(() => clearTimeout(timer));
                if (myGeneration !== s.batchGeneration) break;
                if (givenUp) stalled = { generation: myGeneration, done: done.catch(() => {}) };
                s.activeBatch = [];
                const unanswered: HTMLElement[] = [];
                for (const entry of batch) {
                    // Cards still waiting for item data the batch didn't bring show their tags without it.
                    if (entry.awaiting) JE.core.tagLayout?.releaseCardContext?.(entry.renderTarget, entry.awaiting);
                    if (entry.answered || isAnswered(entry) || !deps.stillShows(entry)) continue;
                    // It had its pause: looked at again, it is asked for again.
                    if (givenUp) s.processedCards.delete(entry.el);
                    if (entry.el.isConnected) unanswered.push(entry.el);
                }
                if (unanswered.length > 0) deps.askLater(unanswered);
            }
        } finally {
            if (s.cancelBatchWait === cancel) s.cancelBatchWait = null;
            s.activeBatch = [];
            s.isProcessing = false;
            // Cancelled by a generation bump (a reinitialize or navigation
            // while a batch was in flight): the scan that followed queued its
            // cache misses but could not start a drain while this one ran.
            scheduleFetch();
        }
    }


    /**
     * Fetch item data for a batch of cards and fan out to all enabled renderers.
     * @param batch - Queued card entries.
     * @param generation - Batch generation counter to detect stale navigations.
     * */
    async function processBatch(batch: QueuedCard[], generation: number): Promise<void> {
        const userId = deps.apiClient().getCurrentUserId();
        if (!userId) return;
        const epoch = JE.session?.getEpoch?.();
        /** @returns This batch still belongs to the active navigation and session. */
        const isCurrent = (): boolean => generation === s.batchGeneration
            && userId === deps.apiClient().getCurrentUserId() && epoch === JE.session?.getEpoch?.();

        // Use arrays per ID to handle duplicate items (same movie in multiple rows)
        const elMap = new Map<string, QueuedCard[]>();
        for (const b of batch) {
            const sameItem = elMap.get(b.itemId);
            if (sameItem) sameItem.push(b);
            else elMap.set(b.itemId, [b]);
        }
        const ids = [...elMap.keys()];

        // Series/Season "latest episode added" costs the server a query per
        // container, so it is only asked for when an enabled renderer reads it.
        let needsLatestEpisode = false;
        for (const [, r] of s.renderers) {
            if (r.isEnabled() && r.needsLatestEpisode) { needsLatestEpisode = true; break; }
        }

        const askedAt = performance.now();
        try {
            // Single API call for ALL cache-miss items via POST (no URL length limit)
            const response = record(await deps.apiClient().ajax({
                type: 'POST',
                url: deps.apiClient().getUrl(`/JellyfinEnhanced/tag-data/${userId}`, needsLatestEpisode ? { latestEpisode: true } : undefined),
                data: JSON.stringify(ids),
                contentType: 'application/json',
                dataType: 'json'
            }));

            const answered = members(response.Items);

            // Abort if navigation happened while we were waiting for the API response
            if (!isCurrent()) return;
            // (One that was given up does not make the pauses short again: the server is as slow as before.)
            if (performance.now() - askedAt < BATCH_WAIT_MS) s.failures = 0;
            if (needsLatestEpisode) answered.forEach(item => deps.rememberItemFacts(memberRecord(item)));
            const items = answered.map(memberRecord);
            const stripRevision = typeof response.StripRevision === 'string' ? response.StripRevision : null;
            // Spoiler Guard can hide these by a watched mark, which the revision does not tell: nothing is kept of them.
            const confirm = new Set(stringList(response.Confirm).map(normalizeItemId));
            // Made under another Spoiler Guard strip than the tags on the page: every card is looked at again.
            if (deps.noteStripRevision(stripRevision)) {
                deps.scanPage();
                return;
            }

            // Series the answer already carries need no further request.
            const answeredItems = new Map<string, JsonRecord>();
            for (const item of items) {
                // An item without an id fails the batch here: nothing in it could be matched to a card.
                if (item.Id === undefined || item.Id === null) throw new TypeError('A tag-data item has no id');
                const id = normalizeItemId(item.Id);
                answeredItems.set(id, item);
                // (Now: a card elsewhere may be noted as made from it, and this page be left before its own is drawn.)
                if (confirm.has(id)) deps.noteTagData(item, askedAt);
            }

            // Cards of theirs elsewhere, on the page kept behind this one perhaps, that were drawn from another answer.
            if (confirm.size > 0) deps.entriesArrived([...confirm], answeredItems, new Set(batch.map(({ el }) => el)));
            // Not there for this user, or nothing that has tags.
            for (const [id, cards] of elMap) {
                if (!isMediaType(answeredItems.get(id)?.Type)) for (const card of cards) if (deps.stillShows(card)) settle(card, null, askedAt);
            }

            // What the enabled renderers need beyond the answer: asked for in one go, before any card is drawn.
            const enabled = [...s.renderers.values()].filter(renderer => renderer.isEnabled());
            const anyNeedsFirstEp = enabled.some(renderer => renderer.needsFirstEpisode);
            const firstEpisodeIds = new Map<JsonRecord, string | null>();
            const seriesIds = new Map<JsonRecord, string>();
            for (const item of items) {
                const firstEpisode = isRecord(item.FirstEpisode) ? item.FirstEpisode : null;
                if (anyNeedsFirstEp && firstEpisode?.NeedsStreamFetch) firstEpisodeIds.set(item, idText(firstEpisode.Id));
                const seriesId = neededSeriesId(item, enabled);
                if (seriesId && !answeredItems.has(normalizeItemId(seriesId))) seriesIds.set(item, seriesId);
            }
            deps.warmFirstEpisodes(userId, [...firstEpisodeIds].flatMap(([item, episodeId]) => (episodeId ? [{ parentId: String(item.Id), episodeId }] : [])));
            deps.warmParentSeries(userId, [...new Set(seriesIds.values())]);

            // Render each item as soon as its data is ready.
            // Items that need nothing more (Movies, most Episodes) render immediately.
            // The others (Series, Season, children of a series elsewhere) render once their lookups answered.
            // This way a slow lookup doesn't block everything else.

            const renderItem = (item: JsonRecord, firstEpisode: JsonRecord | null, lookedUpSeries: JsonRecord | null = null): void => {
                // Re-check per render: first-episode/parent-series awaits can
                // span a navigation OR a user switch (clearProcessed bumps the
                // generation) — stale data must not be rendered or persisted.
                if (!isCurrent()) return;
                const itemId = normalizeItemId(item.Id);
                const batchEntries = elMap.get(itemId);
                if (!batchEntries || batchEntries.length === 0) return;
                if (!isMediaType(item.Type)) return;
                deps.rememberLookFacts(itemId, item);

                let parentSeries: JsonRecord | null = null;
                let ratingParentSeries: JsonRecord | null = null;
                if (item.SeriesId) {
                    parentSeries = answeredItems.get(normalizeItemId(item.SeriesId)) ?? lookedUpSeries;
                    if ((item.Type === 'Season' || item.Type === 'Episode') &&
                        !item.CommunityRating && !item.CriticRating) {
                        ratingParentSeries = parentSeries;
                    }
                }

                // Render to ALL cards with this ID (same item can appear in multiple rows)
                for (const entry of batchEntries) {
                    let { el, renderTarget } = entry;
                    if (!deps.stillShows(entry)) continue; // the card now shows another item
                    // The very tags it has. (An episode's can be from its series, too.)
                    if (entry.was && !item.SeriesId && deps.sameTagData(entry.was, item)) {
                        delete entry.clear;
                        settle(entry, confirm.has(itemId) ? item : null, askedAt);
                        continue;
                    }
                    // The queued renderTarget can go stale between scan and render
                    // (Series/Season wait on a first-episode fetch first, giving
                    // Jellyfin time to rebuild the card's subtree). Re-resolve from
                    // the still-tracked card element rather than dropping the tag —
                    // resolveRenderTarget is a couple of cheap DOM queries, not a fetch.
                    if (!renderTarget.isConnected) {
                        if (!el.isConnected) continue; // card itself is gone
                        renderTarget = deps.resolveRenderTarget(el);
                    }
                    const extras: RenderExtras = { firstEpisode, parentSeries, ratingParentSeries, renderTarget, stripRevision: confirm.has(itemId) ? null : stripRevision };
                    if (!settle(entry, confirm.has(itemId) ? item : null, askedAt)) continue;
                    // Dropped by the layout when the card shows another item by now.
                    if (JE.core.tagLayout?.setCardContext?.(renderTarget, item, itemId, entry.cardId) === false) continue;
                    deps.drawWithRenderers(renderer => renderer.render(renderTarget, item, extras));
                }
            };

            // Yield every RENDER_YIELD_CHUNK items so a large batch (e.g. a
            // broad search, or a page of series whose first episodes arrive together)
            // can't block the main thread in one long synchronous stretch.
            let renderedSinceYield = 0;
            let yielding: Promise<void> | null = null;
            const countRender = (): void => {
                if (++renderedSinceYield < RENDER_YIELD_CHUNK) return;
                renderedSinceYield = 0;
                yielding = deps.idleYield().then(() => { yielding = null; });
            };

            /** Draw one item once its lookups answered (null for one that failed). */
            const renderWhenLookedUp = async (item: JsonRecord): Promise<void> => {
                const episodeId = firstEpisodeIds.get(item);
                const seriesId = seriesIds.get(item);
                const [firstEpisode, series] = await Promise.all([
                    episodeId !== undefined ? deps.getFirstEpisode(userId, String(item.Id), episodeId) : isRecord(item.FirstEpisode) ? item.FirstEpisode : null,
                    seriesId ? deps.getParentSeries(userId, seriesId) : null,
                ]);
                while (yielding) await yielding;
                if (!isCurrent()) return;
                renderItem(item, firstEpisode, series);
                countRender();
            };

            const waiting: Promise<void>[] = [];
            for (const item of items) {
                if (firstEpisodeIds.has(item) || seriesIds.has(item)) {
                    waiting.push(renderWhenLookedUp(item).catch(err => console.warn(`${logPrefix} Drawing item ${String(item.Id)} failed:`, err)));
                    continue;
                }
                renderItem(item, isRecord(item.FirstEpisode) ? item.FirstEpisode : null);
                countRender();
                while (yielding) await yielding;
                if (!isCurrent()) return; // navigation or user switch while yielded
            }

            // Wait for the rest before marking the batch done.
            await Promise.all(waiting);
        } catch (err) {
            if (!isCurrent()) return;
            console.warn(`${logPrefix} Batch fetch failed, falling back to individual fetches:`, err);
            // Fallback: process items individually
            for (const queued of batch) {
                const { el, renderTarget: queuedRenderTarget, itemId, cardId } = queued;
                if (!isCurrent()) break; // navigation or user switch
                try {
                    const item = JE.helpers?.getItemCached
                        ? await JE.helpers.getItemCached(itemId, { userId })
                        : await deps.apiClient().getItem(userId, itemId);
                    if (!isCurrent()) return;
                    if (!isRecord(item) || !isMediaType(item.Type)) continue;
                    deps.rememberLookFacts(itemId, item, 'item');

                    const firstEpisode = (item.Type === 'Series' || item.Type === 'Season')
                        ? await deps.getFirstEpisode(userId, String(item.Id)) : null;
                    if (!isCurrent()) break; // switched during the awaits above
                    if (!deps.stillShows(queued)) continue; // the card now shows another item
                    let renderTarget = queuedRenderTarget;
                    if (!renderTarget.isConnected) {
                        if (!el.isConnected) continue; // card itself is gone
                        renderTarget = deps.resolveRenderTarget(el);
                    }
                    const extras: RenderExtras = { firstEpisode, parentSeries: null, ratingParentSeries: null, renderTarget, stripRevision: null };
                    const layout = JE.core.tagLayout;
                    if (layout?.cardIdentity && layout.cardIdentity(renderTarget) !== cardId) continue;
                    // (Which of them Spoiler Guard can hide later nobody said.)
                    const canBeHidden = s.tagStripRevision !== 'none';
                    if (canBeHidden) deps.noteTagData(item, askedAt);
                    if (!settle(queued, canBeHidden ? item : null, askedAt)) continue;
                    if (!deps.needsLibraryFacts() && layout?.setCardContext?.(renderTarget, item, itemId, cardId) === false) continue;

                    deps.drawWithRenderers(renderer => renderer.render(renderTarget, item, extras));
                } catch {}
            }
        }
    }

    return { scheduleFetch };
}
