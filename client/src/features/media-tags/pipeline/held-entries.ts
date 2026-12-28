import type { RefreshInfo } from './contract';
import { errorStatus, isRecord, type JsonRecord, stringList, text } from './dto';
import { logPrefix, type PipelineFns, type PipelineState } from './state';
import type { TagRuntimeBridge } from './tag-pipeline';

// ── The server's tag entries ───────────────────────────────────────
//
// Everything a card's tags are drawn from, per item, projected and Spoiler Guard stripped by the server for the
// signed-in user (GET tag-cache/{userId}?ids=). The client asks only for the cards near the screen (scan.ts), a
// batch at a time, and keeps the answers here: a card whose item is held is drawn at once, and an entry older than
// FRESH_MS is asked for again behind it, which redraws the card only when something changed.
// One owner (this module), at most HELD_MAX entries, newest answers last. Dropped as a whole when their source
// changes: another user or server, a Spoiler Guard change here (invalidateServerCache) or elsewhere
// (noteStripRevision). A library, metadata or access change shows with the next answer, FRESH_MS at most after
// the card is next near the screen; one made on this page, at once (itemReadAgain).

/** Ids in one request (JeMediaTagsController.MaxTagEntries; the server refuses more). */
export const BATCH_IDS = 100;
/** Requests in flight at once; ids asked for meanwhile gather in the next one. */
const MAX_REQUESTS = 2;
/**
 * waitForServerCache: milliseconds before each look (about five minutes in all; the server's background
 * warm is rate-limited, so a large library takes a while).
 */
const WAIT_DELAYS = [2000, 3000, 5000, 5000, 10000, 10000, 15000, 15000, 30000, 30000, 30000, 30000, 60000, 60000];
/** An answer is not asked for again this soon. */
const FRESH_MS = 20_000;
/** The same for an item jellyfin-web has just read again (itemReadAgain), since it may have been edited: a list drawn over and over asks no more often. */
const REREAD_MS = 2_000;
/** An entry whose Spoiler Guard strip can change without the client hearing of it (`confirm`) is drawn this long after its answer; later it is asked for first. */
const CONFIRM_MS = 5_000;
const HELD_MAX = 3000;

export interface HeldEntry {
    /** Null when the server has none for this user: the item is not indexed, or not theirs to see (tag-data then decides). */
    readonly entry: JsonRecord | null;
    /** performance.now() when its request started, or when a slow server answered (takeAnswer); -Infinity for an entry kept from an earlier visit. */
    readonly at: number;
    readonly confirm: boolean;
    /** Its answer took CONFIRM_MS or longer. */
    readonly late?: boolean;
    /** When a question about it failed last, if none was answered since: too old to be drawn then, it is drawn from tag data for FRESH_MS, and asked for again after that. */
    readonly failedAt?: number;
    /** The last question about it failed: it is asked for again (ask-again.ts). */
    readonly unanswered?: boolean;
}
/** Whether two versions of an entry draw the same card: all they hold but the time the server stored them. */
const drawn = (entry: JsonRecord): string => JSON.stringify({ ...entry, LastUpdated: 0 });
const sameEntry = (a: JsonRecord | null, b: JsonRecord | null): boolean => (a && b ? drawn(a) === drawn(b) : a === b);
/** Whether tag data draws the same card as what was answered before, if a card was drawn from that (scan.ts noteMadeFrom): all but when its scores are due again. */
const sameTagData = (before: JsonRecord | null | undefined, now: JsonRecord | undefined): boolean => {
    const lasting = (item: JsonRecord): string => drawn({ ...item, RatingsPending: undefined, RatingsRefreshAt: undefined });
    return !before || !now || lasting(before) === lasting(now);
};

interface Batch { readonly ids: Set<string>; readonly done: Promise<void>; readonly finish: () => void }

/**
 * The tag entries held in memory: reading them, asking the server for them, and what an answer changes.
 * @param s - The pipeline's shared mutable state (state.ts).
 * @param JE - The tag runtime bridge.
 * @param deps - The other pipeline modules' functions, filled in by createTagPipeline before any of them runs.
 */
