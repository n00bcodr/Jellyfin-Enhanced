import { addressItem, addressParams } from './address';
import { createViewItems, visiblePage } from './details-views';
import type { ArrProgressDependencies } from './host';
import { libraryId } from './ids';
import { startLifetime, type Lifetime } from './lifetime';
import { createPoster } from './poster';
import { TOUCHED_EVENT, touchedItem } from './touched';
import type { Answer, ArrProgressApi, ArrProgressDetails, DetailsTiming, ItemRead } from './types';

/** The page view followed, and its reads. */
interface PageRead {
    readonly page: HTMLElement;
    readonly id: string;
    readonly controller: AbortController;
    readonly epoch: number | undefined;
    readonly userId: string | undefined;
    readonly serverId: string;
    /** From the question until its answer was acted on. */
    loading: boolean;
    /** While the request itself is out. */
    fetching: boolean;
    /** A read was asked for meanwhile: one trailing read. */
    dirty: boolean;
    /** Failed reads in a row. */
    retries: number;
    timer: ReturnType<typeof setTimeout> | undefined;
    /** The last good read of this page view. */
    last: ItemRead | null;
    /** Nothing to follow: an item the server does not track, or one that is gone for good. */
    quiet: boolean;
}

export interface DetailsSurface {
    readonly details: ArrProgressDetails;
    initialize(): void;
    /** Ends the surface and its rings; `initialize` starts again. */
    end(): void;
    /** Hears jellyfin-web announce a view (from the load of the script: a view may show before the surface starts). */
    bindView(event: Event): void;
}

/**
 * Download progress and arrival on a details page. The item shown is read (R3) when the page opens and then every `next`
 * seconds its answer asks for; with nothing in flight the page follows the server's `rev` and Jellyfin's LibraryChanged
 * message instead. A read is dropped when the viewer left the page, the user changed or the server switched, and is made
 * only on the view jellyfin-web made for the item. Nothing is read while the tab is hidden: a read that came due
 * meanwhile is made once it is shown.
 */
