/**
 * @file Page chrome JE's pages share (Activity, Requests, Calendar, Bookmarks, Hidden Content, Recommendations, Catch Up,
 * Leaving Soon): the title row (the icon of the page's link in the menu, its name, a count, its own controls and a refresh
 * button), and the empty and error states. Colours follow the surrounding text, so any theme works.
 *
 * Upstream c930a60b ships this as its own lazily loaded group (core/page-chrome.js, extending JE.core.ui). Here the
 * bundle's outputs are pinned, so each page that uses it bundles this module instead: nothing loads it at boot, and
 * the stylesheet is injected once, by whichever page draws first.
 */
import { escapeHtml } from '../../core/ui/escape-html';
import { isIdle, setIdle } from './idle-control';

const CSS_ID = 'je-page-chrome-css';
const CSS = `
.je-page-topbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; margin: 0 0 20px; }
.je-page-title { display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 48px; margin: 0; font-size: 32px; font-weight: 700; line-height: 1.25; letter-spacing: normal; }
.je-page-title .material-icons.je-page-icon { font-size: 36px; opacity: 0.85; flex: none; }
.je-page-title img.je-page-icon { height: 40px; width: auto; flex: none; filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.4)); }
.je-page-name { min-width: 0; overflow-wrap: anywhere; }
.je-page-count { font-size: 17px; font-weight: 400; opacity: 0.6; }
.je-page-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; margin-inline-start: auto; }
.je-page-refresh { background: none; border: 0; cursor: pointer; color: inherit; opacity: 0.75; padding: 8px; border-radius: 50%; display: flex; align-items: center; justify-content: center; }
.je-page-refresh:hover:not([aria-disabled="true"]), .je-page-refresh:focus-visible { opacity: 1; background: color-mix(in srgb, currentColor 10%, transparent); }
.je-page-refresh[aria-disabled="true"] { cursor: default; }
.je-page-refresh .material-icons { font-size: 22px; }
.je-page-refresh.je-page-refresh-spin .material-icons { animation: je-page-spin 0.8s linear infinite; }
@keyframes je-page-spin { to { transform: rotate(360deg); } }
.je-page-state { text-align: center; padding: 32px 16px; font-size: 15px; opacity: 0.7; }
.je-page-state button { margin-top: 12px; background: none; color: inherit; border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 6px; padding: 6px 16px; cursor: pointer; font: inherit; }
.je-page-state button:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
@media (max-width: 600px) { .je-page-topbar { margin-bottom: 14px; } .je-page-title { font-size: 26px; min-height: 40px; } .je-page-title .material-icons.je-page-icon { font-size: 30px; } .je-page-title img.je-page-icon { height: 32px; } }
@media (prefers-reduced-motion: reduce) { .je-page-refresh.je-page-refresh-spin .material-icons { animation: none; } }
`;

/** Injects the shared page-chrome CSS once (title row, refresh button, empty and error states). */
function ensurePageChromeCss(): void {
    if (document.getElementById(CSS_ID)) return;
    const style = document.createElement('style');
    style.id = CSS_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
}

/** What a page's title shows; every text is escaped here. */
export interface PageTitle {
    /** Already translated. */
    title: string;
    /** The Material icon of the page's link in the menu. */
    icon?: string;
    /** A picture's address instead of the icon, for a page whose link shows a logo. */
    image?: string;
    /** How much the page lists, beside its name. */
    count?: string | number;
}

function titleHtml({ title, icon, image, count }: PageTitle): string {
    ensurePageChromeCss();
    const picture = image ? `<img class="je-page-icon" alt="" src="${escapeHtml(image)}">`
        : icon ? `<span class="material-icons je-page-icon" aria-hidden="true">${escapeHtml(icon)}</span>` : '';
    const counted = count === undefined ? '' : `<span class="je-page-count">${escapeHtml(count)}</span>`;
    return `<h1 class="je-page-title">${picture}<span class="je-page-name">${escapeHtml(title)}</span>${counted}</h1>`;
}

/** The refresh button's markup. `label` is already translated; `attributes` is trusted (e.g. `data-action="refresh"`). */
export const refreshButtonHtml = (label: string, attributes = ''): string =>
    `<button type="button" class="je-page-refresh" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${attributes}><i class="material-icons" aria-hidden="true">refresh</i></button>`;

/** The title row as markup. `actions` is trusted markup for its right-hand side: the page's own controls. */
export const pageHeaderHtml = (title: PageTitle, actions = ''): string =>
    `<div class="je-page-topbar">${titleHtml(title)}<div class="je-page-actions">${actions}</div></div>`;

function elementOf(markup: string): HTMLElement {
    const template = document.createElement('template');
    template.innerHTML = markup;
    return template.content.firstElementChild as HTMLElement;
}

/** The heading alone, for a page with a bar of its own. */
export const pageTitle = (title: PageTitle): HTMLElement => elementOf(titleHtml(title));

/** The title row, with `actions` on its right-hand side. */
export function pageHeader(title: PageTitle, ...actions: Node[]): HTMLElement {
    const row = elementOf(pageHeaderHtml(title));
    row.lastElementChild?.append(...actions);
    return row;
}

const SPIN = 'je-page-refresh-spin';
/** One turn of the icon, as in the stylesheet above. */
const TURN_MS = 800;
/** What each button turns for: the last thing asked for. */
const turning = new WeakMap<HTMLElement, object>();

/** The button's icon turns while `reading` goes on, and ends the turn it has begun. */
function turnWhile(button: HTMLElement, reading: Promise<unknown>): void {
    const since = Date.now();
    const mine = {};
    turning.set(button, mine);
    button.classList.add(SPIN);
    const done = (): void => {
        setTimeout(() => { if (turning.get(button) === mine) button.classList.remove(SPIN); }, TURN_MS - (Date.now() - since) % TURN_MS);
    };
    reading.then(done, done);
}

/** A press of a refresh button: `read` starts and the icon turns. A press while it still goes on does nothing; the page shows its own errors. */
export function pressRefresh(button: HTMLButtonElement, read: () => Promise<unknown>): void {
    if (isIdle(button)) return;
    setIdle(button, true);
    const reading = read(), done = (): void => { setIdle(button, false); };
    turnWhile(button, reading);
    reading.then(done, done);
}

/** The refresh button of a title row. */
export function refreshButton(label: string, read: () => Promise<unknown>): HTMLButtonElement {
    const button = elementOf(refreshButtonHtml(label)) as HTMLButtonElement;
    button.addEventListener('click', () => { pressRefresh(button, read); });
    return button;
}

/** Markup for an empty list. `text` is already translated (escaped here). */
export function emptyStateHtml(text: string): string {
    ensurePageChromeCss();
    return `<div class="je-page-state">${escapeHtml(text)}</div>`;
}

/**
 * Markup for a list that failed to load. With `retryAttrs` the button carries those attributes (e.g.
 * `data-action="retry"`) so the host's delegated handler runs it.
 * @param text Already translated (escaped here).
 * @param retryLabel Button text; omit for no button.
 * @param retryAttrs Trusted attribute string for the button.
 */
export function errorStateHtml(text: string, retryLabel?: string, retryAttrs = ''): string {
    ensurePageChromeCss();
    const button = retryLabel ? `<div><button type="button" ${retryAttrs}>${escapeHtml(retryLabel)}</button></div>` : '';
    return `<div class="je-page-state" role="alert">${escapeHtml(text)}${button}</div>`;
}
