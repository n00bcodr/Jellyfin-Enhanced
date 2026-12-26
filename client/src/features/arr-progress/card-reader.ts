import type { ArrProgressApi, CachedProgress, CardsTiming } from './types';

interface ReaderDependencies {
    readonly core: ArrProgressApi;
    readonly timing: CardsTiming;
    /** Ids of the cards in or near the viewport. */
    idsShown(): ReadonlySet<string>;
    /** Ids of every card in the shown views. */
    idsOnPage(): ReadonlySet<string>;
    /** Ids of the cards in the shown views whose titles can have a download, in the order of the page. */
    idsToRead(): ReadonlySet<string>;
    /** Paints the cards of these items from the cache. */
    paint(ids: ReadonlySet<string>): void;
}

interface Batch {
    readonly ids: readonly string[];
    /** Whether it has cards nobody looks at yet. */
    readonly rest: boolean;
}

/**
 * Reads the progress of cards: ids asked for close together make one low-priority request (at most `batch` of them), an
 * item is in one request at a time, answers are kept while they count, and a failed batch is asked again after a
 * pause that grows. While the tab is hidden nothing is asked: the ids wait until it is shown.
 *
 * An answer counts for a minute, unless the server has told of a change since it was asked for.
 *
 * Cards that come near are asked for by themselves. Once somebody scrolls, the next request has the rest of the page with
 * it, and the rows after that ask nothing. Nothing else asks for cards out of view.
 */
