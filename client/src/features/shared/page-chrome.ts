/**
 * @file Page chrome shared by the list pages (Activity, Requests): a title row with a refresh button, and the empty
 * and error states. Colours follow the surrounding text, so any theme works.
 *
 * Upstream c930a60b ships this as its own lazily loaded group (core/page-chrome.js, extending JE.core.ui). Here the
 * bundle's outputs are pinned, so each page that uses it bundles this module instead: nothing loads it at boot, and
 * the stylesheet is injected once, by whichever page draws first.
 */

const CSS_ID = 'je-page-chrome-css';
const CSS = `
.je-page-topbar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 20px; }
.je-page-title { font-size: 24px; font-weight: 700; }
.je-page-refresh { background: none; border: 0; cursor: pointer; color: inherit; opacity: 0.75; padding: 8px; border-radius: 50%; display: flex; align-items: center; justify-content: center; }
.je-page-refresh:hover:not(:disabled), .je-page-refresh:focus-visible { opacity: 1; background: color-mix(in srgb, currentColor 10%, transparent); }
.je-page-refresh:disabled { cursor: default; }
.je-page-refresh .material-icons { font-size: 22px; }
.je-page-refresh.je-page-refresh-spin .material-icons { animation: je-page-spin 0.8s linear infinite; }
@keyframes je-page-spin { to { transform: rotate(360deg); } }
.je-page-state { text-align: center; padding: 32px 16px; font-size: 15px; opacity: 0.7; }
.je-page-state button { margin-top: 12px; background: none; color: inherit; border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 6px; padding: 6px 16px; cursor: pointer; font: inherit; }
.je-page-state button:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
@media (max-width: 600px) { .je-page-topbar { margin-bottom: 14px; } .je-page-title { font-size: 20px; } }
@media (prefers-reduced-motion: reduce) { .je-page-refresh.je-page-refresh-spin .material-icons { animation: none; } }
`;

function escapeText(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

/** Injects the shared page-chrome CSS once (header, refresh button, empty and error states). */
function ensurePageChromeCss(): void {
    if (document.getElementById(CSS_ID)) return;
    const style = document.createElement('style');
    style.id = CSS_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
}

export interface PageHeaderOptions {
    title: string;
    /** Already translated; the button's title and accessible name. */
    refreshLabel: string;
    /** May return a promise: the button spins and stays disabled until it settles. */
    onRefresh?: () => unknown;
}

/** The title row shared by the list pages: a heading and a refresh button. */
export function pageHeader({ title, refreshLabel, onRefresh }: PageHeaderOptions): { el: HTMLElement; refreshBtn: HTMLButtonElement } {
    ensurePageChromeCss();
    const el = document.createElement('div');
    el.className = 'je-page-topbar';
    const titleEl = document.createElement('div');
    titleEl.className = 'je-page-title';
    titleEl.textContent = title;
    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'je-page-refresh';
    refreshBtn.title = refreshLabel;
    refreshBtn.setAttribute('aria-label', refreshLabel);
    const icon = document.createElement('i');
    icon.className = 'material-icons';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = 'refresh';
    refreshBtn.appendChild(icon);
    refreshBtn.addEventListener('click', () => {
        if (refreshBtn.disabled) return;
        refreshBtn.disabled = true;
        refreshBtn.classList.add('je-page-refresh-spin');
        let pending: unknown;
        try { pending = onRefresh?.(); } catch (_) { /* the page shows its own errors */ }
        Promise.resolve(pending).catch(() => { /* the page shows its own errors */ }).finally(() => {
            refreshBtn.disabled = false;
            refreshBtn.classList.remove('je-page-refresh-spin');
        });
    });
    el.append(titleEl, refreshBtn);
    return { el, refreshBtn };
}

/** Markup for an empty list. `text` is already translated (escaped here). */
export function emptyStateHtml(text: string): string {
    ensurePageChromeCss();
    return `<div class="je-page-state">${escapeText(text)}</div>`;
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
    const button = retryLabel ? `<div><button type="button" ${retryAttrs}>${escapeText(retryLabel)}</button></div>` : '';
    return `<div class="je-page-state" role="alert">${escapeText(text)}${button}</div>`;
}
