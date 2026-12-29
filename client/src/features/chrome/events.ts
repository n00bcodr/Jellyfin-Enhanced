import type { Live } from '../../core/live';
import { captureIdentity, hostClient, isSameIdentity, type ChromeCore, type ChromeSession, type EventsContext, type IdentitySnapshot, type BodyMutationCallback, type Unsubscribe } from './host';
import { isQuestionMark, latinCombo } from '../shared/latin-combo';
import { openSettings } from '../shared/open-settings';
import { addsControls, playerVideo } from '../shared/osd-playback';
import { finishTypedWords } from './typed-word';
import { createSearchKey, type SearchKeyBridge } from './search-key';
import { isTyping } from './typing';

/** Home surface context captured on a card's menu trigger for the next action sheet. */
export interface RemoveContext { itemId: string; surface: unknown; card: Element; ts: number }
/** A press on a ⋮ whose menu has not come, for Remove from Continue Watching. */
export interface RemovePress {
    /** Its title, or null once it can be either of several. */
    itemId: string | null;
    /** From when on its menu can come: Infinity while Jellyfin still reads the title, 0 when that failed and none comes. */
    ts: number;
    /** The title was read, and Jellyfin asks nothing more: the menu is there by the time another one is, or never. */
    read?: boolean;
}
type GetItem = (userId: string, itemId: string) => Promise<unknown>;
type PressHandler = (event: Event) => void;

/** The JE facade members the core event wiring reads and publishes. */
export interface EventsBridge {
    session?: ChromeSession;
    live?: Live;
    core?: Pick<ChromeCore, 'lifecycle'> & SearchKeyBridge['core'];
    internals?: { canonicalCombo?: (combo: unknown) => unknown };
    /** The same function, published as chrome's facade for the settings panel's shortcut editor (step C4). */
    canonicalCombo?: (combo: unknown) => unknown;
    state: { activeShortcuts?: Record<string, unknown>; removeContext?: RemoveContext | null; removePresses?: RemovePress[] };
    pluginConfig: { ClearLocalStorageTimestamp?: unknown; DisableAllShortcuts?: unknown; BookmarksEnabled?: unknown };
    /** `shortcuts` is null when the server could not read them as the page started. */
    userConfig?: { shortcuts?: { Shortcuts?: unknown } | null };
    initializeShortcuts?(): void;
    /** The component-group loader (js/plugin.js): `ensure` resolves once the groups have run. */
    loader?: { ensure(ids: readonly string[]): Promise<void> };
    currentSettings: {
        removeContinueWatchingEnabled?: unknown; longPress2xEnabled?: unknown;
        autoPauseEnabled?: unknown; autoResumeEnabled?: unknown; autoPipEnabled?: unknown;
    };
    keyCombo(event: KeyboardEvent): string;
    t(key: string): string;
    toast(message: string): void;
    icon?(name: unknown): string;
    IconName?: { LINK?: unknown };
    isVideoPage(): boolean;
    showEnhancedPanel?(): void;
    cycleAspect?(): void; togglePlaybackInfo?(): void; toggleEpisodePreview?(): void;
    cycleSubtitleTrack?(): void; turnSubtitlesOff?(): void; cycleAudioTrack?(): void; openTrackMenu?(selector: string, missingKey: string): void;
    resetPlaybackSpeed?(): void; adjustPlaybackSpeed?(direction: 'increase' | 'decrease'): void;
    skipIntroOutro?(): void; frameStep?(direction: 'back' | 'forward'): void;
    adjustSubtitleOffset?(deltaSeconds: number): void;
    toggleSubtitleSync?(): void; addSubtitleSyncButton?(): void; addPlayerButtons?(): void;
    jumpToLastPosition?(): void; jumpToPercentage?(percent: number): void;
    addOsdSettingsButton?(): void; initializeAutoSkipObserver?(): void; applySavedStylesWhenReady?(): void;
    attachSeekTracker?(video: HTMLVideoElement): void; watchingTogether?(): boolean; stopAutoSkip?(): void;
    watchOsdPosition?(): void; stopWatchingOsdPosition?(): void;
    addRandomButton?(): void; addUserPreferencesLink?(): void;
    injectGlobalStyles?(): void; addPluginMenuButton?(): void; addUserMenuLink?(): void;
    addRemoveButton?(): void; addMultiSelectRemoveButton?(): void;
    detectCardSurface?(card: Element): unknown;
    handleLongPressDown?: PressHandler; handleLongPressUp?: PressHandler; handleLongPressMove?: PressHandler;
    handleLongPressClick?: PressHandler; handleLongPressCancel?: PressHandler;
    helpers: {
        throttle(callback: () => void, limit: number): () => void;
        onBodyMutation(id: string, callback: BodyMutationCallback, options?: { priority?: number; outsideCards?: boolean }): Unsubscribe | unknown;
    };
    keyListener?: (event: KeyboardEvent) => void;
    initializeEnhancedScript?: () => void;
}

