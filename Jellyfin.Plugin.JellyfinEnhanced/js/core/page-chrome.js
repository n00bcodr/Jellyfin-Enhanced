/**
 * @file Page chrome shared by the list pages (Activity, Requests): a title row with a refresh
 * button, and the empty and error states. Colours follow the surrounding text, so any theme works.
 * Extends JE.core.ui; lives in its own group (page-chrome) so only pages that use it load it.
 */
(function () {
    'use strict';

    const JE = window.JellyfinEnhanced;
    const ui = JE.core.ui;
    const { injectCss, escapeHtml } = ui;

    /** Injects the shared page-chrome CSS once (header, refresh button, empty and error states). */
    function ensurePageChromeCss() {
        if (document.getElementById('je-page-chrome-css')) return;
        injectCss('je-page-chrome-css', `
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
        `);
    }

    /**
     * The title row shared by the list pages: a heading and a refresh button.
     * Colours follow the surrounding text, so any theme works.
     * @param {{title: string, refreshLabel?: string, onRefresh?: function(): (Promise<unknown>|void)}} opts
     *   onRefresh may return a promise; the button spins and stays disabled until it settles.
     * @returns {{el: HTMLElement, refreshBtn: HTMLButtonElement}}
     */
    function pageHeader({ title, refreshLabel, onRefresh }) {
        ensurePageChromeCss();
        const el = document.createElement('div');
        el.className = 'je-page-topbar';
        const titleEl = document.createElement('div');
        titleEl.className = 'je-page-title';
        titleEl.textContent = title;
        const refreshBtn = document.createElement('button');
        refreshBtn.type = 'button';
        refreshBtn.className = 'je-page-refresh';
        const label = refreshLabel || JE.t?.('common_refresh') || 'Refresh';
        refreshBtn.title = label;
        refreshBtn.setAttribute('aria-label', label);
        refreshBtn.innerHTML = '<i class="material-icons" aria-hidden="true">refresh</i>';
        refreshBtn.addEventListener('click', () => {
            if (refreshBtn.disabled) return;
            refreshBtn.disabled = true;
            refreshBtn.classList.add('je-page-refresh-spin');
            let pending;
            try { pending = onRefresh?.(); } catch (_) { /* the page shows its own errors */ }
            Promise.resolve(pending).catch(() => { /* the page shows its own errors */ }).finally(() => {
                refreshBtn.disabled = false;
                refreshBtn.classList.remove('je-page-refresh-spin');
            });
        });
        el.append(titleEl, refreshBtn);
        return { el, refreshBtn };
    }

    /**
     * Markup for an empty list.
     * @param {string} text Already-translated message (escaped here).
     * @returns {string}
     */
    function emptyStateHtml(text) {
        ensurePageChromeCss();
        return `<div class="je-page-state">${escapeHtml(text)}</div>`;
    }

    /**
     * Markup for a list that failed to load. With retryAttrs the button carries
     * those attributes (e.g. data-action="retry") so the host's delegated handler runs it.
     * @param {string} text Already-translated message (escaped here).
     * @param {string} [retryLabel] Button text; omit for no button.
     * @param {string} [retryAttrs] Trusted attribute string for the button.
     * @returns {string}
     */
    function errorStateHtml(text, retryLabel, retryAttrs = '') {
        ensurePageChromeCss();
        const button = retryLabel ? `<div><button type="button" ${retryAttrs}>${escapeHtml(retryLabel)}</button></div>` : '';
        return `<div class="je-page-state" role="alert">${escapeHtml(text)}${button}</div>`;
    }

    ui.pageHeader = pageHeader;
    ui.emptyStateHtml = emptyStateHtml;
    ui.errorStateHtml = errorStateHtml;
})();
