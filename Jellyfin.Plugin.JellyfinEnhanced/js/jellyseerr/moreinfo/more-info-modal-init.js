// /js/jellyseerr/moreinfo/more-info-modal-init.js
// Public surface + orchestration for the Jellyseerr more-info modal:
// open/close, modal lifecycle, refresh and navigation cleanup.
(function(JE) {
    'use strict';

    const moreInfoModal = JE.jellyseerrMoreInfo = JE.jellyseerrMoreInfo || {};
    JE.internals = JE.internals || {};
    // Shared state is seeded by more-info-modal-data.js, which loads with the
    // seerr group, before this one (seerr-more-info).
    const internal = JE.internals.moreInfoModal;
    const state = internal.state;
    const logPrefix = '🪼 Jellyfin Enhanced: Jellyseerr More Info:';
    let openGeneration = 0;
    // Back (B on a TV controller) has to close the modal instead of leaving the
    // page behind it, so an open modal owns one history entry that Back pops.
    let historyEntryActive = false;
    let popPending = false;
    let restoreFocus = null;
    const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Open the more info modal for a movie or TV show
 * @param {number} tmdbId - The TMDB ID
 * @param {string} mediaType - 'movie' or 'tv'
 */
moreInfoModal.open = async function(tmdbId, mediaType) {
    activeChildDialog?.dismiss(null);
    const generation = ++openGeneration;
    // Opening another title while the modal is open keeps the original opener.
    if (!state.currentModal || state.currentModal._isClosing) restoreFocus = JE.core?.ui?.rememberFocus?.();
    try {
        // Fetch details first so the modal can open immediately
        const data = await internal.fetchMediaDetails(tmdbId, mediaType);
        if (generation !== openGeneration) return;
        // The streaming row follows the user's Seerr streaming region (cached after the first open).
        if (JE?.pluginConfig?.ElsewhereUseSeerrRegion) await JE.jellyseerrAPI?.getStreamingRegion?.();
        if (generation !== openGeneration) return;
        if (!data) {
            internal.showError('Failed to load media information');
            return;
        }

        // Render modal immediately
        showModal(data, mediaType);
        const openedModal = state.currentModal;

        // For TV shows, backfill missing season metadata (poster, overview, airDate) from TMDB/episodes
        if (mediaType === 'tv' && data.seasons?.some(s => s.episodeCount > 0 && (!s.airDate || !s.posterPath))) {
            internal.backfillSeasonMetadata(tmdbId, data);
        }

        // Fetch ratings in the background and populate when ready
        internal.fetchRatings(tmdbId, mediaType, data)
            .then((ratings) => {
                // Modal might have been closed or replaced; ensure we're updating the correct one
                if (state.currentModal !== openedModal || openedModal._isClosing) return;
                const modalTmdbId = state.currentModal?.dataset?.tmdbId;
                const modalMediaType = state.currentModal?.dataset?.mediaType;
                if (String(modalTmdbId) !== String(data.id) || modalMediaType !== mediaType) return;

                data.ratings = ratings;
                const mount = state.currentModal.querySelector('[data-mount="ratings"]');
                if (mount) {
                    const logos = internal.buildRatingLogos(ratings, data, mediaType, tmdbId);
                    mount.innerHTML = logos || '';
                    // RT's URL often arrives after the facts row was rendered.
                    if (JE.core?.ui?.isTvLayout?.()) {
                        const pending = state.currentModal.querySelector('span.je-more-info-fact.rt');
                        const rt = mediaType === 'tv' ? ratings?.url : ratings?.rt?.url;
                        if (pending && internal.phoneProvider(rt) === 'Rotten Tomatoes') {
                            const button = document.createElement('button');
                            button.type = 'button';
                            button.dataset.qr = rt;
                            button.className = pending.className;
                            button.title = pending.title;
                            button.setAttribute('aria-label', internal.phoneLabel('Rotten Tomatoes'));
                            button.append(...pending.childNodes);
                            pending.replaceWith(button);
                        }
                    }
                }
            })
            .catch((error) => {
                console.error(`${logPrefix} Failed to fetch ratings for TMDB ID ${tmdbId}:`, error);
                // Silently fail; modal is already shown without ratings
            });
    } catch (error) {
        if (generation !== openGeneration) return;
        console.error('Error opening more info modal:', error);
        internal.showError('Failed to load media information');
    }
}

/**
 * Refresh modal data and update displays
 */
async function refreshModalData(data, mediaType, modal, refreshBtn) {
    try {
        // Show loading state on button
        refreshBtn.classList.add('loading');
        refreshBtn.disabled = true;

        // Fetch fresh data
        const freshData = await internal.fetchMediaDetails(data.id, mediaType);
        if (state.currentModal !== modal || modal._isClosing) return;
        if (!freshData) {
            internal.showError('Failed to refresh media information');
            refreshBtn.classList.remove('loading');
            refreshBtn.disabled = false;
            return;
        }

        // Update data object with fresh info
        Object.assign(data, freshData);

        // Re-render the action buttons/chips to show updated status (chip, downloads, request button)
        internal.renderActions(data, mediaType);
        if (mediaType === 'tv') {
            internal.enrichSeasonCardsWithJellyfinLinks(data, modal);
        }

        refreshBtn.classList.remove('loading');
        refreshBtn.disabled = false;

    } catch (error) {
        if (state.currentModal !== modal || modal._isClosing) return;
        console.error('Error refreshing modal data:', error);
        internal.showError('Failed to refresh modal data');
        refreshBtn.classList.remove('loading');
        refreshBtn.disabled = false;
    }
}

/** Show a local code using the same single child dismissal slot as trailers. */
function showPhone(modal, tile) {
    if (activeChildDialog || state.currentModal !== modal || modal._isClosing || !JE.core.ui.isTvLayout()
        || document.body.classList.contains('jellyseerr-modal-is-open')) return;
    const url = tile.dataset.qr;
    const provider = internal.phoneProvider(url);
    if (!provider || tile.getAttribute('aria-label') !== internal.phoneLabel(provider)) return;
    const overlay = modal.querySelector('.modal-overlay');
    const panel = document.createElement('section');
    panel.className = 'je-phone';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', provider);
    function add(tag, text) {
        const node = document.createElement(tag);
        node.textContent = text;
        panel.appendChild(node);
        return node;
    }
    add('strong', provider);
    const hint = add('div', JE.t('tv_phone_scan'));
    try {
        const code = internal.qrcode(0, 'M');
        code.addData(url, 'Byte');
        code.make();
        const n = code.getModuleCount();
        const limit = Math.min(446, innerWidth - 64, innerHeight * 0.62);
        const step = Math.max(1, Math.floor(limit / (n + 8)));
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = (n + 8) * step;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#000';
        for (let y = 0; y < n; y++) {
            for (let x = 0; x < n; x++) {
                if (code.isDark(y, x)) ctx.fillRect((x + 4) * step, (y + 4) * step, step, step);
            }
        }
        canvas.setAttribute('aria-label', JE.t('tv_phone_code').replace('{provider}', provider));
        panel.appendChild(canvas);
    } catch (_) {
        hint.textContent = JE.t('tv_phone_unavailable');
    }
    add('small', new URL(url).hostname);
    const close = add('button', JE.t('awards_close') || 'Close');
    close.type = 'button';
    const owner = activeChildDialog = {dismiss};
    const display = overlay.style.display;
    function dismiss(focus = tile) {
        if (activeChildDialog !== owner) return;
        activeChildDialog = null;
        window.removeEventListener('keydown', key, true);
        window.removeEventListener('pagehide', leave);
        window.removeEventListener('hashchange', leave);
        panel.remove();
        overlay.style.display = display;
        if (focus?.isConnected) focus.focus({preventScroll:true});
        else if (focus) focusFirstAction(modal);
    }
    function leave() { dismiss(null); }
    function key(e) {
        e.stopImmediatePropagation();
        e.preventDefault();
        if (JE.core.ui.isTvBackKey(e)) {
            JE.core.ui.swallowTvBack();
            dismiss();
        } else if (!e.repeat && (e.key === 'Enter' || e.key === ' ' || e.keyCode === 13)) dismiss();
    }
    close.onclick = () => dismiss();
    overlay.style.display = 'none';
    modal.appendChild(panel);
    window.addEventListener('keydown', key, true);
    window.addEventListener('pagehide', leave);
    window.addEventListener('hashchange', leave);
    close.focus();
}

// One child (trailer or QR) owns dismissal and focus per More Info modal.
let activeChildDialog = null;
// In-memory fallback keeps each user's choice when storage is denied.
const clipPreferences = Object.create(null);

function openClip(modal, tile) {
    if (activeChildDialog || state.currentModal !== modal || modal._isClosing || !JE.core.ui.isTvLayout()) return;
    const tiles = Array.from(modal.querySelectorAll('button.trailer-item'))
        .filter(item => /^[A-Za-z0-9_-]{11}$/.test(item.dataset.video || ''));
    let index = tiles.indexOf(tile);
    if (index < 0) return;
    // Same origin/client and Jellyfin user; never synced to another device.
    const preferenceKey = JE.session?.userScopedKey?.('JE_tv_clip_auto_next') ||
        `JE_tv_clip_auto_next:${window.ApiClient?.getCurrentUserId?.() || 'anonymous'}`;
    let preference = clipPreferences[preferenceKey];
    if (preference === undefined) {
        try {
            const saved = localStorage.getItem(preferenceKey);
            preference = saved === 'false' ? false : true;
        } catch (_) { preference = true; }
        clipPreferences[preferenceKey] = preference;
    }
    const overlay = modal.querySelector('.modal-overlay');
    const panel = document.createElement('section');
    panel.className = 'je-tv-clip';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', tile.title || 'YouTube');
    const status = document.createElement('div');
    status.setAttribute('role', 'status');
    const screen = document.createElement('div');
    screen.className = 'je-clip-screen';
    const controls = document.createElement('div');
    controls.className = 'je-clip-controls';
    const playButton = document.createElement('button');
    playButton.type = 'button';
    playButton.className = 'je-clip-play';
    playButton.textContent = JE.t('tv_clip_play');
    let previous, next, autoNext;
    if (tiles.length > 1) {
        previous = document.createElement('button');
        next = document.createElement('button');
        for (const [button, key, path] of [[previous, 'tv_clip_previous', 'M6 5h2v14H6zm3 7 9-7v14z'], [next, 'tv_clip_next', 'M16 5h2v14h-2zM6 5l9 7-9 7z']]) {
            button.type = 'button';
            button.title = JE.t(key);
            button.setAttribute('aria-label', JE.t(key));
            button.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>`;
        }
        previous.className = 'je-clip-prev';
        next.className = 'je-clip-next';
        previous.onclick = () => navigate(index - 1);
        next.onclick = () => navigate(index + 1);
        controls.appendChild(previous);
    }
    controls.appendChild(playButton);
    if (next) {
        controls.appendChild(next);
        const label = document.createElement('label');
        autoNext = document.createElement('input');
        autoNext.type = 'checkbox';
        autoNext.checked = preference;
        autoNext.onchange = () => {
            clipPreferences[preferenceKey] = autoNext.checked;
            try { localStorage.setItem(preferenceKey, String(autoNext.checked)); } catch (_) { /* Keep the in-memory choice. */ }
        };
        label.append(autoNext, document.createTextNode(JE.t('tv_clip_auto_next')));
        controls.appendChild(label);
    }
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'je-clip-close';
    close.textContent = JE.t('awards_close');
    controls.appendChild(close);
    panel.append(status, screen, controls);
    overlay.style.display = 'none';
    modal.appendChild(panel);
    let finished = false, generation = 0, completed = false, readyStarted = false, playing = false;
    let player, poll, monitor, deadline, script, scriptError, blurTimer, tracePresses = 0;
    let invalidateProgress = () => {};
    // Lab-only: five remote 8 presses (or ?jeClipTrace=1); no network or IDs.
    let traceNode;
    function enableTrace() {
        if (traceNode) return;
        traceNode = document.createElement('pre');
        traceNode.style.cssText = 'position:absolute;top:1em;left:1em;z-index:10;background:#000d;color:#fff;font:14px monospace;pointer-events:none;white-space:pre';
        panel.appendChild(traceNode);
        trace('enabled; loop=0, no playlist');
    }
    const traceLines = [];
    try {
        if (new URLSearchParams(location.search).get('jeClipTrace') === '1') enableTrace();
    } catch (_) { /* Diagnostics are optional. */ }
    function trace(text) {
        if (!traceNode) return;
        traceLines.push(`g${generation} ${text}`);
        if (traceLines.length > 12) traceLines.shift();
        traceNode.textContent = traceLines.join('\n');
    }
    const owner = activeChildDialog = { dismiss };
    const current = () => activeChildDialog === owner && !finished;
    const busy = () => document.querySelector('.youtubePlayerContainer') ||
        Array.from(document.querySelectorAll('video,audio')).some(el => !el.paused && !el.ended);

    function release() {
        finished = true;
        releasePlayer();
        clearTimeout(blurTimer);
        screen.hidden = true;
    }
    function releasePlayer() {
        generation++;
        clearInterval(poll);
        clearInterval(monitor);
        monitor = null;
        invalidateProgress = () => {};
        clearTimeout(deadline);
        script?.removeEventListener('error', scriptError);
        const old = player;
        player = null;
        try { old?.destroy(); } catch (_) { /* A partial iframe can already be detached. */ }
        screen.textContent = '';
    }
    function dismiss(focus = tile) {
        if (activeChildDialog !== owner) return;
        activeChildDialog = null;
        release();
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('blur', reclaim);
        window.removeEventListener('pagehide', leave);
        panel.remove();
        overlay.style.display = '';
        if (focus?.isConnected) focus.focus({preventScroll: focus === tile});
    }
    function leave() { dismiss(null); }
    function reclaim() {
        // A pointer press inside a cross-origin frame cannot bubble Back to us.
        clearTimeout(blurTimer);
        blurTimer = setTimeout(() => {
            if (current() && screen.contains(document.activeElement)) close.focus();
        }, 0);
    }
    function onKey(e) {
        e.stopImmediatePropagation();
        if (!e.repeat && (e.key === '8' || e.keyCode === 56 || e.keyCode === 104)) {
            if (++tracePresses === 5) enableTrace();
        } else if (!e.repeat) tracePresses = 0;
        if (JE.core.ui.isTvBackKey(e)) {
            e.preventDefault();
            JE.core.ui.swallowTvBack();
            dismiss();
        } else if (e.key === 'Enter' || e.key === ' ' || e.keyCode === 13) {
            e.preventDefault();
            if (!e.repeat && controls.contains(document.activeElement)) document.activeElement.click();
        } else if (e.key === 'Tab' || e.key?.startsWith('Arrow')) {
            e.preventDefault();
            const buttons = Array.from(controls.querySelectorAll('button:not(:disabled), input:not(:disabled)'));
            const step = e.shiftKey || e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
            buttons[(buttons.indexOf(document.activeElement) + step + buttons.length) % buttons.length].focus();
        }
    }
    function action(text, fn) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = text;
        button.onclick = fn;
        controls.prepend(button);
        button.focus();
    }
    function fail(message) {
        if (!current()) return;
        release();
        status.textContent = message;
        controls.textContent = '';
        controls.appendChild(close);
        close.focus();
        const other = tiles.find(b => b !== tiles[index]);
        if (other) action(JE.t('tv_clip_other'), () => dismiss(other));
    }
    function networkError() {
        if (script?.dataset.jeClip) script.remove();
        fail(JE.t('tv_clip_unavailable'));
    }
    function arm() {
        clearTimeout(deadline);
        const token = generation;
        deadline = setTimeout(() => { if (current() && generation === token) networkError(); }, 15000);
    }
    function updateControls() {
        if (previous) {
            const focused = document.activeElement;
            const losesFocus = (focused === previous && index === 0) ||
                (focused === next && index === tiles.length - 1);
            previous.disabled = index === 0;
            next.disabled = index === tiles.length - 1;
            if (losesFocus) close.focus();
        }
        playButton.textContent = JE.t(playing ? 'tv_clip_pause' : 'tv_clip_play');
    }
    function navigate(to) {
        if (!current() || to < 0 || to >= tiles.length) return;
        releasePlayer();
        index = to;
        panel.setAttribute('aria-label', tiles[index].title || 'YouTube');
        completed = false;
        readyStarted = false;
        playing = false;
        if (document.activeElement === playButton) close.focus();
        playButton.disabled = true;
        status.textContent = JE.t('tv_clip_loading');
        updateControls();
        if (busy()) return fail(JE.t('tv_clip_busy'));
        arm();
        load();
    }
    function finish(token, source) {
        if (!current() || token !== generation || completed) return;
        trace(`finish ${source}`);
        completed = true;
        releasePlayer();
        playing = false;
        playButton.disabled = false;
        status.textContent = '';
        updateControls();
        if (autoNext?.checked && index + 1 < tiles.length) navigate(index + 1);
    }
    function startMonitor(token) {
        if (monitor) return;
        let lastState, lastPosition, lastDuration, samples = 0, progress = 0, pendingReset = false;
        invalidateProgress = () => { progress = 0; pendingReset = false; lastPosition = undefined; lastDuration = undefined; };
        monitor = setInterval(() => {
            if (!current() || generation !== token || !player) return;
            let stateValue, position, duration;
            try { stateValue = player.getPlayerState?.(); } catch (_) { /* Getter unavailable. */ }
            try { position = player.getCurrentTime?.(); } catch (_) { /* Getter unavailable. */ }
            try { duration = player.getDuration?.(); } catch (_) { /* Getter unavailable. */ }
            const pos = Number.isFinite(position) ? position.toFixed(1) : '?';
            const dur = Number.isFinite(duration) && duration > 0 ? duration.toFixed(1) : '?';
            const wrap = Number.isFinite(lastPosition) && Number.isFinite(position) &&
                Number.isFinite(duration) && duration > 0 && lastPosition >= duration - 2 && position <= 2;
            if (stateValue !== lastState || wrap || ++samples % 8 === 0) {
                trace(`poll s=${Number.isFinite(stateValue) ? stateValue : '?'} ${pos}/${dur}${wrap ? ' near-end->start' : ''}`);
            }
            if (stateValue === 0) return finish(token, 'poll-ended');
            // Infer the observed LG reset only after ordinary forward samples and a
            // second near-zero PLAYING sample; a deliberate seek can still mimic it.
            const valid = Number.isFinite(position) && position >= 0 &&
                Number.isFinite(duration) && duration > 2 && position <= duration + 0.25;
            const stable = valid && Number.isFinite(lastDuration) && Math.abs(duration - lastDuration) <= 0.25;
            const delta = position - lastPosition;
            if (pendingReset) {
                if (stable && stateValue === 1 && position <= 2 && delta >= 0.05 && delta <= 1.5)
                    return finish(token, 'confirmed-reset');
                pendingReset = false;
                progress = 0;
            } else if (stable && progress >= 3 && lastState === 1 &&
                       (stateValue === 1 || stateValue === 3) &&
                       lastPosition >= duration - 2 && position <= 0.5) {
                pendingReset = true;
                trace('reset candidate');
            } else if (stable && stateValue === 1 && lastState === 1 && delta >= 0.05 && delta <= 1.5) {
                progress++;
            } else {
                progress = 0;
            }
            lastState = stateValue;
            lastPosition = valid ? position : undefined;
            lastDuration = valid ? duration : undefined;
        }, 500);
    }
    function blocked() {
        if (!current()) return;
        trace('autoplay blocked');
        clearTimeout(deadline);
        playing = false;
        playButton.disabled = false;
        status.textContent = JE.t('tv_clip_blocked');
        updateControls();
    }
    function play() {
        if (!current()) return;
        if (completed) return navigate(index);
        arm();
        trace('play request');
        try { player.playVideo(); } catch (_) { networkError(); }
    }
    playButton.onclick = () => {
        if (playing) {
            invalidateProgress();
            try { player.pauseVideo(); } catch (_) { networkError(); }
        } else play();
    };
    function mount() {
        if (!current() || typeof window.YT?.Player !== 'function') return;
        clearInterval(poll);
        script?.removeEventListener('error', scriptError);
        if (busy()) return fail(JE.t('tv_clip_busy'));
        const token = generation;
        const valid = () => current() && generation === token;
        const target = document.createElement('div');
        screen.appendChild(target);
        try {
            player = new window.YT.Player(target, {
                videoId: tiles[index].dataset.video, width: '100%', height: '100%',
                playerVars: {origin: location.origin, controls: 1, playsinline: 1, fs: 0, loop: 0},
                events: {
                    onReady: () => {
                        if (!valid() || completed) return;
                        trace('ready');
                        startMonitor(token);
                        if (readyStarted) return;
                        readyStarted = true;
                        playButton.disabled = false;
                        play();
                    },
                    onAutoplayBlocked: () => { if (valid() && !completed) blocked(); },
                    onStateChange: e => {
                        if (!valid()) return;
                        trace(`event s=${Number.isFinite(e.data) ? e.data : '?'}`);
                        if (e.data === 2) invalidateProgress();
                        if (e.data === 0) {
                            finish(token, 'event-ended');
                        } else if (!completed && (e.data === 1 || e.data === 2)) {
                            clearTimeout(deadline);
                            status.textContent = '';
                            playing = e.data === 1;
                            if (playing) readyStarted = true;
                            playButton.disabled = false;
                            updateControls();
                        }
                    },
                    onError: e => {
                        if (!valid()) return;
                        trace(`error=${Number.isFinite(e.data) ? e.data : '?'}`);
                        if (e.data === 101 || e.data === 150) fail(JE.t('tv_clip_denied'));
                        else fail(JE.t('tv_clip_unavailable'));
                    }
                }
            });
            const frame = player.getIframe?.();
            if (frame) {
                frame.tabIndex = -1;
                if (traceNode) {
                    try {
                        const params = new URL(frame.src).searchParams;
                        trace(`iframe loop=${params.get('loop') || '-'} playlist=${params.has('playlist') ? 'yes' : 'no'}`);
                    } catch (_) { trace('iframe config unavailable'); }
                }
            }
        } catch (_) { if (valid()) networkError(); }
    }
    function load() {
        if (window.YT?.Player) return mount();
        // Observe readiness without overwriting Jellyfin's global API callback.
        const url = 'https://www.youtube.com/iframe_api';
        script = Array.from(document.scripts).find(s => s.src === url);
        if (!script) {
            script = document.createElement('script');
            script.src = url;
            script.referrerPolicy = 'strict-origin-when-cross-origin';
            script.dataset.jeClip = '1';
            document.head.appendChild(script);
        }
        const token = generation;
        scriptError = () => { if (current() && generation === token) networkError(); };
        script.addEventListener('error', scriptError);
        poll = setInterval(() => { if (current() && generation === token) mount(); }, 100);
    }
    close.onclick = () => dismiss();
    playButton.disabled = true;
    updateControls();
    close.focus();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', reclaim);
    window.addEventListener('pagehide', leave);
    status.textContent = JE.t('tv_clip_loading');
    if (busy()) return fail(JE.t('tv_clip_busy'));
    if (window.innerWidth < 240 || window.innerHeight < 380) return fail(JE.t('tv_clip_unavailable'));
    arm();
    load();
}

/** Show the modal with media information. */
function showModal(data, mediaType) {
    // Replace the current modal without canceling this open operation.
    closeCurrentModal();

    const modal = document.createElement('div');
    modal.className = 'je-more-info-modal';
    modal.innerHTML = internal.buildModalContent(data, mediaType);
    // Tag modal so async updates only apply to the current item
    modal.dataset.tmdbId = String(data.id || '');
    modal.dataset.mediaType = mediaType;

    modal.addEventListener('click', e => {
        const phone = e.target.closest?.('button[data-qr]');
        if (phone) {
            e.preventDefault();
            e.stopPropagation();
            showPhone(modal, phone);
            return;
        }
        const tile = e.target.closest?.('button.trailer-item[data-video]');
        if (tile) {
            e.preventDefault();
            e.stopPropagation();
            openClip(modal, tile);
        }
    });
    // Add event listeners
    modal.addEventListener('click', (e) => {
        if (e.target === modal || e.target.classList.contains('modal-overlay')) {
            dismissModal();
        }
    });

    // Refresh button handler
    const refreshBtn = modal.querySelector('.modal-refresh');
    if (refreshBtn) {
        refreshBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            e.stopPropagation();
            await refreshModalData(data, mediaType, modal, refreshBtn);
        });
    }

    // Close button handler
    const closeBtn = modal.querySelector('.modal-close');
    if (closeBtn) {
        closeBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            dismissModal();
        });
    }

    // Collection button handler
    const collectionBtn = modal.querySelector('.je-collection-card-button');
    if (collectionBtn) {
        collectionBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const collectionId = parseInt(collectionBtn.dataset.collectionId, 10);
            const collectionName = collectionBtn.dataset.collectionName;
            if (collectionId && collectionName) {
                JE.jellyseerrUI.showCollectionRequestModal(collectionId, collectionName);
            }
        });
    }

    document.body.appendChild(modal);
    state.currentModal = modal;

    if (!historyEntryActive) {
        history.pushState(null, '', location.href);
        historyEntryActive = true;
    }

    // Back closes the modal; preventDefault keeps Jellyfin from exiting the app on Home.
    const handleEscape = (e) => {
        // A dialog stacked above the modal (the request modal) closes first.
        if (!JE.core.ui.isTvBackKey(e) || document.body.classList.contains('jellyseerr-modal-is-open')) return;
        e.preventDefault();
        JE.core.ui.swallowTvBack();
        dismissModal();
    };
    document.addEventListener('keydown', handleEscape);
    // Capture phase so Jellyfin's focus manager never sees the D-pad while the
    // modal is open; otherwise focus walks out to the page behind it.
    const handleNav = (e) => trapDirectionalFocus(e, modal);
    document.addEventListener('keydown', handleNav, true);
    modal._cleanupEscapeListener = () => {
        document.removeEventListener('keydown', handleEscape);
        document.removeEventListener('keydown', handleNav, true);
    };

    // Render action buttons/chips after mount
    internal.renderActions(data, mediaType);
    if (mediaType === 'tv') {
        internal.enrichSeasonCardsWithJellyfinLinks(data, modal);
    }

    // Listen for TV season requests to update status
    if (mediaType === 'tv') {
        const handleTvRequest = async (e) => {
            if (!e.detail?.tmdbId || String(e.detail.tmdbId) !== String(data.id)) return;

            try {
                // Refresh details to pull latest status/progress
                const fresh = await internal.fetchMediaDetails(data.id, 'tv');
                if (state.currentModal !== modal || modal._isClosing) return;
                if (fresh?.mediaInfo) {
                    data.mediaInfo = fresh.mediaInfo;
                } else {
                    // Fallback: mark requested
                    const mediaInfo = data.mediaInfo || (data.mediaInfo = {});
                    mediaInfo.status = mediaInfo.status || 2;
                }
            } catch (_) {
                if (state.currentModal !== modal || modal._isClosing) return;
                const mediaInfo = data.mediaInfo || (data.mediaInfo = {});
                mediaInfo.status = mediaInfo.status || 2;
            }

            internal.renderActions(data, mediaType);
            internal.enrichSeasonCardsWithJellyfinLinks(data, modal);
        };
        document.addEventListener('jellyseerr-tv-requested', handleTvRequest);
        modal._cleanupTvListener = () => document.removeEventListener('jellyseerr-tv-requested', handleTvRequest);
    }

    // Trigger animation
    setTimeout(() => modal.classList.add('active'), 10);

    if (JE.core?.ui?.isTvLayout?.()) {
        setTimeout(() => {
            if (state.currentModal !== modal || modal._isClosing) return;
            focusFirstAction(modal);
        }, 60);
    }
}

/** Focuses the modal's first enabled action, else Close. */
function focusFirstAction(modal) {
    if (activeChildDialog) return;
    (modal.querySelector('.je-more-info-actions button:not([disabled])') || modal.querySelector('.modal-close'))?.focus();
}

/**
 * Close from a user action (X, backdrop, Escape). Goes through history so the
 * entry pushed on open is consumed and the popstate handler closes the modal.
 */
function dismissModal() {
    if (!historyEntryActive) {
        moreInfoModal.close();
        return;
    }
    if (popPending) return;
    popPending = true;
    history.back();
}

/**
 * Keep D-pad / arrow navigation inside the modal.
 */
function trapDirectionalFocus(e, modal) {
    const dir = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.key];
    if (!dir || modal._isClosing || state.currentModal !== modal) return;
    // Another dialog (e.g. the season request modal) is on top and owns focus.
    if (document.body.classList.contains('jellyseerr-modal-is-open')) return;
    const active = document.activeElement;
    if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return;

    e.preventDefault();
    e.stopPropagation();

    const items = Array.from(modal.querySelectorAll(FOCUSABLE)).filter(el => el.getClientRects().length > 0);
    if (!items.length) return;
    if (!active || !modal.contains(active)) {
        items[0].focus();
        return;
    }

    const from = active.getBoundingClientRect();
    const fx = from.left + from.width / 2;
    const fy = from.top + from.height / 2;
    let best = null;
    let bestScore = Infinity;
    for (const el of items) {
        if (el === active) continue;
        const r = el.getBoundingClientRect();
        const dx = r.left + r.width / 2 - fx;
        const dy = r.top + r.height / 2 - fy;
        const along = dir === 'up' ? -dy : dir === 'down' ? dy : dir === 'left' ? -dx : dx;
        if (along <= 1) continue;
        const across = dir === 'up' || dir === 'down' ? Math.abs(dx) : Math.abs(dy);
        const score = along + across * 2;
        if (score < bestScore) { bestScore = score; best = el; }
    }
    best?.focus();
}

/**
 * Close the modal
 */
function closeCurrentModal() {
    activeChildDialog?.dismiss(null);
    if (state.currentModal) {
        if (state.currentModal._isClosing) return;
        state.currentModal._isClosing = true;

        // Clean up TV request listener if exists
        if (state.currentModal._cleanupTvListener) {
            state.currentModal._cleanupTvListener();
        }
        // Clean up Escape key listener if exists
        if (state.currentModal._cleanupEscapeListener) {
            state.currentModal._cleanupEscapeListener();
        }
        // Cancel the actions' pending season check (Request More)
        if (state.currentModal._abortSeasonCheck) {
            state.currentModal._abortSeasonCheck();
        }
        state.currentModal.classList.remove('active');
        // A replacement can open during the exit animation. Remove only the
        // modal this close owns, never the replacement stored in currentModal.
        const closingModal = state.currentModal;
        setTimeout(() => {
            closingModal.remove();
            if (state.currentModal === closingModal) state.currentModal = null;
            // Work held back while the modal covered the page (the
            // seamless-scroll fill) resumes on this.
            document.dispatchEvent(new CustomEvent('jellyseerr-more-info-closed'));
        }, 300);
    }
}

    // restore: false for closes the user didn't ask for (navigation, account change).
    function closeModal(restore) {
        openGeneration++;
        historyEntryActive = false;
        popPending = false;
        closeCurrentModal();
        if (restore) restoreFocus?.();
        restoreFocus = null;
    }

    moreInfoModal.close = () => closeModal(true);

    window.addEventListener('popstate', function() {
        if (activeChildDialog) {
            activeChildDialog.dismiss();
            history.pushState(null, '', location.href);
            return;
        }
        if (!historyEntryActive) return;
        // A dialog stacked above the modal closes first and keeps this entry.
        if (document.body.classList.contains('jellyseerr-modal-is-open')) return;
        moreInfoModal.close();
    });

    // Request permissions and details belong to the active account. Invalidate
    // pending opens immediately on identity changes, before navigation arrives.
    JE.session?.onUserChange('jellyseerr-more-info', () => closeModal(false));

    // Close modal on page navigation
    document.addEventListener('viewshow', function() {
        closeModal(false);
    });

    // Expose helpers used by other modules (e.g., item-details.js for the
    // Series page "Request More" button) so the unrequested-seasons check
    // logic does not need to be duplicated.
    moreInfoModal.checkForUnrequestedSeasons = internal.checkForUnrequestedSeasons;
    internal.focusFirstAction = focusFirstAction;

})(window.JellyfinEnhanced);
