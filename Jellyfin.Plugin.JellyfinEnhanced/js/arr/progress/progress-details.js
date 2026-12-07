// /js/arr/progress/progress-details.js
//
// Download progress and arrival on a details page (administrators only). The
// item shown is read (R3) when the page opens and then every `next` seconds
// the answer asks for; with nothing in flight (`next` null) the page follows
// the server's `rev` and Jellyfin's LibraryChanged message instead. Each read
// is one outcome of the contract's table:
//   - ok: the poster shows the ring (when the ring is on), and arrival.js gets
//     the read (it redraws or moves the page when the title arrived);
//   - untracked (200 with kind null: a person, collection, folder...): stops quietly, no rev reads;
//   - gone (404 "gone"): arrival.js asks where the item went (R4);
//   - unavailable (5xx, network, timeout): asked again after 5, 15 and 60 s,
//     then at the `next` of the last good read; what is shown stays;
//   - disabled (404 "disabled"): everything stops and the rings go.
// A read is dropped when the viewer left the page, the user changed or the
// server switched (re-checked after every await), and is made only on the view
// jellyfin-web made for the item (the address changes before the item's view is
// shown, so the outgoing view is never credited it). Nothing is read while the
// tab is hidden; a read that came due meanwhile is made once it is shown.
// jellyfin-web may write its poster boxes after the first read answered (or
// again later): the ring is drawn again from what was last shown, unread.
(function (JE) {
    'use strict';

    const SURFACE = 'details';

    /** Pauses (tests shorten them). */
    const timing = {
        /** Pauses before asking again after a failed read. */
        retry: [5000, 15000, 60000],
        /** Nothing during load: a navigation in the first moments waits until then. */
        startDelay: 400
    };

    /**
     * The page followed now: { page, itemId, epoch, userId, serverId, controller, loading, fetching,
     * dirty, retries, timer, last, quiet }. `last` is the last good read of this page view;
     * `fetching` is true while its R3 request is out.
     * @type {Object|null}
     */
    let current = null;
    let started = false;
    /** A read came due while the tab was hidden: it is made once the tab is shown again. */
    let resumeOnShow = false;
    /** Whether a poster host was statically positioned before the ring needed it relative. */
    const posterPositions = new WeakMap();
    /**
     * The page whose poster boxes are watched, what its posters were last painted with, and the
     * observer: { page, progress, observer }.
     * @type {{page: HTMLElement, progress: Object|null, observer: MutationObserver|null}|null}
     */
    let posterWatch = null;
    /**
     * The item each details view was made for: view -> item id. jellyfin-web makes a new view
     * element for every address it loads and restores it only for that address, and announces
     * it with that address's own params (viewbeforeshow, viewshow). The address changes first,
     * so for a moment the view on screen is still the outgoing item's: a read for the new item
     * then is not this view's.
     * @type {WeakMap<Element, string>}
     */
    const viewItems = new WeakMap();

    /**
     * The details page shown now, or null.
     * @returns {HTMLElement|null} Page.
     */
    function visiblePage() {
        return document.querySelector('#itemDetailPage:not(.hide)');
    }

    /**
     * The item id in the details URL, or null.
     * @returns {string|null} Id.
     */
    function itemIdFromHash() {
        const hash = window.location.hash || '';
        if (!/details/i.test(hash)) return null;
        try {
            return new URLSearchParams(hash.split('?')[1] || '').get('id');
        } catch {
            return null;
        }
    }

    /**
     * The server identity from the route and the API client (a server switch on the same item counts).
     * @returns {string} Identity.
     */
    function serverIdentity() {
        let route = null;
        try { route = new URLSearchParams((window.location.hash || '').split('?')[1] || '').get('serverId'); } catch { /* none */ }
        return JSON.stringify([route, window.ApiClient?.serverId?.()]);
    }

    /**
     * Records the item a details view was made for, from jellyfin-web's own announcement of it
     * (the params of the address it was loaded or restored for).
     * @param {Event} e A viewbeforeshow or viewshow event.
     * @returns {void}
     */
    function bindView(e) {
        const page = e.target;
        if (!(page instanceof Element) || page.id !== 'itemDetailPage') return;
        const id = JE.arrProgress.libraryId(e.detail?.params?.id);
        if (id) viewItems.set(page, id);
    }

    /**
     * Whether a details view may show an item: the view was made for it, or nothing is known of
     * the view yet (shown before this module listened; its first read for the address records it).
     * @param {Element} page Details view.
     * @param {string} id Item id (normalised).
     * @returns {boolean} The item's view.
     */
    function madeFor(page, id) {
        const bound = viewItems.get(page);
        return bound === undefined || bound === id;
    }

    /**
     * Whether a read still belongs to the page, item, user and server shown now, and the page is
     * the view made for that item.
     * @param {Object} state Read state.
     * @returns {boolean} Same context.
     */
    function sameContext(state) {
        return state.page === visiblePage() && state.itemId === itemIdFromHash() && madeFor(state.page, state.id)
            && state.epoch === JE.session?.getEpoch?.()
            && state.userId === window.ApiClient?.getCurrentUserId?.()
            && state.serverId === serverIdentity();
    }

    /**
     * The details page's posters. jellyfin-web draws two (desktop/TV and phone, each hidden in the other layout), so both get the ring.
     * A box not drawn yet has none: positioning the box itself would move a poster a theme places absolutely.
     * @param {HTMLElement} page Details page.
     * @returns {HTMLElement[]} Hosts.
     */
    function postersOf(page) {
        return [...page.querySelectorAll('.detailImageContainer')]
            .map(box => box.querySelector('.cardImageContainer') || box.querySelector('.card'))
            .filter(Boolean);
    }

    /**
     * Draws, updates or removes the ring on the page's posters, and keeps it there while the page is
     * followed: jellyfin-web writes its poster boxes (innerHTML) when it renders the item, which can be
     * after this read answered, so a box written again gets the ring drawn again from this paint.
     * @param {HTMLElement} page Details page.
     * @param {Object|null} progress Progress (null: none).
     * @returns {void}
     */
    function paintPoster(page, progress) {
        watchPoster(page, progress);
        const shown = JE.arrProgress.ringOn() ? progress : null;
        const hosts = postersOf(page);
        if (JE.arrProgress.artworkSpec(shown)) {
            for (const host of hosts) if (!posterPositions.has(host)) posterPositions.set(host, getComputedStyle(host).position === 'static');
        }
        // Only what differs is written: a repaint of the same ring changes nothing in the page.
        for (const host of hosts) {
            if (posterPositions.get(host) && host.style.position !== 'relative') host.style.position = 'relative';
            JE.arrProgress.paintArtwork(host, shown);
            const art = host.querySelector(':scope > .je-arr-art');
            if (art && art.dataset.jeArrSurface !== SURFACE) art.dataset.jeArrSurface = SURFACE;
        }
    }

    /**
     * Watches the page's poster boxes (desktop/TV and phone) for jellyfin-web writing them, and records
     * what they are painted with. A write paints that again (nothing is read; a ring still in place is
     * left untouched), only while the page is the one followed for the same user, item and server.
     * @param {HTMLElement} page Details page.
     * @param {Object|null} progress What the posters are painted with.
     * @returns {void}
     */
    function watchPoster(page, progress) {
        if (posterWatch?.page === page) {
            posterWatch.progress = progress;
            return;
        }
        unwatchPoster();
        const watch = { page, progress, observer: null };
        posterWatch = watch;
        if (typeof MutationObserver !== 'function') return;
        watch.observer = new MutationObserver(() => {
            if (posterWatch !== watch || current?.page !== page || !sameContext(current)) return;
            paintPoster(page, watch.progress);
        });
        page.querySelectorAll('.detailImageContainer').forEach(box => watch.observer.observe(box, { childList: true }));
    }

    /**
     * Stops watching the poster boxes.
     * @returns {void}
     */
    function unwatchPoster() {
        posterWatch?.observer?.disconnect();
        posterWatch = null;
    }

    /**
     * Removes this surface's rings.
     * @param {ParentNode} [root] Where.
     * @returns {void}
     */
    function clear(root) {
        (root || document).querySelectorAll(`.je-arr-art[data-je-arr-surface="${SURFACE}"]`).forEach(n => n.remove());
    }

    /**
     * Asks again for the page's item after a pause.
     * @param {Object} state Read state.
     * @param {number} ms Pause.
     * @returns {void}
     */
    function schedule(state, ms) {
        clearTimeout(state.timer);
        state.timer = setTimeout(() => {
            state.timer = null;
            if (current === state) update(true);
        }, Math.max(0, ms));
    }

    /**
     * After a read: asks again at its `next`, or follows `rev` (nothing in flight).
     * @param {Object} state Read state.
     * @param {*} next The answer's `next` (seconds or null).
     * @returns {void}
     */
    function follow(state, next) {
        const ms = JE.arrProgress.nextMs(next);
        if (ms != null) schedule(state, ms);
        else JE.arrProgress.kickRev();
    }

    /**
     * Reads the item of the details page shown now (once per page view; again when forced: a
     * timer, a `rev` change, a LibraryChanged message, an item-menu write). Reads asked for while
     * one is out make one trailing read.
     * @param {boolean} [force] Read even if this page is already followed.
     * @returns {Promise<void>}
     */
    async function update(force) {
        if (!JE.arrProgress?.active()) {
            stop();
            clear();
            return;
        }
        const page = visiblePage();
        const itemId = JE.arrProgress.libraryId(itemIdFromHash());
        if (!page || !itemId) {
            stop();
            return;
        }
        if (current && !sameContext(current)) stop();
        // The address moved on before jellyfin-web showed the item's own view: that view's
        // viewshow (onViewPage) looks again. The outgoing view is never credited this item.
        if (!madeFor(page, itemId)) return;
        if (document.hidden) {
            // Nothing is read for a hidden tab (each read keeps the server's arr-queue cadence fast).
            resumeOnShow = true;
            return;
        }
        if (current?.loading) {
            if (force) current.dirty = true;
            return;
        }
        if (!force && current) return;
        const previous = force ? current : null;
        stop(true);
        const state = {
            page, itemId: itemIdFromHash(), id: itemId, controller: new AbortController(),
            epoch: JE.session?.getEpoch?.(), userId: window.ApiClient?.getCurrentUserId?.(), serverId: serverIdentity(),
            loading: true, fetching: true, dirty: false, retries: previous?.retries || 0, timer: null, last: previous?.last || null, quiet: false
        };
        current = state;
        try {
            const answer = await JE.arrProgress.fetchItem(itemId, state.controller.signal);
            state.fetching = false;
            if (current !== state || answer.outcome === 'aborted') return;
            if (!sameContext(state)) {
                stop();
                return;
            }
            // A view shown before this module listened: its first read made for it records its item.
            if (!viewItems.has(page) && answer.outcome !== 'unavailable') viewItems.set(page, state.id);
            if (answer.outcome === 'disabled') {
                // The off listener has stopped everything already.
                stop();
                clear();
                return;
            }
            if (answer.outcome === 'unavailable') {
                // Keep what is shown; ask again after 5, 15, 60 s, then at the last good read's pace.
                state.retries++;
                if (state.retries <= timing.retry.length) schedule(state, timing.retry[state.retries - 1]);
                else follow(state, state.last?.next ?? null);
                return;
            }
            state.retries = 0;
            if (answer.outcome === 'gone') {
                paintPoster(page, null);
                const arrival = JE.internals?.arrProgressArrival;
                const looking = JE.arrProgress.arrivalOn() && arrival ? await arrival.vanished(page, state.itemId) : false;
                if (current !== state) return;
                if (!sameContext(state)) {
                    stop();
                    return;
                }
                // Moving to the successor, or looking again shortly (arrival schedules the read); else stop quietly.
                if (!looking) state.quiet = true;
                return;
            }
            const data = answer.data;
            if (!data?.kind) {
                // An item JE does not track (person, collection, folder, album...): nothing to draw or
                // follow. Stop quietly, without rev reads (each one keeps the arr queue cadence fast).
                paintPoster(page, null);
                state.quiet = true;
                return;
            }
            state.last = data;
            paintPoster(page, data.progress || null);
            if (JE.arrProgress.arrivalOn()) JE.internals?.arrProgressArrival?.seen?.(page, state.itemId, data);
            if (current === state) follow(state, data.next);
        } finally {
            state.loading = false;
            state.fetching = false;
            if (current === state) {
                if (!sameContext(state)) stop();
                else if (state.dirty) update(true);
            }
        }
    }

    /**
     * Draws the last good read again (after Jellyfin redrew its page in place).
     * @returns {void}
     */
    function repaint() {
        if (!current?.last || !sameContext(current)) return;
        paintPoster(current.page, current.last.progress || null);
    }

    /**
     * Stops following the page (navigation away, user change, feature off).
     * @param {boolean} [keepArrival] Keep the arrival state (a re-read of the same page).
     * @returns {void}
     */
    function stop(keepArrival) {
        if (!keepArrival) {
            JE.internals?.arrProgressArrival?.drop?.();
            resumeOnShow = false;
            unwatchPoster();
        }
        if (!current) return;
        current.controller.abort();
        clearTimeout(current.timer);
        current = null;
    }

    /**
     * An item-menu write succeeded: the page reads its item again when it is the one shown, and `rev` is asked
     * every few seconds for a minute (the arr lists a new grab within seconds; the answers' `next` is slower).
     * @param {string} itemId Item id.
     * @returns {void}
     */
    function touched(itemId) {
        if (!started) return;
        JE.arrProgress.hurry();
        if (!current) return;
        if (JE.arrProgress.libraryId(itemId) === current.id) update(true);
    }

    /**
     * Starts the details surface.
     * @returns {void}
     */
    function initialize() {
        if (started || !JE.arrProgress?.active()) return;
        started = true;
        const lifecycle = JE.core?.lifecycle?.register?.('arr-progress-details');
        const readyAt = Date.now() + timing.startDelay;
        let held = null;
        const look = () => {
            const wait = readyAt - Date.now();
            if (wait <= 0) update(false);
            else if (!held) held = setTimeout(() => { held = null; update(false); }, wait);
        };
        const changed = () => {
            if (current && !sameContext(current)) stop();
            setTimeout(look, 0);
        };
        const onNav = JE.core?.navigation?.onNavigate?.(changed);
        const onView = JE.core?.navigation?.onViewPage?.(changed);
        if (lifecycle) {
            if (onNav) lifecycle.track(onNav);
            if (onView) lifecycle.track(onView);
        }
        JE.arrProgress.watchRev('details', {
            wanted: () => !!current && !current.timer && !current.loading && !current.quiet && sameContext(current),
            // A change seen while the page's read is out marks it for one trailing read: that
            // answer may predate the change, and an idle page would otherwise wait for the next one.
            busy: () => !!current && current.fetching && sameContext(current),
            changed: () => update(true)
        });
        setTimeout(look, timing.startDelay);
    }

    /**
     * The tab is shown again: the read that came due while it was hidden is made now (once).
     * @returns {void}
     */
    function onVisibility() {
        if (document.hidden || !resumeOnShow) return;
        resumeOnShow = false;
        if (started) update(true);
    }

    document.addEventListener('visibilitychange', onVisibility);
    // Capture: jellyfin-web's events bubble, JE's own redraw (arrival.js) does not.
    document.addEventListener('viewbeforeshow', bindView, true);
    document.addEventListener('viewshow', bindView, true);
    JE.arrProgress.onOff('details', (state) => {
        if (state.ring) clear();
        if (state.arrival) JE.internals?.arrProgressArrival?.drop?.();
        if (state.ring && state.arrival) stop();
    });
    JE.session?.onUserChange?.('arr-progress-details', () => {
        stop();
        clear();
        if (!started) initialize();
    });
    document.addEventListener('je-arr-touched', (e) => touched(e?.detail?.itemId));

    JE.internals = JE.internals || {};
    JE.internals.arrProgressDetails = { timing, update, repaint, stop, clear, state: () => current };
    JE.initializeArrProgressDetails = initialize;
})(window.JellyfinEnhanced);
