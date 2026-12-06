// @ts-check
// /js/arr/search/arr-search-interactive.js
//
// The administrators' Interactive Search dialog (P.openInteractive): the
// releases one Sonarr / Radarr instance's indexers return for a movie, season
// or episode, with an instance choice, a filter, a sort, "hide rejected", and
// a Grab button per release. Opened from the item menu's "Interactive Search"
// row (arr-search-menu.js loads the arr-search-dialogs group first).
//
// Every release string (title, indexer, group, rejections, languages) and every
// server reason goes in through textContent; a grab sends only the release's
// opaque key, which the server binds to this item and this listing (a 410 means
// the listing expired: the status line offers "Search again", nothing reloads
// by itself, K11). Results show in the dialog's status line while it is open
// (U1) and as a toast when a grab settles after it closed (U11); a result that
// settles after the dialog moved to another listing names its instance and
// offers no "Search again" (that would sweep the new listing). A grab whose
// outcome is unknown (our client timeout, or the server's 504 with
// outcomeUnknown) is a warning, not a failure (A8), and its Grab button stays
// off until a new listing: sending the same release again could grab it twice.
// A release list the server capped (truncated) carries a standing notice, and
// its count and "no matches" speak of the returned releases only.
//
// Uses only the shared helpers on P = JE.internals.arrSearch (arr-search-core.js).
(function (JE) {
    'use strict';

    JE.internals = JE.internals || {};
    const P = (JE.internals.arrSearch = JE.internals.arrSearch || {});
    const LOG = '🪼 Jellyfin Enhanced [arr Search]:';

    /**
     * Interactive Search timings and sizes; tests shrink them.
     * slowMs: when the "can take up to a minute" hint and Cancel appear (U12);
     * filterMs: filter debounce; chunk: rows rendered per "Show more".
     */
    P.interactiveTiming = P.interactiveTiming || { slowMs: 5000, filterMs: 150, chunk: 100 };

    /**
     * @typedef {Object} ArrRelease
     * @property {string} key Opaque grab handle.
     * @property {string|null} [indexer]
     * @property {string|null} [title]
     * @property {string|null} [quality]
     * @property {number} [size]
     * @property {number} [ageHours]
     * @property {number|null} [seeders]
     * @property {number|null} [leechers]
     * @property {string|null} [protocol]
     * @property {string[]} [rejections]
     * @property {string|null} [releaseGroup]
     * @property {number} [customFormatScore]
     * @property {string[]} [languages]
     */

    const CSS = `
.je-as-loading{flex-direction:column;gap:12px}
.je-as-slow{display:flex;flex-direction:column;align-items:center;gap:8px}
.je-as-slow .je-as-hint{margin:0}
.je-as-hidden-note{display:flex;flex-direction:column;align-items:center;gap:10px}
.je-as-grab.je-as-pending .material-icons{opacity:.8}
.je-as-interactive .je-as-errors{margin-top:0}
.je-as-more[hidden]{display:none}
.je-as-truncated{display:flex;align-items:center;gap:8px;font-size:.85em;opacity:.8;margin:6px 0;overflow-wrap:anywhere}
.je-as-truncated[hidden]{display:none}
.je-as-truncated .material-icons{font-size:1.2em}
`;

    /**
     * A list of strings from an arr field (anything else dropped).
     * @param {unknown} value
     * @returns {string[]}
     */
    function strings(value) {
        return Array.isArray(value) ? value.filter((v) => typeof v === 'string' && v.trim() !== '') : [];
    }

    /**
     * A number, or the fallback when it is missing or not finite.
     * @param {unknown} value
     * @param {number} fallback
     * @returns {number}
     */
    function num(value, fallback) {
        if (value === null || value === undefined || value === '') return fallback;
        const n = Number(value);
        return Number.isFinite(n) ? n : fallback;
    }

    /**
     * The releases shown for the toolbar's choices: rejected hidden (when on), the
     * filter as a case-insensitive title substring, then the sort (server order =
     * best match; the others are stable, so ties keep it).
     * @param {ArrRelease[]} releases
     * @param {{filter: string, sort: string, hideRejected: boolean}} view
     * @returns {{visible: ArrRelease[], hiddenRejected: number}}
     */
    function selectReleases(releases, view) {
        const matching = view.filter ? releases.filter((r) => String(r.title || '').toLowerCase().includes(view.filter)) : releases.slice();
        const visible = view.hideRejected ? matching.filter((r) => strings(r.rejections).length === 0) : matching;
        const hiddenRejected = matching.length - visible.length;
        switch (view.sort) {
            case 'size': visible.sort((a, b) => num(b.size, 0) - num(a.size, 0)); break;
            case 'age': visible.sort((a, b) => num(a.ageHours, Infinity) - num(b.ageHours, Infinity)); break;
            case 'seeders': visible.sort((a, b) => num(b.seeders, -1) - num(a.seeders, -1)); break;
            case 'score': visible.sort((a, b) => num(b.customFormatScore, 0) - num(a.customFormatScore, 0)); break;
            default: break;
        }
        return { visible, hiddenRejected };
    }

    /**
     * Show the item's releases and let the administrator grab one.
     * @param {string} itemId
     * @param {HTMLElement|null} [opener] Focus returns here on close.
     * @returns {Promise<any>} The dialog handle (resolves once the item's context is in).
     */
    P.openInteractive = async (itemId, opener = null) => {
        const handle = P.openDialog({ title: JE.t('arr_search_interactive'), icon: 'travel_explore', opener, className: 'je-as-interactive' });
        JE.core?.ui?.injectCss?.('je-arr-search-interactive', CSS);
        /** @type {AbortController|null} The context read in flight. */
        let ctl = null;
        handle.onClose(() => ctl?.abort());

        /**
         * Read the item's context and draw what it allows: a guard, "couldn't
         * check every instance" with Try again (S4), or the release view. Try
         * again runs this again in the same dialog.
         * @returns {Promise<void>}
         */
        const load = async () => {
            if (!handle.isActive()) return;
            ctl?.abort();
            const mine = new AbortController();
            ctl = mine;
            // Try again is about to go: keep focus in the dialog, where the release view picks it up.
            const active = document.activeElement;
            if (active && active !== handle.dialog && handle.dialog.contains(active)) handle.dialog.focus();
            handle.setSubtitle(JE.t('arr_search_loading'));
            handle.body.replaceChildren(P.spinner());
            handle.foot.replaceChildren();

            let ctx;
            try {
                ctx = await P.fetchContext(itemId, mine.signal);
            } catch (err) {
                if (!handle.isActive() || ctl !== mine || P.isAbort(err, mine.signal)) return;
                console.warn(LOG, 'context failed:', P.isTimeout(err) ? 'timeout' : (/** @type {any} */ (err)?.status || ''));
                handle.setSubtitle('');
                handle.body.replaceChildren(P.message('error', P.errorMessage(err)));
                return;
            }
            if (!handle.isActive() || ctl !== mine) return;
            ctl = null;

            handle.setSubtitle(P.subtitle(ctx));
            const guard = guardMessage(ctx);
            if (guard) {
                handle.body.replaceChildren(P.message('info', guard));
                // Not configured: the server's reason (a corrupt list, every instance disabled) says why (S3).
                if (!ctx.targets.length || ctx.serviceConfigured === false) appendErrors(handle.body, ctx.errors);
                return;
            }
            if (!ctx.targets.length) {
                // Contract C3 / S4: an instance that did not answer may track it; never claim "not tracked".
                handle.body.replaceChildren(P.message('error', JE.t('arr_search_tracking_unknown')));
                appendErrors(handle.body, ctx.errors);
                const retry = P.button({ text: JE.t('arr_search_try_again'), icon: 'refresh', onClick: () => { if (handle.isActive()) void load(); } });
                handle.foot.replaceChildren(retry);
                if (document.activeElement === handle.dialog) retry.focus();
                return;
            }
            const instances = Array.from(new Set(ctx.targets.map((/** @type {any} */ t) => String(t?.instanceName || '')).filter((/** @type {string} */ n) => n.trim() !== '')));
            if (!instances.length) {
                handle.body.replaceChildren(P.message('info', JE.t('arr_search_not_tracked')));
                appendErrors(handle.body, ctx.errors);
                return;
            }
            mountReleaseView(handle, itemId, instances, ctx.errors);
        };

        await load();
        return handle;
    };

    /**
     * Why the item has no release list, or null when it can have one. With no
     * target and a resolution the server marks incomplete (contract C3:
     * resolutionComplete === false, an instance did not answer), it is null too:
     * the caller says "couldn't check every instance" instead of "not tracked"
     * (S4). An older server sends no resolutionComplete: "not tracked" as before.
     * @param {any} ctx The normalised context.
     * @returns {string|null}
     */
    function guardMessage(ctx) {
        if (ctx.kind === 'unknown' || !ctx.service) return JE.t('arr_search_not_arr_item');
        if (ctx.hasIdentity === false) return JE.t('arr_search_no_identity');
        if (ctx.supportsInteractive === false || ctx.kind === 'series') return JE.t('arr_search_interactive_unsupported');
        if (ctx.serviceConfigured === false) return JE.t('arr_search_service_not_configured');
        if (!ctx.targets.length) return ctx.resolutionComplete === false ? null : JE.t('arr_search_not_tracked');
        return null;
    }

    /**
     * A dim line per instance error ("{instanceName}: {reason}"), as text.
     * @param {HTMLElement} parent
     * @param {{instanceName?: string, reason?: string}[]} errors
     */
    function appendErrors(parent, errors) {
        const list = (Array.isArray(errors) ? errors : []).filter((e) => e && typeof e === 'object');
        if (!list.length) return;
        const box = P.el('div', 'je-as-errors');
        for (const e of list) box.appendChild(P.el('div', '', `${e.instanceName || ''}: ${e.reason || ''}`));
        parent.appendChild(box);
    }

    /**
     * The toolbar, count and release list for one item; loads the first instance.
     * @param {any} handle The dialog.
     * @param {string} itemId
     * @param {string[]} instances Tracking instances (non-blank names).
     * @param {{instanceName?: string, reason?: string}[]} errors Context errors to show above the toolbar.
     */
    function mountReleaseView(handle, itemId, instances, errors) {
        const timing = P.interactiveTiming;
        const view = { filter: '', sort: 'default', hideRejected: true };
        let instance = instances[0];
        /** @type {ArrRelease[]} */
        let releases = [];
        // Listing state: replaced as a whole on every load, so a late grab result
        // lands on its own (discarded) listing, never on a newer one.
        // grabState 'unknown': the grab got no answer in time and may have gone through (A8).
        let listing = { seq: 0, instance: /** @type {string|null} */ (null), grabState: /** @type {Map<string, 'pending'|'done'|'unknown'>} */ (new Map()), expired: false, truncated: false };
        let loadSeq = 0;
        let shown = timing.chunk;
        /** @type {AbortController|null} */
        let relCtl = null;
        /** @type {Map<HTMLButtonElement, ArrRelease>} The rendered Grab buttons. */
        let rowButtons = new Map();
        /** @type {any} */
        let slowTimer = null;

        const toolbar = P.el('div', 'je-as-toolbar');
        // The capped-list notice (S11): stays over filter and sort changes, goes with the listing.
        const partial = P.el('div', 'je-as-truncated');
        partial.setAttribute('role', 'note');
        partial.hidden = true;
        const count = P.el('div', 'je-as-count');
        count.setAttribute('aria-live', 'polite');
        const list = P.el('div', 'je-as-list');
        list.setAttribute('role', 'list');
        const moreSlot = P.el('div', 'je-as-more');
        moreSlot.hidden = true;

        /** @type {HTMLSelectElement|null} */
        let instanceSelect = null;
        if (instances.length > 1) {
            const built = P.buildSelect({
                label: JE.t('arr_search_instance'),
                options: instances.map((name) => ({ value: name, label: name })),
                value: instance,
                onChange: (value) => {
                    if (!handle.isActive()) return;
                    instance = value;
                    load();
                },
            });
            instanceSelect = built.select;
            toolbar.appendChild(built.field);
        }

        const filterField = P.el('div', 'je-as-field je-as-filter');
        const filter = /** @type {HTMLInputElement} */ (P.el('input', 'je-as-input'));
        filter.type = 'search';
        filter.placeholder = JE.t('arr_search_filter_placeholder');
        filter.setAttribute('aria-label', JE.t('arr_search_filter_label'));
        filter.autocomplete = 'off';
        const applyFilter = P.debounce(() => {
            if (!handle.isActive()) return;
            view.filter = filter.value.trim().toLowerCase();
            renderList(true);
        }, timing.filterMs);
        filter.addEventListener('input', () => { if (handle.isActive()) applyFilter(); });
        filterField.appendChild(filter);
        toolbar.appendChild(filterField);

        const sort = P.buildSelect({
            label: JE.t('arr_search_sort'),
            options: [
                { value: 'default', label: JE.t('arr_search_sort_default') },
                { value: 'size', label: JE.t('arr_search_sort_size') },
                { value: 'age', label: JE.t('arr_search_sort_age') },
                { value: 'seeders', label: JE.t('arr_search_sort_seeders') },
                { value: 'score', label: JE.t('arr_search_sort_score') },
            ],
            value: 'default',
            onChange: (value) => {
                if (!handle.isActive()) return;
                view.sort = value;
                renderList(true);
            },
        });
        toolbar.appendChild(sort.field);

        const hide = P.buildCheck({
            label: JE.t('arr_search_hide_rejected'),
            checked: true,
            onChange: (checked) => {
                if (!handle.isActive()) return;
                view.hideRejected = checked;
                renderList(true);
            },
        });
        toolbar.appendChild(hide.field);

        handle.body.replaceChildren();
        appendErrors(handle.body, errors);
        handle.body.append(toolbar, partial, count, list, moreSlot);
        handle.onClose(() => {
            applyFilter.cancel();
            clearTimeout(slowTimer);
            relCtl?.abort();
        });

        // Focus a control once there is one, but never the text field (a phone keyboard would pop up).
        if (document.activeElement === handle.dialog) (instanceSelect || sort.select).focus();

        /** Stop the slow-search hint timer. */
        const stopSlow = () => { clearTimeout(slowTimer); slowTimer = null; };

        /**
         * A spinner in the list; after slowMs, the "can take up to a minute" hint and
         * Cancel (closes the dialog, U12).
         */
        const showLoading = () => {
            stopSlow();
            const wrap = P.spinner();
            wrap.classList.add('je-as-loading');
            list.replaceChildren(wrap);
            moreSlot.hidden = true;
            moreSlot.replaceChildren();
            slowTimer = setTimeout(() => {
                slowTimer = null;
                if (!handle.isActive() || !wrap.isConnected) return;
                const slow = P.el('div', 'je-as-slow');
                slow.append(P.el('p', 'je-as-hint', JE.t('arr_search_slow_hint')), P.button({ text: JE.t('arr_search_cancel'), onClick: () => { handle.close(); } }));
                wrap.appendChild(slow);
            }, timing.slowMs);
        };

        /**
         * (Re)load the selected instance's releases. The previous request is aborted,
         * and the old list and its grab keys are gone at once, so a Grab can never
         * act on another instance's listing (Canopy's cross-grab defect).
         * @returns {Promise<void>}
         */
        async function load() {
            if (!handle.isActive()) return;
            const seq = ++loadSeq;
            relCtl?.abort();
            const myCtl = new AbortController();
            relCtl = myCtl;
            const inst = instance;
            releases = [];
            listing = { seq, instance: null, grabState: new Map(), expired: false, truncated: false };
            rowButtons = new Map();
            shown = timing.chunk;
            count.textContent = '';
            partial.hidden = true;
            partial.replaceChildren();
            handle.clearStatus();
            showLoading();
            let res;
            try {
                res = await P.fetchReleases(itemId, inst, myCtl.signal);
            } catch (err) {
                if (seq !== loadSeq) return;
                stopSlow();
                if (!handle.isActive() || P.isAbort(err, myCtl.signal)) return;
                console.warn(LOG, 'releases failed:', P.isTimeout(err) ? 'timeout' : (/** @type {any} */ (err)?.status || ''));
                list.replaceChildren(P.message('error', P.errorMessage(err)));
                return;
            }
            if (seq !== loadSeq) return;
            stopSlow();
            if (!handle.isActive()) return;
            if (res.error) {
                list.replaceChildren(P.message('error', String(res.error)));
                return;
            }
            releases = res.releases.filter((r) => r && typeof r === 'object');
            listing.instance = inst;
            listing.truncated = res.truncated === true;
            if (listing.truncated) {
                partial.replaceChildren(P.icon('info'), P.el('span', '', JE.t('arr_search_releases_truncated', { total: releases.length })));
                partial.hidden = false;
            }
            renderList(false);
        }

        /**
         * Paint a Grab button from its listing's state (U3), so a re-render keeps a
         * pending or grabbed release disabled.
         * @param {HTMLButtonElement} button
         * @param {ArrRelease} release
         */
        function paintGrab(button, release) {
            const state = release.key ? listing.grabState.get(release.key) : undefined;
            const icon = button.querySelector('.material-icons');
            button.classList.toggle('je-as-pending', state === 'pending');
            button.classList.toggle('je-as-grabbed', state === 'done');
            button.classList.toggle('je-as-unknown', state === 'unknown');
            // Any state (pending, done, unknown) keeps it off: an unknown grab may have gone through.
            button.disabled = !release.key || !!state || listing.expired;
            if (state === 'pending') button.setAttribute('aria-busy', 'true'); else button.removeAttribute('aria-busy');
            if (icon) icon.textContent = state === 'pending' ? 'hourglass_empty' : state === 'done' ? 'check' : state === 'unknown' ? 'help_outline' : 'download';
            button.title = state === 'done' ? JE.t('arr_search_grabbed') : state === 'unknown' ? JE.t('arr_search_grab_unknown') : listing.expired ? JE.t('arr_search_grab_expired') : JE.t('arr_search_grab');
        }

        /** Repaint every rendered Grab button (after a grab settles or the listing expires). */
        function repaintGrabs() {
            for (const [button, release] of rowButtons) paintGrab(button, release);
        }

        /**
         * The status-line "View in Downloads" action, or null when the Downloads page is off.
         * @returns {{label: string, icon: string, onClick: () => void}|null}
         */
        function downloadsAction() {
            return P.downloadsAvailable() ? { label: JE.t('arr_search_view_downloads'), icon: 'download', onClick: () => { P.openDownloads(handle); } } : null;
        }

        /**
         * A grab result's words, scoped to the listing it came from (S9): once the
         * dialog shows another listing (another instance, or after Search again), the
         * result names its own instance, so it never reads as news about the list on
         * screen.
         * @param {typeof listing} own The listing the grab was sent from.
         * @param {string} text
         * @returns {string}
         */
        function scoped(own, text) {
            return own === listing ? text : JE.t('arr_search_result_on', { instance: own.instance || '', message: text });
        }

        /**
         * Grab one release of the current listing. Sent once; the result goes to the
         * status line (or a toast when the dialog has closed meanwhile). An expiry
         * offers "Search again" only while its own listing is still the one shown;
         * an unknown outcome keeps the button off (state 'unknown') and points to
         * Downloads instead of inviting a second grab.
         * @param {ArrRelease} release
         * @param {typeof listing} own The listing the clicked row was rendered from.
         * @returns {Promise<void>}
         */
        async function grab(release, own) {
            const key = release.key;
            // A row of an older listing (another instance, or before Search again) grabs nothing.
            if (!handle.isActive() || own !== listing || !key || own.expired || own.grabState.has(key)) return;
            own.grabState.set(key, 'pending');
            repaintGrabs();
            const epoch = handle.epoch;
            try {
                await P.grab(itemId, key);
                own.grabState.set(key, 'done');
                if (handle.isActive() && own === listing) repaintGrabs();
                const downloads = P.downloadsAvailable();
                P.report(handle, scoped(own, downloads ? JE.t('arr_search_grab_sent_downloads') : JE.t('arr_search_grab_sent')), 'success', {
                    epoch,
                    action: downloadsAction(),
                });
            } catch (err) {
                const d = P.describeWriteError(err);
                if (d.unknown) own.grabState.set(key, 'unknown'); else own.grabState.delete(key);
                if (d.expired) own.expired = true;
                const current = own === listing;
                if (handle.isActive() && current) repaintGrabs();
                console.warn(LOG, 'grab failed:', d.unknown ? 'outcome unknown' : (/** @type {any} */ (err)?.status || ''));
                /** @type {{label: string, icon?: string, onClick: () => void}|null} */
                let action = null;
                if (d.expired && current) action = { label: JE.t('arr_search_search_again'), icon: 'refresh', onClick: () => { if (handle.isActive() && own === listing) load(); } };
                else if (d.unknown) action = downloadsAction();
                P.report(handle, scoped(own, d.text), d.tone, { epoch, action });
            }
        }

        /**
         * One release row (all text via textContent).
         * @param {ArrRelease} release
         * @returns {HTMLElement}
         */
        function buildRow(release) {
            const rejections = strings(release.rejections);
            const row = P.el('div', `je-as-rel${rejections.length ? ' je-as-rejected' : ''}`);
            row.setAttribute('role', 'listitem');
            const main = P.el('div', 'je-as-rel-main');
            const titleText = typeof release.title === 'string' && release.title ? release.title : '—';
            const title = P.el('div', 'je-as-rel-title', titleText);
            title.title = titleText;
            main.appendChild(title);

            const meta = P.el('div', 'je-as-rel-meta');
            if (release.quality) meta.appendChild(P.el('span', 'je-as-badge', String(release.quality)));
            meta.appendChild(P.el('span', 'je-as-dim', P.formatSize(release.size)));
            meta.appendChild(P.el('span', 'je-as-dim', P.formatAge(release.ageHours)));
            if (release.indexer) meta.appendChild(P.el('span', 'je-as-dim', String(release.indexer)));
            if (release.protocol === 'torrent') {
                meta.appendChild(P.el('span', 'je-as-dim', JE.t('arr_search_seeders', { seeders: num(release.seeders, 0), leechers: num(release.leechers, 0) })));
            } else if (release.protocol) {
                meta.appendChild(P.el('span', 'je-as-dim', String(release.protocol)));
            }
            if (release.releaseGroup) meta.appendChild(P.el('span', 'je-as-dim', String(release.releaseGroup)));
            const cf = P.el('span', 'je-as-cf', JE.t('arr_search_cf', { score: num(release.customFormatScore, 0) }));
            cf.title = JE.t('arr_search_cf_title');
            meta.appendChild(cf);
            const languages = strings(release.languages);
            if (languages.length) meta.appendChild(P.el('span', 'je-as-dim', languages.join(', ')));
            main.appendChild(meta);

            if (rejections.length) {
                const rej = P.el('div', 'je-as-rel-rej');
                rej.append(P.icon('warning'), P.el('span', '', rejections.join(' · ')));
                main.appendChild(rej);
            }

            const button = P.button({ text: '', icon: 'download', ariaLabel: JE.t('arr_search_grab_release', { title: titleText }), className: 'je-as-grab' });
            const own = listing;
            button.addEventListener('click', () => { grab(release, own); });
            paintGrab(button, release);
            rowButtons.set(button, release);
            row.append(main, button);
            return row;
        }

        /**
         * Render the count and the list for the toolbar's choices, at most `shown` rows
         * (U12: chunks with "Show more").
         * @param {boolean} resetChunk A toolbar change starts again from the first chunk.
         */
        function renderList(resetChunk) {
            if (!handle.isActive() || listing.instance === null) return;
            if (resetChunk) shown = timing.chunk;
            const { visible, hiddenRejected } = selectReleases(releases, view);
            // A capped list (S11): the count and "no matches" speak of the returned releases only.
            count.textContent = JE.t(listing.truncated ? 'arr_search_release_count_partial' : 'arr_search_release_count', { shown: visible.length, total: releases.length });
            rowButtons = new Map();
            moreSlot.hidden = true;
            moreSlot.replaceChildren();
            if (!visible.length) {
                if (!releases.length) { list.replaceChildren(P.message('info', JE.t('arr_search_no_releases'))); return; }
                if (hiddenRejected > 0) {
                    const note = P.el('div', 'je-as-center');
                    const box = P.el('div', 'je-as-hidden-note');
                    box.append(P.el('div', 'je-as-msg', JE.t('arr_search_rejected_hidden', { n: hiddenRejected })), P.button({
                        text: JE.t('arr_search_show_rejected'),
                        onClick: () => {
                            if (!handle.isActive()) return;
                            view.hideRejected = false;
                            hide.input.checked = false;
                            renderList(true);
                            hide.input.focus();
                        },
                    }));
                    note.appendChild(box);
                    list.replaceChildren(note);
                    return;
                }
                list.replaceChildren(P.message('info', listing.truncated ? JE.t('arr_search_no_matches_partial', { total: releases.length }) : JE.t('arr_search_no_matches')));
                return;
            }
            const frag = document.createDocumentFragment();
            for (const release of visible.slice(0, shown)) frag.appendChild(buildRow(release));
            list.replaceChildren(frag);
            showMore(visible);
        }

        /**
         * The "Show more" button under the list while rows are left; it appends the
         * next chunk and moves focus to the first new row's Grab button.
         * @param {ArrRelease[]} visible
         */
        function showMore(visible) {
            moreSlot.replaceChildren();
            moreSlot.hidden = visible.length <= shown;
            if (moreSlot.hidden) return;
            moreSlot.appendChild(P.button({
                text: JE.t('arr_search_show_more'),
                onClick: () => {
                    if (!handle.isActive()) return;
                    const start = shown;
                    shown += timing.chunk;
                    const added = visible.slice(start, shown).map(buildRow);
                    const frag = document.createDocumentFragment();
                    for (const row of added) frag.appendChild(row);
                    list.appendChild(frag);
                    showMore(visible);
                    const next = /** @type {HTMLElement|null} */ (added[0]?.querySelector('.je-as-grab:not([disabled])') || null);
                    (next || /** @type {HTMLElement|null} */ (moreSlot.querySelector('button')) || list).focus?.();
                },
            }));
        }

        load();
    }
})(window.JellyfinEnhanced);
