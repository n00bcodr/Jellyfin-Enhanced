/**
 * @file Manages all event listeners and observers for the plugin.
 */
(function(JE) {
    'use strict';

    /**
     * An always-active key listener specifically for opening the panel.
     * @param {KeyboardEvent} e The keyboard event.
     */
    function panelKeyListener(e) {
        // Don't open if the panel is already open or if typing in an input field.
        if (document.getElementById('jellyfin-enhanced-panel') || ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
            return;
        }

        if (e.key === '?') {
            e.preventDefault();
            e.stopPropagation();
            JE.showEnhancedPanel();
        }
    }

    const MODIFIER_ORDER = ['Meta', 'Ctrl', 'Alt', 'Shift'];

    /**
     * Rewrites a stored shortcut ("Shift+Ctrl+S", "Ctrl+Shift+S") as its modifier set in the
     * shortcut editor's order followed by the key, so a binding typed with the modifiers in any
     * order matches the runtime combo.
     * @param {*} combo A stored shortcut; anything but a non-empty string is returned unchanged.
     * @returns {*} The canonical combo.
     */
    function canonicalCombo(combo) {
        if (typeof combo !== 'string' || !combo) return combo;
        const modifiers = new Set();
        let rest = combo;
        let match;
        // A trailing "+" is the key itself ("Ctrl++"), never a separator.
        while ((match = /^(Meta|Ctrl|Alt|Shift)\+(?=.)/.exec(rest))) {
            modifiers.add(match[1]);
            rest = rest.slice(match[0].length);
        }
        const key = /^[a-zA-Z]$/.test(rest) ? rest.toUpperCase() : rest;
        return MODIFIER_ORDER.filter(name => modifiers.has(name)).map(name => name + '+').join('') + key;
    }

    // The shortcut editor's conflict check compares bindings the same way.
    JE.internals = JE.internals || {};
    JE.internals.canonicalCombo = canonicalCombo;

    /**
     * The active shortcuts with every combo canonicalised (see canonicalCombo).
     * @returns {Object<string, *>} Action name to canonical combo.
     */
    function canonicalShortcuts() {
        const canonical = {};
        for (const [name, combo] of Object.entries(JE.state.activeShortcuts || {})) {
            canonical[name] = canonicalCombo(combo);
        }
        return canonical;
    }

    /**
     * The main key listener for all other shortcuts.
     * @param {KeyboardEvent} e The keyboard event.
     */
    JE.keyListener = (e) => {
        if (['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
        // A JE dialog that handles its own keys (subtitle sync) is focused.
        if (e.target && typeof e.target.closest === 'function' && e.target.closest('[data-je-own-keys]')) return;
        // A key recorder (admin shortcut grid) is capturing the next press; don't also run it.
        if (document.activeElement.hasAttribute('data-je-key-recorder')) return;

        const key = e.key;
        const combo = JE.keyCombo(e);

        const activeShortcuts = canonicalShortcuts();

        // --- Global Shortcuts ---
        if (combo === activeShortcuts.OpenSearch) {
            e.preventDefault();
            document.querySelector('button.headerSearchButton')?.click();
            setTimeout(() => document.querySelector('input[type="search"]')?.focus(), 100);
            JE.toast(JE.t('toast_search'));
        } else if (combo === activeShortcuts.GoToHome) {
            e.preventDefault();
            window.location.hash = '#/home.html';
            JE.toast(JE.t('toast_home'));
        } else if (combo === activeShortcuts.GoToDashboard) {
            e.preventDefault();
            window.location.hash = '#/dashboard';
            JE.toast(JE.t('toast_dashboard'));
        } else if (combo === activeShortcuts.QuickConnect) {
            e.preventDefault();
            window.location.hash = '#/quickconnect';
            JE.toast(`${JE.icon(JE.IconName.LINK)} Quick Connect`);
        } else if (combo === activeShortcuts.PlayRandomItem && !JE.isVideoPage()) {
            e.preventDefault();
            document.getElementById('randomItemButton')?.click();
        }

        // --- Player-Only Shortcuts ---
        // Not gated on a <video> element: Jellyfin Desktop and Jellyfin Media Player play through mpv and
        // have none. Each action uses the element when there is one and jellyfin-web's own OSD controls
        // otherwise, or says it isn't available with this player.
        if (!JE.isVideoPage()) return;

        switch (combo) {
            case activeShortcuts.BookmarkCurrentTime:
                e.preventDefault();
                e.stopImmediatePropagation();
                // Open bookmark modal to add/view bookmarks
                if (JE.bookmarks?.showModal) {
                    JE.bookmarks.showModal('add');
                } else if (JE.pluginConfig?.BookmarksEnabled && JE.loader) {
                    // The bookmarks module loads with the player (see plugin.js) and may still
                    // be arriving just after playback starts: open the dialog once it has.
                    JE.loader.ensure(['bookmarks']).then(() => {
                        if (JE.isVideoPage() && JE.bookmarks?.showModal) JE.bookmarks.showModal('add');
                    });
                } else {
                    console.warn('🪼 Jellyfin Enhanced: New bookmark system not loaded, using fallback');
                }
                break;
            case activeShortcuts.CycleAspectRatio:
                e.preventDefault();
                e.stopImmediatePropagation();
                JE.cycleAspect();
                break;
            case activeShortcuts.ShowPlaybackInfo:
                e.preventDefault();
                e.stopImmediatePropagation();
                // Toggles jellyfin-web's native stats overlay (clicked through
                // an invisible settings sheet); falls back to a plugin overlay.
                JE.togglePlaybackInfo();
                break;
            case activeShortcuts.SubtitleMenu:
                e.preventDefault();
                e.stopImmediatePropagation();
                const subtitleMenuTitle = Array.from(document.querySelectorAll('.actionSheetContent .actionSheetTitle')).find(el => el.textContent === 'Subtitles');
                if (subtitleMenuTitle) {
                    // Subtitle menu is already open, close it
                    const dialogBackdrop = document.querySelector('.dialogBackdrop.dialogBackdropOpened');
                    const dialogContainer = document.querySelector('.dialogContainer');
                    if (dialogBackdrop) dialogBackdrop.remove();
                    if (dialogContainer) dialogContainer.remove();
                } else {
                    JE.openTrackMenu('button.btnSubtitles', 'toast_no_subtitles_found');
                }
                break;
            case activeShortcuts.AudioMenu:
                e.preventDefault();
                e.stopImmediatePropagation();
                // An open menu (Escape closes it) is not stacked on.
                if (!document.querySelector('.actionSheet')) {
                    JE.openTrackMenu('button.btnAudio', 'toast_no_audio_tracks_found');
                }
                break;
            case activeShortcuts.CycleSubtitleTracks:
                e.preventDefault();
                e.stopImmediatePropagation();
                // Not on key auto-repeat: each cycle is now a real track switch (a stale
                // check mark no longer collapses repeats onto the same track), and a held
                // key would fire a ~30ms burst of stream changes — for burned-in subtitles
                // or audio that means transcode restarts.
                if (e.repeat) break;
                JE.cycleSubtitleTrack();
                break;
            case activeShortcuts.TurnSubtitlesOff:
                e.preventDefault();
                e.stopImmediatePropagation();
                if (!e.repeat) JE.turnSubtitlesOff();
                break;

            case activeShortcuts.CycleAudioTracks:
                e.preventDefault();
                e.stopImmediatePropagation();
                if (e.repeat) break;
                JE.cycleAudioTrack();
                break;
            case activeShortcuts.ResetPlaybackSpeed:
                e.preventDefault();
                e.stopImmediatePropagation();
                JE.resetPlaybackSpeed();
                break;
            case activeShortcuts.IncreasePlaybackSpeed:
                e.preventDefault();
                e.stopImmediatePropagation();
                JE.adjustPlaybackSpeed('increase');
                break;
            case activeShortcuts.DecreasePlaybackSpeed:
                e.preventDefault();
                e.stopImmediatePropagation();
                JE.adjustPlaybackSpeed('decrease');
                break;
            case activeShortcuts.OpenEpisodePreview:
                e.preventDefault();
                e.stopImmediatePropagation();
                const popupFocusContainer = document.getElementById('popupFocusContainer');
                if (popupFocusContainer && popupFocusContainer.classList.contains('opened')) {
                    // Popup is already open, close it the way the plugin does: since its
                    // Nov 2025 refactor everything (backdrop included) sits in #previewPopup.
                    // Older plugin versions add a separate backdrop and dialog container.
                    const previewPopup = document.getElementById('previewPopup');
                    if (previewPopup) {
                        previewPopup.remove();
                    } else {
                        document.getElementById('dialogBackdropContainer')?.remove();
                        document.getElementById('dialogContainer')?.remove();
                    }
                } else {
                    // Popup is not open, try to open it
                    const popupPreviewButton = document.querySelector('button#popupPreviewButton.autoSize.paper-icon-button-light[is="paper-icon-button-light"]');
                    if (popupPreviewButton) {
                        popupPreviewButton.click();
                    }
                }
                break;
            case activeShortcuts.SkipIntroOutro:
                e.preventDefault();
                e.stopImmediatePropagation();
                JE.skipIntroOutro();
                break;
            case activeShortcuts.FrameStepBack:
                e.preventDefault();
                e.stopImmediatePropagation();
                JE.frameStep('back');
                break;
            case activeShortcuts.FrameStepForward:
                e.preventDefault();
                e.stopImmediatePropagation();
                JE.frameStep('forward');
                break;
            case activeShortcuts.DecreaseSubtitleOffset:
                e.preventDefault();
                e.stopImmediatePropagation();
                JE.adjustSubtitleOffset(-0.1);
                break;
            case activeShortcuts.IncreaseSubtitleOffset:
                e.preventDefault();
                e.stopImmediatePropagation();
                JE.adjustSubtitleOffset(0.1);
                break;
            case activeShortcuts.JumpToLastPosition:
                e.preventDefault();
                e.stopImmediatePropagation();
                JE.jumpToLastPosition();
                break;
            case activeShortcuts.SubtitleSync:
                e.preventDefault();
                e.stopImmediatePropagation();
                if (e.repeat) break;
                JE.toggleSubtitleSync?.();
                break;
        }

        // jellyfin-web seeks on the number keys itself; Jellyfin 12 goes by the physical key (e.code),
        // so a shifted or non-Latin digit row seeks too. Disabling the shortcut keeps the key from it.
        const isDigit = /^[0-9]$/.test(key);
        if ((isDigit || /^Digit[0-9]$/.test(e.code)) && !e.altKey && !e.ctrlKey && !e.metaKey) {
            if (activeShortcuts.JumpToPercentage === '') {
                e.preventDefault();
                e.stopImmediatePropagation();
            } else if (isDigit) {
                JE.jumpToPercentage(parseInt(key) * 10);
            }
        }
    };

    /**
     * Sets up listeners for DOM changes to inject UI elements dynamically.
     */
    function setupDOMObserver() {
        // The player modules (enhanced/player/) load when the video page opens or a video
        // starts (the "player" group, see plugin.js), so their functions are optional here:
        // absent off the video page until then, and for a moment on it while they arrive.
        // The loader makes a DOM change once they have, which runs this again.
        const runPageSpecificFunctions = () => {
            if (JE.isVideoPage()) {
                JE.addOsdSettingsButton();
                JE.addSubtitleSyncButton?.();
                JE.addPlayerButtons?.();
                JE.initializeAutoSkipObserver?.();
                JE.applySavedStylesWhenReady();
                // Attach seek tracker to the video element as soon as it exists; a player
                // without one (mpv in Jellyfin Desktop) is tracked through the OSD's position text.
                const video = document.querySelector('video');
                if (video) JE.attachSeekTracker?.(video);
                JE.watchOsdPosition?.();
            } else {
                JE.stopAutoSkip?.();
                JE.stopWatchingOsdPosition?.();
            }
        };

        // Create managed observer for general DOM changes
        JE.helpers.createObserver(
            'dom-observer',
            JE.helpers.throttle(() => {
                runPageSpecificFunctions();
                JE.addRandomButton();
                JE.addUserPreferencesLink();
            }, 100),
            document.body,
            { childList: true, subtree: true }
        );
    }

    /**
     * Sets up the action-sheet observer that injects the "Remove" item.
     *
     * Injection is coalesced onto a requestAnimationFrame rather than a timer: rAF runs after
     * the mutation but BEFORE the browser paints the freshly-opened sheet, so the Remove item
     * is present on the sheet's first frame and never appears late to reflow it (which would
     * jank the open animation). Coalescing also means at most one pass per frame regardless of
     * how many mutations fire, and the handlers early-return cheaply when no sheet is open.
     */
    function observeActionSheets() {
        let scheduled = false;
        const runInjection = () => {
            scheduled = false;
            if (!JE.currentSettings.removeContinueWatchingEnabled) return;
            if (typeof JE.addRemoveButton === 'function') {
                JE.addRemoveButton();
            } else {
                console.warn('🪼 Jellyfin Enhanced: addRemoveButton not available');
            }
            // Also offer Remove in the multi-select / long-press menu (touch devices
            // with no per-item "…" button).
            if (typeof JE.addMultiSelectRemoveButton === 'function') {
                JE.addMultiSelectRemoveButton();
            }
        };

        // Skip mutations unrelated to action sheets; runInjection reads layout.
        const SHEET_SELECTOR = '.actionSheet, .actionSheetScroller, .dialogContainer';
        const touchesActionSheet = (mutations) => {
            for (const m of mutations) {
                if (m.target.closest?.(SHEET_SELECTOR)) return true;
                for (const node of m.addedNodes) {
                    if (node.nodeType === 1 && (node.matches(SHEET_SELECTOR) || node.querySelector(SHEET_SELECTOR))) return true;
                }
            }
            return false;
        };

        // Priority keeps this synchronous; deferring to after paint would add the
        // Remove item after the sheet's first frame.
        JE.helpers.onBodyMutation(
            'action-sheets',
            (mutations) => {
                // Remove is off by default, and runInjection then does nothing: skip the
                // scan, which walks every added subtree before paint. Read on each batch, so
                // turning it on in the panel or switching user applies from the next one.
                // Only a known off skips: while a user switch has cleared the settings to {}
                // and the incoming user's are still loading, scan and schedule as before, so
                // settings that land before the frame still get the row (runInjection decides).
                if (JE.currentSettings?.removeContinueWatchingEnabled === false) return;
                if (scheduled || !touchesActionSheet(mutations)) return;
                scheduled = true;
                requestAnimationFrame(runInjection);
            },
            { priority: 1 }
        );
    }

    /**
     * Listens for menu triggers to capture which home surface ("Continue Watching" or
     * "Next Up") an item belongs to, so the matching Remove button can be added to the
     * action sheet that opens next. Context is captured on the trigger (menu mousedown /
     * right-click) because that is the only moment the source card is known.
     */
    function addContextMenuListener() {
        /**
         * Records the item + its home surface (or clears it) for the action-sheet observer.
         * @param {Element|null} itemElement The element carrying the item's `data-id`.
         */
        const captureRemoveContext = (itemElement) => {
            if (!itemElement) { JE.state.removeContext = null; return; }

            const card = itemElement.closest('.card') || itemElement;
            const itemId = card?.dataset?.id || itemElement?.dataset?.id || null;
            if (!itemId) { JE.state.removeContext = null; return; }

            const surface = (typeof JE.detectCardSurface === 'function') ? JE.detectCardSurface(card) : null;
            JE.state.removeContext = { itemId, surface, card, ts: Date.now() };
            if (surface) {
                console.log(`🪼 Jellyfin Enhanced: ${surface} item detected for Remove action sheet:`, itemId);
            }
        };

        // Clicks/right-clicks inside an already-open action sheet or dialog are menu interactions,
        // not card triggers — capturing context there would bind to a menu row (e.g. "resume").
        const isInsideOpenMenu = (target) =>
            !!(target.closest && target.closest('.actionSheetContent, .actionSheet, .dialogContainer, dialog'));

        // Listen for three-dot menu button clicks
        document.body.addEventListener('mousedown', (e) => {
            if (!JE.currentSettings.removeContinueWatchingEnabled) return;

            const menuButton = e.target.closest('button[data-action="menu"]');
            if (!menuButton) return;

            const itemElement = menuButton.closest('.card[data-id]') || menuButton.closest('[data-id]');
            captureRemoveContext(itemElement);
        }, true);

        // Listen for right-click (contextmenu) / long-press on home cards
        document.body.addEventListener('contextmenu', (e) => {
            if (!JE.currentSettings.removeContinueWatchingEnabled) return;
            if (isInsideOpenMenu(e.target)) return;

            // Only real cards carry a removable home surface; ignore other [data-id] targets.
            captureRemoveContext(e.target.closest('.card[data-id]'));
        }, true);
    }

    /**
     * Initializes all event listeners for the core Jellyfin Enhanced script.
     */
    JE.initializeEnhancedScript = function() {
        // Check if local storage needs to be cleared by admin request
        const serverClearTimestamp = JE.pluginConfig.ClearLocalStorageTimestamp || 0;
        const localClearedTimestamp = parseInt(localStorage.getItem('jellyfinEnhancedLastCleared') || '0', 10);
        if (serverClearTimestamp > localClearedTimestamp) {
            localStorage.removeItem('jellyfinEnhancedSettings');
            localStorage.setItem('jellyfinEnhancedLastCleared', serverClearTimestamp.toString());
        }

        // Initial UI setup
        JE.injectGlobalStyles();
        JE.addPluginMenuButton();
        JE.addUserMenuLink();
        JE.addRandomButton();
        JE.applySavedStylesWhenReady();

        // Setup persistent listeners and observers
        setupDOMObserver();
        observeActionSheets();
        addContextMenuListener();

        // Always listen for the panel-opening key
        document.addEventListener('keydown', panelKeyListener);

        // Conditionally listen for all other shortcuts
        if (!JE.pluginConfig.DisableAllShortcuts) {
            // Capture phase so a matching player shortcut runs before (and suppresses)
            // Jellyfin's own player key handlers, which would otherwise fire as well.
            document.addEventListener('keydown', JE.keyListener, true);
        }

        // Add Long Press listeners if enabled
        if (JE.currentSettings.longPress2xEnabled) {
            // `handler` is the name of a player function (enhanced/player/playback.js), looked
            // up at each event: the player modules load when a video does, after this runs.
            const videoPageCheck = (handler) => (e) => {
                if (JE.isVideoPage() || handler === 'handleLongPressUp' || handler === 'handleLongPressCancel') {
                    // Long-press 2x is a physical gesture. Synthetic events (e.g. closeActionSheet
                    // replaying dialogHelper's outside tap on a .dialogContainer) must neither arm
                    // the press timer nor be cancelled by the click guard below — these are
                    // capture-phase document listeners, so stopImmediatePropagation here would eat
                    // the event before dialogHelper's own listener ever sees it.
                    if (e.isTrusted === false) return;
                    JE[handler]?.(e);
                }
            };

            document.addEventListener('pointerdown', videoPageCheck('handleLongPressPointerDown'), true);
            document.addEventListener('mousedown', videoPageCheck('handleLongPressDown'), true);
            document.addEventListener('mouseup', videoPageCheck('handleLongPressUp'), true);
            document.addEventListener('mousemove', videoPageCheck('handleLongPressMove'), true);
            document.addEventListener('pointermove', videoPageCheck('handleLongPressMove'), true);
            document.addEventListener('click', videoPageCheck('handleLongPressClick'), true);
            document.addEventListener('mouseleave', videoPageCheck('handleLongPressCancel'), true);
            document.addEventListener('touchstart', videoPageCheck('handleLongPressDown'), { capture: true, passive: false });
            document.addEventListener('touchmove', videoPageCheck('handleLongPressMove'), { capture: true, passive: false });
            document.addEventListener('touchend', videoPageCheck('handleLongPressUp'), { capture: true, passive: false });
            document.addEventListener('touchcancel', videoPageCheck('handleLongPressCancel'), { capture: true, passive: false });
            document.addEventListener('pointercancel', videoPageCheck('handleLongPressCancel'), true);
            window.addEventListener('blur', () => JE.handleLongPressCancel?.());
            window.addEventListener('hashchange', () => JE.handleLongPressCancel?.());
            document.addEventListener('visibilitychange', () => {
                if (document.hidden) JE.handleLongPressCancel?.();
            });
        }

        // Auto PiP only closes a PiP window it opened itself. Chromium browsers (Edge, Chrome) can
        // open their own automatic PiP on tab switch and close it again when the tab returns;
        // calling exitPictureInPicture() on that window races the browser's close and leaves the
        // player dark with audio only (#910).
        let autoPipVideo = null;

        /**
         * Whether the video can enter PiP right now (avoids InvalidStateError before metadata loads).
         * @param {HTMLVideoElement} video The player's video element.
         * @returns {boolean} True if a PiP request can succeed.
         */
        const canAutoPip = (video) => document.pictureInPictureEnabled
            && !video.disablePictureInPicture
            && video.readyState >= HTMLMediaElement.HAVE_METADATA;

        /**
         * Leaves PiP if the current PiP window is the one Auto PiP opened.
         */
        const exitAutoPip = () => {
            const pipVideo = autoPipVideo;
            autoPipVideo = null;
            if (pipVideo && document.pictureInPictureElement === pipVideo) {
                document.exitPictureInPicture().catch(err => console.error("🪼 Jellyfin Enhanced: Auto PiP Error:", err));
            }
        };

        // Forget our window once it closes by any route (PiP "back to tab" button, browser, player stop).
        document.addEventListener('leavepictureinpicture', (e) => {
            if (e.target === autoPipVideo) autoPipVideo = null;
        }, true);

        // Listeners for tab visibility (auto-pause/resume/PiP)
        document.addEventListener('visibilitychange', () => {
            const video = document.querySelector('video');
            if (!video) return;

            JE.attachSeekTracker?.(video);

            if (document.hidden) {
                if (!video.paused && JE.currentSettings.autoPauseEnabled) {
                    video.pause();
                    video.dataset.wasPlayingBeforeHidden = 'true';
                }
                if (JE.currentSettings.autoPipEnabled && !document.pictureInPictureElement && canAutoPip(video)) {
                    video.requestPictureInPicture().then(() => {
                        autoPipVideo = video;
                        // The tab came back before the window finished opening.
                        if (!document.hidden) exitAutoPip();
                    }).catch(err => {
                        // Expected in Chromium without a user gesture; the browser may open its own PiP instead.
                        if (err && err.name === 'NotAllowedError') {
                            console.debug("🪼 Jellyfin Enhanced: Auto PiP not allowed by the browser:", err.message);
                        } else {
                            console.error("🪼 Jellyfin Enhanced: Auto PiP Error:", err);
                        }
                    });
                }
            } else {
                if (video.paused && video.dataset.wasPlayingBeforeHidden === 'true' && JE.currentSettings.autoResumeEnabled) {
                    video.play();
                }
                delete video.dataset.wasPlayingBeforeHidden;
                exitAutoPip();
            }
        });
    };

})(window.JellyfinEnhanced);