export function createDetails({ JE, ctx, client }: ArrProgressDependencies, core: ArrProgressApi): DetailsSurface {
    const timing: DetailsTiming = { retry: [5000, 15000, 60000], startDelay: 400 };
    const views = createViewItems();
    const poster = createPoster(core, page => current?.page === page && sameContext(current));
    let current: PageRead | null = null;
    let lifetime: Lifetime | null = null;
    /** A read came due while the tab was hidden. */
    let resumeOnShow = false;

    /** The server from the address and the API client: a server switch on the same item counts. */
    const serverIdentity = (): string => JSON.stringify([addressParams().get('serverId'), client()?.serverId?.()]);

    /** Whether a read still belongs to the page, item, user and server shown now. */
    function sameContext(read: PageRead): boolean {
        return read.page === visiblePage() && read.id === addressItem() && views.madeFor(read.page, read.id)
            && read.epoch === JE.session?.getEpoch() && read.userId === client()?.getCurrentUserId?.()
            && read.serverId === serverIdentity();
    }

    function open(page: HTMLElement, id: string, previous: PageRead | null): PageRead {
        return {
            page, id, controller: new AbortController(),
            epoch: JE.session?.getEpoch(), userId: client()?.getCurrentUserId?.(), serverId: serverIdentity(),
            loading: true, fetching: true, dirty: false, retries: previous?.retries ?? 0, timer: undefined,
            last: previous?.last ?? null, quiet: false,
        };
    }

    /** Ends the reads of the page view (its arrival state and poster stay: a re-read follows). */
    function endReads(): void {
        current?.controller.abort();
        clearTimeout(current?.timer);
        current = null;
    }

    /** Stops following the page (navigation away, user change, feature off). */
    function stop(): void {
        ctx.own.arrProgressArrival?.drop();
        resumeOnShow = false;
        poster.unwatch();
        endReads();
    }

    function readAgainIn(read: PageRead, ms: number): void {
        clearTimeout(read.timer);
        read.timer = setTimeout(() => {
            read.timer = undefined;
            if (current === read) void update(true);
        }, ms);
    }

    /** After a read: asks again at its `next`, or follows `rev` (nothing in flight). */
    function follow(read: PageRead, next: number | null | undefined): void {
        const ms = core.nextMs(next);
        if (ms === null) core.kickRev();
        else readAgainIn(read, ms);
    }

    /** What is shown stays; asked again after 5, 15 and 60 s, then at the last good read's pace. */
    function unanswered(read: PageRead): void {
        const pause = timing.retry[read.retries++];
        if (pause === undefined) follow(read, read.last?.next);
        else readAgainIn(read, pause);
    }

    /** The item is gone: arrival looks for its successor (moving there, or having the page read again shortly). */
    async function gone(read: PageRead): Promise<void> {
        poster.paint(read.page, null);
        const arrival = core.arrivalOn() ? ctx.own.arrProgressArrival : undefined;
        const looking = await arrival?.vanished(read.page, read.id) === true;
        if (current === read && !looking) read.quiet = true;
    }

    function answered(read: PageRead, item: ItemRead): void {
        if (item.kind === null) {
            // Not tracked: nothing to draw or follow, and no `rev` reads (each one keeps the arr queue cadence fast).
            poster.paint(read.page, null);
            read.quiet = true;
            return;
        }
        read.last = item;
        poster.paint(read.page, item.progress);
        if (core.arrivalOn()) ctx.own.arrProgressArrival?.seen(read.page, read.id, item);
        if (current === read) follow(read, item.next);
    }

    async function settle(read: PageRead, answer: Answer<ItemRead>): Promise<void> {
        if (answer.outcome !== 'unavailable') views.assume(read.page, read.id);
        switch (answer.outcome) {
            case 'aborted': return;
            case 'disabled':
                // The off listener has stopped everything already.
                stop();
                poster.clear();
                return;
            case 'unavailable':
                unanswered(read);
                return;
            case 'gone':
                read.retries = 0;
                await gone(read);
                return;
            case 'ok':
                read.retries = 0;
                answered(read, answer.data);
        }
    }

    async function read(page: HTMLElement, id: string, previous: PageRead | null): Promise<void> {
        const reading = current = open(page, id, previous);
        try {
            const answer = await core.fetchItem(id, reading.controller.signal);
            reading.fetching = false;
            if (current === reading && answer.outcome !== 'aborted' && sameContext(reading)) await settle(reading, answer);
        } finally {
            reading.loading = reading.fetching = false;
            if (current === reading) {
                if (!sameContext(reading)) stop();
                else if (reading.dirty) void update(true);
            }
        }
    }

    /**
     * Reads the item of the details page shown now: once per page view, and again when forced (a timer, a `rev` change,
     * a LibraryChanged message, an item-menu write). Reads asked for while one is out make one trailing read.
     */
    async function update(force = false): Promise<void> {
        if (!core.active()) {
            stop();
            poster.clear();
            return;
        }
        const page = visiblePage();
        const id = addressItem();
        if (!page || !id) {
            stop();
            return;
        }
        if (current && !sameContext(current)) stop();
        // The address moved on before jellyfin-web showed the item's own view: that view's viewshow looks again.
        if (!views.madeFor(page, id)) return;
        if (document.hidden) {
            resumeOnShow = true;
            return;
        }
        if (current?.loading) {
            current.dirty ||= force;
            return;
        }
        if (current && !force) return;
        const previous = current;
        endReads();
        await read(page, id, previous);
    }

    function touched(itemId: unknown): void {
        core.hurry();
        if (current && libraryId(itemId) === current.id) void update(true);
    }

    function onVisible(): void {
        if (!resumeOnShow) return;
        resumeOnShow = false;
        void update(true);
    }

    /** Looks at the page after each navigation and view, never during the first moments of the load. */
    function followNavigation(running: Lifetime): void {
        const readyAt = Date.now() + timing.startDelay;
        let held: ReturnType<typeof setTimeout> | undefined;
        const look = (): void => {
            if (running.signal.aborted) return;
            const wait = readyAt - Date.now();
            if (wait <= 0) void update();
            else held ??= setTimeout(() => { held = undefined; void update(); }, wait);
        };
        const changed = (): void => {
            if (current && !sameContext(current)) stop();
            setTimeout(look, 0);
        };
        running.own(() => clearTimeout(held));
        running.own(JE.core?.navigation?.onNavigate(changed));
        running.own(JE.core?.navigation?.onViewPage(changed));
        setTimeout(look, timing.startDelay);
    }

    function initialize(): void {
        if (lifetime || !core.active()) return;
        const running = lifetime = startLifetime(JE, 'arr-progress-details');
        followNavigation(running);
        running.own(core.watchRev('details', {
            wanted: () => current !== null && current.timer === undefined && !current.loading && !current.quiet && sameContext(current),
            // A change seen while the page's read is out marks it for one trailing read: that answer may predate it.
            busy: () => current !== null && current.fetching && sameContext(current),
            changed: () => { void update(true); },
        }));
        document.addEventListener(TOUCHED_EVENT, event => touched(touchedItem(event)), { signal: running.signal });
        document.addEventListener('visibilitychange', () => { if (!document.hidden) onVisible(); }, { signal: running.signal });
    }

    function end(): void {
        stop();
        poster.clear();
        const ending = lifetime;
        lifetime = null;
        ending?.end();
    }

    return {
        initialize, end, bindView: views.bind,
        details: {
            timing, update, stop, clear: poster.clear,
            repaint(): void { if (current?.last && sameContext(current)) poster.paint(current.page, current.last.progress); },
            state: () => current,
        },
    };
}
