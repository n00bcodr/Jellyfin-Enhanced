// /js/arr/progress/progress-cards.js
//
// Download progress on library cards (Movie, Series, Season and Episode cards),
// administrators only. A card is read once it comes near the viewport
// (IntersectionObserver), batched into one low-priority request per burst (up
// to 200 ids, R1). The cards in view are followed through the server's `rev`
// (R2, asked every `next` seconds): when it changes, every card in view is
// read again, so an idle grid notices a download someone started elsewhere
// without being scrolled. A successful Search, grab, add or monitor change
// from the item menu drops that item's answer and reads it again. Leaving a
// page drops what only it showed; a user switch drops everything, and the
// cards start again once the incoming user's settings have loaded.
(function (JE) {
    'use strict';

    const CARD_TYPES = new Set(['Movie', 'Series', 'Season', 'Episode']);
    const HIDDEN = '.page.hide, .view.hide, [hidden]';
    /** The details page's poster (progress-details.js rings it). */
    const POSTER = '.detailImageContainer';

    /** Pauses and limits (tests shorten them). */
    const timing = {
        /** The first look at the page's cards waits for it to settle. */
        start: 400,
        /** Cards seen close together make one request. */
        flush: 300,
        /** Ids per request (the route takes at most 200). */
        batch: 200,
        /** An answer is reused this long for a card scrolled back to (and only while `rev` has not moved since). */
        ttl: 60000,
        /** Pauses before asking again for the cards of a failed batch (the last one repeats). */
        retry: [5000, 15000, 60000]
    };

    /** @type {Map<string, {progress: Object|null, at: number, rev: string|null}>} item id -> last answer, and the `rev` it was read at */
    const cache = new Map();
    const queued = new Set();
    const inFlight = new Set();
    /** @type {Map<string, number>} item id -> invalidations (an answer asked for before one is dropped) */
    const revisions = new Map();
    /** Cards in or near the viewport now. */
    const shown = new Set();
    const retryIds = new Set();
    let seen = new WeakSet();
    let io = null;
    let flushTimer = null;
    let retryTimer = null;
    let failures = 0;
    let started = false;
    let scanSoon = null;
    let lifecycle = null;

    /**
     * Normalised item id of a card, or null.
     * @param {Element} card Card.
     * @returns {string|null} Id.
     */
    function cardId(card) {
        return JE.arrProgress.libraryId(card.getAttribute('data-id'));
    }

    /**
     * The element the ring is drawn over: the card's image box.
     * @param {Element} card Card.
     * @returns {Element|null} Host.
     */
    function hostOf(card) {
        return card.querySelector('.cardImageContainer') || card.querySelector('.cardScalable');
    }

    /**
     * Cards in shown views only (Jellyfin keeps hidden pages in the document for Back), never the
     * details page's poster.
     * @param {string} [selector] Card selector.
     * @returns {Element[]} Cards.
     */
    function visibleCards(selector = '.card[data-id]') {
        const pages = [...document.querySelectorAll('.page:not(.hide)')];
        const roots = pages.length ? pages : [document];
        return roots.flatMap(root => [...root.querySelectorAll(selector)]).filter(card => !card.closest(HIDDEN) && !card.closest(POSTER));
    }

    /**
     * Ids of the cards in or near the viewport now (the ones followed).
     * @returns {Set<string>} Ids.
     */
    function idsShown() {
        const ids = new Set();
        for (const card of shown) {
            if (!card.isConnected || card.closest(HIDDEN)) {
                shown.delete(card);
                continue;
            }
            const id = cardId(card);
            if (id) ids.add(id);
        }
        return ids;
    }

    /**
     * Ids of every card in the shown views.
     * @returns {Set<string>} Ids.
     */
    function idsOnPage() {
        const ids = new Set();
        for (const card of visibleCards()) {
            const id = cardId(card);
            if (id) ids.add(id);
        }
        return ids;
    }

    /**
     * Draws (or removes) a card's ring; its animation pauses while the card is off screen.
     * @param {Element} card Card.
     * @param {Object|null} progress Progress (null: nothing in flight).
     * @returns {void}
     */
    function paint(card, progress) {
        const host = hostOf(card);
        if (!host) return;
        JE.arrProgress.paintArtwork(host, progress);
        const art = host.querySelector(':scope > .je-arr-art');
        if (art) art.toggleAttribute('data-je-arr-paused', !shown.has(card));
    }

    /**
     * Paints every shown card of these items from the cache (one DOM walk).
     * @param {Set<string>} ids Item ids.
     * @returns {void}
     */
    function paintAll(ids) {
        for (const card of visibleCards()) {
            const id = cardId(card);
            if (id && ids.has(id)) paint(card, cache.get(id)?.progress || null);
        }
    }

    /**
     * Sends the queued ids in batches of at most 200, caches and paints the answers.
     * @returns {Promise<void>}
     */
    async function flush() {
        flushTimer = null;
        if (!started || !JE.arrProgress.ringOn()) return;
        const ids = [...queued].filter(id => !inFlight.has(id));
        ids.forEach(id => { queued.delete(id); inFlight.add(id); });
        const current = JE.arrProgress.responseGuard();
        for (let i = 0; i < ids.length; i += timing.batch) {
            const batch = ids.slice(i, i + timing.batch);
            if (!current()) return;
            const versions = new Map(batch.map(id => [id, revisions.get(id) || 0]));
            let answer;
            try {
                answer = await JE.arrProgress.fetchProgress(batch);
            } finally {
                if (current()) batch.forEach(id => inFlight.delete(id));
                if (current() && queued.size && !flushTimer) flushTimer = setTimeout(flush, timing.flush);
            }
            if (!current() || !started) return;
            if (answer.outcome === 'disabled') return; // the off listener stopped everything
            const valid = batch.filter(id => (revisions.get(id) || 0) === versions.get(id));
            if (answer.outcome !== 'ok') {
                retryLater(valid);
                continue;
            }
            failures = 0;
            const answered = new Map();
            for (const item of Array.isArray(answer.data.items) ? answer.data.items : []) {
                const id = JE.arrProgress.libraryId(item?.id);
                if (id) answered.set(id, { mode: item.mode, pct: item.pct ?? null, upgrade: item.upgrade === true });
            }
            const now = Date.now();
            const rev = typeof answer.data.rev === 'string' ? answer.data.rev : null;
            for (const id of valid) cache.set(id, { progress: answered.get(id) || null, at: now, rev });
            paintAll(new Set(valid));
            JE.arrProgress.kickRev(JE.arrProgress.nextMs(answer.data.next));
        }
        prune();
    }

    /**
     * Asks again, after a pause that grows with failures in a row, for the cards of a failed batch still shown.
     * @param {string[]} ids Item ids.
     * @returns {void}
     */
    function retryLater(ids) {
        failures++;
        ids.forEach(id => retryIds.add(id));
        if (retryTimer) return;
        retryTimer = setTimeout(() => {
            retryTimer = null;
            const onScreen = idsShown();
            for (const id of retryIds) if (onScreen.has(id)) { forget(id); queued.add(id); }
            retryIds.clear();
            if (queued.size && !flushTimer) flushTimer = setTimeout(flush, timing.flush);
        }, timing.retry[Math.min(failures, timing.retry.length) - 1]);
    }

    /**
     * Drops an item's answer so the next look reads it again (the ring stays until the new answer).
     * @param {string} id Item id.
     * @returns {void}
     */
    function forget(id) {
        revisions.set(id, (revisions.get(id) || 0) + 1);
        cache.delete(id);
    }

    /**
     * Whether a cached answer still stands: younger than the TTL and read at the `rev` the
     * poller holds now. A card that was out of view when `rev` moved was not read again then,
     * so its answer may show a download that has since finished.
     * @param {{at: number, rev: string|null}|undefined} entry Cached answer.
     * @returns {boolean} Reusable.
     */
    function fresh(entry) {
        return !!entry && Date.now() - entry.at < timing.ttl && entry.rev !== null && entry.rev === JE.arrProgress.lastRev();
    }

    /**
     * Queues a card's item for the next batch, or paints it from a fresh answer. A stale one
     * is dropped and read again; its ring stays until the new answer. A card painted from the
     * cache is followed through `rev` again: the poller stops when a poll finds no card in view
     * (between a navigation or re-render and the observer's answer), and no read restarts it.
     * @param {Element} card Card.
     * @param {string} id Item id.
     * @returns {void}
     */
    function want(card, id) {
        const entry = cache.get(id);
        if (fresh(entry)) {
            paint(card, entry.progress);
            JE.arrProgress.kickRev();
            return;
        }
        if (entry) forget(id);
        queued.add(id);
        if (!flushTimer) flushTimer = setTimeout(flush, timing.flush);
    }

    /**
     * `rev` changed: every card in view is read again (one batch per 200).
     * @returns {void}
     */
    function refreshShown() {
        for (const id of idsShown()) {
            forget(id);
            queued.add(id);
        }
        if (queued.size && !flushTimer) flushTimer = setTimeout(flush, timing.flush);
    }

    /**
     * An item-menu write (Search, grab, add, monitor) for an item succeeded: its answer is
     * dropped and read again, and `rev` is asked every few seconds for a minute.
     * @param {string} itemId Item id.
     * @returns {void}
     */
    function touched(itemId) {
        const id = JE.arrProgress.libraryId(itemId);
        if (!started || !id) return;
        forget(id);
        if (idsShown().has(id)) {
            queued.add(id);
            if (!flushTimer) flushTimer = setTimeout(flush, timing.flush);
        }
        JE.arrProgress.hurry();
    }

    /**
     * Drops answers for cards no longer on the page, and expired ones.
     * @returns {void}
     */
    function prune() {
        const present = idsOnPage();
        const now = Date.now();
        for (const [id, entry] of cache) if (!present.has(id) || now - entry.at >= timing.ttl) cache.delete(id);
        for (const id of revisions.keys()) if (!present.has(id) && !inFlight.has(id) && !queued.has(id)) revisions.delete(id);
    }

    /**
     * Starts watching cards that appeared since the last scan. The details page's poster is a
     * cardBuilder card too, but its ring is progress-details.js's (read with R3, which can see
     * the title ready before `rev` moves): a cached card answer would repaint a stale one, so
     * visibleCards() leaves it out.
     * @returns {void}
     */
    function scan() {
        if (!io || !started) return;
        for (const card of visibleCards('.card[data-id][data-type]')) {
            if (seen.has(card)) continue;
            seen.add(card);
            if (CARD_TYPES.has(card.getAttribute('data-type'))) io.observe(card);
        }
    }

    /**
     * Cards entering or leaving the viewport (with a margin): entering ones are read, leaving
     * ones stop being followed and their ring's animation pauses.
     * @param {IntersectionObserverEntry[]} entries Entries.
     * @returns {void}
     */
    function onIntersect(entries) {
        for (const entry of entries) {
            const card = entry.target;
            if (entry.isIntersecting && !card.closest(HIDDEN)) {
                shown.add(card);
                const id = cardId(card);
                if (id) want(card, id);
                hostOf(card)?.querySelector(':scope > .je-arr-art')?.removeAttribute('data-je-arr-paused');
            } else {
                shown.delete(card);
                hostOf(card)?.querySelector(':scope > .je-arr-art')?.setAttribute('data-je-arr-paused', '');
            }
        }
    }

    /**
     * Forgets every answer and ring, and stops reading (a user switch, or the ring switched off).
     * @returns {void}
     */
    function clearAll() {
        for (const timer of [flushTimer, retryTimer]) if (timer) clearTimeout(timer);
        flushTimer = retryTimer = null;
        cache.clear();
        queued.clear();
        inFlight.clear();
        revisions.clear();
        retryIds.clear();
        shown.clear();
        failures = 0;
        seen = new WeakSet();
        document.querySelectorAll('.card .je-arr-art').forEach(n => n.remove());
        io?.disconnect();
    }

    /**
     * Stops the surface for good in this sign-in (the server said the ring is off).
     * @returns {void}
     */
    function stop() {
        clearAll();
        started = false;
        io = null;
        try { lifecycle?.teardown?.(); } catch { /* nothing left to release */ }
        lifecycle = null;
    }

    /**
     * A user switch: everything kept goes. The settings still live now are the outgoing user's (or
     * none, after a sign-out), so the surface starts again only once the incoming user's have loaded
     * (je:user-data-loaded, through JE.initializeArrProgress), for an administrator with the ring on.
     * @returns {void}
     */
    function onUserChange() {
        if (started) stop();
        else clearAll();
    }

    /**
     * Starts the cards surface (administrators, ring on).
     * @returns {void}
     */
    function initialize() {
        if (started || !JE.arrProgress?.ringOn() || typeof IntersectionObserver !== 'function') return;
        started = true;
        io = new IntersectionObserver(onIntersect, { rootMargin: '600px 0px' });
        lifecycle = JE.core?.lifecycle?.register?.('arr-progress-cards') || null;
        scanSoon = JE.helpers?.debounce ? JE.helpers.debounce(scan, 150) : () => setTimeout(scan, 150);
        const onBody = JE.core?.dom?.onBodyMutation || JE.helpers?.onBodyMutation;
        const handle = onBody?.('arr-progress-cards', (mutations) => {
            for (const m of mutations) {
                if (m.target?.closest?.(HIDDEN)) continue;
                if ([...(m.addedNodes || [])].some(node => node.nodeType === 1 && (node.matches('.card[data-id]') || node.querySelector('.card[data-id]')))) {
                    scanSoon();
                    return;
                }
            }
        });
        if (lifecycle && handle) lifecycle.track(handle);
        const onNav = JE.core?.navigation?.onNavigate?.(() => {
            if (!started) return;
            shown.clear();
            io.disconnect();
            seen = new WeakSet();
            prune();
            scanSoon();
        });
        if (lifecycle && onNav) lifecycle.track(onNav);
        JE.arrProgress.watchRev('cards', { wanted: () => started && JE.arrProgress.ringOn() && idsShown().size > 0, changed: refreshShown });
        setTimeout(scan, timing.start);
    }

    JE.arrProgress.onOff('cards', (state) => { if (state.ring && started) stop(); });
    JE.session?.onUserChange?.('arr-progress-cards', onUserChange);
    document.addEventListener('je-arr-touched', (e) => touched(e?.detail?.itemId));

    JE.internals = JE.internals || {};
    JE.internals.arrProgressCards = { timing, scan, flush, paint, touched, refreshShown, prune, cache, shown, stop };
    JE.initializeArrProgressCards = initialize;
})(window.JellyfinEnhanced);
