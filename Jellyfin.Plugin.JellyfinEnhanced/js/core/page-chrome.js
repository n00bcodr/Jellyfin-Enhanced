/**
 * @file Page chrome shared by JE's pages (Activity, Requests, Calendar, Bookmarks, Hidden Content,
 * Recommendations, Catch Up, Leaving soon): the title row (icon, title, count, actions and a refresh
 * button), and the empty and error states. Colours follow the surrounding text, so any theme works.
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
            .je-page-topbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; margin: 0 0 20px; }
            .je-page-title { display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 48px; margin: 0; font-size: 32px; font-weight: 700; line-height: 1.25; letter-spacing: normal; }
            .je-page-title .material-icons.je-page-icon { font-size: 36px; opacity: 0.85; flex: none; }
            .je-page-title img.je-page-icon { height: 40px; width: auto; flex: none; filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.4)); }
            .je-page-title .je-page-count { font-size: 17px; font-weight: 400; opacity: 0.6; }
            .je-page-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-inline-start: auto; }
            .je-page-refresh { background: none; border: 0; cursor: pointer; color: inherit; opacity: 0.75; padding: 8px; border-radius: 50%; display: flex; align-items: center; justify-content: center; }
            .je-page-refresh:hover:not(:disabled), .je-page-refresh:focus-visible { opacity: 1; background: color-mix(in srgb, currentColor 10%, transparent); }
            .je-page-refresh:disabled { cursor: default; }
            .je-page-refresh .material-icons { font-size: 22px; }
            .je-page-refresh.je-page-refresh-spin .material-icons, .je-page-refresh[aria-busy="true"] .material-icons { animation: je-page-spin 0.8s linear infinite; }
            .je-page-refresh[aria-busy="true"] { cursor: default; }
            @keyframes je-page-spin { to { transform: rotate(360deg); } }
            .je-page-state { text-align: center; padding: 32px 16px; font-size: 15px; opacity: 0.7; }
            .je-page-state button { margin-top: 12px; background: none; color: inherit; border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 6px; padding: 6px 16px; cursor: pointer; font: inherit; }
            .je-page-state button:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
            @media (max-width: 600px) { .je-page-topbar { margin-bottom: 14px; } .je-page-title { font-size: 26px; min-height: 40px; } .je-page-title .material-icons.je-page-icon { font-size: 30px; } .je-page-title img.je-page-icon { height: 32px; } }
            @media (prefers-reduced-motion: reduce) { .je-page-refresh.je-page-refresh-spin .material-icons, .je-page-refresh[aria-busy="true"] .material-icons { animation: none; } }
        `);
    }

    /**
     * The page title shared by every JE page: the page's icon (the same one as its sidebar link),
     * its name and an optional count. Colours follow the surrounding text, so any theme works.
     * @param {{title: string, icon?: string, image?: string, count?: (string|number|null)}} opts
     *   icon is a Material Icons ligature name; image is a picture's address used instead (a page whose
     *   sidebar link shows a logo); count is shown beside the name when given.
     * @returns {HTMLHeadingElement}
     */
    function pageTitle({ title, icon, image, count }) {
        ensurePageChromeCss();
        const titleEl = document.createElement('h1');
        titleEl.className = 'je-page-title';
        if (image) {
            const img = document.createElement('img');
            img.className = 'je-page-icon';
            img.alt = '';
            img.src = image;
            titleEl.appendChild(img);
        } else if (icon) {
            const iconEl = document.createElement('span');
            iconEl.className = 'material-icons je-page-icon';
            iconEl.setAttribute('aria-hidden', 'true');
            iconEl.textContent = icon;
            titleEl.appendChild(iconEl);
        }
        const text = document.createElement('span');
        text.className = 'je-page-name';
        text.textContent = title;
        titleEl.appendChild(text);
        if (count !== undefined && count !== null && count !== '') {
            const countEl = document.createElement('span');
            countEl.className = 'je-page-count';
            countEl.textContent = String(count);
            titleEl.appendChild(countEl);
        }
        return titleEl;
    }

    /**
     * Wires a refresh button: it spins and stays disabled until onRefresh settles.
     * @param {HTMLButtonElement} refreshBtn
     * @param {function(): (Promise<unknown>|void)} onRefresh
     */
    function wireRefresh(refreshBtn, onRefresh) {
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
    }

    /**
     * Markup of the refresh button, for pages that build their markup as a string.
     * @param {string} [label] Already-translated label (escaped here).
     * @param {string} [attrs] Trusted attribute string, e.g. data-action="refresh".
     * @returns {string}
     */
    function refreshButtonHtml(label, attrs = '') {
        const text = escapeHtml(label || JE.t?.('common_refresh') || 'Refresh');
        return `<button type="button" class="je-page-refresh" title="${text}" aria-label="${text}" ${attrs}><i class="material-icons" aria-hidden="true">refresh</i></button>`;
    }

    /**
     * The title row shared by every JE page: icon, title and count on the left, the page's own
     * controls (actions) on the right, with a refresh button there when onRefresh is given.
     * @param {{title: string, icon?: string, count?: (string|number|null), refreshLabel?: string,
     *   onRefresh?: function(): (Promise<unknown>|void)}} opts
     *   onRefresh may return a promise; the button spins and stays disabled until it settles.
     * @returns {{el: HTMLElement, titleEl: HTMLHeadingElement, actions: HTMLElement, refreshBtn: (HTMLButtonElement|null)}}
     */
    function pageHeader({ title, icon, count, refreshLabel, onRefresh }) {
        ensurePageChromeCss();
        const el = document.createElement('div');
        el.className = 'je-page-topbar';
        const titleEl = pageTitle({ title, icon, count });
        const actions = document.createElement('div');
        actions.className = 'je-page-actions';
        let refreshBtn = null;
        if (onRefresh) {
            const holder = document.createElement('div');
            holder.innerHTML = refreshButtonHtml(refreshLabel);
            refreshBtn = holder.firstElementChild;
            wireRefresh(refreshBtn, onRefresh);
            actions.appendChild(refreshBtn);
        }
        el.append(titleEl, actions);
        return { el, titleEl, actions, refreshBtn };
    }

    /**
     * The same title row as pageHeader, as markup, for pages that build their markup as a string
     * (the page wires its own buttons after rendering).
     * @param {{title: string, icon?: string, count?: (string|number|null), actionsHtml?: string}} opts
     *   actionsHtml is trusted markup for the right-hand side (see refreshButtonHtml).
     * @returns {string}
     */
    function pageHeaderHtml({ title, icon, count, actionsHtml = '' }) {
        ensurePageChromeCss();
        const iconHtml = icon ? `<span class="material-icons je-page-icon" aria-hidden="true">${escapeHtml(icon)}</span>` : '';
        const countHtml = count !== undefined && count !== null && count !== ''
            ? `<span class="je-page-count">${escapeHtml(String(count))}</span>` : '';
        return `<div class="je-page-topbar"><h1 class="je-page-title">${iconHtml}<span class="je-page-name">${escapeHtml(title)}</span>${countHtml}</h1>`
            + `<div class="je-page-actions">${actionsHtml}</div></div>`;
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
    ui.pageHeaderHtml = pageHeaderHtml;
    ui.pageTitle = pageTitle;
    ui.refreshButtonHtml = refreshButtonHtml;
    ui.emptyStateHtml = emptyStateHtml;
    ui.errorStateHtml = errorStateHtml;
})();