interface ShortcutsClient { getCurrentUserId(): string; getUrl(path: string): string; ajax(request: { type: 'GET'; url: string; dataType: 'json' }): Promise<unknown> }

const MODIFIER_ORDER = ['Meta', 'Ctrl', 'Alt', 'Shift'] as const;

/**
 * Rewrite a stored shortcut ("Shift+Ctrl+S", "Ctrl+Shift+S") as its modifier set in the
 * shortcut editor's order followed by the key, so any typed modifier order matches the
 * runtime combo. Anything but a non-empty string is returned unchanged.
 */
export function canonicalCombo(combo: unknown): unknown {
    if (typeof combo !== 'string' || !combo) return combo;
    const modifiers = new Set<string>();
    let rest = combo;
    let match: RegExpExecArray | null;
    // A trailing "+" is the key itself ("Ctrl++"), never a separator.
    while ((match = /^(Meta|Ctrl|Alt|Shift)\+(?=.)/.exec(rest))) {
        modifiers.add(match[1] ?? '');
        rest = rest.slice(match[0].length);
    }
    const key = /^[a-zA-Z]$/.test(rest) ? rest.toUpperCase() : rest;
    return MODIFIER_ORDER.filter(name => modifiers.has(name)).map(name => name + '+').join('') + key;
}
function canonicalShortcuts(active: Record<string, unknown> | undefined): Record<string, unknown> {
    const canonical: Record<string, unknown> = {};
    for (const [name, combo] of Object.entries(active || {})) canonical[name] = canonicalCombo(combo);
    return canonical;
}

/**
 * Windows that keep the focus to themselves: Jellyfin's in React (MUI; its menus and its drawer, too) and JE's own. Settings opened
 * over one could not be typed in, lay behind it, or stayed when Escape closed it. Over the pause screen they work.
 */
const KEEPS_FOCUS = '.MuiModal-root, [aria-modal="true"]:not(#pause-screen-overlay)';
const SHEET_SELECTOR = '.actionSheet, .actionSheetScroller, .dialogContainer';
/** For the menu of a playlist, or of a title on its page, Jellyfin asks once more after it has read the title. */
const ASKED_ABOUT_TWICE = '[data-playlistid], [data-type="Playlist"]';

