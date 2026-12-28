import type { MountLifecycle } from './engine/lifecycle';

/** The empty card the page comes with. */
export const ROOM = '[data-je-room]';

/** The height the What's New card had when it was last seen, in this browser. */
const HEIGHT_KEY = 'je-whats-new-height';

function remember(height: number | null): void {
    try {
        if (height === null) localStorage.removeItem(HEIGHT_KEY);
        else localStorage.setItem(HEIGHT_KEY, String(height));
    } catch { /* private mode: not remembered */ }
}

/**
 * The page comes with an empty card, hidden. Before it is seen for the first time (startup.ts) the card is made as tall as the
 * one that will take its place, so nothing below it moves then. Without one to expect it stays hidden: most of the time there
 * is no news, and a card that goes again would move the page just the same.
 */
export function keepRoom(card: HTMLElement | null): void {
    let height = 0;
    try {
        height = Number(localStorage.getItem(HEIGHT_KEY));
    } catch { /* private mode */ }
    if (card) Object.assign(card.style, height > 0 ? { display: '', boxSizing: 'border-box', minHeight: `${height}px` } : { display: 'none', minHeight: '' });
}

/** A release's dropdown was opened or closed here. The next visit draws them as before that: the first open, no other. */
const TURNED = '.je-whats-new-release[open]:not(:first-child), .je-whats-new-release:first-child:not([open])';

/** Follows the height of the card shown, also when its list is opened or closed; without a card there is nothing to keep room for. */
export function rememberRoom(lifecycle: MountLifecycle) {
    let watched: ResizeObserver | null = null;
    return (card: HTMLElement | null): void => {
        watched?.disconnect();
        if (!card) { remember(null); return; }
        if (typeof ResizeObserver !== 'function') return;
        // Another tab of the page is open: the card has no height, and keeps the one it had.
        watched ??= lifecycle.track(new ResizeObserver(entries => {
            for (const { target } of entries) if (target instanceof HTMLElement && target.offsetHeight && !target.querySelector(TURNED)) remember(target.offsetHeight);
        }));
        watched.observe(card);
    };
}
