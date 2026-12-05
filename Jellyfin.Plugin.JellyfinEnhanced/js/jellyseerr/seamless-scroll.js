// /js/jellyseerr/seamless-scroll.js
// Seamless infinite scroll utility: buffer-fill loading, deduplication,
// retry with backoff and batched rendering.
//
// Model: instead of "load one page when the sentinel scrolls into view", the
// engine keeps a *buffer* of already-rendered content ahead of the viewer
// (CONFIG.bufferViewports viewport heights, or CONFIG.bufferRowWidths row
// widths for horizontal rows). Whenever the buffer is short it calls
// loadMoreFn with a hint describing the deficit, and keeps calling it until
// the buffer is full or the feed is exhausted. A page that renders no cards
// (everything on it was filtered out) therefore never stalls the feed — the
// next page is requested straight away — and consumers use the hint to fetch
// several pages in parallel and prefetch the pages after that, so a load is
// normally served from cache before the viewer gets anywhere near the end.
(function(JE) {
    'use strict';

    const logPrefix = '🪼 Jellyfin Enhanced: Seamless Scroll:';

    // ============================================================================
    // CONFIGURATION
    // ============================================================================
    const CONFIG = {
        // Vertical grids: keep at least this much rendered content below the
        // bottom of the viewport (whichever of the two is larger).
        bufferViewports: 3,
        minBufferPx: 2400,

        // Horizontal rows: keep at least this many visible-row-widths of cards
        // to the right of the visible area once the viewer has interacted with
        // the row (scrolled, wheeled, touched, focused it)...
        bufferRowWidths: 4,
        // ...and only this many before that, so a search result row that is
        // merely displayed (typeahead) costs one page, not five.
        idleRowWidths: 1.5,

        // Horizontal rows scrolled by transforms (emby-scroller) emit no scroll
        // events, so also poll the geometry at this interval while set up...
        horizontalPollMs: 400,
        // ...until this many polls in a row found nothing to load (the row is
        // full, off screen, under a modal or paused). Any scroll, wheel, swipe,
        // key, focus, press or resize, a card hidden or added / removed — and
        // anything that asks for a fill — starts the poll again.
        horizontalPollIdleLimit: 3,

        // Safety valve against hammering Seerr/TMDB: after this many
        // consecutive *pages* that rendered no cards (every item filtered out
        // as hidden / already in the library) the automatic loop pauses and
        // shows a "Keep looking" button. Pages are never skipped — pressing it
        // resumes exactly where the feed left off. 40 pages ≈ 800 items.
        maxConsecutiveEmptyPages: 40,

        // Second safety valve: pause after this many consecutive fills whose
        // measured buffer didn't grow, even though pages kept returning
        // non-empty (e.g. mostly-duplicate) results.
        maxStuckFills: 15,

        // Retry configuration
        retry: {
            maxAttempts: 3,
            baseDelayMs: 1000,
            maxDelayMs: 8000,
            jitterFactor: 0.25
        }
    };

    // ============================================================================
    // UTILITY FUNCTIONS
    // ============================================================================

    /**
     * @param {number} ms
     * @returns {Promise<void>}
     */
    function sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    /**
     * Exponential backoff with jitter for load retries.
     * @param {number} attempt - 1-based retry number
     * @returns {number} Delay in milliseconds
     */
    function calculateBackoff(attempt) {
        const { baseDelayMs, maxDelayMs, jitterFactor } = CONFIG.retry;
        const exponentialDelay = baseDelayMs * Math.pow(2, attempt - 1);
        const clampedDelay = Math.min(exponentialDelay, maxDelayMs);
        const jitter = clampedDelay * jitterFactor * (Math.random() * 2 - 1);
        return Math.max(0, Math.round(clampedDelay + jitter));
    }

    /**
     * How much rendered content a vertical grid keeps below the viewport.
     * @returns {number} Pixels
     */
    function verticalBufferPx() {
        return Math.max(window.innerHeight * CONFIG.bufferViewports, CONFIG.minBufferPx);
    }

    /**
     * Estimates how many cards are needed to fill a pixel deficit, from the
     * geometry of the cards already in the container.
     * @param {HTMLElement|null} container - Element holding the .card elements
     * @param {{deficitPx: number, horizontal?: boolean}|null|undefined} hint - Hint passed to loadMoreFn
     * @param {number} [fallback=40]
     * @returns {number}
     */
    function cardsNeeded(container, hint, fallback = 40) {
        if (!container || !hint || !(hint.deficitPx > 0)) return fallback;
        // Never plan a batch smaller than ~one screen of cards: right after the
        // first render the deficit is tiny, and a one-page batch loses the race
        // against a fast reader.
        const targetPx = Math.max(hint.deficitPx, (hint.spanPx || 0) * 0.75);
        const cards = container.querySelectorAll('.card');
        let first = null;
        for (let i = 0; i < cards.length && i < 60; i++) {
            // Skip cards hidden by the CSS media-type filter.
            if (cards[i].offsetParent !== null) { first = cards[i]; break; }
        }
        if (!first) return fallback;
        const rect = first.getBoundingClientRect();
        if (hint.horizontal) {
            const width = rect.width || 150;
            return Math.ceil(targetPx / width) + 2;
        }
        const rowHeight = rect.height || 250;
        let perRow = 1;
        for (let i = 1; i < cards.length && i < 80 && perRow < 40; i++) {
            const card = cards[i];
            if (card.offsetParent === null) continue;
            if (Math.abs(card.getBoundingClientRect().top - rect.top) < 2) perRow++;
            else break;
        }
        return Math.ceil(targetPx / rowHeight) * perRow + perRow;
    }

    // ============================================================================
    // DEDUPLICATION HELPER
    // ============================================================================

    /**
     * Creates a deduplication tracker for managing seen items across pages
     * @returns {object} Deduplication tracker
     */
    function createDeduplicator() {
        const seen = new Set();

        return {
            /**
             * Checks if item has been seen and marks it as seen
             * @param {object} item - Item to check
             * @param {Function} [getKey] - Custom key function
             * @returns {boolean} True if item is new (not a duplicate)
             */
            add(item, getKey = (i) => `${i.mediaType}-${i.id}`) {
                const key = getKey(item);
                if (seen.has(key)) {
                    return false;
                }
                seen.add(key);
                return true;
            },

            /**
             * Filters array to only include new items
             * @param {Array} items - Items to filter
             * @param {Function} [getKey] - Custom key function
             * @returns {Array} Filtered items
             */
            filter(items, getKey = (i) => `${i.mediaType}-${i.id}`) {
                const initialCount = items.length;
                const filtered = items.filter(item => this.add(item, getKey));
                const duplicateCount = initialCount - filtered.length;
                if (duplicateCount > 0) {
                    console.debug(`${logPrefix} Filtered out ${duplicateCount} duplicate(s) from ${initialCount} items`);
                }
                return filtered;
            },

            /**
             * Clears all seen items
             */
            clear() {
                seen.clear();
            },

            /**
             * Gets count of seen items
             * @returns {number}
             */
            get size() {
                return seen.size;
            }
        };
    }

    // ============================================================================
    // INFINITE SCROLL
    // ============================================================================

    /**
     * Buffer-fill infinite scroll with parallel-load hints, retry and deduplication.
     * @param {object} state - State object with activeScrollObserver property
     * @param {string} sectionSelector - CSS selector for the section
     * @param {Function} loadMoreFn - Called with a hint {deficitPx, aheadPx, spanPx, horizontal, engaged, pageBudget}
     *   whenever more content is needed. Should append content and resolve when done;
     *   may resolve to {pages, rendered} (pages fetched / cards appended) so the
     *   empty-page budget is exact, otherwise content growth is used.
     * @param {Function} hasMoreCheck - Function that returns whether more pages exist
     * @param {Function} isLoadingCheck - Function that returns whether currently loading
     * @param {object} [options] - Additional options
     * @param {boolean} [options.horizontal=false] - The content is a horizontal row.
     * @param {string} [options.trackSelector='.itemsContainer'] - horizontal: element holding the cards.
     * @param {string} [options.scrollerSelector='.emby-scroller'] - horizontal: the visible scroll window.
     */
    function setupInfiniteScroll(state, sectionSelector, loadMoreFn, hasMoreCheck, isLoadingCheck, options = {}) {
        console.debug(`${logPrefix} Setting up infinite scroll for ${sectionSelector}`);

        // Clean up everything from a previous call on this state object (observer,
        // scroll listener, sentinel, retry row) before creating new ones, or the old
        // scroll listener leaks — it stays on window forever, holding a closure over
        // a stale query and a detached sentinel.
        cleanupInfiniteScroll(state);

        const section = document.querySelector(sectionSelector);
        if (!section) return;

        const horizontal = options.horizontal === true;
        const trackSelector = options.trackSelector || '.itemsContainer';
        const scrollerSelector = options.scrollerSelector || '.emby-scroller';

        // Remove old sentinels
        const oldSentinels = section.querySelectorAll('.jellyseerr-scroll-sentinel, .je-scroll-sentinel');
        oldSentinels.forEach(s => s.remove());

        // Create new sentinel
        const sentinel = document.createElement('div');
        sentinel.className = 'je-scroll-sentinel';
        sentinel.style.cssText = 'height:1px;width:100%;pointer-events:none;';
        section.appendChild(sentinel);

        // Track state for retry UI
        let retryCount = 0;
        let retryRow = null;
        let destroyed = false;
        let filling = false;
        let emptyPages = 0;   // consecutive fetched pages that rendered nothing
        let paused = false;   // after max retries / empty-page budget: wait for the button
        let engaged = !horizontal; // horizontal rows start in the idle (small buffer) state

        const removeRetryRow = () => {
            if (retryRow) {
                retryRow.remove();
                retryRow = null;
            }
        };

        /**
         * Shows an action row (retry after failures, or "keep looking" once the
         * empty-page budget is spent). In a horizontal row it sits inline at the
         * end of the track so it is where the viewer is looking.
         * @param {'failed'|'further'} [kind='failed'] - 'failed': says Seerr did
         *   not answer, with a button to try again; 'further': an icon-only button
         *   to look for more.
         */
        const showRetryRow = (kind = 'failed') => {
            if (retryRow) return;
            /**
             * @param {string} key - Locale key
             * @param {string} fallback - English text
             * @returns {string}
             */
            const text = (key, fallback) => {
                const value = typeof JE.t === 'function' ? JE.t(key) : '';
                return value && value !== key ? value : fallback;
            };

            retryRow = document.createElement('div');
            // Jellyfin's own button, on a line that says what happened (styled with the Seerr sections).
            retryRow.className = `je-retry-row jellyseerr-section-message${horizontal ? ' jellyseerr-section-message-inline' : ''}`;
            retryRow.setAttribute('role', 'status');

            const retryButton = document.createElement('button');
            retryButton.type = 'button';
            retryButton.className = 'raised emby-button jellyseerr-section-message-action';
            if (kind === 'failed') {
                const message = document.createElement('span');
                message.textContent = text('discovery_load_failed', 'Seerr did not answer.');
                retryRow.appendChild(message);
                retryButton.textContent = text('discovery_retry', 'Try again');
            } else {
                const label = text('discovery_look_further', 'Look for more');
                retryButton.title = label;
                retryButton.setAttribute('aria-label', label);
                const iconEl = document.createElement('span');
                iconEl.className = 'material-icons';
                iconEl.textContent = 'refresh';
                iconEl.setAttribute('aria-hidden', 'true');
                retryButton.appendChild(iconEl);
            }

            retryButton.addEventListener('click', () => {
                retryCount = 0;
                emptyPages = 0;
                stuckFills = 0;
                lastMeasuredAhead = null;
                paused = false;
                engaged = true;
                removeRetryRow();
                fill();
            });

            retryRow.appendChild(retryButton);
            const track = horizontal ? section.querySelector(trackSelector) : null;
            if (track) track.appendChild(retryRow);
            else sentinel.parentNode.insertBefore(retryRow, sentinel);
        };

        /**
         * Measures how much rendered content is still ahead of the viewer.
         * @returns {{ahead: number, target: number, span: number, inRange: boolean}}
         */
        // A section that is detached or display:none measures as all zeros, which
        // would read as "infinitely short" and start a fill storm into a page
        // nobody can see (e.g. Back pressed before page 1 landed). Not in range.
        const isDisplayed = () => section.isConnected && section.getClientRects().length > 0;

        const measure = () => {
            if (!isDisplayed()) {
                return { ahead: 0, target: 0, span: 0, inRange: false };
            }
            if (horizontal) {
                const track = section.querySelector(trackSelector);
                const scroller = section.querySelector(scrollerSelector) || section;
                const sectionRect = section.getBoundingClientRect();
                const vBuffer = verticalBufferPx();
                // Only fill a row that is on (or near) the screen vertically.
                const inRange = sectionRect.bottom > -vBuffer && sectionRect.top < window.innerHeight + vBuffer;
                if (!track) return { ahead: 0, target: 0, span: 0, inRange };
                // The track box does not grow with its overflowing cards, so
                // measure the real end of the content: the last card's right edge.
                const cards = track.querySelectorAll('.card');
                const last = cards.length ? cards[cards.length - 1] : track;
                const endRight = last.getBoundingClientRect().right;
                const scrollerRect = scroller.getBoundingClientRect();
                const visibleRight = Math.min(scrollerRect.right, window.innerWidth);
                const span = Math.max(scrollerRect.width || window.innerWidth, 400);
                const widths = engaged ? CONFIG.bufferRowWidths : CONFIG.idleRowWidths;
                return { ahead: endRight - visibleRight, target: span * widths, span, inRange };
            }
            const rect = sentinel.getBoundingClientRect();
            const target = verticalBufferPx();
            return { ahead: rect.top - window.innerHeight, target, span: window.innerHeight, inRange: rect.top - window.innerHeight < target };
        };

        // Document-space position of the end of the content: comparing it before
        // and after a load tells whether the load actually added anything.
        const contentEnd = () => {
            if (horizontal) {
                const track = section.querySelector(trackSelector);
                const cards = track ? track.querySelectorAll('.card') : [];
                if (!cards.length) return 0;
                return cards[cards.length - 1].getBoundingClientRect().right - track.getBoundingClientRect().left;
            }
            return sentinel.getBoundingClientRect().top + window.scrollY;
        };

        // Wrap loadMoreFn with retry logic. Resolves true when the load succeeded.
        const wrappedLoad = async (hint) => {
            if (!hasMoreCheck() || isLoadingCheck()) return false;

            removeRetryRow();
            console.debug(`${logPrefix} Loading more items (attempt ${retryCount + 1}, deficit ${Math.round(hint.deficitPx)}px)`);

            try {
                const result = await loadMoreFn(hint);
                retryCount = 0;
                return result && typeof result === 'object' ? result : true;
            } catch (error) {
                if (error.name === 'AbortError') return false;

                retryCount++;
                console.warn(`${logPrefix} Load failed (attempt ${retryCount}/${CONFIG.retry.maxAttempts}):`, error.message);

                if (retryCount >= CONFIG.retry.maxAttempts) {
                    console.warn(`${logPrefix} Max retry attempts reached, showing retry UI`);
                    paused = true;
                    showRetryRow();
                    return false;
                }

                // Auto-retry with backoff
                const delay = calculateBackoff(retryCount);
                console.debug(`${logPrefix} Retrying in ${delay}ms...`);
                await sleep(delay);
                if (destroyed || !sentinel.isConnected) return false;
                return wrappedLoad(hint);
            }
        };

        let lastMeasuredAhead = null;
        let stuckFills = 0;

        /**
         * Keeps loading until the content buffer ahead of the viewer is full,
         * the feed is exhausted, or a load fails permanently.
         */
        // A More Info modal covers the page: nobody is reading the row behind
        // it, and its own requests should not queue behind the row's pages.
        // A fill it stopped is resumed when the modal closes (see the
        // 'jellyseerr-more-info-closed' listener below) — a grid too short to
        // scroll would otherwise never be asked to fill again — and a
        // horizontal row's poll resumes it too.
        const modalOpen = () => !!document.querySelector('.je-more-info-modal');
        let suspendedByModal = false;
        // Loads started by the fill loop; the horizontal poll compares it
        // before and after a fill to tell an idle row from a filling one.
        let loadsStarted = 0;

        const runFill = async () => {
            if (filling || destroyed || paused) return;
            filling = true;
            try {
                while (!destroyed && !paused && sentinel.isConnected && hasMoreCheck() && !isLoadingCheck()) {
                    if (modalOpen()) { suspendedByModal = true; break; }
                    const g = measure();
                    if (!g.inRange) break;
                    const deficit = g.target - g.ahead;
                    if (deficit <= 0) break;
                    if (emptyPages >= CONFIG.maxConsecutiveEmptyPages) {
                        console.debug(`${logPrefix} ${emptyPages} consecutive pages rendered nothing; pausing until "Keep looking" is pressed`);
                        paused = true;
                        showRetryRow('further');
                        break;
                    }
                    if (lastMeasuredAhead !== null && g.ahead <= lastMeasuredAhead + 1) {
                        stuckFills++;
                        if (stuckFills >= CONFIG.maxStuckFills) {
                            console.warn(`${logPrefix} Buffer measurement hasn't grown after ${stuckFills} loads despite non-empty pages; pausing to avoid a runaway fetch loop`);
                            paused = true;
                            showRetryRow('further');
                            break;
                        }
                    } else {
                        stuckFills = 0;
                    }
                    lastMeasuredAhead = g.ahead;

                    const before = contentEnd();
                    // pageBudget: how many more pages may be fetched before the
                    // empty-page valve trips; consumers clamp batch + prefetch to it.
                    const pageBudget = CONFIG.maxConsecutiveEmptyPages - emptyPages;
                    loadsStarted++;
                    const result = await wrappedLoad({ deficitPx: deficit, aheadPx: g.ahead, spanPx: g.span, horizontal, engaged, pageBudget });
                    if (!result) break;
                    if (typeof result === 'object' && typeof result.pages === 'number') {
                        // A load that fetched nothing and rendered nothing made no
                        // progress (a consumer's guard return): stop rather than spin.
                        if (result.pages === 0 && !(result.rendered > 0)) break;
                        emptyPages = result.rendered > 0 ? 0 : emptyPages + result.pages;
                    } else {
                        const after = contentEnd();
                        emptyPages = after > before + 1 ? 0 : emptyPages + 1;
                    }
                }
            } finally {
                filling = false;
            }
        };

        // Horizontal rows: geometry poll for transform scrolling (see
        // CONFIG.horizontalPollMs), stopped while the row is idle.
        let pollTimer = null;
        let idlePolls = 0;
        const pollTick = async () => {
            if (!sentinel.isConnected) { teardown(); return; }
            if (filling) { idlePolls = 0; return; }
            const before = loadsStarted;
            await runFill();
            if (loadsStarted !== before) {
                idlePolls = 0;
            } else if (++idlePolls >= CONFIG.horizontalPollIdleLimit && pollTimer) {
                clearInterval(pollTimer);
                pollTimer = null;
            }
        };
        /** (Re)starts the horizontal poll after something that can move or grow the row. */
        const armPoll = () => {
            if (!horizontal || destroyed) return;
            idlePolls = 0;
            if (!pollTimer) pollTimer = setInterval(pollTick, CONFIG.horizontalPollMs);
        };

        /**
         * Runs the fill loop on request (observer, scroll, resize, consumers,
         * the retry button) and re-arms a horizontal row's poll.
         * @returns {Promise<void>}
         */
        const fill = () => {
            armPoll();
            return runFill();
        };

        // Observer: wakes the fill loop when the sentinel (or, for rows, the
        // section) comes within the buffer distance of the viewport.
        state.activeScrollObserver = new IntersectionObserver(
            (entries) => {
                if (entries.some(e => e.isIntersecting)) fill();
            },
            { rootMargin: `${Math.round(verticalBufferPx())}px` }
        );
        state.activeScrollObserver.observe(horizontal ? section : sentinel);

        // Scroll / resize / row-scroll fallbacks (use JE.helpers.throttle if available, otherwise inline)
        const throttleFn = JE.helpers?.throttle || ((fn, wait) => {
            let lastCall = 0;
            return (...args) => {
                const now = Date.now();
                if (now - lastCall >= wait) {
                    lastCall = now;
                    fn(...args);
                }
            };
        });
        const onUserScroll = throttleFn(() => {
            if (!sentinel.isConnected) {
                // Sentinel was removed from the DOM (e.g. user navigated away) without
                // cleanupInfiniteScroll being called. Self-heal so this listener doesn't
                // keep firing requests forever from other pages.
                teardown();
                return;
            }
            fill();
        }, 100);
        // Interaction with a horizontal row switches it from the idle buffer to
        // the full read-ahead buffer. A press, tap or focus landing on a card is
        // the viewer picking a title (opening its More Info modal), not reading
        // along the row: it must not switch the buffer and fetch pages (plus
        // prefetch) behind the modal. Scrolling, wheeling, swiping and keyboard
        // navigation of the row still do, as does pressing the row's own
        // scroll buttons.
        const CARD_EVENT_TYPES = new Set(['pointerdown', 'touchstart', 'focusin']);
        const onEngage = (event) => {
            if (CARD_EVENT_TYPES.has(event.type) && event.target?.closest?.('.card')) return;
            if (!engaged) { engaged = true; fill(); }
        };

        const listeners = [];
        const listen = (target, type, handler, opts) => {
            target.addEventListener(type, handler, opts);
            listeners.push(() => target.removeEventListener(type, handler, opts));
        };
        listen(window, 'scroll', onUserScroll, { passive: true });
        listen(window, 'resize', onUserScroll, { passive: true });
        listen(document, 'jellyseerr-more-info-closed', () => {
            if (!suspendedByModal) return;
            suspendedByModal = false;
            fill();
        });
        if (horizontal) {
            // emby-scroller scrolls an inner element (native) or translates the
            // track (transform); catch both plus the input that drives them.
            listen(section, 'scroll', onUserScroll, { passive: true, capture: true });
            listen(section, 'wheel', onUserScroll, { passive: true });
            listen(section, 'touchmove', onUserScroll, { passive: true });
            listen(section, 'keydown', onUserScroll, { passive: true });
            listen(section, 'focusin', onUserScroll, { passive: true });
            // A press (e.g. the scroller's own arrow buttons, which may
            // translate the track) only re-arms the poll: like the poll always
            // did, it fills on its next tick, not on the press itself.
            listen(section, 'pointerdown', armPoll, { passive: true, capture: true });
            // The row can also shrink with no input on it: a card hidden through
            // the hide dialog (confirmed long after the press), or cards taken
            // out of the track. Re-arm the poll then too, so it refills on its
            // next tick as the always-running poll did.
            listen(window, 'je-hidden-content-changed', armPoll);
            const track = section.querySelector(trackSelector);
            if (track && typeof MutationObserver !== 'undefined') {
                // The track's own children only: no subtree, no attributes.
                const trackObserver = new MutationObserver(() => armPoll());
                trackObserver.observe(track, { childList: true });
                listeners.push(() => trackObserver.disconnect());
            }
            // touchmove: a swipe that starts on a card is still reading the row.
            ['scroll', 'wheel', 'touchstart', 'touchmove', 'keydown', 'focusin', 'pointerdown'].forEach(type =>
                listen(section, type, onEngage, { passive: true, capture: true }));
            armPoll();
        }

        const teardown = () => {
            destroyed = true;
            listeners.splice(0).forEach(off => off());
            if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
            if (state.activeScrollObserver) {
                state.activeScrollObserver.disconnect();
                state.activeScrollObserver = null;
            }
            // A self-healed (sentinel gone) engine must not leave a dead fill()
            // behind for callers to poke; only clear it if it is still ours.
            if (state.fill === fill) state.fill = null;
        };

        // Store for cleanup
        state._teardown = teardown;
        state._sentinel = sentinel;
        state._removeRetryRow = removeRetryRow;
        state.fill = fill;

        // Fill the buffer straight away — the first page rarely covers three viewports.
        fill();
    }

    /**
     * Cleanup infinite scroll
     * @param {object} state - State object
     */
    function cleanupInfiniteScroll(state) {
        if (state._teardown) {
            state._teardown();
            state._teardown = null;
        }

        if (state.activeScrollObserver) {
            state.activeScrollObserver.disconnect();
            state.activeScrollObserver = null;
        }

        if (state._sentinel) {
            state._sentinel.remove();
            state._sentinel = null;
        }

        if (state._removeRetryRow) {
            state._removeRetryRow();
            state._removeRetryRow = null;
        }

        state.fill = null;
    }

    // ============================================================================
    // BATCHES BUILT IN SHORT SLICES
    // ============================================================================
    // A load can bring 80-160 cards, and building them all in one go was one
    // long task. The cards that land where the viewer can see them (or within
    // half a screen of it) are still built and appended at once. The rest of
    // the batch, which the scroll engine renders well below the fold, is built
    // off-document in slices of BUILD_SLICE_MS with the browser free to handle
    // input and draw frames in between, then appended in one go — so it is
    // still laid out in a single frame: every frame that changes the page costs
    // a share proportional to the whole page (layout, paint, layerization), and
    // appending slice by slice would pay that share once per slice.
    const BUILD_SLICE_MS = 8;

    // Task-queue yield (no timer clamping, no throttling in hidden tabs).
    const yieldChannel = typeof MessageChannel !== 'undefined' ? new MessageChannel() : null;
    const yieldWaiters = [];
    if (yieldChannel) {
        yieldChannel.port1.onmessage = () => {
            const resume = yieldWaiters.shift();
            if (resume) resume();
        };
    }

    /**
     * Resolves in a later task, letting the browser run input handlers and
     * render a frame in between.
     * @returns {Promise<void>}
     */
    function yieldToBrowser() {
        if (!yieldChannel) return new Promise(resolve => setTimeout(resolve, 0));
        return new Promise((resolve) => {
            yieldWaiters.push(resolve);
            yieldChannel.port2.postMessage(null);
        });
    }

    /**
     * The viewport box of the first of `elements` that has a size.
     * @param {Array<Element|null>} elements - Candidates, innermost first
     * @returns {DOMRect|null} Null when none is laid out with a size
     */
    function firstSizedBox(elements) {
        for (const el of elements) {
            if (!el) continue;
            const box = el.getBoundingClientRect();
            if (box.width > 0 && box.height > 0) return box;
        }
        return null;
    }

    /**
     * How many cards appended to the end of a container would land on screen
     * or within half a screen past its edge: the part of a batch that must be
     * appended at once so nothing pops in where the viewer is looking. While
     * the container holds no card to measure (e.g. filtering removed every
     * card of the first page), there is no telling how many cards cover the
     * screen, so a container in view takes the whole batch at once.
     * @param {HTMLElement} container - Element holding the .card elements
     * @param {object} [options]
     * @param {boolean} [options.horizontal=false] - A horizontal row (cards extend to the right)
     * @returns {number} May be Infinity (every card of the batch)
     */
    function cardsInView(container, options = {}) {
        const scroll = JE.seamlessScroll;
        if (!scroll?.cardsNeeded || !container.isConnected) return 0;
        const rect = container.getBoundingClientRect();
        if (options.horizontal) {
            // A row above or below the screen shows none of its new cards. An
            // empty track measures zero high while its row (header, scroller)
            // is on screen: judge the row by its scroller or section then.
            const row = firstSizedBox([container, container.closest('.emby-scroller'), container.closest('.verticalSection')]);
            if (!row || row.bottom <= 0 || row.top >= window.innerHeight) return 0;
            let last = container.lastElementChild;
            while (last && !last.classList.contains('card')) last = last.previousElementSibling;
            const end = last ? last.getBoundingClientRect().right : rect.left;
            const gapPx = window.innerWidth * 1.5 - end;
            return gapPx > 0 ? scroll.cardsNeeded(container, { deficitPx: gapPx, horizontal: true }, Infinity) : 0;
        }
        const gapPx = window.innerHeight * 1.5 - rect.bottom;
        return gapPx > 0 ? scroll.cardsNeeded(container, { deficitPx: gapPx }, Infinity) : 0;
    }

    /**
     * Appends cards for `items` to the end of `container`: the first
     * `syncCount` (the ones in view) at once, the rest built in short slices
     * across tasks and appended together at the end. The returned promise
     * settles once every card is in, so a caller reporting to the scroll
     * engine measures the whole batch. A card that fails to build rejects
     * the promise with the batch's cards taken out again (a batch built in
     * one go added nothing either); a dropped batch keeps the cards already
     * appended. Either way the posters of the cards left out are released.
     * @param {HTMLElement} container
     * @param {Array} items - Items to render, in order
     * @param {function(Object): (HTMLElement|null)} createCard - Builds one item's card
     * @param {object} [options]
     * @param {number} [options.syncCount=0] - Cards that must be appended synchronously
     * @param {function(): boolean} [options.isCurrent] - False once the batch is
     *   superseded (navigation, re-sort): the cards not appended yet are dropped
     * @returns {Promise<number>} Number of cards appended
     */
    async function appendInSlices(container, items, createCard, options = {}) {
        const { syncCount = 0, isCurrent = () => true } = options;
        let index = 0;
        /**
         * Builds cards into a fragment: at least `minCount`, then more while
         * the slice is under `budgetMs` of script time.
         * @param {DocumentFragment} fragment
         * @param {number} minCount
         * @param {number} budgetMs
         * @returns {number} Cards built
         */
        const build = (fragment, minCount, budgetMs) => {
            const start = performance.now();
            let count = 0;
            while (index < items.length && (count < minCount || performance.now() - start < budgetMs)) {
                const card = createCard(items[index++]);
                if (card) {
                    fragment.appendChild(card);
                    count++;
                }
            }
            return count;
        };

        // Cards built but not in the container yet.
        let pending = document.createDocumentFragment();
        // The cards appended at once.
        let syncCards = [];
        let settled = false;
        try {
            let appended = 0;
            if (syncCount > 0) {
                appended = build(pending, syncCount, 0);
                if (appended > 0) {
                    syncCards = Array.from(pending.children);
                    container.appendChild(pending);
                }
                pending = document.createDocumentFragment();
            }
            let built = build(pending, 0, BUILD_SLICE_MS);
            while (index < items.length) {
                await yieldToBrowser();
                if (!isCurrent()) {
                    // Dropped: the cards built so far are released below.
                    settled = true;
                    return appended;
                }
                built += build(pending, 1, BUILD_SLICE_MS);
            }
            if (built > 0) container.appendChild(pending);
            settled = true;
            return appended + built;
        } finally {
            // Stop watching the posters of cards that never made it in (the
            // poster sweep leaves cards inside a fragment alone).
            if (pending.firstChild) JE.jellyseerrUI?.releasePosters?.(pending);
            if (!settled && syncCards.length > 0) {
                syncCards.forEach(card => card.remove());
                JE.jellyseerrUI?.releasePosters?.();
            }
        }
    }

    // ============================================================================
    // THE LINE THAT SAYS SEERR DID NOT ANSWER
    // ============================================================================

    /**
     * Adds the rules of the line that says Seerr did not answer, with its retry
     * button, to the page (once): the retry row above (Seerr search and the
     * discovery sections) and the discovery sections' own message rows. They
     * load with the scroll engine, which every Seerr page has, at the place in
     * the cascade the discovery stylesheet held them.
     */
    function injectSectionMessageStyles() {
        if (document.getElementById('jellyseerr-section-message-styles') || !document.head) return;
        const style = document.createElement('style');
        style.id = 'jellyseerr-section-message-styles';
        style.textContent = `
            .jellyseerr-section-message { display: flex; flex-wrap: wrap; align-items: center; gap: .6em 1em; padding: .9em 0; color: var(--jf-palette-text-secondary, rgba(255,255,255,.7)); }
            .jellyseerr-section-message-action { margin: 0; flex: none; }
            .jellyseerr-section-message-inline { display: inline-flex; flex-direction: column; justify-content: center; vertical-align: middle; white-space: normal; padding: 1em 1.5em; max-width: 14em; text-align: center; }
        `;
        document.head.appendChild(style);
    }

    injectSectionMessageStyles();

    // ============================================================================
    // EXPOSE API
    // ============================================================================

    JE.seamlessScroll = {
        // Helpers
        createDeduplicator,
        cardsNeeded,
        cardsInView,
        appendInSlices,

        // Simple API (backward compatible)
        setupInfiniteScroll,
        cleanupInfiniteScroll,

        // Configuration (can be modified at runtime)
        CONFIG
    };

})(window.JellyfinEnhanced || (window.JellyfinEnhanced = {}));