export function createEvents(ctx: EventsContext) {
    const JE = ctx.core;
    const search = createSearchKey(JE, isTyping);
    let installed = false;

    /** Always active: opens the panel unless it is open, the user is typing or a window keeps the focus (by the focus: closed menus stay in the page). */
    function panelKeyListener(event: KeyboardEvent): void {
        keepFocusOfBusyButton(event);
        if (document.getElementById('jellyfin-enhanced-panel') || isTyping() || document.activeElement?.closest(KEEPS_FOCUS) || search.opening()) return;
        // (One of the others may have been recorded for a shortcut before it opened the panel: that goes first.)
        if (isQuestionMark(event.key) && (event.key === '?' || JE.pluginConfig?.DisableAllShortcuts || !Object.values(canonicalShortcuts(JE.state.activeShortcuts)).includes(JE.keyCombo(event)))) {
            event.preventDefault();
            event.stopPropagation();
            openSettings(JE);
        }
    }

    /** Player-only actions in their baseline priority order; the first matching binding wins. */
    function playerActions(event: KeyboardEvent): Array<[string, () => void]> {
        return [
            ['BookmarkCurrentTime', () => {
                const bookmarks = ctx.peer('bookmarks');
                if (bookmarks?.showModal) bookmarks.showModal('add');
                else if (JE.pluginConfig?.BookmarksEnabled && JE.loader) {
                    // The bookmarks module loads with the player (the loader's "bookmarks" group) and may still
                    // be arriving just after playback starts: open the dialog once it has.
                    void JE.loader.ensure(['bookmarks']).then(() => {
                        if (JE.isVideoPage()) ctx.peer('bookmarks')?.showModal?.('add');
                    });
                } else console.warn('🪼 Jellyfin Enhanced: New bookmark system not loaded, using fallback');
            }],
            ['CycleAspectRatio', () => JE.cycleAspect?.()],
            // Toggles jellyfin-web's own stats panel through its settings menu, kept invisible;
            // the plugin-rendered overlay is the fallback (player/playback-info.ts).
            ['ShowPlaybackInfo', () => JE.togglePlaybackInfo?.()],
            // A second press closes it.
            ['SubtitleMenu', () => JE.openTrackMenu?.('button.btnSubtitles', 'toast_no_subtitles_found')],
            // Ships without a key (upstream #1129). An open menu (Escape closes it) is not stacked on.
            ['AudioMenu', () => { if (!document.querySelector('.actionSheet')) JE.openTrackMenu?.('button.btnAudio', 'toast_no_audio_tracks_found'); }],
            // Never on auto-repeat: each cycle is a real stream switch (transcode restarts).
            ['CycleSubtitleTracks', () => { if (!event.repeat) JE.cycleSubtitleTrack?.(); }],
            // Ships without a key (upstream #1155).
            ['TurnSubtitlesOff', () => { if (!event.repeat) JE.turnSubtitlesOff?.(); }],
            ['CycleAudioTracks', () => { if (!event.repeat) JE.cycleAudioTrack?.(); }],
            ['ResetPlaybackSpeed', () => JE.resetPlaybackSpeed?.()],
            ['IncreasePlaybackSpeed', () => JE.adjustPlaybackSpeed?.('increase')],
            ['DecreasePlaybackSpeed', () => JE.adjustPlaybackSpeed?.('decrease')],
            ['OpenEpisodePreview', () => JE.toggleEpisodePreview?.()],
            ['SkipIntroOutro', () => JE.skipIntroOutro?.()],
            ['FrameStepBack', () => JE.frameStep?.('back')],
            ['FrameStepForward', () => JE.frameStep?.('forward')],
            ['DecreaseSubtitleOffset', () => JE.adjustSubtitleOffset?.(-0.1)],
            ['IncreaseSubtitleOffset', () => JE.adjustSubtitleOffset?.(0.1)],
            ['JumpToLastPosition', () => JE.jumpToLastPosition?.()],
            ['SubtitleSync', () => { if (!event.repeat) JE.toggleSubtitleSync?.(); }]
        ];
    }

    /** The main shortcut listener; JE.keyListener keeps this identity for add/remove callers. */
    function keyListener(event: KeyboardEvent): void {
        if (search.takes(event)) return;
        if (JE.pluginConfig?.DisableAllShortcuts || isTyping()) return;
        // A JE dialog that handles its own keys (subtitle sync) is focused.
        if (event.target instanceof Element && event.target.closest('[data-je-own-keys]')) return;
        // A key recorder (admin shortcut grid) is capturing the next press.
        if (document.activeElement?.hasAttribute('data-je-key-recorder')) return;
        const key = event.key;
        let combo = JE.keyCombo(event);
        // Tab moves focus and Escape closes things everywhere; the editors used to save them as shortcuts.
        if (key === 'Tab' || combo === 'Escape') return;
        const shortcuts = canonicalShortcuts(JE.state.activeShortcuts);
        combo = latinCombo(combo, event, Object.values(shortcuts));

        const onVideoPage = JE.isVideoPage();
        let done = true;
        if (combo === shortcuts.OpenSearch) {
            event.preventDefault();
            search.open(event);
            JE.toast(JE.t('toast_search'));
        } else if (combo === shortcuts.GoToHome) {
            event.preventDefault();
            window.location.hash = '#/home.html';
            JE.toast(JE.t('toast_home'));
        } else if (combo === shortcuts.GoToDashboard) {
            event.preventDefault();
            window.location.hash = '#/dashboard';
            JE.toast(JE.t('toast_dashboard'));
        } else if (combo === shortcuts.QuickConnect) {
            event.preventDefault();
            window.location.hash = '#/quickconnect';
            JE.toast(`${JE.icon?.(JE.IconName?.LINK) ?? ''} ${JE.t('shortcut_QuickConnect')}`);
        } else if (combo === shortcuts.PlayRandomItem && !onVideoPage) {
            event.preventDefault();
            // One press, one title: a held key repeats faster than anybody can see one.
            if (!event.repeat) document.getElementById('randomItemButton')?.click();
        } else done = false;
        if (done) {
            // One press, one action: the player may use the same key, as it does the number keys.
            if (onVideoPage) event.stopImmediatePropagation();
            return;
        }

        // Not gated on a <video> element: Jellyfin Desktop and Jellyfin Media Player play through mpv and have
        // none. Each action uses the element when there is one and jellyfin-web's own OSD controls otherwise,
        // or says it isn't available with this player.
        if (!onVideoPage) return;
        const action = playerActions(event).find(([name]) => combo === shortcuts[name]);
        if (action) {
            event.preventDefault();
            event.stopImmediatePropagation();
            action[1]();
            return;
        }
        // jellyfin-web seeks on the number keys itself; Jellyfin 12 goes by the physical key (event.code), so a
        // shifted or non-Latin digit row seeks too. Disabling the shortcut keeps the key from it (upstream #1131).
        const isDigit = /^[0-9]$/.test(key);
        if ((isDigit || /^Digit[0-9]$/.test(event.code)) && !event.altKey && !event.ctrlKey && !event.metaKey) {
            if (shortcuts.JumpToPercentage === '') {
                event.preventDefault();
                event.stopImmediatePropagation();
            } else if (isDigit) {
                JE.jumpToPercentage?.(parseInt(key, 10) * 10);
            }
        }
    }

    function setupDOMObserver(): void {
        const runPageSpecificFunctions = (): void => {
            if (JE.isVideoPage()) {
                JE.addOsdSettingsButton?.();
                JE.addSubtitleSyncButton?.();
                JE.addPlayerButtons?.();
                JE.initializeAutoSkipObserver?.();
                JE.applySavedStylesWhenReady?.();
                // A player without a <video> (mpv in Jellyfin Desktop) is tracked through the OSD's position text.
                const video = playerVideo();
                if (video) JE.attachSeekTracker?.(video);
                JE.watchOsdPosition?.();
            } else {
                JE.stopAutoSkip?.();
                JE.stopWatchingOsdPosition?.();
            }
        };
        JE.helpers.onBodyMutation('player-controls', records => {
            if (!JE.isVideoPage() || !addsControls(records)) return;
            JE.addOsdSettingsButton?.();
            JE.addSubtitleSyncButton?.();
            JE.addPlayerButtons?.();
        }, { priority: 2, outsideCards: true }); // before the bookmark button (1), which stands to their right
        // The player, the header and the preferences page: nothing of it is in a card, and cards change all through a scroll.
        JE.helpers.onBodyMutation('dom-observer', JE.helpers.throttle(() => {
            runPageSpecificFunctions();
            JE.addRandomButton?.();
            JE.addUserPreferencesLink?.();
        }, 100), { outsideCards: true });
    }

    /**
     * Inject the "Remove" item into opening action sheets. Coalesced onto a frame,
     * which runs after the mutation and before the sheet's first paint; priority
     * keeps the body subscription synchronous for the same reason.
     */
    function observeActionSheets(): void {
        let scheduled = false;
        const runInjection = (): void => {
            scheduled = false;
            if (!JE.currentSettings.removeContinueWatchingEnabled) return;
            if (typeof JE.addRemoveButton === 'function') JE.addRemoveButton();
            else console.warn('🪼 Jellyfin Enhanced: addRemoveButton not available');
            // Also the multi-select / long-press menu on touch devices.
            if (typeof JE.addMultiSelectRemoveButton === 'function') JE.addMultiSelectRemoveButton();
        };
        const touchesActionSheet = (mutations: MutationRecord[]): boolean => {
            for (const mutation of mutations) {
                if (mutation.target instanceof Element && mutation.target.closest(SHEET_SELECTOR)) return true;
                for (const node of mutation.addedNodes) {
                    if (node instanceof Element && (node.matches(SHEET_SELECTOR) || node.querySelector(SHEET_SELECTOR))) return true;
                }
            }
            return false;
        };
        JE.helpers.onBodyMutation('action-sheets', mutations => {
            // Remove is off by default, and runInjection then does nothing: skip the scan, which walks every added
            // subtree before paint. Read on each batch, so turning it on in the panel or switching user applies from
            // the next one. Only a known off skips: while a user switch has cleared the settings to {}, settings that
            // land before the frame still get the row (runInjection decides).
            if (JE.currentSettings?.removeContinueWatchingEnabled === false) return;
            if (scheduled || !touchesActionSheet(mutations)) return;
            scheduled = true;
            requestAnimationFrame(runInjection);
        }, { priority: 1, outsideCards: true });
    }

    /** Capture which home surface a card belongs to, on the menu trigger: the only moment the card is known. */
    function addContextMenuListener(): void {
        const capture = (itemElement: Element | null): void => {
            if (!itemElement) { JE.state.removeContext = null; return; }
            const card = itemElement.closest('.card') || itemElement;
            const itemId = (card instanceof HTMLElement ? card.dataset.id : undefined)
                || (itemElement instanceof HTMLElement ? itemElement.dataset.id : undefined) || null;
            if (!itemId) { JE.state.removeContext = null; return; }
            const surface = typeof JE.detectCardSurface === 'function' ? JE.detectCardSurface(card) : null;
            JE.state.removeContext = { itemId, surface, card, ts: Date.now() };
        };
        let hearNoMore = (): void => undefined;
        /**
         * What brings a menu, right after the press: the click on the ⋮, unless it was let go elsewhere, and the menu command that
         * Jellyfin makes of a right-click (on a computer with a touch screen it begins its selection instead). In it Jellyfin reads
         * the title: the menu cannot come before the answer, and never does without one.
         */
        const follow = (event: Event): void => {
            const { target } = event;
            if (!(target instanceof Element) || (event.type === 'click' ? !target.closest('button[data-action="menu"]') : (event as CustomEvent<{ command?: string } | undefined>).detail?.command !== 'menu')) return;
            const card = target.closest<HTMLElement>('.card[data-id]') || target.closest<HTMLElement>('[data-id]');
            hearNoMore(); // The press before is over, also when the page has not got round to its timer yet.
            const press: RemovePress = { itemId: card?.dataset.id ?? null, ts: Date.now() }, client = hostClient<{ getItem?: GetItem }>(), ask = client?.getItem;
            (JE.state.removePresses ||= []).push(press);
            if (!client || !ask) return;
            const heard: GetItem = client.getItem = (userId, itemId) => {
                const answer = ask.call(client, userId, itemId);
                if (event.eventPhase) {
                    press.ts = Infinity;
                    answer.then(() => { press.ts = Date.now(); press.read = !card?.closest(ASKED_ABOUT_TWICE); }, () => { press.ts = 0; });
                }
                return answer;
            };
            setTimeout(hearNoMore = () => { if (client.getItem === heard) client.getItem = ask; });
        };
        // Clicks inside an open sheet/dialog are menu interactions, not card triggers.
        const insideOpenMenu = (target: Element): boolean => !!target.closest('.actionSheetContent, .actionSheet, .dialogContainer, dialog');
        document.body.addEventListener('mousedown', event => {
            if (!JE.currentSettings.removeContinueWatchingEnabled || !(event.target instanceof Element)) return;
            const menuButton = event.target.closest('button[data-action="menu"]');
            if (!menuButton) return;
            capture(menuButton.closest('.card[data-id]') || menuButton.closest('[data-id]'));
            document.body.addEventListener('click', follow, { capture: true, once: true });
        }, true);
        document.body.addEventListener('contextmenu', event => {
            if (!JE.currentSettings.removeContinueWatchingEnabled || !(event.target instanceof Element)) return;
            if (insideOpenMenu(event.target)) return;
            // Held with a finger, a poster begins Jellyfin's selection: no menu comes.
            capture((event as PointerEvent).pointerType === 'touch' ? null : event.target.closest('.card[data-id]'));
            document.body.addEventListener('command', follow, { capture: true, once: true });
        }, true);
    }

    function clearLocalStorageIfRequested(): void {
        try {
            const serverClear = Number(JE.pluginConfig.ClearLocalStorageTimestamp) || 0;
            const localCleared = parseInt(localStorage.getItem('jellyfinEnhancedLastCleared') || '0', 10);
            if (serverClear > localCleared) {
                localStorage.removeItem('jellyfinEnhancedSettings');
                localStorage.setItem('jellyfinEnhancedLastCleared', serverClear.toString());
            }
        } catch (error) {
            // Blocked storage must not stop shortcuts and observers from installing.
            console.warn('🪼 Jellyfin Enhanced: Could not apply the local-storage reset request:', error);
        }
    }

    /**
     * Long-press 2x is a physical gesture on the player. Listeners are always
     * installed and resolve JE's press handlers per event; the player gates the
     * press on the signed-in user's current setting (CHR-EVENTS-1) and decides
     * which targets it may claim. A release or cancel also reaches it off the
     * video page, so a hold that outlives the page still restores the speed.
     */
    function installLongPress(): void {
        const onVideoPage = (name: 'handleLongPressDown' | 'handleLongPressUp' | 'handleLongPressMove' | 'handleLongPressClick' | 'handleLongPressCancel') => (event: Event): void => {
            if (!JE.isVideoPage() && name !== 'handleLongPressUp' && name !== 'handleLongPressCancel') return;
            // Synthetic events (dialog helpers replaying outside taps) neither arm nor cancel a press;
            // stopping them here would swallow them before the host's own listener.
            if (event.isTrusted === false) return;
            JE[name]?.(event);
        };
        document.addEventListener('mousedown', onVideoPage('handleLongPressDown'), true);
        document.addEventListener('mouseup', onVideoPage('handleLongPressUp'), true);
        document.addEventListener('mousemove', onVideoPage('handleLongPressMove'), true);
        document.addEventListener('click', onVideoPage('handleLongPressClick'), true);
        document.addEventListener('mouseleave', onVideoPage('handleLongPressCancel'), true);
        // Not passive: a touch on the playing video cancels native scrolling (the player decides).
        document.addEventListener('touchstart', onVideoPage('handleLongPressDown'), { capture: true, passive: false });
        document.addEventListener('touchmove', onVideoPage('handleLongPressMove'), { capture: true, passive: false });
        document.addEventListener('touchend', onVideoPage('handleLongPressUp'), { capture: true, passive: false });
        document.addEventListener('touchcancel', onVideoPage('handleLongPressCancel'), { capture: true, passive: false });
    }

    /**
     * Auto pause/resume/PiP on tab visibility. Auto PiP only closes a PiP window it
     * opened itself: closing the browser's own automatic PiP races it and leaves the
     * player dark with audio only (#910).
     */
    function installVisibility(): void {
        const pausedOwners = new Map<HTMLVideoElement, { identity: IdentitySnapshot; source: string }>();
        const mediaSource = (video: HTMLVideoElement) => video.currentSrc || video.getAttribute('src') || video.src;
        const clearPaused = (video: HTMLVideoElement) => { pausedOwners.delete(video); delete video.dataset.wasPlayingBeforeHidden; };
        for (const name of ['emptied', 'loadstart']) document.addEventListener(name, event => {
            if (event.target instanceof HTMLVideoElement) clearPaused(event.target);
        }, true);
        JE.session?.onUserChange('chrome-auto-resume', () => {
            for (const video of pausedOwners.keys()) delete video.dataset.wasPlayingBeforeHidden;
            pausedOwners.clear();
        });
        let autoPipVideo: HTMLVideoElement | null = null;
        const canAutoPip = (video: HTMLVideoElement): boolean => document.pictureInPictureEnabled
            && !video.disablePictureInPicture && video.readyState >= HTMLMediaElement.HAVE_METADATA;
        const exitAutoPip = (): void => {
            const pipVideo = autoPipVideo;
            autoPipVideo = null;
            if (pipVideo && document.pictureInPictureElement === pipVideo) {
                document.exitPictureInPicture().catch(error => console.error('🪼 Jellyfin Enhanced: Auto PiP Error:', error));
            }
        };
        document.addEventListener('leavepictureinpicture', event => {
            if (event.target === autoPipVideo) autoPipVideo = null;
        }, true);
        document.addEventListener('visibilitychange', () => {
            const video = playerVideo();
            if (!video) return;
            JE.attachSeekTracker?.(video);
            if (document.hidden) {
                // A SyncPlay group plays on without this player, which would then be behind it.
                if (!video.paused && JE.currentSettings.autoPauseEnabled && !JE.watchingTogether?.()) {
                    pausedOwners.set(video, { identity: captureIdentity(JE.session, hostClient()), source: mediaSource(video) });
                    video.pause();
                    video.dataset.wasPlayingBeforeHidden = 'true';
                }
                if (JE.currentSettings.autoPipEnabled && !document.pictureInPictureElement && canAutoPip(video)) {
                    video.requestPictureInPicture().then(() => {
                        autoPipVideo = video;
                        // The tab came back before the window finished opening.
                        if (!document.hidden) exitAutoPip();
                    }).catch((error: unknown) => {
                        // Expected in Chromium without a gesture; the browser may open its own PiP.
                        if (!(error instanceof Error && error.name === 'NotAllowedError')) console.error('🪼 Jellyfin Enhanced: Auto PiP Error:', error);
                    });
                }
            } else {
                const owner = pausedOwners.get(video);
                if (video.paused && JE.currentSettings.autoResumeEnabled
                    && owner && owner.source === mediaSource(video)
                    && isSameIdentity(owner.identity, captureIdentity(JE.session, hostClient()))) {
                    // Autoplay policy may refuse a resume without a gesture; that is not a page error.
                    Promise.resolve(video.play()).catch(error => console.debug('🪼 Jellyfin Enhanced: Auto resume refused:', error));
                }
                clearPaused(video);
                exitAutoPip();
            }
        });
    }

    /**
     * A button that switches itself off while it works loses the focus in the browser, and a remote then starts again
     * at the top of the page. Pressed by key it gets the focus back as soon as it can be used again, unless the focus
     * has gone somewhere else meanwhile.
     */
    function keepFocusOfBusyButton(event: KeyboardEvent): void {
        const button = document.activeElement;
        if (event.key !== 'Enter' && event.key !== ' ' || !(button instanceof HTMLButtonElement)) return;
        const giveBack = (): void => {
            if (document.activeElement === document.body && button.isConnected) button.focus({ preventScroll: true });
        };
        // By then the key has pressed it; Space does so as it is let go.
        setTimeout(() => {
            if (!button.disabled) { giveBack(); return; }
            const waiting = new MutationObserver(() => {
                if (button.disabled) return;
                waiting.disconnect();
                giveBack();
            });
            waiting.observe(button, { attributes: true, attributeFilter: ['disabled'] });
        }, 200);
    }

    /**
     * The user's own keys did not come with the start-up answers: asked for once more, or they would not work until somebody
     * opens the settings. (Once: a damaged file stays unreadable. The settings ask again each time they are opened.)
     */
    async function askForMissingShortcuts(): Promise<void> {
        const owner = JE.userConfig, client = hostClient<ShortcutsClient>(), userId = client?.getCurrentUserId();
        if (owner?.shortcuts !== null || !client || !userId) return;
        try {
            const stored = await client.ajax({ type: 'GET', url: client.getUrl(`/JellyfinEnhanced/user-settings/${userId}/shortcuts.json?_=${Date.now()}`), dataType: 'json' });
            const list: unknown = Object(stored).Shortcuts;
            // Somebody else is there by now, or the settings have asked themselves.
            if (JE.userConfig !== owner || owner.shortcuts !== null || !Array.isArray(list)) return;
            owner.shortcuts = { Shortcuts: list };
            // It adds to what is there.
            for (const action of Object.keys(JE.state.activeShortcuts ?? {})) delete JE.state.activeShortcuts?.[action];
            JE.initializeShortcuts?.();
        } catch (error) {
            console.warn('🪼 Jellyfin Enhanced: The keyboard shortcuts could not be loaded:', error);
        }
    }

    /** Wire the core listeners and observers. Repeated calls rerun setup without duplicating listeners. */
    function initializeEnhancedScript(): void {
        clearLocalStorageIfRequested();
        JE.injectGlobalStyles?.();
        JE.addPluginMenuButton?.();
        JE.addUserMenuLink?.();
        JE.addRandomButton?.();
        JE.applySavedStylesWhenReady?.();
        setupDOMObserver();
        observeActionSheets();
        if (installed) return;
        installed = true;
        JE.live?.feature({ name: 'local-storage-reset', config: ['ClearLocalStorageTimestamp'], apply: clearLocalStorageIfRequested });
        addContextMenuListener();
        // Before the shortcuts: it says which letters are none.
        const words = new AbortController();
        JE.core?.lifecycle?.register('typed-words').track(words);
        finishTypedWords(words.signal);
        document.addEventListener('keydown', panelKeyListener);
        // Capture phase: a matching player shortcut runs before (and suppresses) the host's own key handlers.
        document.addEventListener('keydown', keyListener, true);
        document.addEventListener('je:user-data-loaded', () => { void askForMissingShortcuts(); }, { signal: words.signal });
        void askForMissingShortcuts();
        installLongPress();
        installVisibility();
    }

    return { keyListener, initializeEnhancedScript };
}
