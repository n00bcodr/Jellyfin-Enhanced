/**
 * @file A long list of cards that draws only those near the screen and is brought up to date in place: a card that is still
 * in it keeps its element, and with it its picture, the focus and what is typed there.
 */
import { drawRows, type DrawnRows } from '../shared/keyed-rows';

/** How far below the screen the next cards are drawn (`scrollMargin`: in a dialog that scrolls). */
const AHEAD = '1200px';

export interface GrowingRows<T> {
  /** @param atLeast Cards drawn at once, when more are wanted than a first screen. */
  show(items: readonly T[], atLeast?: number): void;
  /** How many are drawn. */
  count(): number;
  /** Draws no more by itself: the list is not shown any longer. */
  stop(): void;
}

export function createGrowingRows<T>(parent: HTMLElement, { keyOf, make, touch, step }: {
  keyOf(item: T): string; make(item: T): HTMLElement; touch(row: HTMLElement, item: T): void; step: number;
}): GrowingRows<T> {
  let items: readonly T[] = [], rows: DrawnRows = new Map(), height = 0;
  /** Takes the space of the cards that are not drawn yet, so the scroll bar tells the truth. */
  const rest = document.createElement('div');
  rest.style.gridColumn = '1 / -1';
  rest.setAttribute('aria-hidden', 'true');
  /** Null where the browser cannot say what is on screen: all are drawn then. */
  let observer: IntersectionObserver | null = null;
  if (typeof window.IntersectionObserver === 'function') observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) draw(rows.size + step);
  }, { rootMargin: `${AHEAD} 0px`, scrollMargin: `${AHEAD} 0px` } as IntersectionObserverInit);

  function draw(count: number): void {
    const before = rows.size;
    rows = drawRows(parent, items.slice(0, count).map(item => ({
      key: keyOf(item), make: () => make(item), touch: (row: HTMLElement) => { touch(row, item); }
    })), rows);
    observer?.unobserve(rest);
    if (rows.size >= items.length) return;
    parent.appendChild(rest);
    // Measured when cards were added; otherwise what is left out only becomes more or less.
    if (rows.size !== before || !height) height = (rest.getBoundingClientRect().top - (parent.firstElementChild?.getBoundingClientRect().top ?? 0)) / rows.size;
    rest.style.height = `${Math.round(height * (items.length - rows.size))}px`;
    // Observed anew: the space that is left may still be on screen.
    observer?.observe(rest);
  }
  return {
    show(now, atLeast = 0) {
      items = now;
      draw(observer ? Math.max(step, atLeast) : now.length);
    },
    count: () => rows.size,
    stop() { observer?.disconnect(); }
  };
}
