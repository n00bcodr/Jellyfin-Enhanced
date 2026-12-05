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
        // The status read of the current load has not settled yet (S7: the context shows meanwhile).
        let statusPending = false;
        /** @type {Set<string>} Instances whose rows are last-known ones: their status read failed (contract item 2). */
        let keptInstances = new Set();
        /** @type {Map<string, HTMLInputElement>} The Monitored switch of each instance in the current view. */
        const switches = new Map();
        /** @type {Set<string>} Instances with a monitor write out. */
        const monitorPending = new Set();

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

        /**
         * Contract C3: no instance tracks the item as far as JE could tell, but not every
         * instance could be checked (one did not answer or is misconfigured), so "not
         * tracked" is unknown. An older server sends no resolutionComplete: today's view.
         * @returns {boolean}
         */
        const unresolved = () => !!ctx && ctx.targets.length === 0 && ctx.resolutionComplete === false;

        /**
         * S5: some instance tracks the item, but another did not answer when the
         * context was read (resolutionComplete false), so its switch, its add row
         * and its error may be out of date. Try again is offered, and each status
         * poll reads the context again too.
         * @returns {boolean}
         */
        const partial = () => !!ctx && ctx.targets.length > 0 && ctx.resolutionComplete === false;

        /**
         * The sorted, distinct instance names in a context list (targets or errors), as one key.
         * @param {any[]} list
         * @returns {string}
         */
        const instanceNames = (list) => JSON.stringify(Array.from(new Set((Array.isArray(list) ? list : [])
            .map((/** @type {any} */ x) => (x && typeof x === 'object' ? String(x.instanceName ?? '') : '')))).sort());

        /**
         * Whether a context read again while partial() says something the one on
         * screen does not (S5): every instance answered, or the instances that
         * track the item or that report an error are not the same ones.
         * @param {any} next The context read again.
         * @returns {boolean}
         */
        const contextChanged = (next) => !!ctx && (next.resolutionComplete !== false
            || instanceNames(next.targets) !== instanceNames(ctx.targets)
            || instanceNames(next.errors) !== instanceNames(ctx.errors));

        /**
         * Contract C4/C6: whether a status answer shows that the instances tracking the
         * item are no longer the ones the context on screen names. C4: a row or an error
         * names a context target with a different destination revision (its settings were
         * saved to point the name elsewhere since the context was read). C6: the status's
         * own tracking set (`targets`, a newer server) names a context target with a
         * different revision, or, when the answer is complete, is a different set of
         * names (an instance removed, repointed away, or newly tracking), which also
         * shows with an empty queue. A revision missing on either side tells nothing;
         * without `targets` only the C4 rule applies.
         * @param {{items: any[], errors: any[], isComplete?: boolean, targets?: any}} status
         * @returns {boolean}
         */
        const destinationMoved = (status) => {
            /** @type {Map<string, string>} */
            const known = new Map();
            for (const target of ctx?.targets || []) {
                const revision = P.revisionOf(target);
                if (revision !== null) known.set(String(target.instanceName), revision);
            }
            const tracking = Array.isArray(status.targets) ? status.targets : null;
            const named = [...(status.items || []), ...(status.errors || []), ...(tracking || [])];
            const revisionChanged = known.size > 0 && named.some((x) => {
                const revision = P.revisionOf(x);
                const before = known.get(String(x?.instanceName));
                return revision !== null && before !== undefined && before !== revision;
            });
            if (revisionChanged) return true;
            return !!tracking && status.isComplete === true && instanceNames(tracking) !== instanceNames(ctx?.targets);
        };

        /**
         * The instance whose Monitored switch has focus, if any.
         * @returns {string|null}
         */
        const focusedSwitchName = () => {
            for (const [name, input] of switches) if (input === document.activeElement) return name;
            return null;
        };

        /**
         * Polling makes sense: open, main view, an item some instance tracks (status
         * polls), or one whose instances could not all be checked (context polls, C3).
         * @returns {boolean}
         */
        const canPoll = () => !disposed && handle.isActive() && view === 'main' && !!ctx && !!ctx.service
            && !!ctx.serviceConfigured && !!ctx.hasIdentity && (ctx.targets.length > 0 || unresolved());

        /**
         * The status errors to list under the "couldn't be read" notice: every one the
         * server sent (each means the answer is incomplete, including an instance the
         * loaded context does not name, such as one renamed while the dialog is open: N1),
         * except a line the context's own error list already shows word for word.
         * @param {{instanceName: string, reason: string}[]} errors
         * @returns {{instanceName: string, reason: string}[]}
         */
        const statusErrorsToList = (errors) => {
            const shown = new Set((ctx?.errors || []).filter((/** @type {any} */ e) => !!e && typeof e === 'object')
                .map((/** @type {any} */ e) => errorLine(e)));
            return errors.filter((err) => !!err && typeof err === 'object' && !shown.has(errorLine(err)));
        };

        /**
         * Take a status answer as the current one. An incomplete answer keeps the
         * last rows of the instances it could not read (P.mergeStatus, contract item 2).
         * @param {{items: any[], errors: any[], isComplete: boolean}} status
         */
        const applyStatus = (status) => {
            const merged = P.mergeStatus(queue, status);
            queue = merged.items;
            queueErrors = merged.errors;
            queueComplete = merged.isComplete;
            keptInstances = new Set(merged.kept);
        };

        /**
         * One queue group (an episode, a movie, or a folded season pack).
         * @param {{type: string, item: any, episodes: any[], count: number}} group
         * @param {boolean} [showRelease] Another row has the same title on the same instance:
         *   add the release title as a second line so the two can be told apart (N5).
         * @returns {HTMLElement}
         */
        const queueRow = (group, showRelease = false) => {
            const row = group.item;
            const state = P.queueStatus(row.status);
            const box = P.el('div', 'je-as-q');
            const head = P.el('div', 'je-as-q-head');
            head.appendChild(P.el('span', 'je-as-q-title', P.queueTitle(group, ctx?.name)));
            const chip = P.el('span', 'je-as-chip', state.label);
            chip.style.background = state.color;
            head.appendChild(chip);
            box.appendChild(head);
            const release = typeof row.releaseTitle === 'string' ? row.releaseTitle.trim() : '';
            if (showRelease && release) box.appendChild(P.el('div', 'je-as-q-release', release));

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
            const stale = keptInstances.has(row.instanceName);
            if (stale) {
                box.classList.add('je-as-q-stale');
                meta.appendChild(P.el('span', '', JE.t('arr_search_status_last_known')));
            }
            const quality = typeof row.quality === 'string' ? row.quality.trim() : '';
            if (quality) meta.appendChild(P.el('span', 'je-as-badge', quality));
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
            // Still reading the queue (S7): say so, and claim nothing about it yet.
            const pending = statusPending && ctx.targets.length > 0;
            if (pending) {
                const loading = P.el('p', 'je-as-hint je-as-dim je-as-q-loading', JE.t('arr_search_queue_loading'));
                loading.setAttribute('role', 'status');
                parts.push(loading);
            }
            if (transportError && !pending) parts.push(inlineMessage('error', JE.t('arr_search_status_refresh_failed'), true));
            const errors = pending ? [] : statusErrorsToList(queueErrors);
            // Only the server's isComplete makes the queue complete: any error it sent leaves it incomplete (N1).
            const complete = !pending && queueComplete;
            // A failed read is already said above; "degraded" without a named instance would repeat it.
            // With no target because an instance couldn't be checked, the view already says so and lists
            // its errors: a second "couldn't be read" notice would only repeat it.
            if (!unresolved() && (errors.length || (!complete && !transportError && !pending))) {
                const notice = P.el('div', 'je-as-notice');
                notice.setAttribute('role', 'status');
                notice.appendChild(inlineMessage('error', JE.t('arr_search_status_degraded')));
                if (errors.length) notice.appendChild(errorList(errors));
                parts.push(notice);
            }
            if (queue.length) {
                const box = section(JE.t('requests_downloads'));
                const groups = P.groupQueue(queue);
                const twins = P.collidingGroups(groups, ctx?.name);
                for (const group of groups) box.appendChild(queueRow(group, twins.has(group)));
                parts.push(box);
            } else if (pending) {
                // The loading line above is all there is to say.
            } else if (ctx.targets.length && waitPolls > 0) {
                parts.push(P.el('p', 'je-as-hint je-as-waiting', JE.t('arr_search_waiting_for_arr')));
            } else if (ctx.targets.length && complete) {
                parts.push(P.el('p', 'je-as-hint je-as-dim', JE.t('arr_search_queue_empty')));
            }
            host.replaceChildren(...parts);
        };

        /** The footer of the main view: Search now (with Try again while partial()), View in Downloads. */
        const renderFooter = () => {
            if (!handle.isActive() || !ctx || view !== 'main') return;
            /** @type {HTMLButtonElement[]} */
            const buttons = [];
            if (ctx.targets.length) {
                const search = P.button({ text: JE.t('arr_search_search_now'), icon: 'search', primary: true, onClick: () => { void searchNow(search); } });
                search.disabled = searching;
                buttons.push(search);
                // S5: an instance did not answer; reading the context again may show its switch.
                if (partial()) buttons.push(P.button({ text: JE.t('arr_search_try_again'), icon: 'refresh', onClick: () => { if (handle.isActive()) void load(); } }));
            } else if (unresolved()) {
                buttons.push(P.button({ text: JE.t('arr_search_try_again'), icon: 'refresh', onClick: () => { if (handle.isActive()) void load(); } }));
            }
            if (P.downloadsAvailable() && queue.length) {
                buttons.push(P.button({ text: JE.t('arr_search_view_downloads'), icon: 'download', onClick: () => { if (handle.isActive()) void P.openDownloads(handle); } }));
            }
            handle.foot.replaceChildren(...buttons);
        };

        /**
         * Focus the first control once content is in (or the preferred one), unless the user is already in one.
         * @param {HTMLElement|null} [preferred] Focused instead when it is in the view and enabled.
         */
        const focusFirst = (preferred = null) => {
            if (!handle.isActive()) return;
            const active = document.activeElement;
            if (active && active !== handle.dialog && handle.dialog.contains(active)) return;
            const usable = preferred && preferred.isConnected && !(/** @type {any} */ (preferred).disabled) ? preferred : null;
            const first = /** @type {HTMLElement|null} */ (usable || handle.body.querySelector('input:not([disabled]), select:not([disabled]), button:not([disabled])')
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
            // The server refuses monitor writes once Manage is switched off; a write still out keeps it busy (S8).
            if (ctx.canManage === false || monitorPending.has(String(target.instanceName))) input.disabled = true;
            switches.set(String(target.instanceName), input);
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

        /**
         * Draw the main view from the context and the last status.
         * @param {string|null} [focusName] Focus this instance's Monitored switch (a reload after its write).
         */
        const render = (focusName = null) => {
            if (!handle.isActive() || !ctx) return;
            handle.setSubtitle(P.subtitle(ctx));
            handle.foot.replaceChildren();
            progressHost = null;
            switches.clear();
            const notArr = ctx.kind === 'unknown' || !ctx.service;
            const notConfigured = !notArr && !!ctx.hasIdentity && !ctx.serviceConfigured;
            const guard = notArr ? JE.t('arr_search_not_arr_item')
                : !ctx.hasIdentity ? JE.t('arr_search_no_identity')
                    : notConfigured ? JE.t('arr_search_service_not_configured')
                        : '';
            if (guard) {
                // Not configured: list the server's reason (a corrupt instance list, every instance
                // disabled; S3). Only a settings edit changes it, so no Try again and no polling.
                const reasons = notConfigured && ctx.errors.length ? [errorList(ctx.errors)] : [];
                handle.body.replaceChildren(P.message('info', guard), ...reasons);
                return;
            }

            const parts = [];
            progressHost = P.el('div', 'je-as-progress');
            parts.push(progressHost);

            if (ctx.targets.length) {
                const tracked = section(JE.t('arr_search_tracked_in'));
                for (const target of ctx.targets) tracked.appendChild(targetRow(target));
                parts.push(tracked);
            } else if (unresolved()) {
                // C3: an instance that did not answer may track it; never claim "not tracked".
                parts.push(inlineMessage('error', JE.t('arr_search_tracking_unknown')));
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
            focusFirst(focusName ? switches.get(focusName) || null : null);
        };

        /**
         * Poll the item's queue rows once, then schedule the next poll. While an
         * instance did not answer the context read (partial(), S5) the context is
         * read again on the same poll (same controller, budget and visibility); a
         * full load redraws the view only when that answer changed (contextChanged),
         * keeping focus on the focused switch and the poll budget left. A status
         * answer showing that a tracked instance's name now stands for another
         * destination, or that the set of tracking instances changed (destinationMoved,
         * contracts C4/C6), reloads the same way, so its switch and counts are the
         * new destination's.
         * @returns {Promise<void>}
         */
        const pollStatus = async () => {
            if (!pollingEnabled || !canPoll() || pollsRemaining <= 0 || document.visibilityState !== 'visible') return;
            if (unresolved()) { await pollContext(); return; }
            pollsRemaining -= 1;
            const ctl = new AbortController();
            pollCtl?.abort();
            pollCtl = ctl;
            // A poll supersedes the load's own status read (an older answer must not land after it).
            statusCtl?.abort();
            statusCtl = null;
            const hadRows = queue.length > 0;
            const mine = seq;
            let moved = false;
            /** @type {Promise<any>} The context read again (S5), or null when not needed or it failed. */
            const contextRead = !partial() ? Promise.resolve(null) : P.fetchContext(itemId, ctl.signal).catch((err) => {
                if (!P.isAbort(err, ctl.signal)) console.warn(LOG, 'context re-read failed:', P.isTimeout(err) ? 'timeout' : (/** @type {any} */ (err)?.status || ''));
                return null;
            });
            try {
                const status = await P.fetchStatus(itemId, ctl.signal);
                if (!pollingEnabled || !handle.isActive() || ctl.signal.aborted) return;
                moved = destinationMoved(status);
                applyStatus(status);
                statusPending = false;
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
                statusPending = false;
                if (waitPolls > 0) waitPolls -= 1;
                renderProgress();
            } finally {
                const next = await contextRead;
                // Only the latest poll schedules the next (an aborted one was replaced or stopped).
                if (pollCtl === ctl) {
                    pollCtl = null;
                    if (mine === seq && view === 'main' && handle.isActive() && (moved || (next && contextChanged(next)))) {
                        // load() resets the budget before its first await; a flapping instance must not extend it.
                        const left = pollsRemaining;
                        void load(focusedSwitchName());
                        pollsRemaining = left;
                    } else {
                        schedulePoll(P.timing.pollMs);
                    }
                }
            }
        };

        /**
         * Read the context again while not every instance could be checked (C3), on the
         * status poll's timer, budget and visibility rules. The view stays as it is
         * (no flicker, focus kept) until the answer differs: then a full load draws it,
         * keeping the poll budget left (r5 S5: an instance that answers the retry but
         * not the reload must not refill it, as with the partial reload in pollStatus).
         * @returns {Promise<void>}
         */
        const pollContext = async () => {
            pollsRemaining -= 1;
            const ctl = new AbortController();
            pollCtl?.abort();
            pollCtl = ctl;
            const mine = seq;
            let changed = false;
            try {
                const next = await P.fetchContext(itemId, ctl.signal);
                if (!pollingEnabled || !handle.isActive() || ctl.signal.aborted || mine !== seq) return;
                changed = next.targets.length > 0 || next.resolutionComplete !== false;
            } catch (err) {
                if (!pollingEnabled || !handle.isActive() || P.isAbort(err, ctl.signal)) return;
                console.warn(LOG, 'context retry failed:', P.isTimeout(err) ? 'timeout' : (/** @type {any} */ (err)?.status || ''));
            } finally {
                // Only the latest poll goes on (an aborted one was replaced or stopped).
                if (pollCtl === ctl) {
                    pollCtl = null;
                    if (changed) {
                        // load() resets the budget before its first await; an instance that answers
                        // the retry but not the reload must not extend it (r5 S5).
                        const left = pollsRemaining;
                        void load();
                        pollsRemaining = left;
                    } else {
                        schedulePoll(P.timing.pollMs);
                    }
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
         * Read the context and the status (separate controllers, A11). The main view
         * is drawn as soon as the context is in (S7); the queue section says it is
         * loading until the status read settles, then fills in on its own.
         * @param {string|null} [focusName] Focus this instance's Monitored switch once drawn.
         * @returns {Promise<void>}
         */
        const load = async (focusName = null) => {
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
            progressHost = null;
            switches.clear();
            statusPending = true;
            handle.body.replaceChildren(P.spinner());
            // A stale Search now / Downloads button must not outlive the view it belonged to.
            handle.foot.replaceChildren();

            const statusRead = P.fetchStatus(itemId, sCtl.signal).then(
                (status) => ({ status, failed: false, cancelled: false }),
                (err) => {
                    const cancelled = P.isAbort(err, sCtl.signal);
                    if (!cancelled) console.warn(LOG, 'status read failed:', P.isTimeout(err) ? 'timeout' : (/** @type {any} */ (err)?.status || ''));
                    return { status: null, failed: !cancelled, cancelled };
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
            if (ctxCtl === cCtl) ctxCtl = null;
            if (mine !== seq || !handle.isActive()) return;
            ctx = next;
            render(focusName);

            const read = await statusRead;
            if (statusCtl === sCtl) statusCtl = null;
            // A newer load, close, or a poll that replaced this read owns the queue now.
            if (mine !== seq || !handle.isActive() || read.cancelled || view !== 'main') return;
            const hadRows = queue.length > 0;
            if (read.status) {
                applyStatus(read.status);
                transportError = false;
            } else {
                // A failed read is not an empty queue: keep the last rows and say so.
                queueComplete = false;
                transportError = true;
            }
            statusPending = false;
            renderProgress();
            if (hadRows !== (queue.length > 0)) renderFooter();
            startPolling();
        };

        /**
         * Turn monitoring on or off on one instance (A2: a named instance and an explicit boolean).
         * The result is reconciled with the view as it is when the write settles (S8): a view
         * rebuilt meanwhile (a reload, the add form) may show a context read before the write.
         * An unknown outcome (contract item 1) never rolls the switch back; the context is read
         * again so the switch shows what the arr has. The switch sends its target's revision
         * (contract C4): when the server says the instance's settings changed since, nothing
         * was sent; the admin is told so (not a failure) and the context is read again, focus
         * kept on that instance's switch, so it shows the instance the name stands for now.
         * @param {any} target
         * @param {boolean} wanted
         * @param {HTMLInputElement} input
         * @returns {Promise<void>}
         */
        const toggleMonitor = async (target, wanted, input) => {
            if (!handle.isActive() || typeof wanted !== 'boolean') return;
            const name = String(target.instanceName);
            const mine = seq;
            monitorPending.add(name);
            input.disabled = true;
            /** @type {'done'|'failed'|'unknown'|'changed'} */
            let outcome = 'failed';
            try {
                const result = await P.setMonitored(itemId, wanted, name, P.revisionOf(target));
                const unknown = result.errors.some((e) => !!e && typeof e === 'object' && e.outcomeUnknown === true);
                if (!result.dispatched.length && unknown) outcome = 'unknown';
                else if (!result.dispatched.length && result.errors.some(P.isConfigurationChangedError)) outcome = 'changed';
                else if (result.errors.length && !result.dispatched.length) throw new Error(errorLine(result.errors[0]) || JE.t('unknown_error'));
                else outcome = 'done';
            } catch (err) {
                outcome = P.isOutcomeUnknown(err) ? 'unknown' : P.isConfigurationChanged(err) ? 'changed' : 'failed';
                if (outcome === 'failed') {
                    const d = P.describeWriteError(err);
                    P.report(handle, d.text, d.tone);
                }
            } finally {
                monitorPending.delete(name);
            }
            if (outcome === 'done') P.report(handle, wanted ? JE.t('arr_search_monitor_on') : JE.t('arr_search_monitor_off'), 'success');
            else if (outcome === 'unknown') P.report(handle, JE.t('arr_search_monitor_outcome_unknown', { instance: name }), 'warning');
            else if (outcome === 'changed') P.report(handle, JE.t('arr_search_monitor_config_changed', { instance: name }), 'warning');
            // Closed: the report above became a toast for the same user (U11); nothing to draw.
            if (!handle.isActive()) return;
            const rebuilt = mine !== seq;
            if (outcome === 'unknown' || outcome === 'changed' || (outcome === 'done' && rebuilt)) {
                // Read what the arr has now. The add form reloads the context when it is left anyway.
                if (view === 'main') void load(name);
                return;
            }
            if (!rebuilt) {
                if (outcome === 'done') target.monitored = wanted;
                else if (input.isConnected) input.checked = !wanted;
                if (input.isConnected) input.disabled = ctx?.canManage === false;
                return;
            }
            // Refused after a rebuild: the arr did not change, so the context on screen is right; free its switch.
            const current = switches.get(name);
            if (current && current.isConnected) current.disabled = ctx?.canManage === false;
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
             * Send the add. A success reloads the view; an unknown outcome (our timeout, or the
             * server's outcomeUnknown answer) reloads too, so the view shows what the arr has; a
             * refusal leaves the form to fix. A configurationChanged refusal (contract C2: the
             * instance was replaced since the options were read) reloads the form from the
             * current instance's options.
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
                        revision: typeof opts.revision === 'string' ? opts.revision : null,
                    });
                    P.report(handle, JE.t('arr_search_add_success', { name: instanceName }), 'success');
                    if (!handle.isActive()) return;
                    if (wantsSearch) waitPolls = WAIT_POLLS;
                    if (mine === seq || view === 'main') void load();
                } catch (err) {
                    if (P.isConfigurationChanged(err)) {
                        // Contract C2: the instance under this name changed since the options were read, and
                        // nothing was added. Read the current instance's options again for the admin to check.
                        P.report(handle, JE.t('arr_search_add_config_changed', { name: instanceName }), 'warning');
                        if (handle.isActive() && mine === seq) void openAddForm(instanceName);
                        return;
                    }
                    const d = P.describeWriteError(err);
                    P.report(handle, d.text, d.tone);
                    if (!handle.isActive()) return;
                    // Unknown outcome (contract item 1): show what the arr has now, also when the form
                    // was left while the add was out (its own reload may predate the add).
                    if (d.unknown) {
                        if (mine === seq || view === 'main') void load();
                        return;
                    }
                    if (mine === seq) submit.disabled = false;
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
            switches.clear();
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
.je-as-manage .je-as-q-release{font-size:.85em;opacity:.75;margin:2px 0 4px;overflow-wrap:anywhere;word-break:break-word}
.je-as-manage .je-as-q-stale{opacity:.7}
.je-as-manage .je-as-q-loading{margin:0}
.je-as-manage .je-as-waiting{font-style:italic}
.je-as-manage .je-as-form .je-as-check{align-self:flex-start}
`;
})(window.JellyfinEnhanced);
