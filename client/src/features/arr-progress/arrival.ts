import { keepPlace } from '../../core/ui/keep-place';
import { addressItem, addressParams, replaceAddressItem } from './address';
import { createBusyWatch, isVisible } from './arrival-busy';
import { createLibraryWatch, type LibraryChange } from './arrival-library';
import { createArrivalMemory } from './arrival-memory';
import { notePicker, sourceIds } from './arrival-picker';
import { differs, highest, isList, isSame, signatureOf } from './arrival-signature';
import type { ArrivalApi, ArrivalPage, ArrivalTiming, RedrawAction, Signature } from './arrival-types';
import { createVersions } from './arrival-versions';
import type { ArrProgressDependencies } from './host';
import { libraryId, norm } from './ids';
import type { ArrProgressApi, ItemRead } from './types';

export interface ArrivalSurface {
    readonly arrival: ArrivalApi;
    /** The viewer navigated: a page no longer shown is dropped. */
    navigated(): void;
    /** Another user or server: everything remembered goes, with the server's messages. */
    reset(): void;
}

/** Jellyfin's page shows the item as missing (its badge in the title area). */
const showsMissing = (view: HTMLElement): boolean =>
    [...view.querySelectorAll('.detailPagePrimaryContainer .missingIndicator, .itemMiscInfo-primary .missingIndicator')].some(isVisible);

/**
 * Arrival pickup on an open details page: once a Sonarr or Radarr import lands in Jellyfin, the page the viewer has open
 * becomes the playable one by itself.
 *
 * - A movie or episode that became ready, gained a version or had its file replaced: Jellyfin redraws its own page. The
 *   redraw counts only once its version picker lists the new versions (arrival-versions.ts).
 * - A movie or episode that is gone: the arrival route (R4) names its successor, which the page moves to in the same
 *   history entry, once the viewer is seen to be able to open it. With none the page stays as it is.
 * - A season or series: ONE redraw per view visit once more episodes are ready, or once Jellyfin removed one of its rows
 *   (the episode a renamed upgrade replaced). A burst waits to settle, never past a cap.
 *
 * A change waits while the viewer types, plays, presses or has a dialog open, is checked again right before it happens,
 * and is dropped when the viewer leaves the page or the user changes. What it is compared with is what the view was last
 * drawn with: the first read of a new view, or what was recorded for one Jellyfin restores with Back.
 */
