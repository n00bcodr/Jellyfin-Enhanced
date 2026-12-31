import { addedCard, canDownload, cardId, isHidden, ringHost, ringOf, visibleCards } from './card-dom';
import { createCardReader } from './card-reader';
import type { ArrProgressHost } from './host';
import { libraryId } from './ids';
import { startLifetime, type Lifetime } from './lifetime';
import { TOUCHED_EVENT, touchedItem } from './touched';
import type { ArrProgressApi, ArrProgressCards, CardsTiming, Progress } from './types';

/** How far outside the viewport a card is already read. */
const MARGIN = '600px 0px';
/** How often (ms, Chromium) the browser works out where the cards are while the page scrolls, instead of in every frame. */
const LOOK_EVERY = 100;
/** Cards drawn together are looked for once. */
const SCAN_WAIT = 150;
/** The attribute that stops a ring's animation while its card is off screen (ring.css). */
const PAUSED = 'data-je-arr-paused';

/**
 * Download progress on library cards. A card is read once it comes near the viewport; the ones in view follow the
 * server's `rev` and are all read again when it changes, so an idle grid notices a download started elsewhere without
 * being scrolled. A write from the item menu drops that item's answer. Leaving a page drops what only it showed; a user
 * switch drops everything.
 */
export function createCards(JE: ArrProgressHost, core: ArrProgressApi): ArrProgressCards & { initialize(): void } {
    const timing: CardsTiming = { start: 400, flush: 300, batch: 200, ttl: 60000, retry: [5000, 15000, 60000] };
    /** Cards in or near the viewport now. */
    const shown = new Set<Element>();
    let seen = new WeakSet<Element>();
    /** Cards that were out of view since they are watched. */
    let away = new WeakSet<Element>();
    let observer: IntersectionObserver | null = null;
    let lifetime: Lifetime | null = null;
    const reader = createCardReader({ core, timing, idsShown, idsOnPage, idsToRead, paint: paintAll });

    /** Ids of the cards followed now; a card that left the page or its view is no longer one. */
    function idsShown(): Set<string> {
        const ids = new Set<string>();
        for (const card of shown) {
            const id = card.isConnected && !isHidden(card) ? cardId(card) : null;
            if (id) ids.add(id);
            else shown.delete(card);
        }
        return ids;
    }

    function idsOnPage(): Set<string> {
        return new Set(visibleCards().map(cardId).filter(id => id !== null));
    }

    function idsToRead(): Set<string> {
        return new Set(visibleCards().filter(canDownload).map(cardId).filter(id => id !== null));
    }

    /** Draws (or removes) a card's ring. */
    function paint(card: Element, progress: Progress | null): void {
        const host = ringHost(card);
        if (!host) return;
        core.paintArtwork(host, progress);
        ringOf(card)?.toggleAttribute(PAUSED, !shown.has(card));
    }

    function paintAll(ids: ReadonlySet<string>): void {
        for (const card of visibleCards()) {
            const id = cardId(card);
            if (id && ids.has(id)) paint(card, reader.cache.get(id)?.progress ?? null);
        }
    }

    /**
     * A card came near the viewport. One painted from its last answer is followed through `rev` again: the poller stops
     * when a poll finds no card in view (between a re-render and the observer's answer), and no read restarts it.
     */
    function appeared(card: Element): void {
        shown.add(card);
        ringOf(card)?.removeAttribute(PAUSED);
        const id = cardId(card);
        if (!id) return;
        const entry = reader.fresh(id);
        if (!entry) {
            reader.want(id, away.has(card));
            return;
        }
        paint(card, entry.progress);
        core.kickRev();
    }

    function onIntersect(entries: readonly IntersectionObserverEntry[]): void {
        for (const { target, isIntersecting } of entries) {
            if (isIntersecting && !isHidden(target)) {
                appeared(target);
                continue;
            }
            shown.delete(target);
            if (!isIntersecting) away.add(target);
            ringOf(target)?.setAttribute(PAUSED, '');
        }
    }

    /** Starts watching the cards that appeared since the last look. */
    function scan(): void {
        if (!observer) return;
        for (const card of visibleCards()) {
            if (seen.has(card)) continue;
            seen.add(card);
            if (canDownload(card)) observer.observe(card);
        }
    }

    /** `rev` changed: every card in view is read again. */
    function refreshShown(): void {
        for (const id of idsShown()) reader.read(id);
    }

    function touched(itemId: unknown): void {
        const id = libraryId(itemId);
        if (!lifetime || !id) return;
        if (idsShown().has(id)) reader.read(id);
        else reader.forget(id);
        core.hurry();
    }

    /** Forgets the cards watched: the page's are watched afresh. */
    function unwatch(): void {
        shown.clear();
        observer?.disconnect();
        seen = new WeakSet();
        away = new WeakSet();
    }

    /** Stops reading and removes every ring; `initialize` starts again. */
    function stop(): void {
        unwatch();
        reader.clear();
        observer = null;
        document.querySelectorAll('.card .je-arr-art:not([data-je-arr-surface])').forEach(ring => ring.remove());
        const ending = lifetime;
        lifetime = null;
        ending?.end();
    }

    function initialize(): void {
        if (lifetime || !core.ringOn() || typeof IntersectionObserver !== 'function') return;
        const running = lifetime = startLifetime(JE, 'arr-progress-cards');
        observer = new IntersectionObserver(onIntersect, { rootMargin: MARGIN, delay: LOOK_EVERY } as IntersectionObserverInit);
        running.own(() => observer?.disconnect());
        const scanSoon = JE.helpers?.debounce?.(scan, SCAN_WAIT) ?? (() => { setTimeout(scan, SCAN_WAIT); });
        const subscription = JE.core?.dom?.onBodyMutation('arr-progress-cards', records => { if (addedCard(records)) scanSoon(); });
        running.own(() => subscription?.unsubscribe());
        running.own(JE.core?.navigation?.onNavigate(() => {
            unwatch();
            reader.leave();
            scanSoon();
        }));
        document.addEventListener(TOUCHED_EVENT, event => touched(touchedItem(event)), { signal: running.signal });
        document.addEventListener('visibilitychange', () => { if (!document.hidden) reader.resume(); }, { signal: running.signal });
        running.own(core.watchRev('cards', { wanted: () => core.ringOn() && idsShown().size > 0, changed: refreshShown }));
        setTimeout(scan, timing.start);
    }

    return { timing, scan, flush: reader.flush, paint, touched, refreshShown, prune: reader.prune, cache: reader.cache, shown, stop, initialize };
}