export function createCardReader({ core, timing, idsShown, idsOnPage, idsToRead, paint }: ReaderDependencies) {
    const cache = new Map<string, CachedProgress>();
    const queued = new Set<string>();
    /** item id -> its revision, and the changes the server had told of, when it was asked for. */
    const inFlight = new Map<string, { readonly revision: number; readonly changes: number }>();
    /** item id -> invalidations: an answer asked for before one is dropped. */
    const revisions = new Map<string, number>();
    const retryIds = new Set<string>();
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    /** The card a scroll reached since the last request, and the one around which the next request takes the rest of the page along. */
    let scrolledTo: string | null = null;
    let restAround: string | null = null;
    /** A request with the rest of this page in it failed: its cards are asked for only as they come near from then on. */
    let restFailed = false;
    /** Bumped when another page is opened. */
    let visit = 0;
    /** Bumped when everything is dropped: an answer asked for before is dropped with it. */
    let generation = 0;

    const revision = (id: string): number => revisions.get(id) ?? 0;

    /** Whether a request is out whose answer for the item still counts: nothing dropped it since it was asked for. */
    const answerDue = (id: string): boolean => inFlight.get(id)?.revision === revision(id);

    function arm(): void {
        if (queued.size) flushTimer ??= setTimeout(() => { void flush(); }, timing.flush);
    }

    /** Drops an item's answer so it is read again (its ring stays until the new answer). */
    function forget(id: string): void {
        revisions.set(id, revision(id) + 1);
        cache.delete(id);
    }

    /** An item's answer while it counts. */
    function fresh(id: string): CachedProgress | null {
        const entry = cache.get(id);
        return entry && entry.changes === core.changes() && Date.now() - entry.at < timing.ttl ? entry : null;
    }

    /** Takes the next of these ids to ask for, at most `most`; one already in a request waits for that answer. */
    function take(ids: readonly string[], most = timing.batch): string[] {
        const batch = ids.filter(id => !inFlight.has(id)).slice(0, most);
        for (const id of batch) {
            queued.delete(id);
            inFlight.set(id, { revision: revision(id), changes: core.changes() });
        }
        return batch;
    }

    /** The cards of the page without an answer that counts, those next to a card first. */
    function restOf(around: string): string[] {
        const page = [...idsToRead()];
        const from = page.indexOf(around);
        const away = new Map(page.map((id, at) => [id, Math.abs(at - from)]));
        return page.filter(id => !fresh(id) && !retryIds.has(id)).sort((x, y) => (away.get(x) ?? 0) - (away.get(y) ?? 0));
    }

    /** What waits in the queue. The request after the first one of a scroll has the rest of the page with it. */
    function takeBatch(): Batch {
        const around = restFailed || restAround === null ? null : scrolledTo ?? restAround;
        restAround = around === null ? scrolledTo : null;
        scrolledTo = null;
        const waiting = take([...queued]);
        const rest = around === null ? [] : take(restOf(around), timing.batch - waiting.length);
        return { ids: [...waiting, ...rest], rest: rest.length > 0 };
    }

    async function flush(): Promise<void> {
        clearTimeout(flushTimer);
        flushTimer = undefined;
        const asked = generation;
        const current = core.responseGuard();
        while (core.ringOn() && !document.hidden) {
            const { ids: batch, rest } = takeBatch();
            if (!batch.length) {
                prune();
                return;
            }
            const changes = core.changes(), page = visit;
            const answer = await core.fetchProgress(batch);
            if (!current() || asked !== generation) return;
            const valid = batch.filter(answerDue);
            for (const id of batch) inFlight.delete(id);
            // Asked for again while it was out.
            arm();
            if (answer.outcome === 'disabled') return; // the off listener stopped everything
            if (answer.outcome !== 'ok') {
                restFailed ||= rest && page === visit;
                restAround = null;
                retryLater(valid);
                continue;
            }
            failures = 0;
            const at = Date.now();
            for (const id of valid) cache.set(id, { progress: answer.data.items.get(id) ?? null, at, changes });
            const shown = rest ? idsShown() : null;
            // A card further on gets its ring from this answer when it comes near.
            paint(new Set(shown ? valid.filter(id => shown.has(id)) : valid));
            core.kickRev(core.nextMs(answer.data.next));
        }
    }

    function retryLater(ids: readonly string[]): void {
        failures++;
        for (const id of ids) retryIds.add(id);
        retryTimer ??= setTimeout(() => {
            retryTimer = undefined;
            const shown = idsShown();
            for (const id of retryIds) if (shown.has(id)) read(id);
            retryIds.clear();
        }, timing.retry[Math.min(failures, timing.retry.length) - 1] ?? timing.ttl);
    }

    /** Reads an item again with the next batch: neither its answer nor one still on its way counts. */
    function read(id: string): void {
        forget(id);
        queued.add(id);
        arm();
    }

    /** Drops the answers of cards no longer on the page, and expired ones. */
    function prune(): void {
        const present = idsOnPage();
        const now = Date.now();
        for (const [id, entry] of cache) if (!present.has(id) || now - entry.at >= timing.ttl) cache.delete(id);
        for (const id of revisions.keys()) if (!present.has(id) && !inFlight.has(id) && !queued.has(id)) revisions.delete(id);
    }

    return {
        cache, flush, forget, read, fresh, prune,
        /**
         * Reads the item of a card that came near and has no answer that counts; one on its way that will count is enough.
         * @param scrolled - The card was on the page and out of view before: one that has just been added is no scroll.
         */
        want(id: string, scrolled: boolean): void {
            if (answerDue(id) && inFlight.get(id)?.changes === core.changes()) return;
            if (scrolled) scrolledTo = id;
            read(id);
        },
        /** Another page is opened. */
        leave(): void {
            visit++;
            scrolledTo = restAround = null;
            restFailed = false;
            prune();
        },
        /** The tab is shown again: what waited is asked. */
        resume: arm,
        /** Drops every answer, question and timer. */
        clear(): void {
            generation++;
            clearTimeout(flushTimer);
            clearTimeout(retryTimer);
            flushTimer = retryTimer = undefined;
            for (const kept of [cache, queued, inFlight, revisions, retryIds]) kept.clear();
            failures = 0;
            scrolledTo = restAround = null;
            restFailed = false;
        },
    };
}