export function createHeldEntries(s: PipelineState, JE: TagRuntimeBridge, deps: PipelineFns) {
    /** The batch each id asked for is in, waiting or in flight. */
    let asking = new Map<string, Batch>();
    let gathering: Batch[] = [];
    let inFlight = 0;
    /** Items jellyfin-web read again after the held answer. */
    const readAgain = new Set<string>();
    const tagDataAt = new WeakMap<JsonRecord, number>();
    /** Since when the server needs CONFIRM_MS or longer for an answer (performance.now()); Infinity: it does not. */
    let slowSince = Infinity;

    /** Whether the server has tag entries to ask for; otherwise cards use the renderers' own caches and tag-data. */
    const entriesServed = (): boolean => !!JE.pluginConfig?.TagCacheServerMode && !s.indexOff;

    function held(id: string): HeldEntry | undefined {
        const known = s.held.get(id);
        if (known) return known;
        const recent = deps.recentEntry(id);
        if (!recent) return undefined;
        const kept: HeldEntry = { entry: recent, at: -Infinity, confirm: false };
        s.held.set(id, kept);
        return kept;
    }

    /**
     * What to draw an item's card from now.
     * @returns The entry; null when the server has none; undefined when the server has to be asked first.
     */
    function drawableEntry(id: string): JsonRecord | null | undefined {
        const known = held(id), now = performance.now();
        if (!known || (known.confirm && now - known.at >= CONFIRM_MS)) return now - (known?.failedAt ?? -Infinity) < FRESH_MS ? null : undefined;
        return known.entry;
    }

    /** When (performance.now()) an item should be asked for: -Infinity when nothing is held; Infinity while it is being asked for, or cannot be. */
    function entryDueAt(id: string): number {
        if (!entriesServed() || asking.has(id)) return Infinity;
        const known = held(id);
        return known ? Math.max(known.at + (readAgain.has(id) ? REREAD_MS : known.confirm ? CONFIRM_MS : FRESH_MS), (known.failedAt ?? -Infinity) + FRESH_MS) : -Infinity;
    }
    /** jellyfin-web read an item again while its page stayed open: what is held stands until the next answer, which is due sooner. */
    function itemReadAgain(id: string): void { readAgain.add(id); }
    /** Whether an item should be asked for: nothing recent is held, and it is not being asked for already. */
    const entryDue = (id: string): boolean => entryDueAt(id) <= performance.now();

    /** The same for an item whose last question failed; Infinity for any other. */
    const unansweredDueAt = (id: string): number => (held(id)?.unanswered ? entryDueAt(id) : Infinity);

    /** An item's tag data (queue.ts) was asked for at `at`, and can be hidden or shown by a watched mark, as an entry to confirm. */
    function noteTagData(item: JsonRecord, at: number): void { tagDataAt.set(item, at); }
    /** Whether the server has no entry any more for an item whose tags are from one: the user may not see it any more. */
    const isEntryGone = (id: string, from: JsonRecord | null | undefined): boolean => !!from && !tagDataAt.has(from) && entriesServed() && held(id)?.failedAt === undefined;
    /** Whether it was asked for before what a card's tags are from: its answer came late. */
    const isOlderTagData = (item: JsonRecord | undefined, from: JsonRecord | null | undefined): boolean => !!item && !!from && (tagDataAt.get(item) ?? Infinity) < (tagDataAt.get(from) ?? -Infinity);
    /** Whether that was too long ago to stand for what the server says now. */
    const isTagDataPast = (item: JsonRecord): boolean => performance.now() - (tagDataAt.get(item) ?? Infinity) >= CONFIRM_MS;

    /**
     * Ask the server for the entries of some items; those already asked for are not asked twice.
     * @returns Settles once each of them was answered, or could not be.
     */
    async function askEntries(ids: Iterable<string>): Promise<void> {
        const waits = new Set<Promise<void>>();
        for (const id of ids) {
            let batch = asking.get(id);
            if (!batch) {
                batch = gathering.find(({ ids: gathered }) => gathered.size < BATCH_IDS) ?? openBatch();
                batch.ids.add(id);
                asking.set(id, batch);
                readAgain.delete(id);
            }
            waits.add(batch.done);
        }
        sendWaiting();
        await Promise.all(waits);
    }

    function openBatch(): Batch {
        let finish = (): void => {};
        const done = new Promise<void>(resolve => { finish = resolve; });
        const batch = { ids: new Set<string>(), done, finish };
        gathering.push(batch);
        return batch;
    }

    function sendWaiting(): void {
        while (inFlight < MAX_REQUESTS) {
            const batch = gathering.shift();
            if (!batch) return;
            inFlight++;
            void send(batch);
        }
    }

    async function send(batch: Batch): Promise<void> {
        const generation = s.entryGeneration;
        const epoch = JE.session?.getEpoch();
        const ids = [...batch.ids];
        const requestedAt = performance.now();
        let answer: JsonRecord | null = null;
        try {
            const userId = deps.apiClient().getCurrentUserId();
            if (userId) {
                const url = deps.apiClient().getUrl(`/JellyfinEnhanced/tag-cache/${userId}`, { ids: ids.join(','), ...(s.reviewRevision ? { knownReviews: s.reviewRevision } : {}) });
                // Gives way to a page of JE's that is being opened; jellyfin-web's own request cannot be broken off.
                const response: unknown = await (JE.core.api?.aside?.(url) ?? deps.apiClient().ajax({ type: 'GET', url, dataType: 'json' }));
                // Not ready: the server is still loading its index, which says nothing about the items.
                if (isRecord(response) && isRecord(response.items) && response.ready !== false) answer = response;
            }
        } catch (err) {
            // 404: the administrator switched the server's index off.
            if (generation === s.entryGeneration && errorStatus(err) === 404) {
                s.indexOff = true;
                deps.dropRecent();
            } else if (generation === s.entryGeneration) console.warn(`${logPrefix} Could not read tag entries, asking per item instead:`, err);
        }
        // Forgotten meanwhile (another user, a Spoiler Guard change): not an answer for what is held now.
        if (generation === s.entryGeneration && (epoch === undefined || JE.session?.isCurrent(epoch))) {
            inFlight--;
            for (const id of ids) asking.delete(id);
            try { takeAnswer(ids, answer, requestedAt); }
            finally { sendWaiting(); }
        }
        batch.finish();
    }

    /** Hold an answer (null: there was none to be had) and draw the cards that waited for it or show something else now. */
    function takeAnswer(ids: readonly string[], answer: JsonRecord | null, requestedAt: number): void {
        const forgotten = answer ? noteStripRevision(text(answer.stripRevision)) : false;
        if (answer) deps.applyReviewRatings(answer, requestedAt);
        const items = isRecord(answer?.items) ? answer.items : {};
        const confirm = new Set(stringList(answer?.confirm));
        const changed: string[] = [];
        // An entry to confirm is too old to be drawn when its answer took this long, so the cards that wait ask once more
        // (scan.ts). From a server that is as slow again there is nothing newer to be had: that answer counts from when it came.
        const now = performance.now(), late = now - requestedAt >= CONFIRM_MS;
        let news = false;
        for (const id of ids) {
            const known = s.held.get(id);
            // No answer says nothing about an entry that can still be drawn; the next look asks again. Nor does it about one to
            // confirm: cards keep what they show, and only those without tags are drawn from tag data meanwhile.
            const drawable = known && !known.confirm;
            if (!answer && !s.indexOff) s.held.set(id, { ...(known ?? { entry: null, at: -Infinity, confirm: true }), ...(drawable ? {} : { failedAt: now }), unanswered: true });
            if (!answer && (drawable || !s.indexOff)) continue;
            // (Let go of since its card was drawn: the card still knows.)
            const before = known ?? (answer ? deps.drawnFrom(id) : undefined);
            const found = items[id];
            const entry = isRecord(found) ? found : null;
            const same = !!before && sameEntry(before.entry, entry);
            s.held.delete(id);
            const at = late && confirm.has(id) && (known?.late || requestedAt >= slowSince) ? now : requestedAt;
            s.held.set(id, { entry: same ? before.entry : entry, at, confirm: confirm.has(id), late });
            if (same) continue;
            news = true;
            if (before) changed.push(id);
        }
        if (answer) { slowSince = late ? Math.min(slowSince, now) : Infinity; s.failures = 0; }
        else if (!s.indexOff) deps.askLater([]);
        if (answer) deps.keepRecent(ids, news);
        dropDerived(changed);
        dropDerived(trimHeld(), { letGo: true });
        if (forgotten) deps.scanPage();
        else deps.entriesArrived(changed);
    }

    /** Renderers keep facts made from entries (status, quality): tell them which are gone or different. */
    function dropDerived(ids: readonly string[], info?: RefreshInfo): void {
        if (ids.length === 0) return;
        for (const id of ids) deps.forgetItemFacts(id);
        for (const renderer of s.renderers.values()) {
            try { renderer.onServerCacheRefresh?.(ids, info); } catch (err) { console.warn(`${logPrefix} A renderer could not drop changed tag data:`, err); }
        }
    }

    function trimHeld(): string[] {
        const dropped: string[] = [];
        for (const id of s.held.keys()) {
            if (s.held.size <= HELD_MAX) break;
            s.held.delete(id);
            dropped.push(id);
        }
        return dropped;
    }

    /**
     * Take in the Spoiler Guard strip an answer was made under. When it is not the one the held entries were made
     * under (the guard was changed on another device), they and the tags drawn from them are dropped.
     * @returns Whether they were.
     */
    function noteStripRevision(revision: string | null): boolean {
        const before = s.tagStripRevision;
        const stale = before !== null && revision !== null && before !== revision && (s.held.size > 0 || asking.size > 0);
        if (stale) deps.forgetDrawnTags();
        s.tagStripRevision = revision;
        return stale;
    }

    /** Forget every entry and request: they were another user's, or made under another Spoiler Guard strip. */
    function forgetEntries(): void {
        s.entryGeneration++;
        s.held.clear();
        readAgain.clear();
        s.itemFacts.clear();
        s.seasonFactIds.clear();
        const dropped = new Set([...asking.values(), ...gathering]);
        asking = new Map();
        gathering = [];
        inFlight = 0;
        for (const batch of dropped) batch.finish();
    }

    /** Settles once every request that is out or waiting was answered. */
    async function asksAnswered(): Promise<void> {
        while (asking.size > 0) await Promise.all(new Set([...asking.values()].map(({ done }) => done)));
    }

    let anew: Promise<void> | null = null;
    /**
     * Another setting or something new on the server: what is held stands until the next answer, which is due now. What
     * is on its way may be from before that, so its answer is waited for first.
     */
    function askAnew(): Promise<void> {
        const ask = (): Promise<void> => {
            anew = null;
            for (const [id, known] of s.held) s.held.set(id, { ...known, at: -Infinity });
            return entriesServed() ? askEntries(deps.idsNearScreen()) : Promise.resolve();
        };
        // Only a call that still waits stands for the later ones: they are the same question.
        return anew ?? (asking.size > 0 ? anew = asksAnswered().then(ask) : ask());
    }

    /** Every entry held. */
    function heldEntries(): JsonRecord[] {
        return [...s.held.values()].flatMap(({ entry }) => (entry ? [entry] : []));
    }

    /**
     * Wait until the entries of the cards near the screen satisfy `ready`, asking for them now and then: for data the
     * server fills in after a setting changed, such as the logos it looks up once the first user turns the
     * Logos group on. Bounded by WAIT_DELAYS; a later call or stopWaitingForServerCache() ends an earlier wait,
     * and so does a user switch. Cards whose entry changed are drawn again on the way.
     * @param ready - Checked after each look.
     * @param [options] - Milliseconds before each look (tests).
     * @returns True once `ready` holds; false when the server has no index, the wait ended, or the bound ran out.
     */
    async function waitForServerCache(ready: (entries: Iterable<JsonRecord>) => boolean, options?: { delays?: readonly number[] }): Promise<boolean> {
        if (!entriesServed()) return false;
        const wait = ++s.serverCacheWait;
        const epoch = JE.session ? JE.session.getEpoch() : 0;
        const ended = () => wait !== s.serverCacheWait || (JE.session && !JE.session.isCurrent(epoch));
        for (const delay of options?.delays || WAIT_DELAYS) {
            await new Promise(resolve => setTimeout(resolve, delay));
            if (ended()) return false;
            await askEntries(deps.idsNearScreen());
            if (ended()) return false;
            if (ready(heldEntries())) return true;
        }
        return false;
    }

    return { entriesServed, heldEntries, waitForServerCache, heldEntry: held, drawableEntry, entryDue, entryDueAt, unansweredDueAt, itemReadAgain, noteTagData, isEntryGone, isOlderTagData, isTagDataPast, sameTagData, askEntries, askAnew, noteStripRevision, forgetEntries, asksAnswered };
}
