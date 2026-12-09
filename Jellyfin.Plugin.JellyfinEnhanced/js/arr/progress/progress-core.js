// /js/arr/progress/progress-core.js
//
// Download progress and arrival pickup, shared core (administrators only, behind
// Search & Manage): the gates, the calls to the admin-only
// /JellyfinEnhanced/arr/progress routes (contract v1: R1 progress batch, R2
// rev, R3 item, R4 arrival), each answer classified into one outcome (ok,
// gone, disabled, unavailable), the one `rev` poller cards and the details
// page share, and the ring drawn over a title's artwork (D95): a ring with the
// percentage while downloading, a spinning ring when the percentage is not
// known, a full ring that pulses gently while almost ready, nothing once it is
// ready. A re-download of a title that already has a file (upgrade) shows the
// same ring without dimming the artwork. A percentage change updates the ring
// in place (no new nodes).
//
// Everything lives on JE.arrProgress. The surfaces are progress-cards.js,
// progress-details.js and arrival.js (same group); progress-styles.js starts
// them. Nothing the server sends goes into the page as HTML: the routes carry
// no titles, and the ring's words are en.json strings set through textContent.
(function (JE) {
    'use strict';

    const LOG = '🪼 Jellyfin Enhanced [arr progress]:';
    const LIBRARY_ID = /^[0-9a-f]{32}$/;
    const MODES = new Set(['pct', 'busy', 'almost', 'delayed', 'paused', 'unavailable', 'warning']);
    const ICONS = { busy: 'download', almost: 'hourglass_bottom', delayed: 'schedule', paused: 'pause', unavailable: 'cloud_off', warning: 'warning' };
    const RING_R = 15.5;
    const CIRCUMFERENCE = 2 * Math.PI * RING_R;

    /** Pauses and limits in ms (tests shorten them). */
    const timing = {
        /** Per-request timeout of every progress route. */
        request: 15000,
        /** Fallback re-poll when an answer carries no usable `next`. */
        fallbackNext: 30000,
        /** Shortest and longest re-poll the client accepts from a `next`. */
        minNext: 2000,
        maxNext: 300000,
        /** Pauses before asking `rev` again after a failed read (the last one repeats). */
        revRetry: [5000, 15000, 60000],
        /** After an item-menu write, `rev` is asked this often (ms) for `hurryFor` ms: the arr lists a new grab within seconds. */
        hurryNext: 3000,
        hurryFor: 60000
    };

    /**
     * Features the server answered as switched off (404 code "disabled") in this sign-in; the
     * public config read at boot may be older than the admin's change.
     */
    const off = { ring: false, arrival: false };
    /** Callbacks told when a feature turns out to be off ({ring, arrival}). */
    const offListeners = new Map();
    /** Bumped on a user switch: answers asked for before are dropped. */
    let generation = 0;

    /**
     * An item id in one form (32 hex, lower case, no dashes), or ''.
     * @param {*} id Id.
     * @returns {string} Id.
     */
    function norm(id) {
        return typeof id === 'string' ? id.replace(/-/g, '').toLowerCase() : '';
    }

    /**
     * A Jellyfin library item id, normalised, or null.
     * @param {*} id Candidate.
     * @returns {string|null} Id.
     */
    function libraryId(id) {
        const n = norm(id);
        return LIBRARY_ID.test(n) ? n : null;
    }

    /**
     * The signed-in user is an administrator (server-computed setting; a UX gate only, the routes refuse others).
     * @returns {boolean} Admin.
     */
    function isAdmin() {
        return JE.helpers?.isAdmin?.() === true || JE.currentSettings?.isAdmin === true;
    }

    /**
     * True when the download ring is on: administrator, and the server's derived switch
     * (Search & Manage on, the ring switch on, an enabled instance).
     * @returns {boolean} On.
     */
    function ringOn() {
        return !off.ring && isAdmin() && JE.pluginConfig?.ArrProgressActive === true;
    }

    /**
     * True when arrival pickup (and the in-place refresh of an open page) is on.
     * @returns {boolean} On.
     */
    function arrivalOn() {
        return !off.arrival && isAdmin() && JE.pluginConfig?.ArrArrivalActive === true;
    }

    /**
     * True when either feature is on (the load gate of every surface).
     * @returns {boolean} On.
     */
    function active() {
        return ringOn() || arrivalOn();
    }

    /**
     * Records that the server has a feature switched off and tells the surfaces.
     * @param {{ring?: boolean, arrival?: boolean}} which Features found off.
     * @returns {void}
     */
    function markOff(which) {
        let changed = false;
        if (which.ring && !off.ring) { off.ring = true; changed = true; }
        if (which.arrival && !off.arrival) { off.arrival = true; changed = true; }
        if (!changed) return;
        for (const fn of offListeners.values()) {
            try { fn({ ...off }); } catch (err) { console.warn(LOG, 'a surface failed to stop:', err); }
        }
    }

    /**
     * Registers a surface to be told when a feature turns out to be off.
     * @param {string} name Surface name (one callback per name).
     * @param {(off: {ring: boolean, arrival: boolean}) => void} fn Callback.
     * @returns {void}
     */
    function onOff(name, fn) {
        offListeners.set(name, fn);
    }

    /**
     * One admission rule for asynchronous answers: the same user (session epoch) and no reset since.
     * @returns {() => boolean} True while the answer still belongs to the page's session.
     */
    function responseGuard() {
        const at = generation;
        const epoch = JE.session?.getEpoch?.();
        return () => at === generation && (epoch === undefined || typeof JE.session?.isCurrent !== 'function' || JE.session.isCurrent(epoch));
    }

    /**
     * The outcome of a failed call, per the contract's outcome table: a 404 that carries code
     * "gone" is gone; any other 404 (code "disabled", or a server without these routes) and a 403
     * are disabled; the caller's own abort is aborted; everything else (5xx, network, timeout, 400)
     * is unavailable.
     * @param {*} err The error api-client threw.
     * @param {AbortSignal} [signal] The caller's signal.
     * @returns {'gone'|'disabled'|'aborted'|'unavailable'} Outcome.
     */
    function classify(err, signal) {
        if (signal?.aborted) return 'aborted';
        const status = err?.status;
        const code = err?.responseJSON?.code;
        if (status === 404) return code === 'gone' ? 'gone' : 'disabled';
        if (status === 403) return 'disabled';
        return 'unavailable';
    }

    /**
     * One call to a progress route. Never throws.
     * @param {string} path Path under /JellyfinEnhanced.
     * @param {{method?: string, body?: *, signal?: AbortSignal, priority?: 'low'}} [options] Options.
     * @returns {Promise<{outcome: 'ok'|'gone'|'disabled'|'aborted'|'unavailable', data: *}>} Outcome and body.
     */
    async function call(path, options = {}) {
        const api = JE.core?.api;
        if (!api || typeof api.plugin !== 'function') return { outcome: 'unavailable', data: null };
        try {
            const data = await api.plugin(path, {
                method: options.method || 'GET',
                ...(options.body !== undefined ? { body: options.body } : {}),
                ...(options.signal ? { signal: options.signal } : {}),
                ...(options.priority ? { priority: options.priority } : {}),
                skipRetry: true,
                skipCache: true,
                timeoutMs: timing.request
            });
            return data && typeof data === 'object' ? { outcome: 'ok', data } : { outcome: 'unavailable', data: null };
        } catch (err) {
            return { outcome: classify(err, options.signal), data: err?.responseJSON || null };
        }
    }

    /**
     * Seconds from an answer's `next`, as ms within the accepted range; null when it has none.
     * @param {*} next Seconds.
     * @returns {number|null} Ms.
     */
    function nextMs(next) {
        if (typeof next !== 'number' || !Number.isFinite(next) || next <= 0) return null;
        return Math.min(timing.maxNext, Math.max(timing.minNext, Math.round(next * 1000)));
    }

    /**
     * One call to a progress route on behalf of the session that asked. An answer that lands
     * after a user or server switch changes nothing kept for the session after it: it neither
     * switches features off nor touches `rev`, and comes back as "aborted" (every caller drops it).
     * The `rev` an R1/R3 answer was drawn at is noted (noteRev); the R2 poller handles its own.
     * @param {string} path Path under /JellyfinEnhanced.
     * @param {Object} options Options for call().
     * @param {{ring?: boolean, arrival?: boolean}} offWhenDisabled Features a "disabled" answer switches off.
     * @param {boolean} [ownRev] The answer is R2's (readRev records its `rev`).
     * @returns {Promise<{outcome: string, data: *}>} Answer.
     */
    async function sessionCall(path, options, offWhenDisabled, ownRev) {
        const current = responseGuard();
        const answer = await call(path, options);
        if (!current()) return { outcome: 'aborted', data: null };
        if (answer.outcome === 'disabled') markOff(offWhenDisabled);
        if (answer.outcome === 'ok' && !ownRev) noteRev(answer.data.rev);
        return answer;
    }

    /**
     * R1: progress of up to 200 cards (low priority). A "disabled" answer switches the ring off.
     * @param {string[]} ids Item ids (1..200).
     * @returns {Promise<{outcome: string, data: {rev: string, next: number, items: Array<{id: string, mode: string, pct: number|null, upgrade: boolean}>}|null}>} Answer.
     */
    function fetchProgress(ids) {
        return sessionCall('/arr/progress', { method: 'POST', body: { ids: ids.slice(0, 200) }, priority: 'low' }, { ring: true });
    }

    /**
     * R2: the server's current `rev` and when to ask again. A "disabled" answer switches both features off.
     * @returns {Promise<{outcome: string, data: {rev: string, next: number}|null}>} Answer.
     */
    function fetchRev() {
        return sessionCall('/arr/progress/rev', { priority: 'low' }, { ring: true, arrival: true }, true);
    }

    /**
     * R3: one item's arrival facts (and progress). A "disabled" answer switches both features off.
     * @param {string} id Item id.
     * @param {AbortSignal} [signal] Abort signal.
     * @returns {Promise<{outcome: string, data: Object|null}>} Answer.
     */
    function fetchItem(id, signal) {
        return sessionCall(`/arr/progress/item/${encodeURIComponent(id)}`, { signal }, { ring: true, arrival: true });
    }

    /**
     * R4: the item a page whose item is gone should show now. A "disabled" answer switches arrival off.
     * @param {string} itemId The item the page showed.
     * @param {string|null} parentId Its parent from the last R3 read.
     * @param {string|null} key Its key from the last R3 read.
     * @returns {Promise<{outcome: string, data: {openItemId: string|null}|null}>} Answer.
     */
    function fetchArrival(itemId, parentId, key) {
        const q = [`itemId=${encodeURIComponent(itemId)}`];
        if (parentId) q.push(`parentId=${encodeURIComponent(parentId)}`);
        if (key) q.push(`key=${encodeURIComponent(key)}`);
        return sessionCall(`/arr/progress/arrival?${q.join('&')}`, {}, { arrival: true });
    }

    // ── The shared `rev` poller ───────────────────────────────────────────────

    /** Surfaces following `rev`: name -> { wanted(): boolean, busy?(): boolean, changed(rev): void }. */
    const revListeners = new Map();
    /**
     * The `rev` the last R2 read answered, or before the first one the first R1/R3 answer's
     * (null: none yet). A change of it means something may differ from what a surface drew.
     */
    let lastRev = null;
    /** The `rev`s R1/R3 answers were drawn at since the last R2 answer (the next one is checked against each). */
    const drawnRevs = new Set();
    let revTimer = null;
    let revDue = 0;
    let revFailures = 0;
    /** The pace the last good R2 answer asked for (ms), or null before one. */
    let revEvery = null;
    let revReading = false;
    let visibilityBound = false;
    let hurryUntil = 0;

    /**
     * Notes the `rev` an R1/R3 answer was drawn at; the first one of a sign-in is held until R2
     * answers. Neither the order requests were made in nor the order answers land in tells
     * which of two `rev`s is newer: api-client's lanes reorder requests before they go out (a
     * normal one before low ones, the current page's before an earlier page's), the server reads
     * `rev` when it serves each, and `rev` is opaque. So the next R2 answer is compared with
     * every `rev` drawn since the last one: whichever was older, a surface drew something that
     * may differ from the server's state, and every surface reads again (see readRev).
     * @param {*} rev Rev.
     * @returns {void}
     */
    function noteRev(rev) {
        if (typeof rev !== 'string' || !rev) return;
        if (lastRev === null) lastRev = rev;
        drawnRevs.add(rev);
    }

    /**
     * True when a surface wants `rev` followed now; with `orBusy`, also when a surface has a read
     * of its own out (it may want `rev` again once that read is answered, and nothing else would
     * restart the poller then).
     * @param {boolean} [orBusy] Count a surface whose read is out.
     * @returns {boolean} Wanted.
     */
    function revWanted(orBusy) {
        if (!active()) return false;
        for (const listener of revListeners.values()) {
            try { if (listener.wanted() || (orBusy && listener.busy?.())) return true; } catch { /* a broken surface wants nothing */ }
        }
        return false;
    }

    /**
     * Asks `rev` again in `wait` ms, or sooner when already due sooner.
     * @param {number} wait Ms.
     * @returns {void}
     */
    function scheduleRev(wait) {
        const due = Date.now() + Math.max(0, wait);
        if (revTimer && revDue <= due) return;
        clearTimeout(revTimer);
        revDue = due;
        revTimer = setTimeout(() => {
            revTimer = null;
            readRev();
        }, Math.max(0, wait));
    }

    /**
     * Reads `rev` (only while a surface wants it, or has a read of its own out, and the tab is
     * shown) and tells every surface when it changed, or when an R1/R3 answer since the last
     * read was drawn at another `rev` (noteRev): the ones following it, and the ones with a read
     * of their own still out (its answer may have been made before the change, and this change
     * is not seen again).
     * @returns {Promise<void>}
     */
    async function readRev() {
        if (revReading || !revWanted(true)) return;
        if (document.hidden) return; // visibilitychange asks again
        revReading = true;
        const at = generation;
        const current = responseGuard();
        let answer;
        try {
            answer = await fetchRev();
        } finally {
            // A reset cleared the flag for the new session, whose own read may be out now.
            if (at === generation) revReading = false;
        }
        if (!current()) return;
        if (answer.outcome === 'ok' && typeof answer.data.rev === 'string') {
            revFailures = 0;
            const rev = answer.data.rev;
            // A change since the last R2 answer, or an R1/R3 answer drawn at another rev since.
            const changed = lastRev !== null && (rev !== lastRev || [...drawnRevs].some(drawn => drawn !== rev));
            lastRev = rev;
            drawnRevs.clear();
            revEvery = nextMs(answer.data.next);
            if (changed) {
                for (const listener of [...revListeners.values()]) {
                    try { if (listener.wanted() || listener.busy?.()) listener.changed(rev); } catch (err) { console.warn(LOG, 'a surface failed to follow a change:', err); }
                }
            }
            // A change usually starts a surface's own read, so it wants nothing at this moment.
            if (revWanted(true)) {
                const wait = nextMs(answer.data.next) ?? timing.fallbackNext;
                scheduleRev(Date.now() < hurryUntil ? Math.min(wait, timing.hurryNext) : wait);
            }
            return;
        }
        if (answer.outcome !== 'unavailable') return; // disabled: everything stopped
        revFailures++;
        if (revWanted(true)) scheduleRev(timing.revRetry[Math.min(revFailures, timing.revRetry.length) - 1]);
    }

    /**
     * Follows `rev` for a surface. `wanted` says whether it follows `rev` now (it keeps the poller
     * running); `busy`, when given, whether a read of its own is out, so a change seen meanwhile
     * still reaches it.
     * @param {string} name Surface name.
     * @param {{wanted: () => boolean, busy?: () => boolean, changed: (rev: string) => void}} listener Listener.
     * @returns {void}
     */
    function watchRev(name, listener) {
        revListeners.set(name, listener);
        if (!visibilityBound) {
            visibilityBound = true;
            document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleRev(0); });
        }
    }

    /**
     * A surface has something to follow now: `rev` is asked within `wait` ms (whether anyone
     * still wants it is checked then, so a surface may call this before it settles). A poll
     * that found nobody wanting `rev` stopped the poller, so a surface that starts following
     * again calls this (a card repainted from a cached answer included).
     * @param {number|null} [wait] Ms (when omitted: the pace of the last `rev` answer, else the fallback).
     * @returns {void}
     */
    function kickRev(wait) {
        if (active()) scheduleRev(wait ?? revEvery ?? timing.fallbackNext);
    }

    /**
     * An item-menu write may have started a download: `rev` is asked every `hurryNext` ms for
     * the next `hurryFor` ms, sooner than the answers' `next`.
     * @returns {void}
     */
    function hurry() {
        hurryUntil = Date.now() + timing.hurryFor;
        kickRev(timing.hurryNext);
    }

    // ── The artwork ring (D95) ────────────────────────────────────────────────

    /**
     * Translates a key with {name} parameters.
     * @param {string} key en.json key.
     * @param {Object<string, string|number>} [params] Parameters.
     * @returns {string} Text.
     */
    function tr(key, params) {
        const out = typeof JE.t === 'function' ? JE.t(key, params) : key;
        if (typeof out !== 'string') return key;
        return params ? Object.entries(params).reduce((s, [k, v]) => s.split(`{${k}}`).join(String(v)), out) : out;
    }

    /**
     * Creates an element with a class and optional text.
     * @param {string} tag Tag.
     * @param {string} [cls] Class names.
     * @param {string} [text] Text content.
     * @returns {HTMLElement} Element.
     */
    function el(tag, cls, text) {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text != null) e.textContent = text;
        return e;
    }

    /**
     * A material icon span.
     * @param {string} name Icon name.
     * @param {string} [cls] Extra class.
     * @returns {HTMLElement} Span.
     */
    function icon(name, cls) {
        const s = el('span', `material-icons${cls ? ' ' + cls : ''}`, name);
        s.setAttribute('aria-hidden', 'true');
        return s;
    }

    /**
     * What a progress answer draws, without building anything: null when nothing is in flight.
     * A `pct` without a usable percentage draws as `busy`.
     * @param {{mode?: string, pct?: number|null, upgrade?: boolean}|null} progress Progress.
     * @returns {{mode: 'pct'|'busy'|'almost'|'delayed'|'paused'|'unavailable'|'warning', pct: number|null, upgrade: boolean}|null} Spec.
     */
    function artworkSpec(progress) {
        if (!progress || !MODES.has(progress.mode)) return null;
        const raw = progress.mode === 'pct' ? progress.pct : null;
        const pct = typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.min(100, Math.round(raw))) : null;
        const mode = progress.mode === 'pct' && pct === null ? 'busy' : progress.mode;
        return { mode, pct: mode === 'pct' ? pct : null, upgrade: progress.upgrade === true };
    }

    /**
     * The ring's state as one string (a repaint with the same one touches nothing).
     * @param {{mode: string, pct: number|null, upgrade: boolean}} spec Spec.
     * @returns {string} Signature.
     */
    function specSignature(spec) {
        return `${spec.mode === 'pct' ? `pct:${spec.pct}` : spec.mode}${spec.upgrade ? ':upgrade' : ''}`;
    }

    /**
     * The ring's class list.
     * @param {{mode: string, upgrade: boolean}} spec Spec.
     * @returns {string} Classes.
     */
    function specClass(spec) {
        return `je-arr-art je-arr-art-${spec.mode}${spec.upgrade ? ' je-arr-art-upgrade' : ''}`;
    }

    /**
     * The words a screen reader gets for the ring.
     * @param {{mode: string, pct: number|null}} spec Spec.
     * @returns {string} Label.
     */
    function specLabel(spec) {
        if (spec.mode === 'almost') return tr('arr_progress_almost');
        if (spec.mode === 'delayed') return tr('downloads_status_delayed');
        if (spec.mode === 'paused') return tr('downloads_status_paused');
        if (spec.mode === 'unavailable') return tr('downloads_status_client_unavailable');
        if (spec.mode === 'warning') return tr('arr_progress_warning');
        return spec.mode === 'pct' ? tr('arr_progress_pct', { pct: spec.pct }) : tr('arr_progress_busy');
    }

    /**
     * The bar's dash pattern for a spec.
     * @param {{mode: string, pct: number|null}} spec Spec.
     * @returns {string} stroke-dasharray.
     */
    function dash(spec) {
        const value = spec.mode === 'pct' ? spec.pct : spec.mode === 'busy' ? 25 : 100;
        return `${(CIRCUMFERENCE * value / 100).toFixed(1)} ${CIRCUMFERENCE.toFixed(1)}`;
    }

    /**
     * Builds the ring overlay for a progress answer (null when nothing is in flight). Absolutely
     * positioned over its host, so nothing moves; it never takes a click.
     * @param {Object|null} progress Progress.
     * @returns {HTMLElement|null} Overlay.
     */
    function buildArtworkProgress(progress) {
        const spec = artworkSpec(progress);
        if (!spec) return null;
        const wrap = el('div', specClass(spec));
        wrap.dataset.jeArrArt = specSignature(spec);
        wrap.setAttribute('role', 'img');
        wrap.setAttribute('aria-label', specLabel(spec));
        const holder = el('div', 'je-arr-art-ring');
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 36 36');
        svg.setAttribute('aria-hidden', 'true');
        const track = document.createElementNS(ns, 'circle');
        track.setAttribute('class', 'je-arr-art-track');
        const bar = document.createElementNS(ns, 'circle');
        bar.setAttribute('class', 'je-arr-art-bar');
        for (const c of [track, bar]) {
            c.setAttribute('cx', '18');
            c.setAttribute('cy', '18');
            c.setAttribute('r', String(RING_R));
        }
        bar.setAttribute('stroke-dasharray', dash(spec));
        svg.appendChild(track);
        svg.appendChild(bar);
        holder.appendChild(svg);
        const label = el('span', 'je-arr-art-text');
        label.setAttribute('aria-hidden', 'true');
        if (spec.mode === 'pct') label.textContent = `${spec.pct}%`;
        else label.appendChild(icon(ICONS[spec.mode], 'je-arr-art-icon'));
        holder.appendChild(label);
        wrap.appendChild(holder);
        return wrap;
    }

    /**
     * Draws, updates or removes the ring on an artwork host. An existing ring is changed in
     * place (class, label, dash, text): a percentage change makes no new nodes, and the same
     * state touches nothing.
     * @param {Element} host Artwork host (positioned).
     * @param {Object|null} progress Progress, or null to remove.
     * @returns {boolean} True when the host shows a ring.
     */
    function paintArtwork(host, progress) {
        const old = host.querySelector(':scope > .je-arr-art');
        const spec = artworkSpec(progress);
        if (!spec) {
            old?.remove();
            return false;
        }
        const signature = specSignature(spec);
        if (old?.dataset.jeArrArt === signature) return true;
        if (!old) {
            host.appendChild(buildArtworkProgress(progress));
            return true;
        }
        const priorMode = old.dataset.jeArrArt.split(':')[0];
        old.className = specClass(spec);
        old.dataset.jeArrArt = signature;
        old.setAttribute('aria-label', specLabel(spec));
        old.querySelector('.je-arr-art-bar')?.setAttribute('stroke-dasharray', dash(spec));
        const label = old.querySelector('.je-arr-art-text');
        if (label) {
            if (spec.mode === 'pct') {
                const text = `${spec.pct}%`;
                if (priorMode === 'pct' && label.firstChild?.nodeType === 3) label.firstChild.nodeValue = text;
                else label.textContent = text;
            } else if (priorMode !== spec.mode) {
                label.replaceChildren(icon(ICONS[spec.mode], 'je-arr-art-icon'));
            }
        }
        return true;
    }

    /**
     * Forgets everything kept for the signed-in user (a user switch).
     * @returns {void}
     */
    function reset() {
        generation++;
        off.ring = false;
        off.arrival = false;
        lastRev = null;
        drawnRevs.clear();
        revReading = false;
        revFailures = 0;
        revEvery = null;
        clearTimeout(revTimer);
        revTimer = null;
        revDue = 0;
        hurryUntil = 0;
    }

    JE.session?.onUserChange?.('arr-progress-core', reset);

    JE.arrProgress = {
        timing, norm, libraryId, isAdmin, ringOn, arrivalOn, active, onOff, markOff, responseGuard,
        fetchProgress, fetchRev, fetchItem, fetchArrival, nextMs,
        watchRev, kickRev, hurry, readRev, lastRev: () => lastRev,
        tr, el, icon, artworkSpec, buildArtworkProgress, paintArtwork, reset
    };
})(window.JellyfinEnhanced);
