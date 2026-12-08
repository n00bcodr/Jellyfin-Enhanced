// @ts-check
// /js/arr/search/arr-search-core.js
//
// Shared core of the administrators' Sonarr / Radarr item-menu actions
// (Search, Interactive Search, Manage): the feature gates, the calls to the
// plugin's admin-only /JellyfinEnhanced/arr/search routes, toasts and the
// in-dialog status line, formatters, the download-queue presenter, and the
// dialog shell both dialogs (arr-search-interactive.js, arr-search-manage.js)
// render into. The arr addresses and keys never reach the browser: the server
// picks the instance by name and refuses non-administrators whatever this
// module shows.
//
// Everything lives on P = JE.internals.arrSearch. The menu rows are
// arr-search-menu.js (same group, loaded at boot for administrators); the two
// dialogs are the arr-search-dialogs group, loaded on the first open.
//
// Rules every caller keeps: server and arr strings go in through textContent
// (dialogs) or JE.escapeHtml (P.toast does it); after every await, re-check
// handle.isActive() (dialog) or JE.session.isCurrent(epoch) (no dialog).
(function (JE) {
    'use strict';

    JE.internals = JE.internals || {};
    const P = (JE.internals.arrSearch = JE.internals.arrSearch || {});
    const LOG = '🪼 Jellyfin Enhanced [arr Search]:';

    /**
     * @typedef {Object} ArrTarget
     * @property {string} instanceName
     * @property {string} service
     * @property {boolean} monitored
     * @property {boolean} hasFile
     * @property {number|null} [episodeFileCount] Series/season only (U13).
     * @property {number|null} [episodeCount] Series/season only (U13).
     * @property {string} [revision] Contract C4: which configured destination the instance name stood for when read (absent from older servers).
     */

    /**
     * @typedef {Object} ArrContext
     * @property {'movie'|'series'|'season'|'episode'|'unknown'} kind
     * @property {'sonarr'|'radarr'|null} service
     * @property {string|null} name
     * @property {number|null} seasonNumber
     * @property {number|null} episodeNumber
     * @property {boolean} hasIdentity
     * @property {boolean} serviceConfigured
     * @property {boolean} supportsInteractive
     * @property {boolean} canManage
     * @property {ArrTarget[]} targets
     * @property {string[]} addableInstances
     * @property {{instanceName: string, reason: string, revision?: string}[]} errors
     * @property {boolean} [resolutionComplete] Contract C3: false when an instance did not answer or was misconfigured while the targets were found, so an empty targets list does not mean "not tracked". Absent from older servers.
     */

    /**
     * @typedef {Object} QueueRow
     * @property {string} instanceName
     * @property {string} service
     * @property {string} status
     * @property {number|null} progress
     * @property {string|null} timeRemaining
     * @property {number|null} totalSize
     * @property {number|null} sizeRemaining
     * @property {number|null} seasonNumber
     * @property {number|null} episodeNumber
     * @property {string|null} [groupKey] Opaque id of the arr download the row belongs to (null: none given).
     * @property {string|null} [quality] The release's quality name (e.g. Bluray-1080p).
     * @property {string|null} [releaseTitle] The download's release title; shown only to tell alike rows apart.
     * @property {string} [revision] Contract C4: the destination of the instance the row was read from (absent from older servers).
     */

    /**
     * @typedef {Object} DispatchError
     * @property {string} instanceName
     * @property {string} reason
     * @property {boolean} [outcomeUnknown] The instance got the write but did not answer in time.
     * @property {string} [code] 'configurationChanged' (contract C4): the instance's settings changed since the dialog read it, nothing was sent.
     */

    /**
     * @typedef {Object} StatusAnswer
     * @property {QueueRow[]} items
     * @property {{instanceName: string, reason: string, revision?: string}[]} errors Per-instance ones carry the instance's revision (contract C4).
     * @property {boolean} isComplete
     * @property {{instanceName: string, revision?: string}[]} [targets] Contract C6: every instance the status call found tracking the item, with its revision, also when the queue is empty (absent from older servers and when nothing was resolved).
     */

    /**
     * @typedef {Object} DialogHandle
     * @property {HTMLElement} backdrop
     * @property {HTMLElement} dialog
     * @property {HTMLElement} body
     * @property {HTMLElement} foot
     * @property {HTMLElement} status
     * @property {number} epoch
     * @property {() => boolean} isActive
     * @property {(text: string) => void} setSubtitle
     * @property {(text: string, opts?: {tone?: string, action?: {label: string, icon?: string, onClick: () => void}|null}) => void} setStatus
     * @property {() => void} clearStatus
     * @property {() => Promise<void>} close
     * @property {(fn: () => void) => void} onClose
     */

    // ── Gates (synchronous, read on every call) ───────────────────────────────

    /** @returns {boolean} The admin switch for Search and Interactive Search is on. */
    P.searchEnabled = () => JE.pluginConfig?.ArrSearchEnabled === true;

    /** @returns {boolean} Manage (monitor and add) is on too. */
    P.manageEnabled = () => P.searchEnabled() && JE.pluginConfig?.ArrSearchManageEnabled === true;

    /** @returns {boolean} The signed-in user is an administrator (server-computed setting; a UX gate only). */
    P.isAdmin = () => JE.helpers?.isAdmin?.() === true;

    /**
     * @param {string|null|undefined} type Jellyfin item type.
     * @returns {'radarr'|'sonarr'|null} The arr that handles it.
     */
    P.serviceForType = (type) => (type === 'Movie' ? 'radarr' : (type === 'Series' || type === 'Season' || type === 'Episode') ? 'sonarr' : null);

    /**
     * @param {string|null|undefined} type Jellyfin item type.
     * @returns {boolean} Interactive Search applies (never a whole series).
     */
    P.supportsInteractive = (type) => type === 'Movie' || type === 'Season' || type === 'Episode';

    /**
     * Whether a list of instances from the private config has an enabled one with an address.
     * @param {unknown} list SonarrInstances / RadarrInstances.
     * @returns {boolean}
     */
    P.hasEnabledInstance = (list) => Array.isArray(list) && list.some((i) => !!i && i.Enabled !== false && String(i.Url || '').trim() !== '');

    /**
     * Whether an enabled instance of the service is configured (the private config, administrators only).
     * @param {'sonarr'|'radarr'|string|null} service
     * @returns {boolean}
     */
    P.serviceConfigured = (service) => P.hasEnabledInstance(JE.pluginConfig?.[service === 'radarr' ? 'RadarrInstances' : 'SonarrInstances']);

    /**
     * @param {string|null|undefined} service
     * @returns {string} The product name (not translated).
     */
    P.serviceLabel = (service) => (service === 'radarr' ? 'Radarr' : 'Sonarr');

    /** @returns {boolean} The Downloads page exists to link to. */
    P.downloadsAvailable = () => JE.pluginConfig?.DownloadsPageEnabled === true && JE.pluginConfig?.ShowDownloadsInRequests !== false;

    /** Manage polling; tests shrink it before opening the dialog. */
    P.timing = P.timing || { pollMs: 10000, maxPolls: 60 };

    /**
     * Client timeouts: the server's end-to-end budget plus 15 s (A8), so the
     * server answers first whenever it can (tests shrink them).
     */
    P.TIMEOUTS = P.TIMEOUTS || { context: 30000, auto: 60000, releases: 125000, grab: 45000, monitor: 60000, addOptions: 30000, add: 75000, status: 30000 };

    // ── Session ───────────────────────────────────────────────────────────────

    /** @returns {number} The current sign-in epoch (0 without a session module). */
    P.epoch = () => (JE.session?.getEpoch ? JE.session.getEpoch() : 0);

    /**
     * @param {number} epoch
     * @returns {boolean} The same user is still signed in.
     */
    P.isCurrent = (epoch) => (JE.session?.isCurrent ? JE.session.isCurrent(epoch) : true);

    /**
     * The page an address shows, as far as an arr action cares: the address up
     * to its route (without the query a dialog's own history step may add or
     * correct, and without a page's state fragment) plus the item id. A
     * different key is a navigation to another page or item.
     * @param {string} href
     * @returns {string}
     */
    P.routeKey = (href) => {
        const text = String(href || '');
        const at = text.indexOf('#');
        const head = at < 0 ? text.split('?')[0] : text.slice(0, at);
        const tail = at < 0 ? text.slice(head.length) : text.slice(at + 1).split('#')[0];
        const route = tail.split('?')[0];
        const query = tail.includes('?') ? tail.slice(tail.indexOf('?') + 1) : '';
        let id = '';
        try { id = (new URLSearchParams(query).get('id') || '').replace(/-/g, '').toLowerCase(); } catch { /* no id */ }
        return `${head}#${route}?id=${id}`;
    };

    // ── Server calls ──────────────────────────────────────────────────────────

    /**
     * An Error for a request our own timeout cut off (api-client aborts it, and
     * the abort looks like a cancel; K1).
     * @returns {Error & {isTimeout: true}}
     */
    function timeoutError() {
        const err = /** @type {Error & {isTimeout: true}} */ (Object.assign(new Error(JE.t('arr_search_timeout')), { isTimeout: true }));
        err.name = 'TimeoutError';
        return err;
    }

    /**
     * One plugin call. A timeout rejects with isTimeout (not an AbortError); only
     * the caller's own signal produces an AbortError.
     * @param {string} path Under /JellyfinEnhanced.
     * @param {Object} options api-client options.
     * @param {AbortSignal} [signal]
     * @returns {Promise<any>}
     */
    async function call(path, options, signal) {
        const api = JE.core?.api;
        if (!api || typeof api.plugin !== 'function') throw new Error(JE.t('unknown_error'));
        try {
            return await api.plugin(path, signal ? { ...options, signal } : options);
        } catch (err) {
            if (/** @type {any} */ (err)?.name === 'AbortError' && !(signal && signal.aborted)) throw timeoutError();
            throw err;
        }
    }

    /**
     * An Error for a write whose 2xx answer is not JE's acknowledgement (S7): an
     * empty body (api-client reads it as {}), or an object without the expected
     * ok / dispatched / errors fields, as a proxy or WAF that makes up a success
     * would send. The write may or may not have reached the arr, so it is marked
     * outcomeUnknown (P.isOutcomeUnknown): a warning, never a definite success
     * or failure.
     * @returns {Error & {outcomeUnknown: true}}
     */
    function unacknowledged() {
        return /** @type {Error & {outcomeUnknown: true}} */ (Object.assign(new Error(JE.t('arr_search_outcome_unknown')), { outcomeUnknown: true }));
    }

    /**
     * Whether a 2xx answer is JE's dispatch result: an object whose dispatched
     * and errors are both arrays (S7).
     * @param {any} res
     * @returns {boolean}
     */
    function isDispatchResult(res) {
        return !!res && typeof res === 'object' && Array.isArray(res.dispatched) && Array.isArray(res.errors);
    }

    /**
     * Whether a 2xx answer is JE's write acknowledgement: an object with ok === true (S7).
     * @param {any} res
     * @returns {boolean}
     */
    function isAcknowledged(res) {
        return !!res && typeof res === 'object' && res.ok === true;
    }

    /**
     * A write for the item reached an arr (a Search was sent, a release grabbed, the item added or
     * its monitoring changed): the download-progress surfaces (arr/progress, when loaded) drop what
     * they kept for it and read it again. A DOM event, so neither group needs the other loaded.
     * @param {string} itemId
     * @returns {void}
     */
    function touched(itemId) {
        try {
            document.dispatchEvent(new CustomEvent('je-arr-touched', { detail: { itemId: String(itemId || '') } }));
        } catch { /* no listener can be told; nothing else depends on it */ }
    }

    /**
     * @param {string} itemId
     * @param {AbortSignal} [signal]
     * @returns {Promise<ArrContext>} Which instances track the item, and what can be done.
     */
    P.fetchContext = async (itemId, signal) => {
        const ctx = await call(`/arr/search/context?itemId=${encodeURIComponent(itemId)}`, { timeoutMs: P.TIMEOUTS.context }, signal);
        const c = ctx && typeof ctx === 'object' ? ctx : {};
        return {
            ...c,
            kind: c.kind || 'unknown',
            service: c.service || null,
            targets: Array.isArray(c.targets) ? c.targets : [],
            addableInstances: Array.isArray(c.addableInstances) ? c.addableInstances : [],
            errors: Array.isArray(c.errors) ? c.errors : [],
        };
    };

    /**
     * Automatic search on every tracking instance (null) or one named instance. A write: sent once.
     * A 2xx answer without JE's dispatched and errors arrays (an empty body, or a
     * proxy's own) rejects with outcomeUnknown (S7): a search may have started.
     * @param {string} itemId
     * @param {string|null} [instanceName]
     * @returns {Promise<{dispatched: {instanceName: string, commandName: string}[], errors: DispatchError[]}>}
     */
    P.autoSearch = async (itemId, instanceName = null) => {
        const res = await call('/arr/search/auto', { method: 'POST', body: { itemId, instanceName: instanceName || null }, skipRetry: true, timeoutMs: P.TIMEOUTS.auto });
        if (!isDispatchResult(res)) throw unacknowledged();
        if (res.dispatched.length) touched(itemId);
        return { dispatched: res.dispatched, errors: res.errors };
    };

    /**
     * The releases one instance's indexers return for the item (each with an opaque grab key).
     * Never retried: one indexer sweep can take a minute and a half.
     * @param {string} itemId
     * @param {string} instanceName
     * @param {AbortSignal} [signal]
     * @returns {Promise<{instanceName: string, service: string, releases: any[], error: string|null}>}
     */
    P.fetchReleases = async (itemId, instanceName, signal) => {
        const q = `itemId=${encodeURIComponent(itemId)}&instanceName=${encodeURIComponent(instanceName)}`;
        const res = await call(`/arr/search/releases?${q}`, { skipRetry: true, timeoutMs: P.TIMEOUTS.releases }, signal);
        return { ...(res || {}), releases: Array.isArray(res?.releases) ? res.releases : [], error: res?.error || null };
    };

    /**
     * Grab one listed release. A write: sent once. 410 = the list expired (K11).
     * A 2xx answer that is not JE's { ok: true } (an empty body, or a proxy's own)
     * rejects with outcomeUnknown (S7): the grab may have gone through.
     * @param {string} itemId
     * @param {string} key The release's opaque key from fetchReleases.
     * @returns {Promise<{ok: true}>}
     */
    P.grab = async (itemId, key) => {
        const res = await call('/arr/search/grab', { method: 'POST', body: { itemId, key }, skipRetry: true, timeoutMs: P.TIMEOUTS.grab });
        if (!isAcknowledged(res)) throw unacknowledged();
        touched(itemId);
        return res;
    };

    /**
     * Turn monitoring on or off on one named instance (A2: never a fan-out). A write: sent once.
     * A 2xx answer without JE's dispatched and errors arrays (an empty body, or a
     * proxy's own) rejects with outcomeUnknown (S7): the change may have been made.
     * revision is the switch's target's own (contract C4), sent only when the
     * context gave one: when the instance under that name is no longer the one
     * the switch was read from, the server sends nothing and answers with a
     * dispatch error whose code is configurationChanged
     * (P.isConfigurationChangedError).
     * @param {string} itemId
     * @param {boolean} monitored
     * @param {string} instanceName
     * @param {string|null} [revision]
     * @returns {Promise<{dispatched: any[], errors: DispatchError[]}>}
     */
    P.setMonitored = async (itemId, monitored, instanceName, revision = null) => {
        if (typeof monitored !== 'boolean' || !String(instanceName || '').trim()) throw new Error(JE.t('unknown_error'));
        const body = { itemId, monitored, instanceName, ...(typeof revision === 'string' && revision !== '' ? { revision } : {}) };
        const res = await call('/arr/search/monitor', { method: 'POST', body, skipRetry: true, timeoutMs: P.TIMEOUTS.monitor });
        if (!isDispatchResult(res)) throw unacknowledged();
        if (res.dispatched.length) touched(itemId);
        return { dispatched: res.dispatched, errors: res.errors };
    };

    /**
     * Quality profiles, root folders (and Radarr's availability choices) of one instance.
     * @param {string} itemId
     * @param {string} instanceName
     * @param {AbortSignal} [signal]
     * revision identifies the instance these options came from (contract C2):
     * P.addItem sends it back, so an add the form built from a replaced instance
     * is refused instead of applied to whatever now has that name.
     * @returns {Promise<{service: string, instanceName: string, revision?: string, qualityProfiles: {id: number, name: string}[], rootFolders: {path: string, freeSpace: number}[], minimumAvailabilityOptions: string[]|null, error: string|null}>}
     */
    P.fetchAddOptions = async (itemId, instanceName, signal) => {
        const q = `itemId=${encodeURIComponent(itemId)}&instanceName=${encodeURIComponent(instanceName)}`;
        const res = await call(`/arr/search/add-options?${q}`, { timeoutMs: P.TIMEOUTS.addOptions }, signal);
        return {
            ...(res || {}),
            qualityProfiles: Array.isArray(res?.qualityProfiles) ? res.qualityProfiles : [],
            rootFolders: Array.isArray(res?.rootFolders) ? res.rootFolders : [],
            minimumAvailabilityOptions: Array.isArray(res?.minimumAvailabilityOptions) ? res.minimumAvailabilityOptions : null,
            error: res?.error || null,
        };
    };

    /**
     * Add the movie or series to one instance. A write: sent once. seriesType
     * 'auto' (or none) is sent as null: the server keeps the lookup's (A9).
     * revision is the add options' own (contract C2), sent only when the server
     * gave one: the server refuses with 400 code configurationChanged when the
     * instance under that name is no longer the one the options came from
     * (P.isConfigurationChanged). A 2xx answer that is not JE's { ok: true, … }
     * (an empty body, or a proxy's own) rejects with outcomeUnknown (S7): the
     * add may have gone through.
     * @param {{itemId: string, instanceName: string, qualityProfileId: number|string, rootFolderPath: string, monitored?: boolean, searchOnAdd?: boolean, minimumAvailability?: string|null, seriesType?: string|null, revision?: string|null}} body
     * @returns {Promise<{ok: true, arrId?: number|null}>}
     */
    P.addItem = async (body) => {
        const res = await call('/arr/search/add', {
            method: 'POST',
            body: {
                itemId: body.itemId,
                instanceName: body.instanceName,
                qualityProfileId: Number(body.qualityProfileId) || 0,
                rootFolderPath: body.rootFolderPath || '',
                monitored: body.monitored !== false,
                searchOnAdd: body.searchOnAdd !== false,
                minimumAvailability: body.minimumAvailability || null,
                seriesType: body.seriesType && body.seriesType !== 'auto' ? body.seriesType : null,
                ...(typeof body.revision === 'string' && body.revision !== '' ? { revision: body.revision } : {}),
            },
            skipRetry: true,
            timeoutMs: P.TIMEOUTS.add,
        });
        if (!isAcknowledged(res)) throw unacknowledged();
        touched(body.itemId);
        return res;
    };

    /**
     * The item's rows in the download queues of the instances that track it.
     * A missing isComplete is "not complete", never a convincing success.
     * targets (contract C6: the instances found tracking the item, with their
     * revisions) is passed on only when the server sent a list: absent means unknown.
     * @param {string} itemId
     * @param {AbortSignal} [signal]
     * @returns {Promise<StatusAnswer>}
     */
    P.fetchStatus = async (itemId, signal) => {
        const x = await call(`/arr/search/status?itemId=${encodeURIComponent(itemId)}`, { timeoutMs: P.TIMEOUTS.status }, signal);
        return {
            items: Array.isArray(x?.items) ? x.items : [],
            errors: Array.isArray(x?.errors) ? x.errors : [],
            isComplete: x?.isComplete === true,
            ...(Array.isArray(x?.targets) ? { targets: x.targets } : {}),
        };
    };

    // ── Errors ────────────────────────────────────────────────────────────────

    /**
     * Whether a request was cancelled by its caller. With the caller's signal,
     * that signal decides (K1); without one, an AbortError.
     * @param {any} err
     * @param {AbortSignal} [signal]
     * @returns {boolean}
     */
    P.isAbort = (err, signal) => (signal ? signal.aborted === true : err?.name === 'AbortError');

    /**
     * @param {any} err
     * @returns {boolean} Our client timeout cut the request off.
     */
    P.isTimeout = (err) => err?.isTimeout === true;

    /**
     * The words for a failed call: permission, timeout, the server's { error }
     * (or a ProblemDetails title, K14), else the error's own message.
     * @param {any} err
     * @returns {string}
     */
    P.errorMessage = (err) => {
        if (err?.status === 401 || err?.status === 403) return JE.t('arr_search_error_forbidden');
        if (P.isTimeout(err)) return JE.t('arr_search_timeout');
        const json = err?.responseJSON;
        const fromServer = json && typeof json === 'object' ? (json.error || json.title) : null;
        return String(fromServer || err?.message || JE.t('unknown_error'));
    };

    /**
     * HTTP statuses a reverse proxy or CDN answers when it stopped waiting for
     * Jellyfin, which may already have sent the write on: 408 (request
     * timeout), 504 (gateway timeout), 520 (Cloudflare: the origin reset the
     * connection) and 524 (Cloudflare: the origin took too long). A 502 is
     * handled apart (P.isOutcomeUnknown): JE uses it for its own failures,
     * marked with outcomeUnknown: false.
     */
    const GATEWAY_TIMEOUTS = [408, 504, 520, 524];

    /**
     * Whether a failed write may still have gone through: an error marked
     * outcomeUnknown (a 2xx answer that was not JE's acknowledgement, S7), our
     * own client timeout (A8), the server's answer that the arr got the write and did not
     * answer in time (outcomeUnknown in the body), a proxy's gateway timeout
     * (GATEWAY_TIMEOUTS), a proxy's 502, or the connection failing with
     * no HTTP answer (fetch's TypeError) or a success answer that could not
     * be read (SyntaxError): the request may have reached the server, so a
     * second grab or add must not look safe.
     *
     * A 502 is a definite failure only when its body is JE's own marked
     * refusal (contract C1): a JSON object with outcomeUnknown === false and a
     * string error, as JE sends for "Grab failed: …" and "Add failed: …".
     * Every other 502 is unknown: an HTML or empty page (nginx answers 502
     * when Jellyfin closes the connection after reading the request) and a
     * proxy's or gateway's own JSON such as {"error":"Bad Gateway"} (Spring
     * Cloud Gateway, Fastify, hapi), which carries no marker. A JE server
     * too old to send the marker is read as unknown too: a warning, the safe
     * side.
     * @param {any} err
     * @returns {boolean}
     */
    P.isOutcomeUnknown = (err) => {
        if (err?.outcomeUnknown === true) return true;
        if (P.isTimeout(err)) return true;
        if (GATEWAY_TIMEOUTS.includes(err?.status)) return true;
        const json = err?.responseJSON;
        if (!!json && typeof json === 'object' && json.outcomeUnknown === true) return true;
        if (err?.status === 502) return !(!!json && typeof json === 'object' && json.outcomeUnknown === false && typeof json.error === 'string');
        return !err?.status && (err?.name === 'TypeError' || err?.name === 'SyntaxError');
    };

    /**
     * Whether the server refused a write because the instance's configuration
     * changed since the dialog read it (contract C2: HTTP 400 with code
     * configurationChanged). Nothing was sent to the arr.
     * @param {any} err
     * @returns {boolean}
     */
    P.isConfigurationChanged = (err) => {
        const json = err?.responseJSON;
        return err?.status === 400 && !!json && typeof json === 'object' && json.code === 'configurationChanged';
    };

    /**
     * Whether a dispatch error is the server's refusal because the instance's
     * configuration changed since the dialog read it (contract C4: a monitor
     * write with a revision that no longer matches). Nothing was sent to the arr.
     * @param {any} e One entry of a dispatch answer's errors.
     * @returns {boolean}
     */
    P.isConfigurationChangedError = (e) => !!e && typeof e === 'object' && e.code === 'configurationChanged' && e.outcomeUnknown !== true;

    /**
     * How to report a failed write (grab, monitor, add, search): an unknown
     * outcome (P.isOutcomeUnknown) is a warning, not a failure (A8); 410 is an
     * expired release list (K11).
     * @param {any} err
     * @returns {{text: string, tone: 'warning'|'error', unknown: boolean, expired: boolean}}
     */
    P.describeWriteError = (err) => {
        if (P.isOutcomeUnknown(err)) return { text: JE.t('arr_search_outcome_unknown'), tone: 'warning', unknown: true, expired: false };
        if (err?.status === 410) return { text: JE.t('arr_search_grab_expired'), tone: 'error', unknown: false, expired: true };
        return { text: P.errorMessage(err), tone: 'error', unknown: false, expired: false };
    };

    // ── Toasts and the status line ────────────────────────────────────────────

    const TOAST_MS = { info: 4000, success: 5000, warning: 6000, error: 6000 };

    /**
     * A toast with escaped text. With fallback, a Jellyfin alert stands in when
     * toasts are off (K17); used where a toast is the only report.
     * @param {string} text Plain text (escaped here).
     * @param {'info'|'success'|'warning'|'error'} [tone]
     * @param {{fallback?: boolean}} [opts]
     * @returns {HTMLElement|null}
     */
    P.toast = (text, tone = 'info', opts = {}) => {
        let shown = null;
        try { shown = JE.toast?.(JE.escapeHtml(text), TOAST_MS[tone] || TOAST_MS.info) || null; } catch (err) { console.warn(LOG, 'toast failed', err); }
        if (!shown && opts.fallback) {
            try { JE.internals?.features?.showNotification?.(text, tone === 'success' ? 'success' : tone === 'info' ? 'info' : 'error'); } catch { /* nothing else to show it with */ }
        }
        return shown;
    };

    /**
     * Report a result: in the dialog's status line while it is open (U1),
     * else a toast while the same user is signed in (U11), else nowhere.
     * @param {DialogHandle|null} handle
     * @param {string} text
     * @param {'info'|'success'|'warning'|'error'} [tone]
     * @param {{action?: {label: string, icon?: string, onClick: () => void}|null, epoch?: number}} [opts]
     * @returns {'status'|'toast'|'dropped'}
     */
    P.report = (handle, text, tone = 'info', opts = {}) => {
        if (handle && handle.isActive()) {
            handle.setStatus(text, { tone, action: opts.action || null });
            return 'status';
        }
        const epoch = handle ? handle.epoch : opts.epoch;
        if (typeof epoch === 'number' && !P.isCurrent(epoch)) return 'dropped';
        P.toast(text, tone, { fallback: true });
        return 'toast';
    };

    /** How many definite failures a search report names one by one; the rest are "+N more". */
    const REPORTED_FAILURES = 3;

    /**
     * The definite failures of a search, each with its own instance and reason,
     * the first REPORTED_FAILURES of them, then "+N more".
     * @param {DispatchError[]} failed
     * @param {(e: DispatchError) => string} format One failure's words.
     * @param {string} separator
     * @returns {string}
     */
    function failureList(failed, format, separator) {
        const shown = failed.slice(0, REPORTED_FAILURES).map(format);
        if (failed.length > REPORTED_FAILURES) shown.push(JE.t('arr_search_more_failed', { count: failed.length - REPORTED_FAILURES }));
        return shown.join(separator);
    }

    /**
     * Say what an automatic search did, instance by instance (r4 S8): how many
     * started, where it may have started (instances whose answer JE couldn't
     * confirm: a timeout, a proxy's 408/502/504/520/524 or a connection lost after
     * sending, outcomeUnknown: a warning, never a failure, as searching again could
     * start a second search) and each definite failure with its instance and
     * reason (the first three, then "+N more"). Success only when every instance
     * started; an error only when it started nowhere and nowhere may have; a
     * warning for every mix. "Couldn't start the search: …" is the wording only
     * when nothing started or may have started.
     * @param {{dispatched: any[], errors: DispatchError[]}} result
     * @param {DialogHandle|null} [handle]
     * @param {number} [epoch]
     */
    P.reportDispatch = (result, handle = null, epoch = undefined) => {
        const count = result.dispatched.length;
        const errors = result.errors.filter((e) => !!e && typeof e === 'object');
        const unknown = errors.filter((e) => e.outcomeUnknown === true);
        const failed = errors.filter((e) => e.outcomeUnknown !== true);
        /**
         * @param {DispatchError} e
         * @returns {string} The instance it is about, or ''.
         */
        const name = (e) => String(e.instanceName || '').trim();
        if (count === 0 && unknown.length === 0) {
            if (failed.length === 0) { P.report(handle, JE.t('arr_search_not_tracked'), 'info', { epoch }); return; }
            const list = failureList(failed, (e) => `${e.instanceName || ''}: ${e.reason || ''}`, '; ');
            P.report(handle, `${JE.t('arr_search_none_started')}: ${list}`, 'error', { epoch });
            return;
        }
        if (unknown.length === 0 && failed.length === 0) {
            P.report(handle, P.downloadsAvailable() ? JE.t('arr_search_started_downloads', { count }) : JE.t('arr_search_started', { count }), 'success', { epoch });
            return;
        }
        /** @type {string[]} */
        const parts = [];
        if (count > 0) parts.push(JE.t('arr_search_started', { count }));
        if (unknown.length > 0) {
            const names = unknown.map(name).filter(Boolean).join(', ');
            parts.push(names ? JE.t('arr_search_outcome_unknown_on', { instance: names }) : JE.t('arr_search_outcome_unknown'));
        }
        if (failed.length > 0) {
            // An error that names no instance (a configuration error) keeps the unscoped words.
            parts.push(failureList(failed, (e) => (name(e)
                ? JE.t('arr_search_not_started_on', { instance: name(e), reason: String(e.reason || '') })
                : `${JE.t('arr_search_none_started')}: ${e.reason || ''}`), ' '));
        }
        P.report(handle, parts.join(' '), 'warning', { epoch });
    };

    /**
     * Automatic search on every tracking instance, then the report (toast from
     * the menu, status line from Manage's Search now).
     * @param {string} itemId
     * @param {DialogHandle|null} [handle]
     * @returns {Promise<{dispatched: any[], errors: any[]}|null>} null when it failed or the user changed.
     */
    P.runAutoSearch = async (itemId, handle = null) => {
        const epoch = handle ? handle.epoch : P.epoch();
        try {
            const result = await P.autoSearch(itemId);
            if (!P.isCurrent(epoch)) return null;
            P.reportDispatch(result, handle, epoch);
            return result;
        } catch (err) {
            if (!P.isCurrent(epoch)) return null;
            console.warn(LOG, 'search failed:', P.isTimeout(err) ? 'timeout' : (/** @type {any} */ (err)?.status || ''));
            const d = P.describeWriteError(err);
            P.report(handle, d.text, d.tone, { epoch });
            return null;
        }
    };

    // ── Formatters ────────────────────────────────────────────────────────────

    /**
     * @param {number} value
     * @param {number} decimals Exact number of decimals.
     * @returns {string}
     */
    function fixed(value, decimals) {
        try { return new Intl.NumberFormat(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value); } catch { return value.toFixed(decimals); }
    }

    /**
     * Bytes, base 1024: B/KB whole, MB one decimal, GB and up two.
     * @param {number|null|undefined} bytes
     * @returns {string} '—' when unknown.
     */
    P.formatSize = (bytes) => {
        const n = Number(bytes);
        if (!n || !Number.isFinite(n) || n <= 0) return '—';
        const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
        let value = n;
        let unit = 0;
        while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
        return `${fixed(value, unit >= 3 ? 2 : unit === 2 ? 1 : 0)} ${units[unit]}`;
    };

    /**
     * Release age from hours: 5h, 3d, 2w, 4mo, 1.1y.
     * @param {number|null|undefined} hours
     * @returns {string} '—' when unknown.
     */
    P.formatAge = (hours) => {
        const h = Number(hours);
        if (!h || !Number.isFinite(h) || h < 0) return '—';
        if (h < 24) return `${Math.round(h)}h`;
        const days = h / 24;
        if (days < 14) return `${Math.round(days)}d`;
        if (days < 60) return `${Math.round(days / 7)}w`;
        if (days < 365) return `${Math.round(days / 30)}mo`;
        return `${fixed(days / 365, 1)}y`;
    };

    /**
     * An arr "timeleft" (TimeSpan text, hh:mm:ss or d.hh:mm:ss) as 1h 2m 3s / 1d 2h 3m.
     * Copied from the Requests page so both say the same.
     * @param {string|null|undefined} text
     * @returns {string} '' when unknown; unknown formats unchanged.
     */
    P.formatTimeRemaining = (text) => {
        if (!text) return '';
        const s = String(text);
        const m = s.match(/^(?:(\d+)\.)?(\d+):(\d+):(\d+)(?:\.\d+)?$/);
        if (!m) return s;
        const [days, hours, minutes, seconds] = [m[1], m[2], m[3], m[4]].map((v) => parseInt(v || '0', 10));
        if (days > 0) return `${days}d ${hours}h ${minutes}m`;
        if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
        if (minutes > 0) return `${minutes}m ${seconds}s`;
        return `${seconds}s`;
    };

    /**
     * @param {number|null|undefined} season
     * @param {number|null|undefined} [episode]
     * @returns {string} S01E02, or S01 without an episode number; '' without a season.
     */
    P.episodeCode = (season, episode) => {
        if (!Number.isFinite(season)) return '';
        /** @param {number} n @returns {string} Two digits at least. */
        const pad = (n) => String(n).padStart(2, '0');
        return `S${pad(/** @type {number} */ (season))}${Number.isFinite(episode) ? `E${pad(/** @type {number} */ (episode))}` : ''}`;
    };

    /**
     * The dialog subtitle for both dialogs (U4): name · Season N, or name · S01E02.
     * @param {Partial<ArrContext>|null|undefined} ctx
     * @returns {string}
     */
    P.subtitle = (ctx) => {
        if (!ctx) return '';
        const name = ctx.name || '';
        let scope = '';
        if (ctx.kind === 'season' && Number.isFinite(ctx.seasonNumber)) scope = JE.t('arr_search_season', { number: ctx.seasonNumber });
        else if (ctx.kind === 'episode') scope = P.episodeCode(ctx.seasonNumber, ctx.episodeNumber);
        return name && scope ? `${name} · ${scope}` : (name || scope);
    };

    /**
     * The Monitored switch's label for the item's kind (U4).
     * @param {string|null|undefined} kind
     * @returns {string}
     */
    P.monitorScopeLabel = (kind) => {
        switch (kind) {
            case 'movie': return JE.t('arr_search_monitor_scope_movie');
            case 'series': return JE.t('arr_search_monitor_scope_series');
            case 'season': return JE.t('arr_search_monitor_scope_season');
            case 'episode': return JE.t('arr_search_monitor_scope_episode');
            default: return JE.t('arr_search_monitored');
        }
    };

    /**
     * What a tracking instance has on disk (U13): "Downloaded" for a movie or
     * episode with a file, "{have} of {total} episodes" for a series or season.
     * @param {string|null|undefined} kind
     * @param {ArrTarget} target
     * @returns {string} '' when there is nothing to say.
     */
    P.targetFileLabel = (kind, target) => {
        if (!target) return '';
        if (kind === 'movie' || kind === 'episode') return target.hasFile ? JE.t('arr_search_has_file') : '';
        const total = Number(target.episodeCount);
        if (target.episodeCount == null || !Number.isFinite(total) || total <= 0) return '';
        const have = Number(target.episodeFileCount);
        return JE.t('arr_search_episode_counts', { have: Number.isFinite(have) && have > 0 ? have : 0, total });
    };

    /**
     * The hint for an untracked season or episode (U13): add the series first.
     * @param {string|null|undefined} kind
     * @returns {string} '' for other kinds.
     */
    P.addSeriesHint = (kind) => (kind === 'season' ? JE.t('arr_search_add_series_hint_season') : kind === 'episode' ? JE.t('arr_search_add_series_hint_episode') : '');

    // ── Download-queue presenter (A7, K19) ────────────────────────────────────

    /** Display order of the queue states (one list, no headings). */
    const STATUS_ORDER = ['downloading', 'queued', 'delay', 'paused', 'importpending', 'importing', 'importblocked', 'completed', 'warning', 'downloadclientunavailable', 'fallback', 'failed', 'unknown'];

    /**
     * The label of a queue state; literal keys so the translation checker sees them.
     * @param {string} status Lower-case.
     * @returns {string}
     */
    function statusKey(status) {
        switch (status) {
            case 'downloading': return 'downloads_status_downloading';
            case 'queued': return 'downloads_status_queued';
            case 'paused': return 'downloads_status_paused';
            case 'delay': return 'downloads_status_delayed';
            case 'importpending': return 'arr_search_status_import_pending';
            case 'importing': return 'downloads_status_importing';
            case 'importblocked': return 'arr_search_status_import_blocked';
            case 'completed': return 'downloads_status_completed';
            case 'warning': return 'downloads_status_warning';
            case 'failed': return 'downloads_status_failed';
            case 'downloadclientunavailable': return 'downloads_status_client_unavailable';
            case 'fallback': return 'downloads_status_fallback';
            default: return 'downloads_status_unknown';
        }
    }

    /**
     * How to show one queue state: its label key, chip colour (the Downloads
     * page's palette, theme accent for active transfers) and sort rank.
     * @param {string|null|undefined} status As the server sends it (any case).
     * @returns {{status: string, key: string, label: string, color: string, rank: number}}
     */
    P.queueStatus = (status) => {
        const raw = String(status || 'unknown').toLowerCase();
        const known = STATUS_ORDER.includes(raw) ? raw : (raw === 'delayed' ? 'delay' : 'unknown');
        let accent = '#00a4dc';
        try { accent = JE.themer?.getThemeVariables?.()?.primaryAccent || accent; } catch { /* default accent */ }
        /** @type {Record<string, string>} */
        const colors = {
            downloading: accent, queued: 'rgba(128,128,128,0.6)', delay: '#ff9800', paused: '#ff9800',
            importpending: '#4caf50', importing: '#4caf50', importblocked: '#ff9800', completed: '#4caf50',
            warning: '#ff9800', downloadclientunavailable: '#f44336', fallback: '#ff9800', failed: '#f44336',
            unknown: 'rgba(128,128,128,0.5)',
        };
        const key = statusKey(known);
        return { status: known, key, label: JE.t(key), color: colors[known], rank: STATUS_ORDER.indexOf(known) };
    };

    /**
     * Group the item's queue rows for display: Sonarr queues a season pack as one
     * row per episode, so three or more rows of one download (the same non-null
     * groupKey on one instance) with the same season, state and progress show as
     * one (K19, the Requests page's rule). Rows without a groupKey are never
     * merged: episodes queued one by one are separate transfers. Sorted by state.
     * @param {QueueRow[]} rows
     * @returns {{type: 'single'|'seasonPack', item: QueueRow, episodes: QueueRow[], count: number}[]}
     */
    P.groupQueue = (rows) => {
        /** @type {Map<string, QueueRow[]>} */
        const packs = new Map();
        /** @type {{type: 'single'|'seasonPack', item: QueueRow, episodes: QueueRow[], count: number}[]} */
        const out = [];
        for (const row of Array.isArray(rows) ? rows : []) {
            if (!row || typeof row !== 'object') continue;
            const groupKey = typeof row.groupKey === 'string' && row.groupKey !== '' ? row.groupKey : null;
            if (row.service === 'sonarr' && Number.isFinite(row.seasonNumber) && groupKey !== null) {
                const key = JSON.stringify([row.instanceName, groupKey, row.seasonNumber, String(row.status || '').toLowerCase(), row.progress]);
                if (!packs.has(key)) packs.set(key, []);
                /** @type {QueueRow[]} */ (packs.get(key)).push(row);
            } else {
                out.push({ type: 'single', item: row, episodes: [row], count: 1 });
            }
        }
        for (const episodes of packs.values()) {
            if (episodes.length >= 3) {
                const sorted = episodes.slice().sort((a, b) => (a.episodeNumber ?? 0) - (b.episodeNumber ?? 0));
                out.push({ type: 'seasonPack', item: sorted[0], episodes: sorted, count: sorted.length });
            } else {
                for (const row of episodes) out.push({ type: 'single', item: row, episodes: [row], count: 1 });
            }
        }
        // Array.prototype.sort is stable: equal states keep the server's order.
        return out.sort((a, b) => P.queueStatus(a.item.status).rank - P.queueStatus(b.item.status).rank);
    };

    /**
     * A context target's, status row's or error's destination revision (contract C4).
     * @param {any} x
     * @returns {string|null} null when it carries none (an older server, or an error not about one instance).
     */
    P.revisionOf = (x) => (!!x && typeof x === 'object' && typeof x.revision === 'string' && x.revision !== '' ? x.revision : null);
    const revisionOf = P.revisionOf;

    /**
     * Take a status answer as what Manage shows (contract item 2): a complete
     * answer replaces the rows; an incomplete one also keeps the previous rows of
     * every instance its errors name (by instanceName) and that it has no rows of
     * its own for, so known progress never turns into "nothing in the queue".
     * A previous row is kept only for the same destination (contract C4): when
     * both the row and the failing instance's error carry a revision, they must
     * be equal (a name now standing for another server does not inherit the old
     * one's downloads); a row or error without one keeps the name-only rule.
     *
     * An instance that sent any rows is current, even when its answer is partial
     * (the arr listed more queue rows than were read): only its new rows are
     * shown, and none of its earlier ones are kept as last known. The partial
     * reason in errors[] is what tells the admin the list is cut (Manage lists
     * it under the "couldn't be read" notice). Earlier rows are deliberately
     * not merged back in: queue rows carry no stable id, and while an
     * instance's answers stay partial a kept row could never age out, so a
     * download that finished or was removed would keep showing.
     * @param {QueueRow[]|null|undefined} prevItems The rows shown so far.
     * @param {StatusAnswer} response From P.fetchStatus.
     * @returns {StatusAnswer & {kept: string[]}} kept: the instances whose rows are last-known ones.
     */
    P.mergeStatus = (prevItems, response) => {
        const items = (Array.isArray(response?.items) ? response.items : []).filter((row) => !!row && typeof row === 'object');
        const errors = Array.isArray(response?.errors) ? response.errors.filter((e) => !!e && typeof e === 'object') : [];
        const isComplete = response?.isComplete === true;
        if (isComplete) return { items, errors, isComplete, kept: [] };
        const answered = new Set(items.map((row) => row.instanceName));
        /** @type {Map<string, (string|null)[]>} Each failing instance's error revisions (null: none given). */
        const failing = new Map();
        for (const e of errors) {
            const name = e.instanceName;
            if (typeof name !== 'string' || name === '' || answered.has(name)) continue;
            if (!failing.has(name)) failing.set(name, []);
            /** @type {(string|null)[]} */ (failing.get(name)).push(revisionOf(e));
        }
        /**
         * @param {any} row
         * @returns {boolean} Its instance is failing, and for the same destination.
         */
        const keep = (row) => {
            const revisions = failing.get(row.instanceName);
            if (!revisions) return false;
            const own = revisionOf(row);
            return own === null || revisions.some((r) => r === null || r === own);
        };
        const previous = (Array.isArray(prevItems) ? prevItems : []).filter((row) => !!row && typeof row === 'object' && keep(row));
        const kept = Array.from(new Set(previous.map((row) => row.instanceName)));
        return { items: items.concat(previous), errors, isComplete, kept };
    };

    /**
     * The title of a queue group: "Season 2 · 10 episodes" for a pack, S01E02 for a
     * Sonarr episode row, else the item's name (never the release title: P.collidingGroups decides when that is shown too).
     * @param {{type: string, item: QueueRow, count: number}} group
     * @param {string|null|undefined} itemName
     * @returns {string}
     */
    P.queueTitle = (group, itemName) => {
        const row = group.item;
        if (group.type === 'seasonPack') return JE.t('arr_search_season_pack', { season: /** @type {number} */ (row.seasonNumber), count: group.count });
        if (row.service === 'sonarr' && Number.isFinite(row.seasonNumber) && Number.isFinite(row.episodeNumber)) return P.episodeCode(row.seasonNumber, row.episodeNumber);
        return itemName || '—';
    };

    /**
     * The queue groups that would read alike: two or more with the same title
     * (P.queueTitle) on the same instance, such as two season packs of one season
     * in different releases. Manage shows their release titles to tell them apart (N5).
     * @param {{type: string, item: QueueRow, count: number}[]} groups From P.groupQueue.
     * @param {string|null|undefined} itemName
     * @returns {Set<{type: string, item: QueueRow, count: number}>}
     */
    P.collidingGroups = (groups, itemName) => {
        /** @type {Map<string, {type: string, item: QueueRow, count: number}[]>} */
        const byLabel = new Map();
        for (const group of Array.isArray(groups) ? groups : []) {
            const key = JSON.stringify([group.item.instanceName, P.queueTitle(group, itemName)]);
            if (!byLabel.has(key)) byLabel.set(key, []);
            /** @type {any[]} */ (byLabel.get(key)).push(group);
        }
        return new Set(Array.from(byLabel.values()).filter((list) => list.length > 1).flat());
    };

    // ── DOM helpers ───────────────────────────────────────────────────────────

    let idSeq = 0;

    /**
     * @param {string} prefix
     * @returns {string} A document-unique id.
     */
    P.nextId = (prefix) => `${prefix}-${++idSeq}`;

    /**
     * An element with a class and text (textContent, never HTML).
     * @param {string} tag
     * @param {string} [className]
     * @param {string|null} [text]
     * @returns {HTMLElement}
     */
    P.el = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    };

    /**
     * A decorative Material icon (Jellyfin's font, ligature text).
     * @param {string} name
     * @returns {HTMLElement}
     */
    P.icon = (name) => {
        const node = P.el('span', 'material-icons', name);
        node.setAttribute('aria-hidden', 'true');
        return node;
    };

    /**
     * A dialog button.
     * @param {{text: string, icon?: string, primary?: boolean, ariaLabel?: string, onClick?: (e: MouseEvent) => void, className?: string}} opts
     * @returns {HTMLButtonElement}
     */
    P.button = (opts) => {
        const b = /** @type {HTMLButtonElement} */ (P.el('button', `je-as-btn${opts.primary ? ' je-as-btn-primary' : ''}${opts.className ? ` ${opts.className}` : ''}`));
        b.type = 'button';
        if (opts.icon) b.appendChild(P.icon(opts.icon));
        b.appendChild(P.el('span', 'je-as-btn-text', opts.text));
        if (opts.ariaLabel) b.setAttribute('aria-label', opts.ariaLabel);
        if (opts.onClick) b.addEventListener('click', opts.onClick);
        return b;
    };

    /** @returns {HTMLElement} A centred loading spinner. */
    P.spinner = () => {
        const wrap = P.el('div', 'je-as-center');
        const s = P.el('div', 'je-as-spinner');
        s.setAttribute('role', 'status');
        s.setAttribute('aria-label', JE.t('arr_search_loading'));
        wrap.appendChild(s);
        return wrap;
    };

    /**
     * A centred message.
     * @param {'info'|'error'} tone
     * @param {string} text Plain text.
     * @returns {HTMLElement}
     */
    P.message = (tone, text) => {
        const wrap = P.el('div', 'je-as-center');
        const msg = P.el('div', `je-as-msg je-as-msg-${tone}`);
        msg.appendChild(P.icon(tone === 'error' ? 'error' : 'info'));
        msg.appendChild(P.el('span', '', text));
        wrap.appendChild(msg);
        return wrap;
    };

    /**
     * A labelled select in Jellyfin's look (emby-select). The class is set before
     * the element upgrades, so emby-select adds no second label of its own; on the
     * TV layout the dialog opens its in-dialog picker instead (U8).
     * @param {{id?: string, label: string, options: {value: string, label: string}[], value?: string|null, onChange?: (value: string) => void, className?: string}} opts
     * @returns {{field: HTMLElement, select: HTMLSelectElement}}
     */
    P.buildSelect = (opts) => {
        const id = opts.id || P.nextId('je-as-select');
        const field = P.el('div', `je-as-field${opts.className ? ` ${opts.className}` : ''}`);
        const label = /** @type {HTMLLabelElement} */ (P.el('label', 'je-as-field-label', opts.label));
        label.htmlFor = id;
        const tmp = document.createElement('div');
        tmp.innerHTML = '<select is="emby-select" class="emby-select je-as-select"></select>';
        const select = /** @type {HTMLSelectElement} */ (tmp.firstElementChild);
        select.id = id;
        for (const o of opts.options) {
            const option = document.createElement('option');
            option.value = String(o.value);
            option.textContent = o.label;
            select.appendChild(option);
        }
        if (opts.value != null && opts.options.some((o) => String(o.value) === String(opts.value))) select.value = String(opts.value);
        if (opts.onChange) select.addEventListener('change', () => /** @type {(v: string) => void} */ (opts.onChange)(select.value));
        field.append(label, select);
        return { field, select };
    };

    /**
     * A labelled checkbox (role=switch for a switch).
     * @param {{label: string, checked?: boolean, isSwitch?: boolean, ariaLabel?: string, onChange?: (checked: boolean, input: HTMLInputElement) => void}} opts
     * @returns {{field: HTMLLabelElement, input: HTMLInputElement}}
     */
    P.buildCheck = (opts) => {
        const field = /** @type {HTMLLabelElement} */ (P.el('label', opts.isSwitch ? 'je-as-switch' : 'je-as-check'));
        const input = /** @type {HTMLInputElement} */ (document.createElement('input'));
        input.type = 'checkbox';
        input.checked = opts.checked !== false;
        if (opts.isSwitch) input.setAttribute('role', 'switch');
        if (opts.ariaLabel) input.setAttribute('aria-label', opts.ariaLabel);
        if (opts.onChange) input.addEventListener('change', () => /** @type {(c: boolean, i: HTMLInputElement) => void} */ (opts.onChange)(input.checked, input));
        field.append(input, P.el('span', '', opts.label));
        return { field, input };
    };

    /**
     * Calls fn after ms of quiet (the release filter, U12).
     * @param {(...args: any[]) => void} fn
     * @param {number} ms
     * @returns {((...args: any[]) => void) & {cancel: () => void}}
     */
    P.debounce = (fn, ms) => {
        /** @type {any} */
        let timer = null;
        const run = /** @type {((...args: any[]) => void) & {cancel: () => void}} */ ((...args) => {
            clearTimeout(timer);
            timer = setTimeout(() => { timer = null; fn(...args); }, ms);
        });
        run.cancel = () => { clearTimeout(timer); timer = null; };
        return run;
    };

    // ── Dialog shell ──────────────────────────────────────────────────────────

    /** @type {Set<{close: () => Promise<void>}>} */
    const openDialogs = new Set();
    // history.back() calls of ours whose popstate has not arrived yet: a new dialog waits for them.
    let pendingBacks = 0;

    /**
     * Pop the history entry a dialog pushed, and resolve once the popstate has
     * arrived (or after a second, when the browser sends none).
     * @returns {Promise<void>}
     */
    function popOwnEntry() {
        pendingBacks++;
        return new Promise((resolve) => {
            /** @type {any} */
            let timer = null;
            /** The popstate arrived (or the wait ended): one Back fewer pending. */
            const done = () => {
                window.removeEventListener('popstate', done);
                clearTimeout(timer);
                pendingBacks = Math.max(0, pendingBacks - 1);
                resolve();
            };
            window.addEventListener('popstate', done);
            timer = setTimeout(done, 1000);
            try { history.back(); } catch { done(); }
        });
    }

    /**
     * Text colour readable on the theme accent (dark on a pale accent).
     * @param {HTMLElement} dialog
     */
    function applyAccent(dialog) {
        try {
            const accent = JE.themer?.getThemeVariables?.()?.primaryAccent;
            if (!accent) return;
            dialog.style.setProperty('--je-as-accent', accent);
            const probe = document.createElement('span');
            probe.style.color = accent;
            document.body.appendChild(probe);
            const rgb = getComputedStyle(probe).color.match(/\d+(\.\d+)?/g);
            probe.remove();
            if (rgb && rgb.length >= 3) {
                const lum = (0.2126 * Number(rgb[0]) + 0.7152 * Number(rgb[1]) + 0.0722 * Number(rgb[2])) / 255;
                dialog.style.setProperty('--je-as-on-accent', lum > 0.55 ? '#10151a' : '#fff');
            }
        } catch { /* default accent */ }
    }

    /** @returns {boolean} The browser lays the page out (jsdom does not; there every control counts as shown). */
    function hasLayout() {
        return document.body.getClientRects().length > 0;
    }

    /**
     * The controls Tab moves between, in order.
     * @param {HTMLElement} root
     * @returns {HTMLElement[]}
     */
    function focusables(root) {
        const layout = hasLayout();
        return /** @type {HTMLElement[]} */ (Array.from(root.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex="0"]')))
            .filter((el) => !el.closest('[hidden]') && (!layout || el.getClientRects().length > 0));
    }

    /**
     * Open an arr dialog (closing any other). The caller renders into body and
     * foot; results go to the status line (setStatus). Closes on X, backdrop,
     * Escape / TV Back, phone Back (U6), navigation away, and a user switch.
     * @param {{title: string, icon?: string, opener?: HTMLElement|null, className?: string}} opts
     * @returns {DialogHandle}
     */
    P.openDialog = (opts) => {
        P.closeAll();
        JE.core?.ui?.injectCss?.('je-arr-search', CSS);
        const epoch = P.epoch();
        const opener = opts.opener || null;
        const restoreTvFocus = JE.core?.ui?.rememberFocus?.() || null;
        // The page the dialog belongs to, from the start (not from when history arms).
        const openKey = P.routeKey(window.location.href);
        const token = P.nextId('je-as-dlg');
        const titleId = P.nextId('je-as-title');

        const backdrop = P.el('div', 'je-as-backdrop');
        const dialog = P.el('div', `je-as-dialog focuscontainer${opts.className ? ` ${opts.className}` : ''}`);
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        dialog.setAttribute('aria-labelledby', titleId);
        dialog.setAttribute('tabindex', '-1');
        // JE's own shortcuts stay quiet while a key goes to this dialog (K5).
        dialog.setAttribute('data-je-own-keys', '');
        applyAccent(dialog);

        const head = P.el('header', 'je-as-head');
        const titles = P.el('div', 'je-as-titles');
        const title = P.el('h2', 'je-as-title');
        title.id = titleId;
        if (opts.icon) title.appendChild(P.icon(opts.icon));
        title.appendChild(P.el('span', 'je-as-title-text', opts.title));
        const subtitle = P.el('div', 'je-as-subtitle');
        subtitle.setAttribute('aria-live', 'polite');
        titles.append(title, subtitle);
        const x = P.button({ text: '', icon: 'close', ariaLabel: JE.t('arr_search_close'), className: 'je-as-x' });
        head.append(titles, x);
        const body = P.el('div', 'je-as-body');
        const status = P.el('div', 'je-as-status');
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        const foot = P.el('footer', 'je-as-foot');
        dialog.append(head, body, status, foot);
        backdrop.appendChild(dialog);

        let closed = false;
        let armed = false;
        /** @type {string|null} */
        let openHref = null;
        /** @type {any} */
        let armTimer = null;
        /** @type {(() => void)[]} */
        const closeFns = [];
        /** @type {HTMLElement|null} */
        let picker = null;
        /** @type {HTMLSelectElement|null} */
        let pickerOwner = null;
        /** @type {Promise<void>} */
        let closedPromise = Promise.resolve();

        /** Close the TV select picker, focus back on its select. */
        const closePicker = () => {
            if (!picker) return;
            picker.remove();
            picker = null;
            pickerOwner?.focus();
            pickerOwner = null;
        };

        /**
         * Jellyfin's own select list on a TV closes through history.back(), which would
         * close this dialog too: on the TV layout a select opens a list of buttons here.
         * @param {HTMLSelectElement} select
         */
        const openPicker = (select) => {
            closePicker();
            pickerOwner = select;
            picker = P.el('div', 'je-as-tv-picker');
            picker.setAttribute('role', 'listbox');
            for (const option of Array.from(select.options)) {
                const item = /** @type {HTMLButtonElement} */ (P.el('button', 'je-as-tv-picker-option focusable', option.textContent));
                item.type = 'button';
                item.setAttribute('role', 'option');
                item.setAttribute('aria-selected', String(option.value === select.value));
                item.addEventListener('click', () => {
                    select.value = option.value;
                    select.dispatchEvent(new Event('change', { bubbles: true }));
                    closePicker();
                });
                picker.appendChild(item);
            }
            select.insertAdjacentElement('afterend', picker);
            /** @type {HTMLElement|null} */ (picker.querySelector('[aria-selected="true"]') || picker.firstElementChild)?.focus();
        };

        /**
         * On the TV layout, a select opens the in-dialog picker (U8).
         * @param {Event} e
         */
        const interceptSelect = (e) => {
            if (!JE.core?.ui?.isTvLayout?.()) return;
            const select = e.target instanceof Element ? /** @type {HTMLSelectElement|null} */ (e.target.closest('select')) : null;
            if (!select || !dialog.contains(select)) return;
            if (e.type === 'keydown' && /** @type {KeyboardEvent} */ (e).key !== 'Enter') return;
            e.preventDefault();
            e.stopImmediatePropagation();
            if (e.type !== 'mousedown') openPicker(select);
        };

        /**
         * Rest focus in the dialog. On the TV layout that is its first control:
         * jellyfin-web's focus manager moves the remote's arrows between controls
         * by position, and from the whole dialog box no control lies in any
         * direction. Elsewhere the dialog itself, so a phone keyboard stays shut.
         */
        const focusHome = () => {
            if (JE.core?.ui?.isTvLayout?.()) {
                const first = focusables(body)[0] || focusables(dialog)[0];
                if (first) { first.focus(); return; }
            }
            dialog.focus();
        };

        /**
         * Escape / TV Back closes (the picker first); Tab wraps inside the dialog.
         * @param {KeyboardEvent} e
         */
        const onKey = (e) => {
            if (closed || !(e.target instanceof Node) || !(dialog.contains(e.target) || e.target === document.body || e.target === document.documentElement)) return;
            if (JE.core?.ui?.isTvBackKey ? JE.core.ui.isTvBackKey(e) : e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                JE.core?.ui?.swallowTvBack?.();
                if (picker) closePicker(); else handle.close();
                return;
            }
            if (e.key !== 'Tab') return;
            const list = focusables(dialog);
            if (!list.length) { e.preventDefault(); dialog.focus(); return; }
            const first = list[0];
            const last = list[list.length - 1];
            const active = document.activeElement;
            if (e.shiftKey && (active === first || active === dialog || !dialog.contains(active))) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && (active === last || !dialog.contains(active))) { e.preventDefault(); first.focus(); }
        };

        /**
         * Keep focus in the dialog (jellyfin-web's closing sheet hands focus back to its ⋮).
         * @param {FocusEvent} e
         */
        const onFocusIn = (e) => {
            if (closed) return;
            const target = e.target;
            if (!(target instanceof Element) || backdrop.contains(target) || target.closest('.jellyfin-enhanced-toast')) return;
            focusHome();
        };

        /** Phone/browser Back: our history entry is gone (U6). */
        const onPop = () => {
            if (!armed || closed) return;
            if (history.state && history.state.jeArrSearch === token) return;
            finish(false);
        };

        /** Navigation to another page closes; the sheet's own history step before arming does not (K10). */
        const onHash = () => {
            if (!armed || closed || openHref === null) return;
            if (window.location.href !== openHref) finish(false);
        };

        /**
         * Any navigation to another page or item closes, armed or not: the router's
         * pushState (je:navigate), Back (popstate) or a hash change.
         */
        const onRoute = () => {
            if (closed) return;
            if (P.routeKey(window.location.href) !== openKey) finish(false);
        };

        /**
         * Push our history entry once the item menu's own history step has settled
         * (the sheet is gone and no Back of ours is pending), at most 1.5 s later.
         */
        const arm = () => {
            const started = Date.now();
            /** Check again in 50 ms while the sheet is still there or a Back of ours is pending. */
            const tick = () => {
                armTimer = null;
                if (closed) return;
                const busy = !!document.querySelector('.actionSheet') || pendingBacks > 0;
                if (busy && Date.now() - started < 1500) { armTimer = setTimeout(tick, 50); return; }
                armTimer = setTimeout(() => {
                    armTimer = null;
                    if (closed) return;
                    openHref = window.location.href;
                    try {
                        const state = history.state && typeof history.state === 'object' ? history.state : {};
                        history.pushState({ ...state, jeArrSearch: token }, '', window.location.href);
                        armed = true;
                    } catch (err) { console.warn(LOG, 'no history entry for the dialog', err); armed = true; }
                }, 0);
            };
            armTimer = setTimeout(tick, 0);
        };

        /**
         * Tear down. With popEntry, also take our history entry back off.
         * @param {boolean} popEntry
         * @returns {Promise<void>}
         */
        const finish = (popEntry) => {
            if (closed) return closedPromise;
            closed = true;
            clearTimeout(armTimer);
            openDialogs.delete(entry);
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('focusin', onFocusIn, true);
            window.removeEventListener('popstate', onPop);
            window.removeEventListener('hashchange', onHash);
            ['popstate', 'hashchange', 'je:navigate'].forEach((type) => window.removeEventListener(type, onRoute));
            ['mousedown', 'click', 'keydown'].forEach((type) => dialog.removeEventListener(type, interceptSelect, true));
            const onTop = armed && history.state && history.state.jeArrSearch === token;
            backdrop.remove();
            for (const fn of closeFns.splice(0)) { try { fn(); } catch (err) { console.warn(LOG, 'close callback failed', err); } }
            try {
                if (opener && opener.isConnected) opener.focus();
                else restoreTvFocus?.();
            } catch { /* opener gone */ }
            closedPromise = popEntry && onTop ? popOwnEntry() : Promise.resolve();
            return closedPromise;
        };

        /** @type {DialogHandle} */
        const handle = {
            backdrop, dialog, body, foot, status, epoch,
            isActive: () => !closed && P.isCurrent(epoch),
            setSubtitle: (text) => { if (!closed) subtitle.textContent = text || ''; },
            setStatus: (text, o = {}) => {
                if (closed) return;
                const tone = o.tone || 'info';
                status.className = `je-as-status je-as-status-${tone}`;
                const parts = [P.icon(tone === 'success' ? 'check_circle' : tone === 'info' ? 'info' : tone === 'warning' ? 'warning' : 'error'), P.el('span', 'je-as-status-text', text)];
                if (o.action) {
                    const act = /** @type {{label: string, icon?: string, onClick: () => void}} */ (o.action);
                    parts.push(P.button({ text: act.label, icon: act.icon, className: 'je-as-status-action', onClick: () => { if (handle.isActive()) act.onClick(); } }));
                }
                status.replaceChildren(...parts);
            },
            clearStatus: () => { if (!closed) { status.className = 'je-as-status'; status.replaceChildren(); } },
            close: () => finish(true),
            onClose: (fn) => { if (closed) { try { fn(); } catch { /* closed already */ } } else closeFns.push(fn); },
        };
        /** The open-dialogs registry's view of this dialog. */
        const entry = { close: () => handle.close() };
        openDialogs.add(entry);

        x.addEventListener('click', () => { handle.close(); });
        backdrop.addEventListener('click', (e) => { if (e.target === backdrop) handle.close(); });
        document.addEventListener('keydown', onKey, true);
        document.addEventListener('focusin', onFocusIn, true);
        window.addEventListener('popstate', onPop);
        window.addEventListener('hashchange', onHash);
        ['popstate', 'hashchange', 'je:navigate'].forEach((type) => window.addEventListener(type, onRoute));
        ['mousedown', 'click', 'keydown'].forEach((type) => dialog.addEventListener(type, interceptSelect, true));

        document.body.appendChild(backdrop);
        focusHome();
        arm();
        return handle;
    };

    /** Close every open arr dialog. */
    P.closeAll = () => { for (const d of Array.from(openDialogs)) d.close(); };

    /** A user switch: close the dialogs (they belong to the previous user). */
    P.reset = () => { P.closeAll(); };

    /**
     * Close the dialog (and its history entry), then open the Downloads page the
     * way its own entry does.
     * @param {DialogHandle|null} handle
     * @returns {Promise<void>}
     */
    P.openDownloads = async (handle) => {
        const epoch = handle ? handle.epoch : P.epoch();
        if (handle) await handle.close();
        if (!P.isCurrent(epoch)) return;
        JE.loader?.openPage?.('requests-page', () => (JE.downloadsPage && typeof JE.downloadsPage.showPage === 'function') ? JE.downloadsPage.showPage : null);
    };

    JE.session?.onUserChange?.('arr-search-core', () => { P.reset(); });

    const CSS = `
.je-as-backdrop{position:fixed;inset:0;z-index:1000001;background:rgba(0,0,0,.6);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:16px;animation:je-as-fade .15s ease}
@keyframes je-as-fade{from{opacity:0}to{opacity:1}}
.je-as-dialog{--je-as-accent:#00a4dc;--je-as-on-accent:#fff;background:linear-gradient(180deg,#252a2f,#1b1f23);color:#fff;border:1px solid rgba(255,255,255,.08);border-radius:16px;width:760px;max-width:100%;max-height:92vh;display:flex;flex-direction:column;box-shadow:0 18px 60px rgba(0,0,0,.65);font-size:15px;outline:none;animation:je-as-pop .18s ease}
@keyframes je-as-pop{from{transform:translateY(8px) scale(.98);opacity:0}to{transform:none;opacity:1}}
.je-as-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:18px 20px 12px;border-bottom:1px solid rgba(255,255,255,.08)}
.je-as-titles{min-width:0}
.je-as-title{margin:0;font-size:1.2em;font-weight:600;display:flex;align-items:center;gap:10px}
.je-as-title .material-icons{color:var(--je-as-accent);font-size:24px}
.je-as-subtitle{margin-top:3px;font-size:.87em;opacity:.65;overflow-wrap:anywhere}
.je-as-subtitle:empty{display:none}
.je-as-x{background:none;border:none;color:inherit;opacity:.7;cursor:pointer;border-radius:50%;width:36px;height:36px;display:flex;align-items:center;justify-content:center;padding:0;flex:none}
.je-as-x:hover,.je-as-x:focus-visible{opacity:1;background:rgba(255,255,255,.1);outline:none}
.je-as-body{padding:14px 20px;overflow-y:auto;flex:1 1 auto;min-height:0;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
.je-as-status{display:flex;align-items:center;gap:8px;padding:8px 20px;font-size:.9em;border-top:1px solid rgba(255,255,255,.08)}
.je-as-status:empty{display:none}
.je-as-status .material-icons{font-size:20px;flex:none}
.je-as-status-text{flex:1;min-width:0;overflow-wrap:anywhere}
.je-as-status-success .material-icons{color:#81c784}
.je-as-status-warning .material-icons{color:#ffb74d}
.je-as-status-error{color:#f2a09a}
.je-as-status-info .material-icons{color:var(--je-as-accent)}
.je-as-foot{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:10px;padding:12px 20px;border-top:1px solid rgba(255,255,255,.08)}
.je-as-foot:empty{display:none}
.je-as-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;cursor:pointer;border-radius:10px;padding:8px 14px;font:inherit;font-size:.95em;font-weight:500;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.07);color:inherit;transition:background .15s,border-color .15s}
.je-as-btn .material-icons{font-size:19px}
.je-as-btn-text:empty{display:none}
.je-as-btn:hover:not(:disabled),.je-as-btn:focus-visible{background:rgba(255,255,255,.16);outline:none}
.je-as-btn-primary{background:var(--je-as-accent);border-color:transparent;color:var(--je-as-on-accent);font-weight:600}
.je-as-btn-primary:hover:not(:disabled),.je-as-btn-primary:focus-visible{background:var(--je-as-accent);filter:brightness(1.12)}
.je-as-btn:disabled{opacity:.55;cursor:default}
.je-as-x.je-as-btn{border:none;background:none;padding:0}
.je-as-status-action{margin-left:auto;padding:5px 10px}
.je-as-toolbar{display:flex;flex-wrap:wrap;align-items:flex-end;gap:10px;margin-bottom:10px}
.je-as-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.je-as-field-label{font-size:.78em;opacity:.7;text-transform:uppercase;letter-spacing:.04em}
.je-as-select,.je-as-input{background:rgba(0,0,0,.28);color:inherit;border:1px solid rgba(255,255,255,.14);border-radius:10px;padding:8px 10px;font:inherit;font-size:.95em;box-sizing:border-box;color-scheme:dark}
.je-as-select:focus,.je-as-input:focus{border-color:var(--je-as-accent);outline:none}
.je-as-select option{color:#000}
.je-as-filter{flex:1 1 180px}
.je-as-filter .je-as-input{width:100%}
.je-as-check,.je-as-switch{display:inline-flex;align-items:center;gap:8px;cursor:pointer;font-size:.92em}
.je-as-check input,.je-as-switch input{accent-color:var(--je-as-accent);width:18px;height:18px;margin:0}
.je-as-count{font-size:.82em;opacity:.6;margin-bottom:8px}
.je-as-hint{font-size:.85em;opacity:.7;margin:6px 0}
.je-as-list{display:flex;flex-direction:column;gap:6px}
.je-as-rel{display:flex;align-items:center;gap:10px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);border-radius:10px;padding:8px 10px}
.je-as-rel.je-as-rejected{opacity:.75}
.je-as-rel-main{min-width:0;flex:1 1 auto}
.je-as-rel-title{font-size:.9em;font-weight:500;line-height:1.35;overflow-wrap:anywhere;word-break:break-word}
.je-as-rel-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;margin-top:4px;font-size:.8em;opacity:.85}
.je-as-rel-rej{display:flex;align-items:flex-start;gap:4px;margin-top:4px;font-size:.78em;color:#f0b37e;overflow-wrap:anywhere}
.je-as-rel-rej .material-icons{font-size:15px}
.je-as-dim{opacity:.6}
.je-as-badge{background:color-mix(in srgb,var(--je-as-accent) 28%,transparent);border:1px solid color-mix(in srgb,var(--je-as-accent) 55%,transparent);border-radius:5px;padding:1px 6px;font-size:.78em;font-weight:600;white-space:nowrap}
.je-as-badge-ok{background:rgba(76,175,80,.25);border-color:rgba(76,175,80,.55);color:#b8f0ba}
.je-as-cf{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.14);border-radius:5px;padding:1px 6px;font-size:.78em;white-space:nowrap}
.je-as-grab{flex:none;width:42px;height:42px;padding:0;border-radius:10px}
.je-as-grab.je-as-grabbed{background:rgba(76,175,80,.55);border-color:rgba(76,175,80,.75)}
.je-as-more{display:flex;justify-content:center;margin-top:10px}
.je-as-section{margin-bottom:16px}
.je-as-section-title{font-size:.78em;text-transform:uppercase;letter-spacing:.04em;opacity:.6;margin:0 0 8px;font-weight:600}
.je-as-target{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px 12px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);border-radius:10px;padding:10px 12px;margin-bottom:6px}
.je-as-target-name{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0;font-weight:500;overflow-wrap:anywhere}
.je-as-errors{display:flex;flex-direction:column;gap:3px;font-size:.85em;opacity:.7;margin:6px 0 12px;overflow-wrap:anywhere}
.je-as-q{margin-bottom:10px}
.je-as-q-head{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font-size:.92em;margin-bottom:4px;overflow-wrap:anywhere}
.je-as-chip{border-radius:999px;padding:1px 8px;font-size:.78em;font-weight:600;color:#fff}
.je-as-bar{height:8px;border-radius:4px;background:rgba(255,255,255,.1);overflow:hidden}
.je-as-bar-fill{height:100%;background:var(--je-as-accent);transition:width .3s ease}
.je-as-q-meta{display:flex;flex-wrap:wrap;gap:4px 10px;margin-top:3px;font-size:.8em;opacity:.7}
.je-as-form{display:flex;flex-direction:column;gap:12px}
.je-as-form .je-as-select{width:100%}
.je-as-form-title{margin:0 0 4px;font-size:1em;font-weight:600}
.je-as-center{display:flex;align-items:center;justify-content:center;min-height:120px;text-align:center}
.je-as-spinner{width:32px;height:32px;border-radius:50%;border:3px solid rgba(255,255,255,.15);border-top-color:var(--je-as-accent);animation:je-as-spin .8s linear infinite}
@keyframes je-as-spin{to{transform:rotate(360deg)}}
.je-as-msg{display:flex;align-items:center;gap:8px;font-size:.95em;opacity:.85;padding:12px;overflow-wrap:anywhere}
.je-as-msg-error{color:#f2a09a;opacity:1}
.je-as-tv-picker{display:flex;flex-direction:column;gap:4px;margin-top:6px;padding:6px;border-radius:10px;background:rgba(0,0,0,.35)}
.je-as-tv-picker-option{background:rgba(255,255,255,.06);border:1px solid transparent;border-radius:8px;color:inherit;font:inherit;padding:8px 12px;text-align:left;cursor:pointer}
.je-as-tv-picker-option[aria-selected="true"]{border-color:var(--je-as-accent)}
.je-as-tv-picker-option:focus{background:var(--je-as-accent);color:var(--je-as-on-accent);outline:none}
@media (min-width:641px){.je-as-dialog .je-as-body{scroll-padding:12px}}
@media (max-width:640px){
.je-as-backdrop{padding:0;align-items:stretch}
.je-as-dialog{border-radius:0;width:100%;height:100%;max-height:none;border:none}
.je-as-head{padding:12px 12px 10px 16px}
.je-as-body{padding:12px 16px}
.je-as-status{padding:8px 16px}
.je-as-foot{padding:10px 16px calc(10px + env(safe-area-inset-bottom,0px))}
.je-as-btn,.je-as-x,.je-as-select,.je-as-input,.je-as-tv-picker-option{min-height:44px}
.je-as-grab{width:44px;height:44px}
.je-as-check,.je-as-switch{min-height:44px}
.je-as-target{flex-wrap:nowrap}
.je-as-target-name{flex:1 1 0}
.je-as-target>.je-as-switch,.je-as-target>.je-as-btn{flex:0 1 auto}
.je-as-toolbar{flex-direction:column;align-items:stretch}
.je-as-toolbar>.je-as-field{flex:0 0 auto}
.je-as-rel-meta{font-size:.76em}
}
@media (prefers-reduced-motion:reduce){
.je-as-backdrop,.je-as-dialog{animation:none}
.je-as-spinner{animation:none;border-top-color:rgba(255,255,255,.15);border-right-color:var(--je-as-accent)}
.je-as-bar-fill{transition:none}
}
`;
})(window.JellyfinEnhanced);
