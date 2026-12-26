/** How far below the screen the next cards are drawn, so scrolling does not meet an empty stretch (`scrollMargin`: in a dialog that scrolls). */
const AHEAD = '1200px';

/** How many cards a grid that {@link growList} filled shows now: what to pass as `atLeast` when it is drawn again. */
export const drawnCards = (grid: Element | null | undefined): number =>
    [...grid?.children ?? []].filter(card => card.getAttribute('aria-hidden') !== 'true').length;

/**
 * Shows a long list of cards in `grid` (emptied first) by drawing only those on and just below the screen; the rest
 * follow as the user scrolls down to them. The space the others will take is kept, so the scroll bar tells the truth.
 * Where the browser cannot say what is on screen, all cards are drawn.
 * @param first Cards drawn at once, when fewer than a `step` will do: of a list that starts far below the screen.
 * @param atLeast Cards drawn at once: as many as were there before, when a list is drawn again under the user's eyes.
 * @param there Cards from the start of the list that stand in the grid already and stay as they are; what follows them there goes.
 * @returns Stops drawing more.
 */
export function growList<T>(grid: HTMLElement, items: readonly T[], make: (item: T) => HTMLElement,
    { step = 48, first = step, atLeast = 0, there = 0 }: { step?: number; first?: number; atLeast?: number; there?: number } = {}): () => void {
    let drawn = there;
    const draw = (count: number): DocumentFragment => {
        const cards = document.createDocumentFragment();
        for (const item of items.slice(drawn, drawn + count)) cards.appendChild(make(item));
        drawn = Math.min(items.length, drawn + count);
        return cards;
    };
    const watches = typeof window.IntersectionObserver === 'function';
    if (there) { while (grid.children.length > there) grid.lastElementChild?.remove(); if (!watches) grid.append(draw(items.length)); }
    else grid.replaceChildren(draw(watches ? Math.max(first, atLeast) : items.length));
    if (drawn >= items.length) return () => {};

    const rest = document.createElement('div');
    rest.style.gridColumn = '1 / -1';
    rest.setAttribute('aria-hidden', 'true');
    // Somebody who pulled the scroll bar into it stays there: the browser would move them on with it as cards come in before it.
    rest.style.setProperty('overflow-anchor', 'none');
    // Until the height is known. Were the page short while it is measured, the browser would move somebody who has scrolled up to its end.
    rest.style.height = '1000000px';
    grid.appendChild(rest);
    const keepSpace = (): void => {
        const top = grid.getBoundingClientRect().top - grid.scrollTop; // (The first card may be one that is not shown: it has no place.)
        rest.style.height = `${Math.round((rest.getBoundingClientRect().top - top) / drawn * (items.length - drawn))}px`;
    };
    let stopped = false;
    const observer = new IntersectionObserver(entries => {
        // (What was on its way when the list was stopped can still arrive: its cards may stand in the next one by now.)
        if (stopped || !entries.some(entry => entry.isIntersecting)) return;
        rest.before(draw(step));
        // Observed anew: the space that is left may still be on screen.
        observer.unobserve(rest);
        if (drawn >= items.length) { rest.remove(); return; }
        keepSpace();
        observer.observe(rest);
    }, { rootMargin: `${AHEAD} 0px`, scrollMargin: `${AHEAD} 0px` } as IntersectionObserverInit);
    keepSpace();
    observer.observe(rest);
    return () => { stopped = true; observer.disconnect(); };
}
