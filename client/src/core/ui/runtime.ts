import type { UiHost } from '../../host/ui-host';
import { escapeHtml } from './escape-html';
import { pressOnce } from './held-key';
import { messageLine } from './message-line';
import { createTapTracker } from './tap-tracker';
import { isTvBackKey } from './tv-back';
import { createWindowSteps } from './window-step';

/** How long nothing may have scrolled before the page counts as resting: longer than the pause between two turns of a wheel. */
const SCROLL_REST_MS = 250;

/** Browser primitives are injected; scroll and gesture ownership stays in this instance. */
export function createUi(host: UiHost) {
    const document = host.document;
    // (Before the first message: only a line that is there already is read from.)
    if (document.body) messageLine(document);
    /**
     * Add custom CSS to the page, deduped by id. Injecting the same id again
     * replaces the previous style element.
     * @param id - Unique ID for the style element
     * @param css - The CSS content
     */
    function injectCss(id: string, css: string) {
        document.getElementById(id)?.remove();
        const style = document.createElement('style');
        style.id = id;
        style.textContent = css;
        document.head.appendChild(style);

    }

    /**
     * Remove injected CSS by ID.
     * @param id - The style element ID
     * @returns True if removed
     */
    function removeCss(id: string) {
        const existing = document.getElementById(id);
        existing?.remove();
        return !!existing;
    }

    /** The newest notice without a button. */
    let lastToast: { element: HTMLElement; until: number; isOpen(): boolean } | null = null;

    /**
     * Displays a short-lived toast notification (moved from enhanced/ui.js).
     * NOTE: renders via innerHTML — escape user-controlled content with
     * JE.core.ui.escapeHtml before passing it in.
     * @param html The (already localized/escaped) content to display.
     * @param [duration] How long to show the toast, in ms (default: the Toast Notification Duration setting; 0 there turns toasts off).
     * @param [options] An action button (Undo): the toast stays at least 6 seconds so it can be pressed, and closes
     *   when it is. `failed` for something that did not work: a screen reader says it at once, any other toast when
     *   it has finished its sentence. `unseen` for a message that Jellyfin's own box shows, which has nothing for a
     *   screen reader: only said, also when toasts are off.
     * @returns The toast, or null when toasts are off.
     */
    function toast(html: string, duration?: number, options?: ToastOptions): HTMLElement | null {
        const configured = host.toastDuration();
        // A duration of 0 in the plugin settings turns toasts off, including ones that pass their own duration.
        if (configured === 0 && !options?.unseen) return null;
        const action = options?.action;
        const ms = Math.max(duration ?? configured ?? 1500, action ? 6000 : 0);

        // Use the theme system to get appropriate colors
        const themeVars = host.themeVariables();
        const toastBg = themeVars.secondaryBg || 'linear-gradient(135deg, rgba(0,0,0,0.9), rgba(40,40,40,0.9))';
        const toastBorder = `1px solid ${themeVars.primaryAccent || 'rgba(255,255,255,0.1)'}`;
        const blurValue = themeVars.blur || '30px';

        // Quick repeats (speed, tracks) take the place of the one before instead of lying on it. One with a button stays, and so
        // does one that would still be there after this one.
        const until = host.monotonicNow() + ms, covered = !action && !options?.unseen && lastToast?.isOpen() && lastToast.until <= until ? lastToast : null;
        const t = document.createElement('div');
        t.className = 'jellyfin-enhanced-toast';
        Object.assign(t.style, {
            position: 'fixed',
            bottom: '20px',
            right: '20px',
            transform: covered ? 'translateX(0)' : 'translateX(100%)',
            background: toastBg,
            color: '#fff',
            padding: '10px 14px',
            borderRadius: '8px',
            zIndex: 99999,
            fontSize: 'clamp(13px, 2vw, 16px)',
            textShadow: '-1px -1px 10px black',
            fontWeight: '500',
            boxShadow: '0 4px 20px rgba(0,0,0,0.3)',
            backdropFilter: `blur(${blurValue})`,
            border: toastBorder,
            transition: 'transform 0.3s ease-out',
            maxWidth: 'clamp(280px, 80vw, 350px)'
        });
        if (options?.failed) t.setAttribute('role', 'alert');
        (options?.failed ? document.body : messageLine(document, options?.unseen)).appendChild(t);
        if (options?.unseen) t.style.clipPath = 'inset(50%)';
        t.innerHTML = html; // Note: the calling function should pass the localized string
        let closed = false;
        const close = (): void => {
            if (closed) return;
            closed = true;
            t.style.transform = 'translateX(100%)';
            host.setTimeout(() => t.remove(), 300);
        };
        if (action) {
            Object.assign(t.style, { display: 'flex', alignItems: 'center', gap: '12px' });
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'jellyfin-enhanced-toast-action';
            button.textContent = action.label;
            Object.assign(button.style, {
                background: 'transparent', border: 'none', color: themeVars.primaryAccent || '#00a4dc', cursor: 'pointer',
                font: 'inherit', fontWeight: '700', textTransform: 'uppercase', padding: '4px 6px', marginLeft: 'auto',
            });
            button.addEventListener('click', () => {
                close();
                action.onClick();
            });
            t.appendChild(button);
        }
        covered?.element.remove();
        if (!options?.unseen) lastToast = action ? null : { element: t, until, isOpen: () => !closed && t.isConnected };
        if (!covered) host.setTimeout(() => t.style.transform = 'translateX(0)', 10);
        host.setTimeout(close, ms);
        return t;
    }

    // One capture listener per installed UI runtime; siblings do not cancel taps.
    let lastScrollTs = 0;
    let lastScrollTarget: EventTarget | null = null;
    /** Until when the page counts as scrolling, on the clock that never jumps. */
    let scrollingUntil = 0;
    document.addEventListener('scroll', event => {
        lastScrollTs = host.now();
        lastScrollTarget = event.target;
        scrollingUntil = host.monotonicNow() + SCROLL_REST_MS;
    }, { capture: true, passive: true });

    /** Whether anything on the page scrolled a moment ago (SCROLL_REST_MS): for work that can wait until a scroll is over. */
    function isScrolling(): boolean {
        return host.monotonicNow() < scrollingUntil;
    }
    const tapHost = {
        contains: host.contains,
        scrolledRecentlyWithin: (element: HTMLElement, quietWindow: number) =>
            host.now() - lastScrollTs < quietWindow && host.contains(lastScrollTarget, element)
    };

    /**
     * Registers a scroll-friendly touch "tap" handler on an element.
     *
     * A non-passive `touchstart` handler that calls `preventDefault()` cancels the
     * native scroll gesture, so any swipe starting on the element goes dead — on
     * phones this froze the horizontal Seerr results row, whose surface is almost
     * entirely posters/buttons. Instead, listen passively and only treat the touch
     * as a tap on `touchend` when the finger has not moved beyond a small
     * threshold; swipes fall through to the browser's native scrolling.
     *
     * @param element - Element to attach the tap handler to.
     * @param onTap - Called with the `touchend` event for genuine taps.
     *                           May call `event.preventDefault()` to suppress the
     *                           synthetic click that follows a tap.
     */
    function addTouchTapListener(element: HTMLElement, onTap: (event: TouchEvent) => void) {
        const tracker = createTapTracker(element, onTap, tapHost);
        element.addEventListener('touchstart', tracker.start, { passive: true });
        element.addEventListener('touchmove', tracker.move, { passive: true });
        element.addEventListener('touchcancel', tracker.cancel, { passive: true });
        // Non-passive so the synthetic click can be suppressed via preventDefault();
        // preventDefault on touchend cannot block scrolling.
        element.addEventListener('touchend', tracker.end, { passive: false });
    }

    /**
     * Delegated form of addTouchTapListener: one set of touch listeners on
     * `root` serves every element `resolveElement` maps a touch target to
     * (e.g. the poster of each card in a row), instead of four listeners per
     * element. Each element keeps its own tracker (in a WeakMap), so taps are
     * classified exactly as addTouchTapListener does on that element.
     *
     * @param root - Container whose descendants receive the taps.
     * @param resolveElement - Maps a touch
     *   target to the element it is a tap on, or null when it is not one of them.
     * @param onTap - Called with the
     *   `touchend` event and the element for genuine taps. May call
     *   `event.preventDefault()` to suppress the synthetic click.
     */
    function addDelegatedTouchTapListener(root: HTMLElement, resolveElement: (target: Element) => HTMLElement | null, onTap: (event: TouchEvent, element: HTMLElement) => void) {

        const trackers = new WeakMap<HTMLElement, ReturnType<typeof createTapTracker>>();
        /**
         * @param e
         * @param create - Start tracking an element not seen before.
         */
        const trackerFor = (e: Event, create: boolean) => {
            const target = e.target;
            const element = host.isElement(target) ? resolveElement(target) : null;
            if (!element) return null;
            let tracker = trackers.get(element);
            if (!tracker && create) {
                tracker = createTapTracker(element, (event) => onTap(event, element), tapHost);
                trackers.set(element, tracker);
            }
            return tracker || null;
        };
        root.addEventListener('touchstart', (e) => { trackerFor(e, true)?.start(e); }, { passive: true });
        root.addEventListener('touchmove', (e) => { trackerFor(e, false)?.move(e); }, { passive: true });
        root.addEventListener('touchcancel', (e) => { trackerFor(e, false)?.cancel(); }, { passive: true });
        // Non-passive so the synthetic click can be suppressed (see addTouchTapListener).
        root.addEventListener('touchend', (e) => { trackerFor(e, false)?.end(e); }, { passive: false });
    }

    /**
     * Whether Jellyfin's TV layout (remote-driven) is active.
     */
    function isTvLayout() {
        return document.documentElement.classList.contains('layout-tv');
    }

    let swallowBackUntil = 0;

    /**
     * Call after Back closes a JE window. On the TV layout, Back presses in the next 500 ms, and a held
     * key's repeats, are then swallowed, so they close neither the next level nor, on Home, the app.
     */
    function swallowTvBack() {
        if (isTvLayout()) swallowBackUntil = host.monotonicNow() + 500;
    }

    /**
     * Call when a window opens. The returned function, called on close, gives focus back to the opener, so
     * the remote, the keyboard and a screen reader keep their place.
     * @param [fallback] - Where focus goes instead when the opener was disabled meanwhile.
     */
    function rememberFocus(fallback?: (opener: Element) => Element | null | undefined): () => void {
        const opener = document.activeElement;
        return () => {
            if (!opener || opener === document.body) return;
            const disabled = 'disabled' in opener && opener.disabled === true;
            const target = disabled ? fallback?.(opener) : opener;
            if (!(target instanceof HTMLElement)) return;
            if (isTvLayout()) { pressOnce(); target.focus(); }
            // A text field would open the keyboard of a phone.
            else if (!target.matches('input, textarea')) { pressOnce(); target.focus({ preventScroll: true }); }
        };
    }

    // Capture on window: runs before JE's own key handlers and Jellyfin's window listener, which skips
    // default-prevented events. One per page, like this ui instance (core/ui/entry.ts).
    host.onKeydownCapture(event => {
        if (!swallowBackUntil || !isTvBackKey(event)) return;
        if (!event.repeat && host.monotonicNow() > swallowBackUntil) {
            swallowBackUntil = 0;
            return;
        }
        if (event.repeat) swallowTvBack();
        event.preventDefault();
        event.stopImmediatePropagation();
    });

    function ensureSkeletonCss() {
        if (document.getElementById('je-skeleton-css')) return;
        injectCss('je-skeleton-css', `
            .je-skeleton-row { overflow: hidden; }
            .je-skeleton-bar { width: 12em; height: 1.4em; border-radius: 6px; margin-bottom: 0.5em; }
            .je-skeleton-cards { display: flex; }
            .je-skeleton-cards > .card { flex: 0 0 auto; }
            .je-skeleton-cards > .card > .cardBox { margin-inline-start: 0; margin-inline-end: 1.2em; }
            .je-skeleton-card { border-radius: 8px; }
            .je-skeleton-text { height: 1.2em; width: 70%; margin: 0.4em auto 0; border-radius: 4px; }
            .je-skeleton-grid { display: grid; gap: 1em; grid-template-columns: repeat(auto-fill, minmax(min(var(--je-skeleton-min, 340px), 100%), 1fr)); }
            .je-skeleton-block { height: var(--je-skeleton-height, 7em); border-radius: 6px; }
            .je-skeleton-bar, .je-skeleton-card, .je-skeleton-text, .je-skeleton-block {
                background: linear-gradient(90deg, rgba(255,255,255,0.06) 25%, rgba(255,255,255,0.14) 50%, rgba(255,255,255,0.06) 75%);
                background-size: 200% 100%;
                animation: je-skeleton-shimmer 1.4s ease-in-out infinite;
            }
            @keyframes je-skeleton-shimmer {
                from { background-position: 200% 0; }
                to { background-position: -200% 0; }
            }
            @media (prefers-reduced-motion: reduce) {
                .je-skeleton-bar, .je-skeleton-card, .je-skeleton-text, .je-skeleton-block { animation: none; }
            }
        `);
    }

    /**
     * Shimmering placeholder rows of portrait cards, for content that loads
     * as titled card rows. Titles are known up front, so they show as real
     * headings; a null title shows a placeholder bar.
     * @param titles - One entry per row
     * @param [cards=10] - Placeholder cards per row
     * @param [tiles=false] - Flat tiles without words come, under a heading that is no link
     * @returns A status element to append, then remove once loaded
     */
    function createSkeletonRows(titles: Array<string | null>, cards = 10, tiles = false) {
        ensureSkeletonCss();
        const el = document.createElement('div');
        el.setAttribute('role', 'status');
        // Jellyfin's own card classes, so width, margins and the 2:3 poster
        // follow the same breakpoints as the real cards, and its list's on a TV.
        const shape = tiles ? 'overflowBackdrop' : 'overflowPortrait';
        const card = `<div class="card ${shape}Card"><div class="cardBox cardBox-bottompadded">` +
            `<div class="cardScalable"><div class="cardPadder cardPadder-${shape} je-skeleton-card"></div></div>` +
            (tiles ? '' : '<div class="je-skeleton-text"></div><div class="je-skeleton-text" style="width:45%"></div>') + '</div></div>';
        // (Jellyfin has less room around a heading that is a link. No link here: a remote would stop at it.)
        const heading = (title: string) => {
            const words = `<h2 class="sectionTitle sectionTitle-cards">${escapeHtml(title)}</h2>`;
            return tiles ? words : `<span class="sectionTitleTextButton">${words}</span>`;
        };
        el.innerHTML = titles.map(title =>
            '<div class="verticalSection je-skeleton-row">' +
            (title ? heading(title) : '<div class="je-skeleton-bar"></div>') +
            `<div class="je-skeleton-cards${isTvLayout() ? ' itemsContainer-tv' : ''}">` + card.repeat(cards) + '</div></div>'
        ).join('');
        return el;
    }

    /**
     * Shimmering placeholder blocks in a responsive grid, as an HTML string
     * for renderers that build markup. A full-width minWidth gives a list.
     * @param count - Number of blocks
     * @param [opts]
     * @returns Markup for a status element
     */
    function skeletonGridHtml(count: number, opts: { minWidth?: string; height?: string; label?: string } = {}) {
        ensureSkeletonCss();
        const { minWidth = '340px', height = '7em', label = '' } = opts;
        return `<div class="je-skeleton-grid" role="status" aria-label="${escapeHtml(label)}" style="--je-skeleton-min:${minWidth};--je-skeleton-height:${height}">` +
            '<div class="je-skeleton-block"></div>'.repeat(count) + '</div>';
    }

    /** The same blocks for a place that takes an element. */
    function skeletonGrid(...options: Parameters<typeof skeletonGridHtml>) {
        const el = document.createElement('div');
        el.innerHTML = skeletonGridHtml(...options);
        return el;
    }

    return { escapeHtml, toast, injectCss, removeCss, createSkeletonRows, skeletonGridHtml, skeletonGrid, isScrolling,
        addTouchTapListener, addDelegatedTouchTapListener, isTvLayout, isTvBackKey, swallowTvBack, rememberFocus, ...createWindowSteps(host) };
}
export type Ui = ReturnType<typeof createUi>;

/** A toast's optional action button (e.g. Undo), and whether it tells of something that failed. */
export interface ToastOptions { action?: { label: string; onClick: () => void }; failed?: boolean; unseen?: boolean }
