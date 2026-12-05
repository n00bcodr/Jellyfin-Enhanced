// @ts-check
// /js/arr/search/arr-search-manage.js
//
// The administrators' "Manage in Sonarr / Radarr" dialog (P.openManage): which
// instances track the item, a Monitored switch per instance, "Add to" for the
// instances that do not have a movie or series yet, Search now, and the item's
// live rows in the tracking instances' download queues (polled, never a second
// Downloads page: "View in Downloads" opens that one).
//
// Built on the shared core (arr-search-core.js, P = JE.internals.arrSearch):
// the dialog shell, server calls, presenters and the status line. Rules kept
// here: every server or arr string goes in through textContent; after every
// await the dialog (and with it the signed-in user) is re-checked; a write is
// never aborted on close, and a result that lands after close becomes a toast
// for the same user (U11). Context and status load on separate controllers
// (A11); only the dialog's own signals decide "cancelled", so a client timeout
// shows an error instead of spinning (K1).
(function (JE) {
    'use strict';

    JE.internals = JE.internals || {};
    const P = (JE.internals.arrSearch = JE.internals.arrSearch || {});
    const LOG = '🪼 Jellyfin Enhanced [arr Search]:';

    /** Status polls after a dispatch during which an empty queue reads "waiting for the arr" (U5). */
    const WAIT_POLLS = 3;

    /**
     * The label of one of Radarr's minimum-availability values (literal keys, K24).
     * @param {string} value
     * @returns {string}
     */
    function availabilityLabel(value) {
        switch (value) {
            case 'announced': return JE.t('arr_search_availability_announced');
            case 'inCinemas': return JE.t('arr_search_availability_in_cinemas');
            case 'released': return JE.t('arr_search_availability_released');
            default: return String(value);
        }
    }

    /**
     * Sonarr's series types for the add form; "auto" keeps the lookup's own (A9).
     * @returns {{value: string, label: string}[]}
     */
    function seriesTypeOptions() {
        return [
            { value: 'auto', label: JE.t('arr_search_series_type_auto') },
            { value: 'standard', label: JE.t('arr_search_series_type_standard') },
            { value: 'daily', label: JE.t('arr_search_series_type_daily') },
            { value: 'anime', label: JE.t('arr_search_series_type_anime') },
        ];
    }

    /**
     * A transfer percentage the arr actually reported, clamped to 0..100.
     * @param {unknown} value
     * @returns {number|null} null when unknown (no fabricated 0 %).
     */
    function clampProgress(value) {
        if (typeof value !== 'number' || !Number.isFinite(value)) return null;
        return Math.max(0, Math.min(100, value));
    }

    /**
     * "{instance}: {reason}" for an error row (just the reason without an instance).
     * @param {{instanceName?: string|null, reason?: string|null}} err
     * @returns {string}
     */
    function errorLine(err) {
        const name = String(err?.instanceName || '').trim();
        const reason = String(err?.reason || '');
        return name ? `${name}: ${reason}` : reason;
    }

    /**
     * An inline (not centred) message.
     * @param {'info'|'error'} tone
     * @param {string} text Plain text.
     * @param {boolean} [live] Announce it (role=status).
     * @returns {HTMLElement}
     */
    function inlineMessage(tone, text, live = false) {
        const box = P.el('div', `je-as-msg je-as-msg-${tone} je-as-inline`);
        if (live) box.setAttribute('role', 'status');
        box.append(P.icon(tone === 'error' ? 'error' : 'info'), P.el('span', '', text));
        return box;
    }

    /**
     * Error lines under a heading or notice.
     * @param {{instanceName?: string|null, reason?: string|null}[]} errors
     * @returns {HTMLElement}
     */
    function errorList(errors) {
        const list = P.el('div', 'je-as-errors');
        for (const err of errors) list.appendChild(P.el('div', 'je-as-dim', errorLine(err)));
        return list;
    }

    /**
     * A section with a heading.
     * @param {string} title
     * @returns {HTMLElement}
     */
    function section(title) {
        const box = P.el('section', 'je-as-section');
        const heading = P.el('h3', 'je-as-section-title', title);
        heading.id = P.nextId('je-as-sec');
        box.setAttribute('aria-labelledby', heading.id);
        box.appendChild(heading);
        return box;
    }

    /**
     * Open Manage for an item: the dialog appears at once with a spinner and
     * fills in when the context and status reads come back.
     * @param {string} itemId Jellyfin item id.
     * @param {HTMLElement|null} [opener] Focus returns here on close.
     * @returns {any} The dialog handle (P.openDialog's).
     */
    P.openManage = (itemId, opener = null) => {
        const handle = P.openDialog({ title: JE.t('arr_search_manage'), icon: 'dns', opener, className: 'je-as-manage' });
        JE.core?.ui?.injectCss?.('je-arr-search-manage', CSS);
        handle.setSubtitle(JE.t('arr_search_loading'));

        /** @type {any} The last context (ArrContext) read. */
        let ctx = null;
        /** @type {any[]} */
        let queue = [];
        /** @type {{instanceName: string, reason: string}[]} */
        let queueErrors = [];
        let queueComplete = true;
        let transportError = false;
        /** @type {HTMLElement|null} */
        let progressHost = null;
        /** @type {'main'|'add'} */
        let view = 'main';
        // Generation of the body: each load() and add form takes a new one; stale awaits drop out.
        let seq = 0;
        /** @type {AbortController|null} */
        let ctxCtl = null;
        /** @type {AbortController|null} */
        let statusCtl = null;
        /** @type {AbortController|null} */
        let formCtl = null;
        /** @type {AbortController|null} */
        let pollCtl = null;
        /** @type {any} */
        let pollTimer = null;
        let pollsRemaining = P.timing.maxPolls;
        let pollingEnabled = false;
        let disposed = false;
        let waitPolls = 0;
        let searching = false;

        /** Abort the context, status and add-options reads in flight. */
        const abortReads = () => {
            for (const ctl of [ctxCtl, statusCtl, formCtl]) ctl?.abort();
            ctxCtl = statusCtl = formCtl = null;
        };

        /** Clear the next-poll timer. */
        const clearPollTimer = () => {
            if (pollTimer != null) clearTimeout(pollTimer);
            pollTimer = null;
        };

        /** Stop polling and abort a poll in flight. */
        const stopPolling = () => {
            pollingEnabled = false;
            clearPollTimer();
            pollCtl?.abort();
            pollCtl = null;
        };

        /** @returns {boolean} Status polling makes sense: open, main view, an item some instance tracks. */
        const canPoll = () => !disposed && handle.isActive() && view === 'main' && !!ctx && !!ctx.service
            && !!ctx.serviceConfigured && !!ctx.hasIdentity && ctx.targets.length > 0;

        /**
         * The status errors worth showing: the tracking instances' and aggregate rows
         * (named after the service or unnamed), never an instance that does not track the item (K18).
         * @param {{instanceName: string, reason: string}[]} errors
         * @returns {{instanceName: string, reason: string}[]}
         */
        const relevantErrors = (errors) => {
            const names = new Set((ctx?.targets || []).map((/** @type {any} */ t) => t.instanceName));
            return errors.filter((err) => {
                if (!err || typeof err !== 'object') return false;
                const name = String(err.instanceName || '').trim();
                return !name || /^(sonarr|radarr)$/i.test(name) || names.has(err.instanceName);
            });
        };

        /**
         * Take a status answer as the current one.
         * @param {{items: any[], errors: any[], isComplete: boolean}} status
         */
        const applyStatus = (status) => {
            queue = Array.isArray(status.items) ? status.items.filter((row) => row && typeof row === 'object') : [];
            queueErrors = Array.isArray(status.errors) ? status.errors.slice() : [];
            queueComplete = status.isComplete === true;
        };

        /**
         * One queue group (an episode, a movie, or a folded season pack).
         * @param {{type: string, item: any, episodes: any[], count: number}} group
         * @returns {HTMLElement}
         */
        const queueRow = (group) => {
            const row = group.item;
            const state = P.queueStatus(row.status);
            const box = P.el('div', 'je-as-q');
            const head = P.el('div', 'je-as-q-head');
            head.appendChild(P.el('span', 'je-as-q-title', P.queueTitle(group, ctx?.name)));
            const chip = P.el('span', 'je-as-chip', state.label);
            chip.style.background = state.color;
            head.appendChild(chip);
            box.appendChild(head);

            const progress = clampProgress(row.progress);
            if (progress !== null) {
                const rounded = Math.round(progress * 10) / 10;
                const bar = P.el('div', 'je-as-bar');
                bar.setAttribute('role', 'progressbar');
                bar.setAttribute('aria-valuemin', '0');
                bar.setAttribute('aria-valuemax', '100');
                bar.setAttribute('aria-valuenow', String(rounded));
                bar.setAttribute('aria-label', JE.t('arr_search_progress', { progress: rounded }));
                const fill = P.el('div', 'je-as-bar-fill');
                fill.style.width = `${progress}%`;
                bar.appendChild(fill);
                box.appendChild(bar);
            }

            const meta = P.el('div', 'je-as-q-meta');
            if (progress !== null) meta.appendChild(P.el('span', '', `${progress.toFixed(0)}%`));
            const time = P.formatTimeRemaining(row.timeRemaining);
            if (time) meta.appendChild(P.el('span', '', JE.t('arr_search_time_remaining', { time })));
            if (row.instanceName) meta.appendChild(P.el('span', '', `${P.serviceLabel(row.service || ctx?.service)} · ${row.instanceName}`));
            if (meta.childNodes.length) box.appendChild(meta);
            return box;
        };

        /** Redraw the status block in place (polls never touch the controls, so focus stays). */
        const renderProgress = () => {
            const host = progressHost;
            if (!host || !handle.isActive() || !ctx) return;
            /** @type {HTMLElement[]} */
            const parts = [];
            if (transportError) parts.push(inlineMessage('error', JE.t('arr_search_status_refresh_failed'), true));
            const errors = relevantErrors(queueErrors);
            // Errors only from instances that do not track the item leave the answer complete (K18).
            const complete = queueComplete || (queueErrors.length > 0 && errors.length === 0);
            // A failed read is already said above; "degraded" without a named instance would repeat it.
            if (errors.length || (!complete && !transportError)) {
                const notice = P.el('div', 'je-as-notice');
                notice.setAttribute('role', 'status');
                notice.appendChild(inlineMessage('error', JE.t('arr_search_status_degraded')));
                if (errors.length) notice.appendChild(errorList(errors));
                parts.push(notice);
            }
            if (queue.length) {
                const box = section(JE.t('requests_downloads'));
                for (const group of P.groupQueue(queue)) box.appendChild(queueRow(group));
                parts.push(box);
            } else if (ctx.targets.length && waitPolls > 0) {
                parts.push(P.el('p', 'je-as-hint je-as-waiting', JE.t('arr_search_waiting_for_arr')));
            } else if (ctx.targets.length && complete) {
                parts.push(P.el('p', 'je-as-hint je-as-dim', JE.t('arr_search_queue_empty')));
            }
            host.replaceChildren(...parts);
        };

        /** The footer of the main view: Search now, View in Downloads. */
        const renderFooter = () => {
            if (!handle.isActive() || !ctx || view !== 'main') return;
            /** @type {HTMLButtonElement[]} */
            const buttons = [];
            if (ctx.targets.length) {
                const search = P.button({ text: JE.t('arr_search_search_now'), icon: 'search', primary: true, onClick: () => { void searchNow(search); } });
                search.disabled = searching;
                buttons.push(search);
            }
            if (P.downloadsAvailable() && queue.length) {
                buttons.push(P.button({ text: JE.t('arr_search_view_downloads'), icon: 'download', onClick: () => { if (handle.isActive()) void P.openDownloads(handle); } }));
            }
            handle.foot.replaceChildren(...buttons);
        };

        /** Focus the first control once content is in, unless the user is already in one. */
        const focusFirst = () => {
            if (!handle.isActive()) return;
            const active = document.activeElement;
            if (active && active !== handle.dialog && handle.dialog.contains(active)) return;
            const first = /** @type {HTMLElement|null} */ (handle.body.querySelector('input:not([disabled]), select:not([disabled]), button:not([disabled])')
                || handle.foot.querySelector('button:not([disabled])'));
            first?.focus();
        };

        /**
         * One tracking instance: its name, what it has on disk, and its Monitored switch.
         * @param {any} target ArrTarget.
         * @returns {HTMLElement}
         */
        const targetRow = (target) => {
            const row = P.el('div', 'je-as-target');
            const name = P.el('div', 'je-as-target-name');
            name.appendChild(P.el('span', '', target.instanceName));
            const files = P.targetFileLabel(ctx.kind, target);
            if (files) {
                const episodes = Number(target.episodeCount);
                const full = ctx.kind === 'movie' || ctx.kind === 'episode' || (episodes > 0 && Number(target.episodeFileCount) >= episodes);
                name.appendChild(P.el('span', full ? 'je-as-badge je-as-badge-ok' : 'je-as-badge', files));
            }
            const { field, input } = P.buildCheck({
                label: P.monitorScopeLabel(ctx.kind),
                checked: target.monitored === true,
                isSwitch: true,
                ariaLabel: JE.t('arr_search_monitored_in', { instance: target.instanceName }),
                onChange: (checked, box) => { void toggleMonitor(target, checked, box); },
            });
            // The server refuses monitor writes once Manage is switched off.
            if (ctx.canManage === false) input.disabled = true;
            row.append(name, field);
            return row;
        };

        /**
         * One instance the movie or series can be added to.
         * @param {string} instanceName
         * @returns {HTMLElement}
         */
        const addRow = (instanceName) => {
            const row = P.el('div', 'je-as-target');
            row.appendChild(P.el('div', 'je-as-target-name', instanceName));
            row.appendChild(P.button({
                text: JE.t('arr_search_add'),
                icon: 'add',
                ariaLabel: JE.t('arr_search_add_to_named', { name: instanceName }),
                onClick: () => { void openAddForm(instanceName); },
            }));
            return row;
        };

        /** Draw the main view from the context and the last status. */
        const render = () => {
            if (!handle.isActive() || !ctx) return;
            handle.setSubtitle(P.subtitle(ctx));
            handle.foot.replaceChildren();
            progressHost = null;
            const guard = (ctx.kind === 'unknown' || !ctx.service) ? JE.t('arr_search_not_arr_item')
                : !ctx.hasIdentity ? JE.t('arr_search_no_identity')
                    : !ctx.serviceConfigured ? JE.t('arr_search_service_not_configured')
                        : '';
            if (guard) {
                handle.body.replaceChildren(P.message('info', guard));
                return;
            }

            const parts = [];
            progressHost = P.el('div', 'je-as-progress');
            parts.push(progressHost);

            if (ctx.targets.length) {
                const tracked = section(JE.t('arr_search_tracked_in'));
                for (const target of ctx.targets) tracked.appendChild(targetRow(target));
                parts.push(tracked);
            } else {
                parts.push(inlineMessage('info', JE.t('arr_search_not_tracked')));
                const hint = P.addSeriesHint(ctx.kind);
                if (hint) parts.push(P.el('p', 'je-as-hint', hint));
            }

            if (ctx.errors.length) parts.push(errorList(ctx.errors));

            if (ctx.canManage && ctx.addableInstances.length) {
                const add = section(JE.t('arr_search_add_to'));
                for (const name of ctx.addableInstances) add.appendChild(addRow(String(name)));
                parts.push(add);
            }

            handle.body.replaceChildren(...parts);
            renderProgress();
            renderFooter();
            focusFirst();
        };

        /**
         * Poll the item's queue rows once, then schedule the next poll.
         * @returns {Promise<void>}
         */
        const pollStatus = async () => {
            if (!pollingEnabled || !canPoll() || pollsRemaining <= 0 || document.visibilityState !== 'visible') return;
            pollsRemaining -= 1;
            const ctl = new AbortController();
            pollCtl?.abort();
            pollCtl = ctl;
            const hadRows = queue.length > 0;
            try {
                const status = await P.fetchStatus(itemId, ctl.signal);
                if (!pollingEnabled || !handle.isActive() || ctl.signal.aborted) return;
                applyStatus(status);
                transportError = false;
                if (queue.length) waitPolls = 0;
                else if (waitPolls > 0) waitPolls -= 1;
                renderProgress();
                if (hadRows !== (queue.length > 0)) renderFooter();
            } catch (err) {
                if (!pollingEnabled || !handle.isActive() || P.isAbort(err, ctl.signal)) return;
                // A failed refresh is not an empty queue: keep the last rows and say so.
                console.warn(LOG, 'status refresh failed:', P.isTimeout(err) ? 'timeout' : (/** @type {any} */ (err)?.status || ''));
                transportError = true;
                if (waitPolls > 0) waitPolls -= 1;
                renderProgress();
            } finally {
                // Only the latest poll schedules the next (an aborted one was replaced or stopped).
                if (pollCtl === ctl) {
                    pollCtl = null;
                    schedulePoll(P.timing.pollMs);
                }
            }
        };

        /**
         * Poll after ms, if polling is on, budget is left and the tab is visible.
         * @param {number} ms
         */
        const schedulePoll = (ms) => {
            if (!pollingEnabled || !canPoll() || pollsRemaining <= 0 || document.visibilityState !== 'visible') return;
            clearPollTimer();
            pollTimer = setTimeout(() => {
                pollTimer = null;
                void pollStatus();
            }, ms);
        };

        /** Start polling (the initial read does not count against the budget). */
        const startPolling = () => {
            if (!canPoll()) return;
            pollingEnabled = true;
            schedulePoll(P.timing.pollMs);
        };

        /** A hidden tab stops polling (and aborts a poll in flight); visible again polls at once. */
        const onVisibility = () => {
            if (!pollingEnabled || !handle.isActive()) return;
            if (document.visibilityState !== 'visible') {
                clearPollTimer();
                pollCtl?.abort();
                pollCtl = null;
                return;
            }
            if (!pollCtl) schedulePoll(0);
        };

        /**
         * Something was sent to the arr: say we are waiting for it (U5), with a fresh poll budget, and poll now.
         */
        const expectArrWork = () => {
            waitPolls = WAIT_POLLS;
            pollsRemaining = P.timing.maxPolls;
            renderProgress();
            if (canPoll()) {
                pollingEnabled = true;
                if (pollCtl) { pollCtl.abort(); pollCtl = null; }
                schedulePoll(0);
            }
        };

        /**
         * Read the context and the status (separate controllers, A11) and draw the main view.
         * @returns {Promise<void>}
         */
        const load = async () => {
            if (!handle.isActive()) return;
            const mine = ++seq;
            view = 'main';
            stopPolling();
            pollsRemaining = P.timing.maxPolls;
            abortReads();
            const cCtl = new AbortController();
            const sCtl = new AbortController();
            ctxCtl = cCtl;
            statusCtl = sCtl;
            const lastKnown = { items: queue.slice(), errors: queueErrors.slice(), isComplete: false };
            progressHost = null;
            handle.body.replaceChildren(P.spinner());
            // A stale Search now / Downloads button must not outlive the view it belonged to.
            handle.foot.replaceChildren();

            const statusRead = P.fetchStatus(itemId, sCtl.signal).then(
                (status) => ({ status, failed: false }),
                (err) => {
                    if (!P.isAbort(err, sCtl.signal)) console.warn(LOG, 'status read failed:', P.isTimeout(err) ? 'timeout' : (/** @type {any} */ (err)?.status || ''));
                    return { status: lastKnown, failed: true };
                },
            );

            let next;
            try {
                next = await P.fetchContext(itemId, cCtl.signal);
            } catch (err) {
                // Decide "cancelled" from this load's own signal before aborting the sibling (A11, K1).
                const cancelled = mine !== seq || !handle.isActive() || P.isAbort(err, cCtl.signal);
                sCtl.abort();
                if (ctxCtl === cCtl) ctxCtl = null;
                if (statusCtl === sCtl) statusCtl = null;
                if (cancelled) return;
                console.warn(LOG, 'Manage context failed:', P.isTimeout(err) ? 'timeout' : (/** @type {any} */ (err)?.status || ''));
                handle.setSubtitle('');
                handle.body.replaceChildren(P.message('error', P.errorMessage(err)));
                return;
            }
            const read = await statusRead;
            if (ctxCtl === cCtl) ctxCtl = null;
            if (statusCtl === sCtl) statusCtl = null;
            if (mine !== seq || !handle.isActive()) return;
            ctx = next;
            applyStatus(read.status);
            transportError = read.failed;
            render();
            startPolling();
        };

        /**
         * Turn monitoring on or off on one instance (A2: a named instance and an explicit boolean).
         * @param {any} target
         * @param {boolean} wanted
         * @param {HTMLInputElement} input
         * @returns {Promise<void>}
         */
        const toggleMonitor = async (target, wanted, input) => {
            if (!handle.isActive() || typeof wanted !== 'boolean') return;
            input.disabled = true;
            try {
                const result = await P.setMonitored(itemId, wanted, target.instanceName);
                if (result.errors.length && !result.dispatched.length) throw new Error(errorLine(result.errors[0]) || JE.t('unknown_error'));
                target.monitored = wanted;
                P.report(handle, wanted ? JE.t('arr_search_monitor_on') : JE.t('arr_search_monitor_off'), 'success');
            } catch (err) {
                // An unknown outcome (A8) also shows the last confirmed state; the message says to check.
                const d = P.describeWriteError(err);
                if (handle.isActive() && input.isConnected) input.checked = !wanted;
                P.report(handle, d.text, d.tone);
            } finally {
                if (handle.isActive() && input.isConnected) input.disabled = false;
            }
        };

        /**
         * Search every tracking instance; anything sent starts the wait for its queue row.
         * @param {HTMLButtonElement} button
         * @returns {Promise<void>}
         */
        const searchNow = async (button) => {
            if (!handle.isActive() || searching) return;
            searching = true;
            button.disabled = true;
            try {
                const result = await P.runAutoSearch(itemId, handle);
                if (!handle.isActive()) return;
                if (result && result.dispatched.length) expectArrWork();
            } finally {
                searching = false;
                if (handle.isActive()) {
                    const current = /** @type {HTMLButtonElement|null} */ (handle.foot.querySelector('.je-as-btn-primary'));
                    if (button.isConnected) button.disabled = false;
                    if (current && view === 'main') current.disabled = false;
                }
            }
        };

        /**
         * The add-options failure: the reason plus a way back.
         * @param {string} text
         */
        const showAddError = (text) => {
            handle.body.replaceChildren(P.message('error', text));
            handle.foot.replaceChildren(P.button({ text: JE.t('arr_search_back'), icon: 'arrow_back', onClick: () => { if (handle.isActive()) void load(); } }));
            focusFirst();
        };

        /**
         * The add form for one instance, from its options.
         * @param {string} instanceName
         * @param {any} opts ArrAddOptions.
         * @param {number} mine The body generation the form belongs to.
         */
        const renderAddForm = (instanceName, opts, mine) => {
            const service = opts.service || ctx?.service;
            const form = P.el('div', 'je-as-form');
            form.appendChild(P.el('h3', 'je-as-form-title', JE.t('arr_search_add_to_named', { name: instanceName })));

            const profiles = opts.qualityProfiles.filter((/** @type {any} */ p) => p && p.id != null);
            const quality = P.buildSelect({
                label: JE.t('arr_search_quality_profile'),
                options: profiles.map((/** @type {any} */ p) => ({ value: String(p.id), label: String(p.name || p.id) })),
                value: profiles.length ? String(profiles[0].id) : null,
            });
            form.appendChild(quality.field);

            const folders = opts.rootFolders.filter((/** @type {any} */ f) => f && f.path);
            const root = P.buildSelect({
                label: JE.t('arr_search_root_folder'),
                options: folders.map((/** @type {any} */ f) => ({
                    value: String(f.path),
                    label: Number(f.freeSpace) > 0 ? JE.t('arr_search_root_folder_free', { path: String(f.path), free: P.formatSize(f.freeSpace) }) : String(f.path),
                })),
                value: folders.length ? String(folders[0].path) : null,
            });
            form.appendChild(root.field);

            /** @type {{field: HTMLElement, select: HTMLSelectElement}|null} */
            let availability = null;
            const availOptions = Array.isArray(opts.minimumAvailabilityOptions) ? opts.minimumAvailabilityOptions.map(String) : [];
            if (service === 'radarr' && availOptions.length) {
                availability = P.buildSelect({
                    label: JE.t('arr_search_min_availability'),
                    options: availOptions.map((v) => ({ value: v, label: availabilityLabel(v) })),
                    value: availOptions.includes('released') ? 'released' : availOptions[0],
                });
                form.appendChild(availability.field);
            }

            /** @type {{field: HTMLElement, select: HTMLSelectElement}|null} */
            let seriesType = null;
            if (service === 'sonarr') {
                seriesType = P.buildSelect({ label: JE.t('arr_search_series_type'), options: seriesTypeOptions(), value: 'auto' });
                form.appendChild(seriesType.field);
            }

            const monitored = P.buildCheck({ label: JE.t('arr_search_monitored'), checked: true });
            const searchOnAdd = P.buildCheck({ label: JE.t('arr_search_search_on_add'), checked: true });
            form.append(monitored.field, searchOnAdd.field);

            const cancel = P.button({ text: JE.t('arr_search_cancel'), icon: 'arrow_back', onClick: () => { if (handle.isActive()) void load(); } });
            const submit = P.button({ text: JE.t('arr_search_add'), icon: 'add', primary: true, onClick: () => { void doAdd(); } });

            /**
             * Send the add. A success reloads the view; a timeout (unknown outcome) reloads too, so the
             * view shows what the arr has; a refusal leaves the form to fix.
             * @returns {Promise<void>}
             */
            const doAdd = async () => {
                if (!handle.isActive() || submit.disabled) return;
                const qualityProfileId = Number(quality.select.value);
                const rootFolderPath = root.select.value;
                if (!qualityProfileId || !rootFolderPath) {
                    P.report(handle, JE.t('arr_search_add_missing_fields'), 'error');
                    return;
                }
                const wantsSearch = searchOnAdd.input.checked;
                submit.disabled = true;
                try {
                    await P.addItem({
                        itemId,
                        instanceName,
                        qualityProfileId,
                        rootFolderPath,
                        monitored: monitored.input.checked,
                        searchOnAdd: wantsSearch,
                        minimumAvailability: availability ? availability.select.value : null,
                        seriesType: seriesType ? seriesType.select.value : null,
                    });
                    P.report(handle, JE.t('arr_search_add_success', { name: instanceName }), 'success');
                    if (!handle.isActive()) return;
                    if (wantsSearch) waitPolls = WAIT_POLLS;
                    if (mine === seq || view === 'main') void load();
                } catch (err) {
                    const d = P.describeWriteError(err);
                    P.report(handle, d.text, d.tone);
                    if (!handle.isActive() || mine !== seq) return;
                    if (d.unknown) void load();
                    else submit.disabled = false;
                }
            };

            handle.body.replaceChildren(form);
            handle.foot.replaceChildren(cancel, submit);
            focusFirst();
        };

        /**
         * Replace the view with the add form for one instance (polling stops meanwhile).
         * @param {string} instanceName
         * @returns {Promise<void>}
         */
        const openAddForm = async (instanceName) => {
            if (!handle.isActive()) return;
            const mine = ++seq;
            view = 'add';
            stopPolling();
            abortReads();
            progressHost = null;
            const ctl = new AbortController();
            formCtl = ctl;
            handle.body.replaceChildren(P.spinner());
            handle.foot.replaceChildren();
            let opts;
            try {
                opts = await P.fetchAddOptions(itemId, instanceName, ctl.signal);
            } catch (err) {
                if (formCtl === ctl) formCtl = null;
                if (mine !== seq || !handle.isActive() || P.isAbort(err, ctl.signal)) return;
                showAddError(P.errorMessage(err));
                return;
            }
            if (formCtl === ctl) formCtl = null;
            if (mine !== seq || !handle.isActive()) return;
            if (opts.error) { showAddError(String(opts.error)); return; }
            renderAddForm(instanceName, opts, mine);
        };

        handle.onClose(() => {
            disposed = true;
            stopPolling();
            abortReads();
            progressHost = null;
            document.removeEventListener('visibilitychange', onVisibility);
        });
        document.addEventListener('visibilitychange', onVisibility);

        handle.body.replaceChildren(P.spinner());
        load().catch((err) => { console.warn(LOG, 'Manage failed to load', err); });
        return handle;
    };

    const CSS = `
.je-as-manage .je-as-progress:empty{display:none}
.je-as-manage .je-as-progress{margin-bottom:12px}
.je-as-manage .je-as-inline{padding:6px 0;justify-content:flex-start;text-align:left}
.je-as-manage .je-as-notice .je-as-errors{margin:0 0 8px 28px}
.je-as-manage .je-as-q-title{font-weight:500}
.je-as-manage .je-as-waiting{font-style:italic}
.je-as-manage .je-as-form .je-as-check{align-self:flex-start}
`;
})(window.JellyfinEnhanced);
