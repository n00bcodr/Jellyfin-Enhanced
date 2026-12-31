import { createCustomElement } from './dom';

/**
 * A row of cards that scrolls sideways: Jellyfin's `emby-scroller`. For a mouse Jellyfin gives it a pair of arrows. It asks
 * for one each time the row enters the page, and puts it before the row once the arrows' file is there. A row that moved
 * meanwhile got two: the first took the second for its row and threw, which left it dead, and the rows that got theirs
 * at the same time without any. So a pair that is not set up yet stays the only one, and one that is gives way to the new
 * one. A pair also looks at its row in the next frame, which threw when it had left the page by then.
 */
export function createScroller(): HTMLDivElement {
    const row = createCustomElement('div', 'emby-scroller');
    const insert = row.insertAdjacentHTML;
    const pair = () => row.previousElementSibling?.classList.contains('emby-scrollbuttons') ? row.previousElementSibling : null;
    row.insertAdjacentHTML = (position, html) => {
        const former = position === 'beforebegin' ? pair() : null;
        if (former?.childElementCount === 0) return;
        former?.remove();
        insert.call(row, position, html);
        const arrows = position === 'beforebegin' ? pair() : null;
        if (!arrows) return;
        arrows.addEventListener('click', stepPastHidden, true);
        let look: unknown = Reflect.get(arrows, 'scrollHandler');
        Object.defineProperty(arrows, 'scrollHandler', { get: () => look ?? (() => {}), set: (handler: unknown) => { look = handler; } });
    };
    return row;
}

/** What Jellyfin gives the row (elements/emby-scroller, lib/scroller) once its file is there; not before, and not to every row. */
interface JellyfinRow {
    readonly scroller?: { reload(): void } | null;
    getScrollEventName?(): string | undefined;
    getScrollPosition?(): number | undefined;
    /** The width of its cards when it was last measured. */
    getScrollSize?(): number | undefined;
    scrollToPosition?(position: number): void;
}
/** Whether somebody moved the row. For a mouse Jellyfin shifts the strip of cards, and the row itself scrolls nowhere. */
export const isMoved = (row: Element & JellyfinRow): boolean => row.scrollLeft !== 0 || !!row.getScrollPosition?.();
/** Whether Jellyfin's pair of arrows is beside the row and can be seen (a server's own styles may hide it). */
export function hasArrows(row: Element): boolean {
    const pair = row.previousElementSibling;
    return !!pair?.classList.contains('emby-scrollbuttons') && pair.getClientRects().length > 0;
}
/**
 * A press on one of Jellyfin's arrows (capture) in a row with a hidden card, which has no width. Jellyfin counts in cards as
 * wide as the first: with that one hidden a press threw, and one that led to a hidden card went back to the start. The step is
 * the same here (elements/emby-scrollbuttons/utils.ts), in cards that can be seen. A row that cannot be moved from here (React
 * draws those of Jellyfin's library tabs) keeps its press.
 */
export function stepPastHidden(event: Event): void {
    const button = event.target instanceof Element ? event.target.closest('.emby-scrollbuttons-button') : null;
    const row = button?.parentElement?.nextElementSibling as (HTMLElement & JellyfinRow) | null | undefined;
    const widths = Array.from(row?.querySelectorAll<HTMLElement>('.scrollSlider > *') ?? [], card => card.offsetWidth);
    if (!button || !row?.scrollToPosition || !widths.includes(0)) return;
    event.stopImmediatePropagation();
    // Only the arrow misses the press: whoever closes a list or an overview at a click elsewhere hears of it.
    button.parentElement?.dispatchEvent(new MouseEvent('click', event));
    const width = widths.find(Boolean), direction = document.documentElement.dir === 'rtl' ? -1 : 1;
    if (!width) return;
    const at = (row.getScrollPosition?.() ?? 0) * direction, seen = row.offsetWidth;
    const to = button.getAttribute('data-direction') === 'left' ? at - Math.floor(seen / width) * width : at + seen;
    row.scrollToPosition(Math.floor(to / width) * width * direction);
}
/**
 * After cards came, went, were hidden or shown again in the row that `inside` is in. Jellyfin measures a row when it enters the
 * page and when its own box changes, but not then: its arrows and a drag end where the cards ended before, or it keeps arrows
 * beside cards that all fit, and a press on one throws.
 * Only for rows that it moves for a mouse: a touch row would be sent to its start, and on a TV the last title from the middle.
 */
export function measureAgain(inside: Element | null | undefined): void {
    const row: (Element & JellyfinRow) | null | undefined = inside?.closest('.emby-scroller');
    if (row?.getScrollEventName?.() !== 'scrollanimate' || document.documentElement.classList.contains('layout-tv')) return;
    if (row.clientWidth > 0) row.scroller?.reload();
}

/**
 * From now on the row that `inside` is in is measured again whenever its cards end somewhere else than Jellyfin knows: some were
 * hidden or shown again, by whichever script, or it was drawn anew. It is looked at after the layout, when that costs nothing; on a
 * page somebody left, once that is shown again.
 */
export function keepMeasured(inside: Element): void {
    const row = inside.closest<HTMLElement & JellyfinRow & { jeKept?: boolean }>('.emby-scroller');
    // (The mark is on the row: this file is in several scripts.)
    if (!row || row.jeKept || typeof ResizeObserver !== 'function') return;
    row.jeKept = true;
    const sizes = new ResizeObserver(() => {
        const cards = row.querySelector<HTMLElement>('.scrollSlider');
        if (cards && row.getScrollSize?.() !== Math.max(cards.offsetWidth, cards.scrollWidth)) measureAgain(row);
        if (row.isConnected) return;
        sizes.disconnect();
        changes.disconnect();
        row.jeKept = false;
    });
    const look = (): void => { sizes.unobserve(row); sizes.observe(row); };
    const changes = new MutationObserver(look);
    changes.observe(row, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    look();
}
