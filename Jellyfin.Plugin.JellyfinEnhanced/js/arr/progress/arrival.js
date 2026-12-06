// /js/arr/progress/arrival.js
//
// Arrival pickup on an open details page (administrators only): once a Sonarr
// or Radarr import lands in Jellyfin, the page the viewer has open becomes the
// playable one by itself, ported from #939's status-arrival.js.
//   - Movie or episode, same item: when the item becomes ready, gains a version
//     or has its file replaced (R3's ready / versions / fp), Jellyfin redraws its
//     own page (JE's item cache refreshed, then the view's own hide and show
//     events with isRestored false, heard by the page only); the viewer's scroll
//     position and focus stay, and the redraw counts only once Jellyfin's version
//     picker lists the new versions (tried a few times).
//   - Movie or episode, item gone (R3 404 "gone"): the arrival route (R4) names
//     its successor, which the page moves to in the same history entry, after
//     checking the viewer can open it; none: the page stays as it is.
//   - Season or series: ONE coalesced redraw per view visit once more episodes are
//     ready, or once Jellyfin removed one of its rows (the episode a renamed upgrade
//     replaced, with as many ready); a burst waits to settle, never past a cap, and
//     there is never another on that visit.
// Triggers: each R3 read progress-details.js hands over, and Jellyfin's own
// LibraryChanged message about the page's item, season or series. A change
// waits while the viewer types, plays, presses or has a dialog open, is checked
// again right before it happens, and is dropped when the viewer leaves the page
// or the user changes. The baseline is what the view was last drawn with: the
// first read of a new view, or, for a view Jellyfin restores with Back (drawn
// as it was, without reading its item again), what JE recorded for it, so a
// restored view catches up once on what arrived while the viewer was away.
(function (JE) {
    'use strict';

    /** Pauses in ms (tests shorten them). */
    const timing = {
        /** Jellyfin messages close together make one read. */
        probe: 1200,
        /** How soon a held change looks again whether the viewer is still busy. */
        recheck: 1000,
        /** After a redraw, when Jellyfin has drawn its page again (JE's page handlers then run on it). */
        settle: 1500,
        /** Least time between two redraws of one page. */
        gap: 15000,
        /** A movie or episode redraw that Jellyfin's version picker doesn't reflect is tried at most this often per change. */
        redrawTries: 3,
        /** A season or series page redraws once its count has stopped changing for this long. */
        batch: 6000,
        /** The longest a season or series page waits for its arrivals to settle, from the first one. */
        batchMax: 30000,
        /** After the item a page showed is gone with no successor yet, when to look again; then the page gives up. */
        lost: [1500, 4000, 10000, 30000]
    };
    const NOT_TYPING = new Set(['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'color', 'file', 'image', 'hidden']);
    const DIALOGS = '.dialogContainer .dialog, .dialog.opened, [role="dialog"], [aria-modal="true"], .actionSheet, #jellyfin-enhanced-panel';
    /** Viewer actions that mean they moved the page themselves (their scroll position is theirs to keep). */
    const INTENTS = ['wheel', 'touchmove', 'keydown', 'mousedown'];
    /** Presses that may move focus without a mousedown (a tap): with INTENTS, the viewer's focus is theirs to keep. */
    const PRESSES = ['pointerdown', 'touchstart'];
    /**
     * Pointer hover and movement: jellyfin-web focuses what the pointer is over in the TV layout
     * (mouseManager, any TV browser with a pointer), so with INTENTS the viewer's focus is theirs to keep.
     */
    const HOVERS = ['pointermove', 'mousemove', 'pointerover', 'mouseover'];
    const FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
    const KEYS_KEPT = 50;

    /**
     * The page followed now: { view, id, key, parent, kind, base, pending, timer, probeTimer, lostTimer,
     * lostTries, libraryDue, checking, reloadedAt, tried, parents, refreshed, truth, drawing, failures, abandoned,
     * latest, pickerSeen, settleTimer, endSettle, refreshing, epoch }.
     * @type {Object|null}
     */
    let page = null;
    /** Counts the pages followed (a check that answers after the page changed is dropped). */
    let generation = 0;
    /** Jellyfin's message subscription: { client, off }. */
    let socket = null;
    /** Pointer ids held on screen, plus a quiet period after scrolling/release. */
    const pressed = new Set();
    let interactingUntil = 0;
    let touching = false;
    let stopInteraction = null;
    /**
     * The key and parent each item's page read last (item id -> {key, parent}): a page shown again
     * after its item was deleted (the viewer was elsewhere meanwhile) still finds its successor.
     * @type {Map<string, {key: string|null, parent: string|null}>}
     */
    const keys = new Map();
    /**
     * What each details view was last drawn with (view -> {id, base, reloadedAt, removed}). Jellyfin restores a
     * view it showed before as it was drawn, without reading its item again (Back from an episode to its
     * season): that view's first read is compared with this, not taken as what it shows.
     * @type {WeakMap<HTMLElement, {id: string, base: Object, reloadedAt: number, removed: number}>}
     */
    let drawn = new WeakMap();
    /**
     * The last time Jellyfin removed something from each folder (folder id -> a running number, the most
     * recent 50): a season or series view drawn before its folder's last removal still shows the row
     * Jellyfin removed (an episode a renamed upgrade replaced), even with as many episodes ready.
     * @type {Map<string, number>}
     */
    const removals = new Map();
    let removalCount = 0;

    /**
     * Normalised item id.
     * @param {*} id Id.
     * @returns {string} Id or ''.
     */
    function norm(id) {
        return JE.arrProgress.norm(id);
    }

    /**
     * Records pointer, touch and scroll activity (passively; nothing is cancelled). Only the window
     * losing focus ends a press (its release goes elsewhere); an element losing focus to a press,
     * which the capture listener hears too, does not.
     * @returns {void}
     */
    function trackInteraction() {
        if (stopInteraction) return;
        const bindings = [];
        const bind = (type, fn) => {
            window.addEventListener(type, fn, { capture: true, passive: true });
            bindings.push([type, fn]);
        };
        const quiet = () => { interactingUntil = Date.now() + 350; };
        bind('pointerdown', e => { pressed.add(e.pointerId); });
        for (const type of ['pointerup', 'pointercancel']) bind(type, e => { pressed.delete(e.pointerId); quiet(); });
        bind('touchstart', () => { touching = true; });
        for (const type of ['touchend', 'touchcancel']) bind(type, e => { touching = !!e.touches?.length; quiet(); });
        bind('mousedown', () => { pressed.add('mouse'); });
        bind('mouseup', () => { pressed.delete('mouse'); quiet(); });
        for (const type of ['scroll', 'wheel']) bind(type, quiet);
        bind('blur', (e) => {
            if (e.target !== window) return;
            pressed.clear();
            touching = false;
            quiet();
        });
        stopInteraction = () => {
            for (const [type, fn] of bindings) window.removeEventListener(type, fn, { capture: true });
            stopInteraction = null;
            pressed.clear();
            touching = false;
            interactingUntil = 0;
        };
    }

    /**
     * The query of the details URL shown now.
     * @returns {URLSearchParams} Parameters.
     */
    function hashParams() {
        try {
            return new URLSearchParams((window.location.hash || '').split('?')[1] || '');
        } catch {
            return new URLSearchParams();
        }
    }

    /**
     * The id of the details page in the URL, or null.
     * @returns {string|null} Id.
     */
    function hashId() {
        return /details/i.test(window.location.hash || '') ? hashParams().get('id') : null;
    }

    /**
     * True when an element is on screen: in the page, not hidden by Jellyfin's classes or
     * attributes, and (where the browser lays pages out) with a box.
     * @param {Element|null} n Element.
     * @returns {boolean} Shown.
     */
    function visible(n) {
        if (!n || !n.isConnected || n.closest('.hide, [hidden], [aria-hidden="true"]')) return false;
        const style = window.getComputedStyle ? window.getComputedStyle(n) : null;
        if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
        const laidOut = document.body && document.body.getClientRects().length > 0;
        return !laidOut || n.getClientRects().length > 0;
    }

    /**
     * Why the page can't change under the viewer right now, or null: pressing or scrolling,
     * typing in a field, a dialog, sheet or menu open (Jellyfin's or JE's), or something playing.
     * @returns {'interaction'|'typing'|'dialog'|'playing'|null} Reason.
     */
    function busy() {
        if (pressed.size || touching || Date.now() < interactingUntil) return 'interaction';
        const a = document.activeElement;
        if (a && a !== document.body && (a.isContentEditable || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT'
            || (a.tagName === 'INPUT' && !NOT_TYPING.has(String(a.type || 'text').toLowerCase())))) return 'typing';
        if ([...document.querySelectorAll(DIALOGS)].some(visible)) return 'dialog';
        const bar = document.querySelector('.nowPlayingBar');
        if ((bar && !bar.classList.contains('nowPlayingBar-hidden') && visible(bar))
            || [...document.querySelectorAll('.videoPlayerContainer, #videoOsdPage')].some(visible)) return 'playing';
        return null;
    }

    /**
     * What an R3 read says is available: a movie or episode is ready or not, in how many versions
     * and which (`set`: the server's fingerprint, so a replaced file or a swapped version is a change
     * too); a season or series has so many ready episodes.
     * @param {Object} read R3 answer.
     * @returns {{ready: boolean, count: number|null, versions: number|null, set: string|null, at: number}} Signature.
     */
    function signature(read) {
        if (read.kind === 'season' || read.kind === 'series') {
            const count = read.readyEpisodes;
            return { ready: false, count: Number.isFinite(count) ? count : null, versions: null, set: null, at: Date.now() };
        }
        const ready = read.ready === true;
        const versions = ready && Number.isFinite(read.versions) ? read.versions : null;
        const set = versions != null && typeof read.fp === 'string' && read.fp ? read.fp : null;
        return { ready, count: null, versions, set, at: Date.now() };
    }

    /**
     * True when `now` names another set of versions than `before` with as many of them (a same-path
     * replacement, or a removal and an arrival that keep the count).
     * @param {{versions: number|null, set: string|null}} now Signature now.
     * @param {{versions: number|null, set: string|null}} before Signature the page was drawn with.
     * @returns {boolean} Another set.
     */
    function otherSet(now, before) {
        return now.versions != null && now.versions === before.versions && now.set != null && before.set != null && now.set !== before.set;
    }

    /**
     * True when `now` has more of the title than `before`: it arrived, more episodes did, or Jellyfin added a version.
     * @param {Object} now Signature now.
     * @param {Object} before Signature the page was drawn with.
     * @returns {boolean} More.
     */
    function more(now, before) {
        return (now.ready && !before.ready) || (now.count != null && before.count != null && now.count > before.count)
            || (now.versions != null && before.versions != null && now.versions > before.versions);
    }

    /**
     * True when `now` is something the page doesn't show yet.
     * @param {Object} now Signature now.
     * @param {Object} before Signature the page was drawn with.
     * @returns {boolean} Changed.
     */
    function differs(now, before) {
        return more(now, before) || otherSet(now, before);
    }

    /**
     * True when two signatures say the same.
     * @param {Object} a Signature.
     * @param {Object} b Signature.
     * @returns {boolean} Same.
     */
    function same(a, b) {
        return !!a && !!b && a.ready === b.ready && a.count === b.count && a.versions === b.versions && !otherSet(a, b);
    }

    /**
     * The signature with the most of the title of two.
     * @param {Object} a Signature.
     * @param {Object} b Signature.
     * @returns {Object} The higher.
     */
    function higher(a, b) {
        const counts = [a.count, b.count].filter(n => n != null);
        const versions = [a.versions, b.versions].filter(n => n != null);
        const from = (b.versions ?? -1) >= (a.versions ?? -1) ? b : a;
        return { ready: a.ready || b.ready, count: counts.length ? Math.max(...counts) : null, versions: versions.length ? Math.max(...versions) : null, set: from.set ?? null, at: from.at ?? 0 };
    }

    /**
     * True for a season or series page.
     * @param {Object} state Page state.
     * @returns {boolean} A list page.
     */
    function listPage(state) {
        return state.kind === 'season' || state.kind === 'series';
    }

    /**
     * The page state for a details view and its item: the one followed now, or a new one (the old
     * one, with whatever it was waiting to do, is dropped). A new one for a view drawn before with
     * the same item starts from what it was drawn with (a view Jellyfin restored).
     * @param {HTMLElement} view Details page.
     * @param {string} itemId Its item id.
     * @returns {Object|null} Page state.
     */
    function follow(view, itemId) {
        if (!view || !itemId) return null;
        if (page && page.view === view && page.id === itemId) return page;
        drop();
        const known = keys.get(norm(itemId));
        const last = drawn.get(view);
        const shownBefore = last && last.id === itemId ? last : null;
        const removedSince = !!shownBefore && (removals.get(norm(itemId)) || 0) > (shownBefore.removed || 0);
        const state = {
            view, id: itemId, key: known?.key || null, parent: known?.parent || null, kind: null,
            base: shownBefore?.base || null, pending: null, timer: null, probeTimer: null, lostTimer: null, lostTries: 0, libraryDue: false, checking: false,
            reloadedAt: shownBefore?.reloadedAt || 0, tried: new Set(), parents: new Set([norm(itemId)]), refreshed: false, truth: null,
            drawing: null, failures: null, abandoned: null, latest: null, pickerSeen: false,
            settleTimer: null, endSettle: null, refreshing: false, epoch: JE.session?.getEpoch?.(), removedSince
        };
        page = state;
        trackInteraction();
        state.onHide = () => { if (page === state && !state.refreshing) drop(); };
        view.addEventListener('viewbeforehide', state.onHide);
        generation++;
        listen();
        learnParents(state);
        return state;
    }

    /**
     * Learns the page item's season and series, whose LibraryChanged entries also concern it.
     * @param {Object} state Page state.
     * @returns {void}
     */
    function learnParents(state) {
        if (typeof JE.helpers?.getItemCached !== 'function') return;
        let read;
        try {
            read = JE.helpers.getItemCached(state.id);
        } catch {
            return;
        }
        Promise.resolve(read).then((item) => {
            if (page !== state || !item) return;
            [item.SeriesId, item.SeasonId, item.ParentId].forEach((id) => { if (id) state.parents.add(norm(id)); });
        }).catch(() => { /* the item itself is still followed */ });
    }

    /**
     * Remembers the page's key and parent under its item id (the most recent 50).
     * @param {Object} state Page state.
     * @returns {void}
     */
    function remember(state) {
        if (!state.key) return;
        const id = norm(state.id);
        keys.delete(id);
        keys.set(id, { key: state.key, parent: state.parent });
        if (keys.size > KEYS_KEPT) keys.delete(keys.keys().next().value);
    }

    /**
     * Records what the page is drawn with now (for when Jellyfin restores its view), with the last
     * removal from its item it shows.
     * @param {Object} state Page state.
     * @returns {void}
     */
    function drew(state) {
        drawn.set(state.view, { id: state.id, base: state.base, reloadedAt: state.reloadedAt, removed: removals.get(norm(state.id)) || 0 });
    }

    /**
     * Notes the folders Jellyfin removed something from (and not removed themselves) in a LibraryChanged message.
     * @param {Object} data Message data.
     * @returns {Set<string>} Their ids.
     */
    function noteRemovals(data) {
        const gone = new Set((data.ItemsRemoved || []).map(norm));
        const folders = new Set((data.FoldersRemovedFrom || []).map(norm).filter(id => id && !gone.has(id)));
        for (const id of folders) {
            removals.delete(id);
            removals.set(id, ++removalCount);
            if (removals.size > KEYS_KEPT) removals.delete(removals.keys().next().value);
        }
        return folders;
    }

    /**
     * What the page shows or is being redrawn with now.
     * @param {Object} state Page state.
     * @returns {Object} Signature.
     */
    function expected(state) {
        return state.drawing ? higher(state.base, state.drawing) : state.base;
    }

    /**
     * The versions Jellyfin's own picker on the page lists (its options' media source ids), or null without one.
     * @param {Object} state Page state.
     * @returns {string[]|null} Ids.
     */
    function pickerIds(state) {
        const picker = state.view.querySelector('select.selectSource');
        return picker ? [...picker.options].map(o => norm(o.value)).sort() : null;
    }

    /**
     * The versions (media source ids) of a Jellyfin item read, in the picker's form; null when it lists none.
     * @param {Object|null} item Item.
     * @returns {string[]|null} Ids.
     */
    function sourceIds(item) {
        const ids = Array.isArray(item?.MediaSources) ? item.MediaSources.map(m => norm(m?.Id)).filter(Boolean).sort() : [];
        return ids.length ? ids : null;
    }

    /**
     * Whether Jellyfin's own version picker lists `base`'s versions: as many of them, and, for another
     * set of as many, exactly the versions of JE's own read of the item made after `base` was read.
     * A picker Jellyfin emptied on purpose (its form hidden: the play target can't choose a version,
     * or can't play the item) never lists any, so there is nothing to check.
     * @param {Object} state Page state.
     * @param {Object} base Signature.
     * @returns {boolean|null} True or false; null when there is nothing to check (one version, no picker, or one emptied on purpose).
     */
    function reconciled(state, base) {
        if (!(base?.versions > 1)) return null;
        const picker = state.view.querySelector('select.selectSource');
        if (picker && !picker.options.length && picker.closest('.trackSelections.hide')) return null;
        if (picker) {
            state.pickerSeen = true;
            if (picker.options.length < base.versions) return false;
            const drawnSet = state.base?.set;
            if (base.set == null || drawnSet == null || base.set === drawnSet) return true;
            const truth = state.truth;
            return !!truth && truth.at >= (base.at || 0) && pickerIds(state).join('|') === truth.ids.join('|');
        }
        // A missing picker (Jellyfin mid-redraw) is not a redraw that took, when the page showed one or several versions.
        return state.pickerSeen || state.base?.versions > 1 ? false : null;
    }

    /**
     * A movie or episode page's newest read: a change waiting for its redraw (or given up on) follows it.
     * @param {Object} state Page state.
     * @param {Object} now Signature read.
     * @returns {void}
     */
    function track(state, now) {
        state.latest = now;
        // Down to one version (a removal): the page starts over as freshly drawn with it.
        if (now.versions === 1 && state.base?.versions > 1) {
            Object.assign(state, { base: now, drawing: null, failures: null, abandoned: null, refreshed: false });
            drew(state);
            if (state.pending?.kind === 'reload') state.pending = null;
            return;
        }
        if (!state.refreshed) return;
        if (state.abandoned && !same(now, state.abandoned)) {
            state.abandoned = null;
            state.failures = null;
        }
        if (state.abandoned && differs(now, state.base) && reconciled(state, now) === true) commit(state, now);
        const pending = state.pending;
        if (pending?.kind !== 'reload') return;
        if (!differs(now, state.base)) state.pending = null;
        else if (!more(now, pending.base)) pending.base = now;
    }

    /**
     * Records a movie or episode change as drawn.
     * @param {Object} state Page state.
     * @param {Object} base The change.
     * @returns {void}
     */
    function commit(state, base) {
        state.base = base;
        state.failures = null;
        state.abandoned = null;
        drew(state);
    }

    /**
     * After a movie or episode redraw settles: drawn if Jellyfin's picker reflects it, otherwise
     * planned again (after the gap), up to `redrawTries` attempts.
     * @param {Object} state Page state.
     * @param {Object} base The change redrawn.
     * @returns {void}
     */
    function settled(state, base) {
        state.drawing = null;
        const latest = state.latest || base;
        const target = more(base, latest) ? latest : base;
        if (reconciled(state, target) !== false) {
            commit(state, target);
            return;
        }
        const tries = state.failures && same(target, state.failures.base) ? state.failures.tries + 1 : 1;
        state.failures = { base: target, tries };
        if (tries >= timing.redrawTries) {
            state.abandoned = target;
            return;
        }
        if (differs(latest, state.base)) plan(state, { kind: 'reload', base: latest });
    }

    /**
     * Forgets the page followed (and what it was waiting to do).
     * @returns {void}
     */
    function drop() {
        const state = page;
        if (!state) return;
        clearTimeout(state.timer);
        clearTimeout(state.probeTimer);
        clearTimeout(state.lostTimer);
        clearTimeout(state.settleTimer);
        state.endSettle?.();
        state.view.removeEventListener('viewbeforehide', state.onHide);
        stopInteraction?.();
        page = null;
        generation++;
    }

    /**
     * Subscribes to Jellyfin's LibraryChanged message once per API client: Jellyfin 12's
     * `ApiClient.subscribe`, or the 10.11 API client's `message` event.
     * @returns {void}
     */
    function listen() {
        const client = window.ApiClient;
        if (!client || socket?.client === client) return;
        unlisten();
        let off = null;
        try {
            if (typeof client.subscribe === 'function') {
                const result = client.subscribe(['LibraryChanged'], msg => onLibrary(msg?.Data));
                off = typeof result === 'function' ? result : null;
            } else {
                client._callbacks = client._callbacks || {};
                const list = client._callbacks.message = client._callbacks.message || [];
                const handler = (e, msg) => { if (msg?.MessageType === 'LibraryChanged') onLibrary(msg.Data); };
                list.push(handler);
                off = () => {
                    const at = list.indexOf(handler);
                    if (at !== -1) list.splice(at, 1);
                };
            }
        } catch {
            off = null;
        }
        socket = { client, off };
    }

    /**
     * Ends the LibraryChanged subscription.
     * @returns {void}
     */
    function unlisten() {
        const current = socket;
        socket = null;
        try { current?.off?.(); } catch { /* the client is gone */ }
    }

    /**
     * Jellyfin's LibraryChanged message: when it names the page's item, season, series or parent,
     * the page's item is read again (once for messages close together). A page whose item is gone
     * asks for its successor on that read even after its own look-ups ran out: the message may be
     * Jellyfin adding it. A season or series page Jellyfin removed a row from (the episode a renamed
     * upgrade replaced: its count need not rise) gets its one redraw too; a view that isn't followed
     * now gets it when Jellyfin restores it with Back.
     * @param {Object} data Message data.
     * @returns {void}
     */
    function onLibrary(data) {
        if (!data || !JE.arrProgress.arrivalOn()) return;
        const removedFrom = noteRemovals(data);
        const state = page;
        if (!state) return;
        if (removedFrom.has(norm(state.id)) && state.base && listPage(state)) plan(state, { kind: 'reload', base: state.base, listed: true });
        const ids = [].concat(data.ItemsAdded || [], data.ItemsUpdated || [], data.ItemsRemoved || [], data.FoldersAddedTo || [], data.FoldersRemovedFrom || []);
        if (!ids.some(id => state.parents.has(norm(id)))) return;
        if (state.probeTimer) return;
        state.probeTimer = setTimeout(() => {
            state.probeTimer = null;
            if (page !== state) return;
            state.libraryDue = true;
            JE.internals?.arrProgressDetails?.update?.(true);
        }, timing.probe);
    }

    /**
     * True when Jellyfin's page shows the item as missing (its badge in the title area).
     * @param {HTMLElement} view Details page.
     * @returns {boolean} Shown.
     */
    function missingShown(view) {
        return [...view.querySelectorAll('.detailPagePrimaryContainer .missingIndicator, .itemMiscInfo-primary .missingIndicator')].some(visible);
    }

    /**
     * progress-details.js read the page's item (each good read). The first read of a view is what
     * the page was drawn with, unless Jellyfin restored a view drawn before (then what JE recorded
     * for it is); a later read with more of the title redraws Jellyfin's page.
     * @param {HTMLElement} view Details page.
     * @param {string} itemId Its item id.
     * @param {Object} read R3 answer.
     * @returns {void}
     */
    function seen(view, itemId, read) {
        if (!read || !JE.arrProgress.arrivalOn()) return;
        const state = follow(view, itemId);
        if (!state) return;
        // A LibraryChanged read that found the item still here asks for no successor later.
        state.libraryDue = false;
        if (read.key) state.key = read.key;
        if (read.parentId) {
            state.parent = norm(read.parentId);
            state.parents.add(state.parent);
        }
        remember(state);
        if (read.kind) state.kind = read.kind;
        const now = signature(read);
        if (!listPage(state) && state.view.querySelector('select.selectSource')) state.pickerSeen = true;
        if (!state.base) {
            state.base = now;
            drew(state);
            // A page Jellyfin restored with its missing badge although the episode is ready now.
            if (now.ready && state.kind === 'episode' && missingShown(view)) plan(state, { kind: 'reload', base: now });
            return;
        }
        if (!listPage(state)) track(state, now);
        // A restored season or series view still shows a row Jellyfin removed while the viewer was away.
        if (state.removedSince) {
            state.removedSince = false;
            if (listPage(state)) plan(state, { kind: 'reload', base: state.base, listed: true });
        }
        if (differs(now, expected(state))) plan(state, { kind: 'reload', base: now });
    }

    /**
     * progress-details.js found the page's item gone (R3 404 "gone"): the arrival route names the
     * item that took its place. Jellyfin may add it a moment after it drops the old one, so with
     * none yet the page is read again after a pause, a few times, before it gives up quietly.
     * Only that schedule spends the look-ups: a read for any other reason (a `rev` change made by
     * another download) asks too, but neither counts nor restarts it; and a LibraryChanged message
     * about the page always gets one look-up, even after they ran out.
     * @param {HTMLElement} view Details page.
     * @param {string} itemId Its item id.
     * @returns {Promise<boolean>} True while a successor is opening or still looked for.
     */
    async function vanished(view, itemId) {
        if (!JE.arrProgress.arrivalOn()) return false;
        // Only a page whose key was read (now, or on an earlier visit) can find a successor.
        const followed = page && page.view === view && page.id === itemId;
        if (!followed && !keys.get(norm(itemId))?.key) return false;
        const state = follow(view, itemId);
        if (!state?.key) return false;
        const library = state.libraryDue;
        state.libraryDue = false;
        if (state.lostTries > timing.lost.length && !library) return false;
        const epoch = JE.session?.getEpoch?.();
        const answer = await JE.arrProgress.fetchArrival(norm(state.id), state.parent, state.key);
        if (page !== state || epoch !== JE.session?.getEpoch?.()) return false;
        if (answer.outcome === 'disabled') return false;
        const target = answer.outcome === 'ok' ? JE.arrProgress.libraryId(answer.data.openItemId) : null;
        if (target && target !== norm(state.id)) {
            plan(state, { kind: 'replace', target });
            return true;
        }
        // The schedule is still running: this read was for another reason.
        if (state.lostTimer) return true;
        if (state.lostTries >= timing.lost.length) {
            state.lostTries = timing.lost.length + 1;
            return false;
        }
        state.lostTimer = setTimeout(() => {
            state.lostTimer = null;
            if (page === state) JE.internals?.arrProgressDetails?.update?.(true);
        }, timing.lost[state.lostTries++]);
        return true;
    }

    /**
     * Sets what the page is to do (moving to another item wins over a redraw) and tries it. A
     * season or series page waits for its arrivals to settle, and after its one redraw only
     * advances what this visit compares with (no second redraw); what the view was drawn with
     * stays, so the view restored with Back later catches up on them. A replace for the target
     * already pending keeps the pending action (its destination check is not restarted). A `listed`
     * redraw (Jellyfin removed a row from the page) counts as a change although its count didn't rise.
     * @param {Object} state Page state.
     * @param {{kind: 'replace'|'reload', target?: string, base?: Object, listed?: boolean}} action Action.
     * @returns {void}
     */
    function plan(state, action) {
        if (page !== state) return;
        if (action.kind === 'replace' && state.tried.has(action.target)) return;
        const prior = state.pending;
        if (action.kind === 'replace' && prior?.kind === 'replace' && prior.target === action.target) return;
        if (action.kind === 'reload' && state.abandoned && same(action.base, state.abandoned)) return;
        if (action.kind === 'reload' && state.refreshed && listPage(state)) {
            state.base = higher(state.base, action.base);
            return;
        }
        if (action.kind === 'reload' && prior?.kind === 'replace') return;
        if (action.kind !== 'reload' || (!listPage(state) && !state.refreshed)) {
            state.pending = action;
            schedule(state, 0);
            return;
        }
        const now = Date.now();
        const waiting = prior?.kind === 'reload' ? prior : null;
        const next = waiting
            ? { kind: 'reload', base: listPage(state) ? higher(waiting.base, action.base) : action.base, since: waiting.since }
            : { kind: 'reload', base: action.base, since: now };
        state.pending = next;
        const changed = !waiting || action.listed || differs(next.base, waiting.base);
        if (!changed && (state.timer || state.checking)) return;
        schedule(state, Math.min(timing.batch, next.since + timing.batchMax - now));
    }

    /**
     * Tries the pending action after a pause.
     * @param {Object} state Page state.
     * @param {number} wait Pause.
     * @returns {void}
     */
    function schedule(state, wait) {
        clearTimeout(state.timer);
        state.timer = setTimeout(() => {
            state.timer = null;
            run(state);
        }, Math.max(0, wait));
    }

    /**
     * True while the followed page is the one shown, for the same user.
     * @param {Object} state Page state.
     * @returns {boolean} Shown.
     */
    function shown(state) {
        return state.view.isConnected && !state.view.classList.contains('hide') && norm(hashId()) === norm(state.id)
            && state.epoch === JE.session?.getEpoch?.();
    }

    /**
     * Does the pending action now, unless the page isn't shown (another page: dropped; hidden:
     * later), the viewer is busy (later), or the page was redrawn a moment ago (after the gap).
     * @param {Object} state Page state.
     * @returns {void}
     */
    function run(state) {
        if (page !== state || !state.pending) return;
        if (state.checking) {
            schedule(state, timing.recheck);
            return;
        }
        if (!shown(state)) {
            if (norm(hashId()) !== norm(state.id) || state.epoch !== JE.session?.getEpoch?.()) drop();
            else schedule(state, timing.recheck);
            return;
        }
        if (busy()) {
            schedule(state, timing.recheck);
            return;
        }
        const action = state.pending;
        if (action.kind === 'reload' && state.reloadedAt) {
            const wait = state.reloadedAt + timing.gap - Date.now();
            if (wait > 0) {
                schedule(state, wait);
                return;
            }
        }
        if (action.kind === 'replace') {
            go(state, action).catch(() => { /* the page stays as it is */ });
            return;
        }
        state.pending = null;
        if (!listPage(state) && state.refreshed && differs(action.base, state.base) && reconciled(state, action.base) === true) {
            commit(state, action.base);
            return;
        }
        reload(state, action.base);
    }

    /**
     * Moves to the pending item once Jellyfin answers that the viewer can still open it (read afresh
     * as the signed-in viewer right before). The user, the page and the viewer are checked again
     * after the answer.
     * @param {Object} state Page state.
     * @param {{kind: 'replace', target: string}} action The move.
     * @returns {Promise<void>}
     */
    async function go(state, action) {
        const epoch = JE.session?.getEpoch?.();
        const followed = generation;
        state.checking = true;
        let open = false;
        try {
            open = await openable(action.target);
        } finally {
            state.checking = false;
        }
        if (page !== state || generation !== followed) return;
        if (typeof JE.session?.isCurrent === 'function' && !JE.session.isCurrent(epoch)) {
            drop();
            return;
        }
        if (state.pending !== action) return;
        if (!open) {
            state.pending = null;
            return;
        }
        if (!shown(state)) {
            if (norm(hashId()) !== norm(state.id)) drop();
            else schedule(state, timing.recheck);
            return;
        }
        if (busy()) {
            schedule(state, timing.recheck);
            return;
        }
        state.pending = null;
        state.tried.add(action.target);
        move(state, action.target);
    }

    /**
     * True when Jellyfin gives the signed-in viewer the item (its own library access and parental
     * checks): read afresh, never from a cache.
     * @param {string} target Library item id.
     * @returns {Promise<boolean>} They can open it.
     */
    async function openable(target) {
        const client = window.ApiClient;
        const user = client?.getCurrentUserId?.();
        if (!user || typeof client.getItem !== 'function') return false;
        try {
            const item = await client.getItem(user, target);
            return norm(item?.Id) === target;
        } catch {
            return false;
        }
    }

    /**
     * Shows another item in the page's history entry (Back goes where it went before), keeping
     * the server and context of the URL.
     * @param {Object} state Page state.
     * @param {string} target Library item id.
     * @returns {void}
     */
    function move(state, target) {
        const params = hashParams();
        params.set('id', target);
        if (!params.get('serverId')) {
            const server = window.ApiClient?.serverId?.();
            if (server) params.set('serverId', server);
        }
        const path = (window.location.hash || '').split('?')[0] || '#/details';
        drop();
        window.location.replace(`${path}?${params.toString()}`);
    }

    /**
     * What a focused control is, to find its like again: tag, Jellyfin's action and first class.
     * @param {Element} n Element.
     * @returns {{tag: string, action: string|null, cls: string}} Role.
     */
    function roleOf(n) {
        return { tag: n.tagName, action: n.getAttribute('data-action'), cls: n.classList[0] || '' };
    }

    /**
     * True when an element is a control of that role.
     * @param {Element} n Element.
     * @param {{tag: string, action: string|null, cls: string}} role Role.
     * @returns {boolean} Same role.
     */
    function sameRole(n, role) {
        return n.tagName === role.tag && n.getAttribute('data-action') === role.action && (n.classList[0] || '') === role.cls;
    }

    /**
     * How to find the viewer's focused control after Jellyfin redraws the page: the node itself while it
     * stays; else, inside the row or card it belongs to (its data-id; data-index, the card's position,
     * only when it has no id), the control of the same role; else the control of the same role at the
     * same place.
     * @param {HTMLElement} view Details page.
     * @param {Element} focused Focused element (inside the view).
     * @returns {Object} Key.
     */
    function focusKey(view, focused) {
        const holder = focused.closest('[data-id], [data-index]');
        const anchor = holder && view.contains(holder) ? holder : null;
        const role = roleOf(focused);
        const ancestors = [];
        for (let n = anchor?.parentElement; n && n !== view; n = n.parentElement) ancestors.push(n);
        return {
            node: focused,
            role,
            nth: [...view.querySelectorAll(focused.tagName)].filter(n => sameRole(n, role)).indexOf(focused),
            anchor: anchor && { id: anchor.getAttribute('data-id'), index: anchor.getAttribute('data-index'), self: anchor === focused, ancestors }
        };
    }

    /**
     * The control a focus key names in the page as it is now, or null. A row or card is found by its
     * item id: cardBuilder's data-index is the card's position, which a card added before it moves
     * (a new season). The position only picks among cards of the same id, or finds one with no id.
     * @param {HTMLElement} view Details page.
     * @param {Object} key focusKey().
     * @returns {HTMLElement|null} Element.
     */
    function refind(view, key) {
        if (key.node.isConnected && view.contains(key.node)) return key.node;
        if (key.anchor) {
            const { id, index, self, ancestors } = key.anchor;
            const matches = [...view.querySelectorAll('[data-id], [data-index]')]
                .filter(n => (id !== null ? n.getAttribute('data-id') === id : !n.hasAttribute('data-id') && n.getAttribute('data-index') === index));
            // The same row or card in the same list (the nearest of its old containers Jellyfin kept).
            const kept = ancestors.find(n => n.isConnected && view.contains(n));
            const inList = matches.filter(n => !kept || kept.contains(n));
            const anchor = inList.find(n => n.getAttribute('data-index') === index) || inList[0] || null;
            if (anchor) {
                if (self) return anchor;
                return [...anchor.querySelectorAll(key.role.tag)].find(n => sameRole(n, key.role))
                    || (anchor.matches(FOCUSABLE) ? anchor : anchor.querySelector(FOCUSABLE));
            }
            return null;
        }
        if (key.nth < 0) return null;
        return [...view.querySelectorAll(key.role.tag)].filter(n => sameRole(n, key.role))[key.nth] || null;
    }

    /**
     * Has Jellyfin redraw its own details page for the same item: JE's copy of the item is
     * refreshed, then the page gets the view events a fresh show sends (its controller reads the
     * item again and draws Play, badges, media info and versions). Only the page hears them (they
     * don't bubble: no theme music, no router). Once it has redrawn, the ring is drawn again, the
     * viewer's scroll position and focus stay (unless they moved meanwhile: a key, press, scroll, or
     * pointer hover or movement, which focuses in the TV layout; focus on a row or card Jellyfin
     * re-rendered goes to its new node) and JE's page handlers run again. A season or series page counts the change drawn at once; a movie or episode page
     * only once its redraw is seen to have taken (`settled`).
     * @param {Object} state Page state.
     * @param {Object} base What the page shows from now on.
     * @returns {void}
     */
    function reload(state, base) {
        const list = listPage(state);
        if (list) state.base = base;
        else state.drawing = base;
        if (!list && state.view.querySelector('select.selectSource')) state.pickerSeen = true;
        state.refreshed = true;
        state.reloadedAt = Date.now();
        if (list) drew(state);
        const scroller = document.scrollingElement || document.documentElement;
        const top = scroller.scrollTop;
        const focused = document.activeElement && document.activeElement !== document.body && state.view.contains(document.activeElement) ? focusKey(state.view, document.activeElement) : null;
        let moved = false;
        let acted = false;
        const mark = () => { moved = true; acted = true; };
        const act = () => { acted = true; };
        const focusIntents = [...PRESSES, ...HOVERS];
        INTENTS.forEach(type => window.addEventListener(type, mark, { capture: true, passive: true }));
        focusIntents.forEach(type => window.addEventListener(type, act, { capture: true, passive: true }));
        state.endSettle = () => {
            INTENTS.forEach(type => window.removeEventListener(type, mark, { capture: true }));
            focusIntents.forEach(type => window.removeEventListener(type, act, { capture: true }));
        };
        try {
            const readAt = Date.now();
            const refreshed = JE.helpers?.getItemCached?.(state.id, { forceRefresh: true });
            if (refreshed && typeof refreshed.then === 'function') {
                refreshed.then((item) => {
                    const ids = sourceIds(item);
                    if (page === state && ids && (!state.truth || state.truth.at <= readAt)) state.truth = { ids, at: readAt };
                }, () => { /* Jellyfin reads it itself */ });
            }
        } catch {
            // Jellyfin reads the item itself.
        }
        const detail = { type: state.view.getAttribute('data-type'), isRestored: false, params: Object.fromEntries(hashParams()) };
        state.refreshing = true;
        try {
            state.view.dispatchEvent(new CustomEvent('viewbeforehide', { detail, bubbles: false, cancelable: false }));
            state.view.dispatchEvent(new CustomEvent('viewshow', { detail, bubbles: false, cancelable: false }));
        } finally {
            state.refreshing = false;
        }
        state.settleTimer = setTimeout(() => {
            state.settleTimer = null;
            state.endSettle?.();
            state.endSettle = null;
            if (page !== state) return;
            if (!shown(state)) {
                state.drawing = null;
                return;
            }
            if (!moved && scroller.scrollTop !== top) scroller.scrollTop = top;
            // Focus lost with the node Jellyfin replaced (or moved by Jellyfin, not the viewer) goes back to its control.
            const active = document.activeElement;
            const target = focused ? refind(state.view, focused) : null;
            if (target && target !== active && (!active || active === document.body || (!acted && !active.closest(DIALOGS)))) target.focus({ preventScroll: true });
            if (!list) settled(state, base);
            JE.internals?.arrProgressDetails?.repaint?.();
            JE.core?.navigation?.replayViewShow?.(state.view);
        }, timing.settle);
    }

    JE.core?.navigation?.onNavigate?.(() => { if (page && !shown(page)) drop(); });

    JE.session?.onUserChange?.('arr-progress-arrival', () => {
        drop();
        unlisten();
        keys.clear();
        removals.clear();
        drawn = new WeakMap();
    });

    JE.internals = JE.internals || {};
    JE.internals.arrProgressArrival = { seen, vanished, busy, drop, timing, state: () => page };
})(window.JellyfinEnhanced);