export function createArrival({ JE, ctx, client }: ArrProgressDependencies, core: ArrProgressApi): ArrivalSurface {
    const timing: ArrivalTiming = {
        probe: 1200, recheck: 1000, settle: 1500, gap: 15000, redrawTries: 3, batch: 6000, batchMax: 30000, lost: [1500, 4000, 10000, 30000],
    };
    const memory = createArrivalMemory();
    const viewer = createBusyWatch();
    const library = createLibraryWatch(client, onLibrary);
    const versions = createVersions({ tries: () => timing.redrawTries, plan: planRedraw, drew: memory.drew });
    let current: ArrivalPage | null = null;

    const readAgain = (): void => { void ctx.own.arrProgressDetails?.update(true); };

    /** Whether the followed page's address and user are still the ones shown. */
    const isAddressed = (page: ArrivalPage): boolean => addressItem() === page.id && page.epoch === JE.session?.getEpoch();
    const isShown = (page: ArrivalPage): boolean => page.view.isConnected && !page.view.classList.contains('hide') && isAddressed(page);

    // ── The page followed ─────────────────────────────────────────────────────

    function drop(): void {
        const page = current;
        if (!page) return;
        current = null;
        for (const timer of [page.timer, page.probeTimer, page.lostTimer, page.settleTimer]) clearTimeout(timer);
        page.lifetime.abort();
        viewer.stop();
    }

    /** The state of a details view and its item: the one followed now, or a new one (the old one is dropped). */
    function follow(view: HTMLElement, id: string): ArrivalPage {
        if (current?.view === view && current.id === id) return current;
        drop();
        const known = memory.keyOf(id);
        const last = memory.lastDrawn(view, id);
        const page: ArrivalPage = {
            view, id, key: known?.key ?? null, parent: known?.parent ?? null, kind: null,
            base: last?.base ?? null, drawing: null, pending: null,
            timer: undefined, probeTimer: undefined, lostTimer: undefined, settleTimer: undefined,
            lostTries: 0, libraryDue: false, checking: false, reloadedAt: last?.reloadedAt ?? 0,
            tried: new Set(), parents: new Set([id]), refreshed: false, truth: null, failures: null, abandoned: null, latest: null,
            pickerSeen: false, refreshing: false, epoch: JE.session?.getEpoch(), removedSince: last?.removedSince ?? false,
            lifetime: new AbortController(),
        };
        current = page;
        viewer.start();
        view.addEventListener('viewbeforehide', () => { if (current === page && !page.refreshing) drop(); }, { signal: page.lifetime.signal });
        library.start();
        void learnParents(page);
        return page;
    }

    /** Learns the item's season and series, whose LibraryChanged entries also concern the page. */
    async function learnParents(page: ArrivalPage): Promise<void> {
        try {
            const item = await JE.helpers?.getItemCached?.(page.id) as { SeriesId?: unknown; SeasonId?: unknown; ParentId?: unknown } | null | undefined;
            for (const id of [item?.SeriesId, item?.SeasonId, item?.ParentId].map(norm)) if (id) page.parents.add(id);
        } catch { /* the item itself is still followed */ }
    }

    // ── What the page is to do ────────────────────────────────────────────────

    /** Tries the pending action after a pause. */
    function schedule(page: ArrivalPage, wait: number): void {
        clearTimeout(page.timer);
        page.timer = setTimeout(() => { page.timer = undefined; run(page); }, Math.max(0, wait));
    }

    /** Moves the page to the item's successor: wins over a redraw, and is planned once per target. */
    function planMove(page: ArrivalPage, target: string): void {
        if (page.tried.has(target) || (page.pending?.kind === 'replace' && page.pending.target === target)) return;
        page.pending = { kind: 'replace', target };
        schedule(page, 0);
    }

    /**
     * Redraws the page with a change. The first redraw of a movie or episode is tried at once; later ones, and a season's
     * or series', wait for the arrivals to settle.
     * @param rowRemoved Jellyfin removed a row from the page: a change although its count didn't rise.
     */
    function planRedraw(page: ArrivalPage, base: Signature, rowRemoved = false): void {
        if (current !== page || (page.abandoned && isSame(base, page.abandoned))) return;
        const list = isList(page.kind);
        if (list && page.refreshed) {
            // Its one redraw is spent: only what this visit compares with advances. What the view was drawn with stays,
            // so the view restored with Back later catches up.
            page.base = page.base ? highest(page.base, base) : base;
            return;
        }
        const waiting = page.pending;
        if (waiting?.kind === 'replace') return;
        const now = Date.now();
        const next: RedrawAction = { kind: 'reload', base: waiting && list ? highest(waiting.base, base) : base, since: waiting?.since ?? now };
        page.pending = next;
        if (!list && !page.refreshed) {
            schedule(page, 0);
            return;
        }
        const unchanged = waiting !== null && !rowRemoved && !differs(next.base, waiting.base);
        if (unchanged && (page.timer !== undefined || page.checking)) return;
        schedule(page, Math.min(timing.batch, next.since + timing.batchMax - now));
    }

    /** Does the pending action, unless the page isn't shown, the viewer is busy or it was redrawn a moment ago (then later). */
    function run(page: ArrivalPage): void {
        const { pending } = page;
        if (current !== page || !pending) return;
        if (!isAddressed(page)) {
            drop();
            return;
        }
        if (page.checking || !isShown(page) || viewer.busy()) {
            schedule(page, timing.recheck);
            return;
        }
        if (pending.kind === 'replace') {
            void move(page, pending.target);
            return;
        }
        const wait = page.reloadedAt ? page.reloadedAt + timing.gap - Date.now() : 0;
        if (wait > 0) {
            schedule(page, wait);
            return;
        }
        page.pending = null;
        if (isList(page.kind) || !versions.alreadyShown(page, pending.base)) redraw(page, pending.base);
    }

    // ── Moving to a successor ─────────────────────────────────────────────────

    /** Whether Jellyfin gives the signed-in viewer the item (library access, parental control): read afresh, never from a cache. */
    async function canOpen(target: string): Promise<boolean> {
        const api = client();
        const userId = api?.getCurrentUserId?.();
        if (!userId || !api?.getItem) return false;
        try {
            const item = await api.getItem(userId, target) as { Id?: unknown } | null | undefined;
            return norm(item?.Id) === target;
        } catch {
            return false;
        }
    }

    /** Moves to the pending item if the viewer can open it; the page, the user and the viewer are checked again after that answer. */
    async function move(page: ArrivalPage, target: string): Promise<void> {
        const action = page.pending;
        page.checking = true;
        const allowed = await canOpen(target);
        page.checking = false;
        if (current !== page) return;
        if (!isAddressed(page)) {
            drop();
            return;
        }
        if (page.pending !== action) return;
        if (!allowed) {
            page.pending = null;
            return;
        }
        if (!isShown(page) || viewer.busy()) {
            schedule(page, timing.recheck);
            return;
        }
        page.tried.add(target);
        drop();
        replaceAddressItem(target, client()?.serverId?.());
    }

    // ── Redrawing Jellyfin's page ─────────────────────────────────────────────

    /** Refreshes JE's copy of the item, and learns its versions from it. */
    async function refreshItem(page: ArrivalPage): Promise<void> {
        const at = Date.now();
        try {
            const ids = sourceIds(await JE.helpers?.getItemCached?.(page.id, { forceRefresh: true }));
            if (ids && (!page.truth || page.truth.at <= at)) page.truth = { ids, at };
        } catch { /* Jellyfin reads the item itself */ }
    }

    /**
     * Sends the page the view events of a fresh show: its controller reads the item again and draws Play, badges, media
     * info and versions. Only the page hears them (they don't bubble: no theme music, no router).
     */
    function showAgain(page: ArrivalPage): void {
        const detail = { type: page.view.getAttribute('data-type'), isRestored: false, params: Object.fromEntries(addressParams()) };
        page.refreshing = true;
        try {
            for (const type of ['viewbeforehide', 'viewshow']) page.view.dispatchEvent(new CustomEvent(type, { detail }));
        } finally {
            page.refreshing = false;
        }
    }

    /**
     * Has Jellyfin redraw its own details page for the same item. Once it has, the viewer's scroll position and focus are
     * put back, the ring is drawn again and JE's page handlers run again. A season or series page counts the change drawn
     * at once; a movie or episode page only once its redraw is seen to have taken.
     */
    function redraw(page: ArrivalPage, base: Signature): void {
        const list = isList(page.kind);
        page.refreshed = true;
        page.reloadedAt = Date.now();
        if (list) {
            page.base = base;
            memory.drew(page);
        } else {
            page.drawing = base;
            notePicker(page);
        }
        const watching = new AbortController();
        page.lifetime.signal.addEventListener('abort', () => watching.abort(), { once: true });
        const putBack = keepPlace(page.view, watching.signal);
        void refreshItem(page);
        showAgain(page);
        page.settleTimer = setTimeout(() => {
            page.settleTimer = undefined;
            watching.abort();
            if (current !== page) return;
            if (!isShown(page)) {
                page.drawing = null;
                return;
            }
            putBack();
            if (!list) versions.settled(page, base);
            ctx.own.arrProgressDetails?.repaint();
            JE.core?.navigation?.replayViewShow?.(page.view);
        }, timing.settle);
    }

    // ── What happened to the item ─────────────────────────────────────────────

    /**
     * Jellyfin's library changed. When the message names the page's item, season, series or parent, the item is read
     * again (once for messages close together). A season or series page Jellyfin removed a row from gets its one redraw
     * too: its count need not rise. A view that isn't followed now gets it when Jellyfin restores it with Back.
     */
    function onLibrary({ ids, removedFrom }: LibraryChange): void {
        if (!core.arrivalOn()) return;
        for (const folder of removedFrom) memory.noteRemoval(folder);
        const page = current;
        if (!page) return;
        if (removedFrom.has(page.id) && page.base && isList(page.kind)) planRedraw(page, page.base, true);
        if (page.probeTimer !== undefined || ![...page.parents].some(id => ids.has(id))) return;
        page.probeTimer = setTimeout(() => {
            page.probeTimer = undefined;
            if (current !== page) return;
            page.libraryDue = true;
            readAgain();
        }, timing.probe);
    }

    function learn(page: ArrivalPage, read: ItemRead): void {
        page.kind = read.kind ?? page.kind;
        page.key = read.key ?? page.key;
        const parent = norm(read.parentId);
        if (parent) {
            page.parent = parent;
            page.parents.add(parent);
        }
        memory.rememberKey(page);
    }

    /**
     * The page's item was read. The first read of a view is what the page was drawn with, unless Jellyfin restored a view
     * drawn before (then what was recorded for it is); a later one with more of the title redraws Jellyfin's page.
     */
    function seen(view: HTMLElement, id: string, read: ItemRead): void {
        if (!core.arrivalOn()) return;
        const page = follow(view, id);
        // A LibraryChanged read that found the item still here asks for no successor later.
        page.libraryDue = false;
        learn(page, read);
        const now = signatureOf(read);
        const list = isList(page.kind);
        if (!list) notePicker(page);
        if (!page.base) {
            page.base = now;
            memory.drew(page);
            // A page Jellyfin restored with its missing badge although the episode is ready now.
            if (now.ready && page.kind === 'episode' && showsMissing(view)) planRedraw(page, now);
            return;
        }
        if (!list) versions.track(page, now);
        // A restored season or series view still shows a row Jellyfin removed while the viewer was away.
        if (page.removedSince && list) planRedraw(page, page.base, true);
        page.removedSince = false;
        const expected = page.drawing ? highest(page.base, page.drawing) : page.base;
        if (differs(now, expected)) planRedraw(page, now);
    }

    /**
     * The page's item is gone: the arrival route names the one that took its place. Jellyfin may add it a moment after it
     * drops the old one, so with none yet the page is read again after a pause, a few times, before it gives up. Only
     * that schedule spends the look-ups: a read for any other reason (a `rev` change made by another download) asks too,
     * but neither counts nor restarts it; and a LibraryChanged message about the page always gets one look-up.
     */
    async function vanished(view: HTMLElement, id: string): Promise<boolean> {
        if (!core.arrivalOn()) return false;
        // Only a page whose key was read (now, or on an earlier visit) can find a successor.
        const followed = current?.view === view && current.id === id;
        if (!followed && !memory.keyOf(id)) return false;
        const page = follow(view, id);
        if (!page.key) return false;
        const announced = page.libraryDue;
        page.libraryDue = false;
        if (page.lostTries > timing.lost.length && !announced) return false;
        const answer = await core.fetchArrival(page.id, page.parent, page.key);
        if (current !== page || answer.outcome === 'disabled' || answer.outcome === 'aborted') return false;
        const target = answer.outcome === 'ok' ? libraryId(answer.data.openItemId) : null;
        if (target && target !== page.id) {
            planMove(page, target);
            return true;
        }
        // The schedule is still running: this read was for another reason.
        return page.lostTimer !== undefined || lookAgain(page);
    }

    /** Has the page read again for a successor after the next pause; answers false once the look-ups ran out. */
    function lookAgain(page: ArrivalPage): boolean {
        const pause = timing.lost[page.lostTries];
        page.lostTries = pause === undefined ? timing.lost.length + 1 : page.lostTries + 1;
        if (pause === undefined) return false;
        page.lostTimer = setTimeout(() => {
            page.lostTimer = undefined;
            if (current === page) readAgain();
        }, pause);
        return true;
    }

    return {
        arrival: { timing, seen, vanished, busy: viewer.busy, drop, state: () => current },
        navigated(): void { if (current && !isShown(current)) drop(); },
        reset(): void {
            drop();
            library.end();
            memory.clear();
        },
    };
}
