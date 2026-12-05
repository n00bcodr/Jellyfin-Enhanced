// @ts-check
// /js/arr/search/arr-search-menu.js
//
// Administrators' Sonarr / Radarr rows in Jellyfin's item menu (the ⋮ action
// sheet of cards, list rows and the detail page) for movies, series, seasons
// and episodes: "Search in Sonarr/Radarr" (automatic search, then a toast),
// "Interactive Search" (pick a release; not for a whole series) and "Manage in
// Sonarr/Radarr" (monitor, add, follow downloads; its own switch). The rows
// show whether or not the item is in an instance yet: the gates are the
// switches, the item type, an enabled instance of its arr and the admin flag,
// all read synchronously, so a non-administrator's menu never asks the server.
//
// Rows are added the way tags/maintainerr-item-menu.js adds its own
// (jellyfin-web's itemContextMenu and actionsheet are not reachable from a
// plugin): the item is captured when its ⋮ is pressed (click, right-click /
// long-press, or a TV remote's menu command), the rows are added once the sheet
// is in the document, and a row id the menu does not know makes the sheet just
// close while the row's own click handler runs one tick later. Re-check this
// with jellyfin-web item-menu changes (IE-1).
//
// The dialogs are the arr-search-dialogs group, loaded on the first open.
// Public surface (tests): JE.arrSearch { inject, ROWS, runAutoSearch, openInteractive, openManage }.
(function (JE) {
    'use strict';

    JE.internals = JE.internals || {};
    const P = (JE.internals.arrSearch = JE.internals.arrSearch || {});
    const LOG = '🪼 Jellyfin Enhanced [arr Search]:';

    const ROWS = Object.freeze({ search: 'je-arr-search', interactive: 'je-arr-interactive', manage: 'je-arr-manage' });
    const ROW_SELECTOR = Object.values(ROWS).map((id) => `[data-id="${id}"]`).join(', ');
    const CONTEXT_TTL_MS = 5000;
    /** Rows only the item menu (itemContextMenu.getCommands) has: a sheet without one is another menu. */
    const ITEM_ROWS = ['addtocollection', 'addtoplaylist', 'share', 'edit', 'editimages', 'editsubtitles', 'identify', 'moremediainfo', 'refresh', 'delete', 'download', 'copy-stream', 'playallfromhere', 'queueallfromhere', 'resume', 'play', 'queue', 'shuffle', 'instantmix', 'multiSelect', 'removefromcollection'];
    const ITEM_ROW_SELECTOR = ITEM_ROWS.map((id) => `[data-id="${id}"]`).join(', ');
    /** The other JE rows: arr rows go before the first of them (then Maintainerr, Media Tags, Share). */
    const ANCHOR_SELECTOR = '[data-id^="je-maintainerr-"], [data-id="je-media-tags"], [data-id="share"]';
    const SHEET_SELECTOR = '.actionSheet, .actionSheetScroller, .dialogContainer';

    /**
     * @typedef {Object} MenuContext
     * @property {string} itemId
     * @property {string|null} type
     * @property {Promise<any>|null} item
     * @property {HTMLElement|null} opener
     * @property {number} ts
     * @property {number} epoch
     * @property {number} gen The ⋮ press it came from (captureGen then).
     * @property {string} route The page the ⋮ was pressed on (P.routeKey).
     * @property {Element|null} page The detail page whose ⋮ it was (its version selector decides the item), else null.
     */

    /** @type {MenuContext|null} */
    let context = null;
    let scheduled = false;
    // Bumped by every ⋮ press: a row action of an older press never runs.
    let captureGen = 0;
    /**
     * The ⋮ press and page each row is for (a press of the same item again keeps its rows and rebinds them).
     * @type {WeakMap<HTMLElement, {gen: number, route: string, page: Element|null}>}
     */
    const bindings = new WeakMap();

    /** @returns {string} The page shown now, as P.routeKey sees it. */
    function routeNow() {
        return typeof P.routeKey === 'function' ? P.routeKey(window.location.href) : window.location.href;
    }

    /**
     * Whether a row action still belongs to what the user did: no newer ⋮ press
     * and no navigation to another page or item since its press.
     * @param {number} gen
     * @param {string} route
     * @returns {boolean}
     */
    function stillBound(gen, route) {
        return gen === captureGen && routeNow() === route;
    }

    /**
     * @param {string} id
     * @returns {string|null} The id as 32 lower-case hex, or null.
     */
    function normalizeId(id) {
        const clean = String(id || '').replace(/-/g, '').toLowerCase();
        return /^[0-9a-f]{32}$/.test(clean) ? clean : null;
    }

    /** @returns {string|null} The id of the item the visible detail page shows. */
    function detailItemId() {
        const query = (window.location.hash.split('?')[1] || window.location.search.slice(1) || '');
        const id = new URLSearchParams(query).get('id');
        return id ? normalizeId(id) : null;
    }

    /**
     * The item a detail page's ⋮ is for, as jellyfin-web's own More menu picks it
     * (itemDetails onMoreCommandsClick: `.selectSource` value || currentItem.Id):
     * the version selected in that page's own version selector (cached views can
     * leave several detail pages in the document), else the route's item.
     * @param {Element} page The ⋮'s #itemDetailPage.
     * @returns {string|null}
     */
    function detailVersionId(page) {
        const select = /** @type {HTMLSelectElement|null} */ (page.querySelector('.selectSource'));
        return (select && select.value ? normalizeId(select.value) : null) || detailItemId();
    }

    /**
     * Whether a detail page's ⋮ still means the same item: the page is still in
     * the document and its selected version has not changed since the press.
     * Card and list-row presses (no page) always do.
     * @param {Element|null} page
     * @param {string} itemId
     * @returns {boolean}
     */
    function sameVersion(page, itemId) {
        return !page || (page.isConnected && detailVersionId(page) === itemId);
    }

    /**
     * The detail page's item (for its type), from JE's shared item cache when there is one.
     * @param {string} itemId
     * @returns {Promise<any>} Resolves null on failure.
     */
    function loadItem(itemId) {
        try {
            const cached = JE.helpers?.getItemCached;
            const p = typeof cached === 'function' ? cached(itemId) : ApiClient.getItem(ApiClient.getCurrentUserId(), itemId);
            return Promise.resolve(p).catch(() => null);
        } catch { return Promise.resolve(null); }
    }

    /**
     * Remember the item whose menu is about to open: a card's ⋮ (click, also by
     * keyboard), a right-click / long-press on a card, a TV remote's menu command
     * on a card (U7), or the detail page's ⋮.
     * @param {Event} e
     */
    function capture(e) {
        if (e.type === 'command' && /** @type {CustomEvent} */ (e).detail?.command !== 'menu') return;
        const el = /** @type {HTMLElement|null} */ (e.target instanceof Element ? e.target : null);
        if (!el || el.closest('.actionSheet, .dialogContainer, .je-as-backdrop')) return;
        const epoch = P.epoch ? P.epoch() : 0;
        const more = /** @type {HTMLElement|null} */ (el.closest('.btnMoreCommands'));
        const page = more ? more.closest('#itemDetailPage') : null;
        if (more && page) {
            const gen = ++captureGen;
            // The selected version, like jellyfin-web's own More menu (S2): its type and the rows are that item's.
            const itemId = detailVersionId(page);
            if (!itemId) { context = null; return; }
            // Only an administrator's menu ever looks the item up.
            const item = P.searchEnabled?.() && P.isAdmin?.() ? loadItem(itemId) : null;
            context = { itemId, type: null, item, opener: more, ts: Date.now(), epoch, gen, route: routeNow(), page };
            return;
        }
        const trigger = /** @type {HTMLElement|null} */ (e.type === 'click' ? el.closest('button[data-action="menu"]') : el);
        if (!trigger) return;
        const card = /** @type {HTMLElement|null} */ (trigger.closest('.card[data-id], .listItem[data-id], [data-id][data-type]'));
        const itemId = card ? normalizeId(card.dataset.id || '') : null;
        if (!itemId) { if (e.type === 'click') { captureGen++; context = null; } return; }
        const gen = ++captureGen;
        context = { itemId, type: card?.dataset.type || null, item: null, opener: e.type === 'click' ? trigger : card, ts: Date.now(), epoch, gen, route: routeNow(), page: null };
    }

    /** @returns {HTMLElement|null} The action sheet on screen (the newest visible one). */
    function activeScroller() {
        const scrollers = document.querySelectorAll('.actionSheetScroller');
        for (let i = scrollers.length - 1; i >= 0; i--) {
            const el = /** @type {HTMLElement} */ (scrollers[i]);
            if (el.offsetParent !== null || el.getClientRects().length) return el;
        }
        return /** @type {HTMLElement|null} */ (scrollers[scrollers.length - 1] || null);
    }

    /**
     * A row with the native rows' markup (core's builder, or a copy of it).
     * @param {HTMLElement} scroller
     * @param {string} dataId
     * @param {string} icon
     * @param {string} text
     * @returns {HTMLElement}
     */
    function buildRow(scroller, dataId, icon, text) {
        const shared = JE.internals?.features?.buildNativeActionSheetItem;
        if (typeof shared === 'function') return shared(scroller, { dataId, icon, text });
        const ref = scroller.querySelector('.actionSheetMenuItem');
        const button = document.createElement('button', { is: 'emby-button' });
        button.type = 'button';
        button.className = (ref?.getAttribute('class') || 'listItem listItem-button actionSheetMenuItem').replace(/\bselected\b/g, '').replace(/\s+/g, ' ').trim();
        button.dataset.id = dataId;
        const iconEl = document.createElement('span');
        iconEl.className = `actionsheetMenuItemIcon listItemIcon listItemIcon-transparent material-icons ${icon}`;
        iconEl.setAttribute('aria-hidden', 'true');
        const body = document.createElement('div');
        body.className = 'listItemBody actionsheetListItemBody';
        const label = document.createElement('div');
        label.className = 'listItemBodyText actionSheetItemText';
        label.textContent = text;
        body.appendChild(label);
        button.append(iconEl, body);
        return button;
    }

    /**
     * Keep a sheet anchored on screen after rows made it taller.
     * @param {HTMLElement} scroller
     */
    function fitSheet(scroller) {
        const sheet = /** @type {HTMLElement|null} */ (scroller.closest('.actionSheet, .dialog'));
        if (!sheet) return;
        const top = parseFloat(sheet.style.top);
        if (!Number.isFinite(top)) return;
        const viewport = document.documentElement.clientHeight || window.innerHeight || 0;
        const overflow = top + sheet.offsetHeight - (viewport - 10);
        if (overflow > 0) sheet.style.top = `${Math.max(10, top - overflow)}px`;
    }

    /**
     * Whether a deferred row action may still run: the row is still this item's,
     * its ⋮ press is the latest and the page has not changed (stillBound), the
     * same user is signed in, they are still an administrator with the switch
     * on, and a detail page still has the same version selected (sameVersion).
     * @param {HTMLElement} row
     * @param {string} itemId
     * @param {number} epoch
     * @param {boolean} manage The action needs the Manage switch.
     * @param {number} gen
     * @param {string} route
     * @param {Element|null} page
     * @returns {boolean}
     */
    function stillValid(row, itemId, epoch, manage, gen, route, page) {
        return row.dataset.jeItemId === itemId && stillBound(gen, route) && sameVersion(page, itemId) && P.isCurrent(epoch) && P.isAdmin() && (manage ? P.manageEnabled() : P.searchEnabled());
    }

    /**
     * Load the dialogs (once) and open one; nothing happens if the user, the admin
     * flag or the switches changed meanwhile.
     * @param {'interactive'|'manage'} which
     * @param {string} itemId
     * @param {HTMLElement|null} opener
     * @param {() => boolean} [valid] Extra check after loading (the row's own).
     * @returns {Promise<boolean>} Whether a dialog opened.
     */
    async function openDialog(which, itemId, opener, valid) {
        const epoch = P.epoch();
        const route = routeNow();
        const manage = which === 'manage';
        /** @returns {boolean} Same user and page, still an administrator with the switch on, and the caller's own check. */
        const allowed = () => P.isCurrent(epoch) && routeNow() === route && P.isAdmin() && (manage ? P.manageEnabled() : P.searchEnabled()) && (!valid || valid());
        if (!allowed()) return false;
        try {
            if (JE.loader?.ensure) await JE.loader.ensure(['arr-search-dialogs']);
        } catch (err) {
            console.warn(LOG, 'could not load the dialogs:', err);
            if (P.isCurrent(epoch)) P.toast(JE.t('unknown_error'), 'error', { fallback: true });
            return false;
        }
        if (!allowed()) return false;
        const open = manage ? P.openManage : P.openInteractive;
        if (typeof open !== 'function') {
            console.warn(LOG, `the ${which} dialog is not available`);
            P.toast(JE.t('unknown_error'), 'error', { fallback: true });
            return false;
        }
        open(itemId, opener && opener.isConnected ? opener : null);
        return true;
    }

    /**
     * Open Interactive Search for an item (loads the dialogs first).
     * @param {string} itemId
     * @param {HTMLElement|null} [opener] Focus returns here on close.
     * @returns {Promise<boolean>}
     */
    function openInteractive(itemId, opener = null) { return openDialog('interactive', itemId, opener); }

    /**
     * Open Manage for an item (loads the dialogs first).
     * @param {string} itemId
     * @param {HTMLElement|null} [opener]
     * @returns {Promise<boolean>}
     */
    function openManage(itemId, opener = null) { return openDialog('manage', itemId, opener); }

    /**
     * Wire one row: let jellyfin-web close the sheet, then act a tick later, if
     * the row still belongs to this item, user, page and ⋮ press (A3). The
     * dialogs may still have to load: a newer ⋮ press, a navigation or another
     * version selected on the detail page meanwhile cancels the action too (the
     * press and page are taken from the row's binding at the click, before
     * anything is deferred).
     * @param {HTMLElement} row
     * @param {'search'|'interactive'|'manage'} kind
     * @param {string} itemId
     * @param {HTMLElement|null} opener
     * @param {number} epoch
     */
    function wire(row, kind, itemId, opener, epoch) {
        row.addEventListener('click', () => {
            const binding = bindings.get(row);
            // A row a reused sheet dropped (another item's), or one of an older press, is never acted on.
            if (!row.isConnected || !binding || !stillBound(binding.gen, binding.route) || !sameVersion(binding.page, itemId)) return;
            const { gen, route, page } = binding;
            setTimeout(() => {
                if (!stillValid(row, itemId, epoch, kind === 'manage', gen, route, page)) return;
                if (kind === 'search') { P.runAutoSearch(itemId); return; }
                openDialog(kind, itemId, opener, () => row.dataset.jeItemId === itemId && stillBound(gen, route) && sameVersion(page, itemId))
                    .catch((err) => console.warn(LOG, 'could not open the dialog:', err));
            }, 0);
        });
    }

    /**
     * Add the rows to the open item menu for the captured item, or drop rows a
     * reused sheet still holds for another item (A3).
     * @returns {Promise<void>}
     */
    async function inject() {
        const scroller = activeScroller();
        if (!scroller) return;
        /** @returns {HTMLElement[]} The arr rows the sheet holds now. */
        const existing = () => /** @type {HTMLElement[]} */ (Array.from(scroller.querySelectorAll(ROW_SELECTOR)));
        // The multi-select / long-press sheet is never an item menu: clear it whatever the context.
        if (scroller.querySelector('[data-id="selectall"]')) { for (const row of existing()) row.remove(); return; }
        const ctx = context;
        // No fresh ⋮ press: leave the sheet alone (our own rows trigger this observer too).
        if (!ctx) return;
        if (Date.now() - ctx.ts > CONTEXT_TTL_MS || !P.isCurrent(ctx.epoch)) { context = null; return; }
        // A fresh press for another item: its rows go first, even if this item gets none.
        for (const row of existing()) if (row.dataset.jeItemId !== ctx.itemId) row.remove();
        // Not (yet) an item menu: keep the context for when the sheet's rows arrive.
        if (!scroller.querySelector(ITEM_ROW_SELECTOR)) return;
        if (existing().length) {
            // The same item's ⋮ again: its rows stay and now belong to this press.
            for (const row of existing()) bindings.set(row, { gen: ctx.gen, route: ctx.route, page: ctx.page });
            context = null;
            return;
        }
        if (!P.searchEnabled() || !P.isAdmin()) { context = null; return; }
        let type = ctx.type;
        if (!type && ctx.item) {
            const item = await ctx.item;
            // Another version selected meanwhile: the type is not that item's, so it gets no rows (like a stale route).
            if (context !== ctx || !scroller.isConnected || !P.isCurrent(ctx.epoch)) return;
            if (!sameVersion(ctx.page, ctx.itemId)) { context = null; return; }
            type = item?.Type || null;
        }
        const service = P.serviceForType(type);
        // One ⋮ press, one item menu: a later sheet never gets rows for this item.
        context = null;
        if (!service || !P.serviceConfigured(service) || existing().length) return;

        const { itemId, opener, epoch, gen, route, page } = ctx;
        /** @type {[string, 'search'|'interactive'|'manage', string, string][]} */
        const plan = [[ROWS.search, 'search', 'search', JE.t('arr_search_action_search', { service: P.serviceLabel(service) })]];
        if (P.supportsInteractive(type)) plan.push([ROWS.interactive, 'interactive', 'travel_explore', JE.t('arr_search_action_interactive')]);
        if (P.manageEnabled()) plan.push([ROWS.manage, 'manage', 'dns', JE.t('arr_search_action_manage', { service: P.serviceLabel(service) })]);
        const anchor = scroller.querySelector(ANCHOR_SELECTOR);
        /** @type {HTMLElement|null} */
        let last = null;
        for (const [dataId, kind, icon, text] of plan) {
            const row = buildRow(scroller, dataId, icon, text);
            row.dataset.jeItemId = itemId;
            bindings.set(row, { gen, route, page });
            wire(row, kind, itemId, opener, epoch);
            if (anchor) anchor.before(row); else scroller.appendChild(row);
            last = row;
        }
        fitSheet(scroller);
        if (last) { try { JE.internals?.features?.fitRemoveItemToMenu?.(last, scroller); } catch { /* native sizing */ } }
    }

    /**
     * @param {MutationRecord[]} mutations
     * @returns {boolean} The batch touched an action sheet.
     */
    function touchesSheet(mutations) {
        for (const m of mutations) {
            if (/** @type {Element} */ (m.target).closest?.(SHEET_SELECTOR)) return true;
            for (const node of m.addedNodes) {
                if (node.nodeType === 1 && (/** @type {Element} */ (node).matches(SHEET_SELECTOR) || /** @type {Element} */ (node).querySelector(SHEET_SELECTOR))) return true;
            }
        }
        return false;
    }

    /** Run inject once in the next frame. */
    function schedule() {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
            scheduled = false;
            inject().catch((err) => console.warn(LOG, 'could not add the rows to the item menu:', err));
        });
    }

    /**
     * A Home or library tab switch cancels a row action still waiting on the
     * dialogs (S7): the card it came from is no longer on screen. jellyfin-web's
     * emby-tabs dispatches a non-bubbling beforetabchange on the tab strip
     * before it switches (also for a TV remote or a programmatic select), while
     * a clicked tab leaves the address as it is, so neither routeNow nor
     * P.routeKey can see it. Bumping the press generation fails stillBound for
     * every pending row action; the open dialogs themselves are not affected.
     */
    function onTabChange() { captureGen++; }

    document.addEventListener('click', capture, true);
    document.addEventListener('contextmenu', capture, true);
    document.addEventListener('command', capture, true);
    // Capture phase: the event does not bubble from the tab strip.
    document.addEventListener('beforetabchange', onTabChange, true);
    JE.core.dom?.onBodyMutation?.('arr-search-item-menu', (mutations) => {
        if (scheduled || !touchesSheet(mutations)) return;
        // Without a fresh press only a multi-select sheet holding our rows needs work.
        if (!context && !document.querySelector(`.actionSheetScroller [data-id="selectall"]`)) return;
        schedule();
    }, { priority: 1 });
    JE.session?.onUserChange?.('arr-search-item-menu', () => { context = null; P.reset?.(); });

    JE.arrSearch = {
        inject,
        ROWS,
        runAutoSearch: (/** @type {string} */ itemId) => P.runAutoSearch(itemId),
        openInteractive,
        openManage,
    };
})(window.JellyfinEnhanced);
