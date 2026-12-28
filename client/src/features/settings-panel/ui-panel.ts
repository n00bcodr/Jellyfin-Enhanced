/**
 * @file Settings/help panel host (JE.showEnhancedPanel): open/close lifecycle,
 * settings refresh, dragging, auto-close, tab switching; delegates the
 * HTML template and section wiring to the ui-panel-*.ts modules.
 * The host owns the one dialog contract every section relies on: dialog
 * semantics, initial focus, Tab kept inside, the page behind out of reach while it
 * is open, focus given back on close, and
 * the settings search (sections add their controls through ctx.registerSearch).
 */
import { apiClient, currentUserKey, panelHost, registry, settingsPanelContext, type PanelBridge } from './host';
import type { PanelContext, PanelTheme, SearchProvider } from './context';
import type { LiveChange } from '../../core/live';
import { isQuestionMark } from '../shared/latin-combo';
import { pressOnce } from '../../core/ui/held-key';
import { isTvBackKey } from '../../core/ui/tv-back';
import { closestTarget, queryElement, queryElements, queryInput } from '../shared/dom';
import { focusWindow } from '../shared/modal-focus';
import { createPageHold } from '../shared/page-hold';
import { createBackStep } from './back-step';
import { focusAgain, focusedControl, type FocusedControl } from './panel-refresh';
import { isEditableKeyboardTarget, watchUse } from './panel-in-use';
import { buildSectionNav } from './section-nav';
import { createSettingsRefresh } from './settings-refresh';
import { pluginShortcutList } from './shortcut-rules';
import { createMediaTagsSection } from './media-tags-section';

type Deps = Pick<PanelBridge, 'live' | 'internals' | 'session' | 'userConfig' | 'currentSettings' | 'toCamelCase' | 'loadSettings'
    | 'initializeShortcuts' | 'themer' | 'pluginConfig' | 'state' | 'CONFIG' | 'core' | 'keyListener' | 'saveUserSettings'
    | 't' | 'toast' | 'loader' | 'getSettingsSaveState' | 'holdSettingsSaves' | 'inheritedSettingKeys' | 'isSettingInherited' | 'setSettingInherited' | 'showEnhancedPanel'>;

const PANEL_ID = 'jellyfin-enhanced-panel';
/** How long a closed panel is kept to be shown again, and how old it may become: libraries, genres and the like are read as it is built. */
const KEEP_MS = 10 * 60 * 1000, OLDEST_MS = 60 * 60 * 1000;

/** Where somebody is in the panel, to be there again when it is built anew. */
interface PanelPlace {
    pane: string | undefined; paneOpen: boolean; query: string; scroll: number; focused: FocusedControl | null; opener: HTMLElement | null;
    /** Where it was dragged to; it is centred otherwise. */
    moved: { left: string; top: string } | null;
    mouseInside: boolean;
}
interface ShownPanel {
    isOpen(): boolean; place(): PanelPlace;
    /** Whether somebody is in the middle of something in it that building it anew would take away. */
    inUse(): boolean;
    /** Whether a change gives another panel than the one that was built. */
    outdated(change: LiveChange): boolean;
    /** Build it anew, where it is. */
    again(): void;
    /** The same, once nobody is in the middle of something in it. */
    renew(): void;
    /** What a closed one shows: it can be shown again as long as a panel built now, from this markup, would show the same. */
    shows(markup?: string): string;
    /** Put it on the screen, for the session that opens it. */
    show(sameOpeningIdentity: () => boolean, at?: PanelPlace): void;
    /** Take a closed one down for good. */
    dispose(): void;
}
/** The panel shows every personal setting, and what the administrator allows. Each is also followed by the feature it belongs to. */
const EVERY = ['*'];
/** How often a panel that is in use is looked at again. */
const IN_USE_PAUSE_MS = 500;

function installUiPanel(JE: Deps, featureCtx = settingsPanelContext(JE)): void {
    const internal = registry(JE);
    const mediaTags = createMediaTagsSection(JE, internal);
    const refreshSettings = createSettingsRefresh(JE);
    const backStep = createBackStep();

    /** Closes the open panel through its full teardown. */
    let closeOpenPanel: (() => void) | null = null;
    let cancelOpening: (() => void) | null = null;
    let shown: ShownPanel | null = null;
    /** The panel closed last. Building one takes a phone up to a second, showing it again a frame. */
    let kept: { panel: ShownPanel; shows: string; timer: ReturnType<typeof setTimeout> } | null = null;
    /** Something is set that nobody waits to see saved (the section somebody is in). The next save has it with it. */
    let unsaved = false;
    const saveNow = () => {
        if (!unsaved) return;
        unsaved = false;
        void JE.saveUserSettings('settings.json', JE.currentSettings);
    };
    /** Take the kept panel out: to show it, or with `dropKept` because it does not hold any more. */
    const takeKept = () => { const was = kept; if (was) clearTimeout(was.timer); kept = null; return was; };
    const dropKept = () => takeKept()?.panel.dispose();
    const keep = (panel: ShownPanel, shows: string) => { dropKept(); kept = { panel, shows, timer: setTimeout(dropKept, KEEP_MS) }; };
    JE.session?.onUserChange?.('settings-panel', dropKept);
    // At once, also under a key that is being set: it is saved with the whole list, which then has to be the newest one.
    JE.live?.feature({
        name: 'settings-panel-keys', documents: ['shortcuts'],
        apply(change) { if (change.documents.has('shortcuts')) takeShortcuts(change.stored.shortcuts); }
    });
    JE.live?.feature({
        name: 'settings-panel', config: EVERY, settings: EVERY, documents: ['shortcuts'], words: true,
        busy: () => !!shown?.inUse(),
        apply(change) {
            dropKept();
            if (shown?.isOpen() && shown.outdated(change)) shown.again();
        }
    });
    /** The keys the user set on another device: in the same document, as an open panel holds it. */
    function takeShortcuts(stored: unknown): void {
        const list: unknown = stored !== null && typeof stored === 'object' ? Reflect.get(stored, 'Shortcuts') : undefined;
        if (!Array.isArray(list)) return; // It could not be read: what is here stays.
        JE.userConfig.shortcuts = Object.assign(JE.userConfig.shortcuts ?? {}, { Shortcuts: structuredClone(list) });
        for (const action of Object.keys(JE.state.activeShortcuts)) delete JE.state.activeShortcuts[action];
        JE.initializeShortcuts?.();
    }
    /** Key overrides that did not come with the start-up answers: without them the keys are read-only, so an opened panel asks for them. */
    async function askForShortcuts(userId: string, isCurrent: () => boolean): Promise<void> {
        const opened = shown, client = apiClient();
        if (JE.userConfig.shortcuts || !opened) return;
        try {
            const stored: unknown = await client.ajax({ type: 'GET', url: client.getUrl(`/JellyfinEnhanced/user-settings/${userId}/shortcuts.json?_=${Date.now()}`), dataType: 'json' });
            if (!isCurrent()) return;
            if (!JE.userConfig.shortcuts) takeShortcuts(stored); // (The page may have asked as well, and have them by now.)
            dropKept(); // Closed meanwhile: its keys cannot be changed.
            if (shown?.isOpen()) shown.renew();
        } catch (e) {
            console.warn('🪼 Jellyfin Enhanced: The keyboard shortcuts could not be loaded:', e);
        }
    }
    /**
     * Toggles the main settings and help panel for the plugin.
     */
    JE.showEnhancedPanel = async () => {
        if (cancelOpening) { cancelOpening(); return; }
        if (document.getElementById(PANEL_ID)) {
            if (closeOpenPanel) closeOpenPanel();
            else document.getElementById(PANEL_ID)?.remove();
            return;
        }
        // Refresh user settings when panel opens to ensure correct user's settings are displayed
        const client = apiClient();
        const currentUserId = client.getCurrentUserId();
        const openingEpoch = JE.session?.getEpoch();
        /** Read the host's server identity, including clients exposing it as a property. */
        const serverId = () => { const c = apiClient(); return typeof c.serverId === 'function' ? c.serverId() : c.serverId; };
        const openingServerId = serverId();
        const openingUrl = client.getUrl('/');
        const openingToken = client.accessToken?.();
        const openingHash = window.location.hash;
        let cancelled = false;
        let stopOpeningNavigation: (() => void) | undefined;
        const releaseOpening = () => {
            stopOpeningNavigation?.();
            stopOpeningNavigation = undefined;
            window.removeEventListener('hashchange', cancel);
            window.removeEventListener('popstate', cancel);
            window.removeEventListener('pagehide', cancelOnUnload);
            if (cancelOpening === cancel) cancelOpening = null;
        };
        const cancel = () => { cancelled = true; releaseOpening(); };
        // Only the document's own pagehide (its target is the document): jellyfin-web dispatches a bubbling one on the view
        // it leaves after the address has changed, and a back/forward-cache hide (persisted) may be shown again.
        const cancelOnUnload = (event: PageTransitionEvent) => {
            if ((event.target === window || event.target === document) && !event.persisted) cancel();
        };
        cancelOpening = cancel;
        stopOpeningNavigation = JE.core?.navigation?.onNavigate(cancel);
        window.addEventListener('hashchange', cancel);
        window.addEventListener('popstate', cancel);
        window.addEventListener('pagehide', cancelOnUnload);
        /** Reject replies from an earlier session, even after an A → B → A switch. */
        const sameOpeningIdentity = () => !cancelled && apiClient() === client
            && client.getCurrentUserId() === currentUserId && client.getUrl('/') === openingUrl
            && client.accessToken?.() === openingToken && window.location.hash === openingHash
            && serverId() === openingServerId && JE.session?.getEpoch() === openingEpoch;
        // The settings on screen are this session's own (server, user and token are checked) with the revision they
        // were read at: they are shown at once. What another tab or device saved since is asked for meanwhile, and
        // the panel is built again with it, where it was, only when there is something new.
        if (currentUserId && JE.userConfig?.settingsRevision && JE.getSettingsSaveState?.().current) {
            releaseOpening();
            const opened = openPanel(sameOpeningIdentity);
            const stillShown = () => opened.isOpen() && sameOpeningIdentity();
            void askForShortcuts(currentUserId, sameOpeningIdentity);
            try {
                if (await refreshSettings(currentUserId, stillShown) !== 'newer' || !stillShown()) return;
            } catch (e) {
                if (stillShown()) console.warn("🪼 Jellyfin Enhanced: Could not refresh settings for panel display:", e);
                return;
            }
            opened.renew();
            return;
        }
        try {
            try {
                if (currentUserId && await refreshSettings(currentUserId, sameOpeningIdentity) === 'left') return;
            } catch (e) {
                if (!sameOpeningIdentity()) return;
                console.warn("🪼 Jellyfin Enhanced: Could not refresh settings for panel display:", e);
                if (!JE.userConfig?.settingsRevision) {
                    const key = 'toast_settings_load_failed';
                    const translated = JE.t(key);
                    JE.toast?.(translated && translated !== key ? translated : 'Settings could not be loaded. Please try opening the panel again.', undefined, { failed: true });
                    return;
                }
            }
        } finally { releaseOpening(); }

        if (!sameOpeningIdentity()) return;
        const existing = document.getElementById(PANEL_ID);
        if (existing) {
            if (closeOpenPanel) closeOpenPanel();
            else existing.remove();
            return;
        }
        openPanel(sameOpeningIdentity);
        if (currentUserId) void askForShortcuts(currentUserId, sameOpeningIdentity);
    };

    /**
     * Show the panel: the one closed last if a new one would be the same, else one built from the loaded settings.
     * @param sameOpeningIdentity Whether the session it is opened for is still the one signed in, on the same page.
     * @param at Where to be in it; without it the last section used, or on a phone the list of sections.
     */
    function openPanel(sameOpeningIdentity: () => boolean, at?: PanelPlace): ShownPanel {
        JE.initializeShortcuts?.();
        const last = takeKept();
        const fits = !at && !!last && last.panel.shows() === last.shows;
        if (!fits) last?.panel.dispose();
        shown = fits ? last.panel : showEnhancedPanel();
        shown.show(sameOpeningIdentity, at);
        return shown;
    }

    /** The colours the panel is built with, from the theme there is now. */
    function readTheme(): PanelTheme & { blur: string | undefined } {
        const themeVars = JE.themer.getThemeVariables();
        const primaryAccentColor = themeVars.primaryAccent;
        return {
            panelBgColor: themeVars.panelBg,
            headerFooterBg: themeVars.secondaryBg,
            detailsBackground: themeVars.secondaryBg,
            primaryAccentColor,
            toggleAccentColor: primaryAccentColor,
            kbdBackground: themeVars.altAccent,
            presetBoxBackground: themeVars.altAccent,
            githubButtonBg: `rgba(102, 179, 255, 0.1)`,
            releaseNotesBg: primaryAccentColor,
            checkUpdatesBorder: `1px solid ${primaryAccentColor}`,
            releaseNotesTextColor: themeVars.textColor,
            logoUrl: themeVars.logo,
            blur: themeVars.blur
        };
    }

    /** The panel, built from the loaded settings: whole, but on the screen only once `show` of what this returns is called. */
    function showEnhancedPanel(): ShownPanel {
        const { blur, ...theme } = readTheme();
        /** Whether the session it was opened for is still the one signed in, on the same page. */
        let sameOpeningIdentity = () => false;
        // Focus goes back here when the panel closes (the menu button that opened it).
        let opener: HTMLElement | null = null;
        const help = document.createElement('div');
        help.id = PANEL_ID;
        help.setAttribute('role', 'dialog');
        help.setAttribute('aria-modal', 'true');
        help.setAttribute('aria-labelledby', 'jePanelTitle');
        // Jellyfin's remote navigation stays inside a focuscontainer.
        help.className = 'focuscontainer';
        help.tabIndex = -1;
        // Whoever gives the focus to the panel itself: on a TV that is its first control.
        help.addEventListener('focusin', (e) => { if (e.target === help) focusWindow(JE, help); });
        Object.assign(help.style, {
            position: 'fixed',
            top: '50%',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            background: 'rgb(24, 24, 24)',
            color: '#fff',
            padding: '0',
            borderRadius: '16px',
            zIndex: 999999,
            fontSize: '14px',
            backdropFilter: `blur(${blur})`,
            // Two-column (nav rail + one open section) layout needs a stable
            // canvas, so the panel takes a fixed size instead of hugging its
            // content. The <=760px media query in the panel stylesheet drops
            // this to a full-screen sheet.
            width: 'min(1040px, 94vw)',
            height: 'min(720px, 90vh)',
            minWidth: '350px',
            maxWidth: '94vw',
            maxHeight: '90vh',
            boxShadow: '0 10px 30px rgba(0,0,0,0.7)',
            border: '1px solid rgba(255,255,255,0.1)',
            // The dialog clips its rounded frame but must never become an
            // extra scroll container when a focused control is re-presented.
            overflow: 'clip',
            display: 'none', // until it is shown
            fontFamily: 'inherit',
            flexDirection: 'column'
        });

        // Ensure activeShortcuts is initialized before building the panel
        if (!JE.state.activeShortcuts || Object.keys(JE.state.activeShortcuts).length === 0) {
            console.warn('🪼 Jellyfin Enhanced: activeShortcuts not initialized, initializing now...');
            if (typeof JE.initializeShortcuts === 'function') {
                JE.initializeShortcuts();
            }
        }

        // --- Draggable Panel Logic ---------
        let isDragging = false;
        let offset = { x: 0, y: 0 };
        let autoCloseTimer: ReturnType<typeof setTimeout> | null = null;
        let isMouseInside = false;
        // Listeners bound outside the panel element (matchMedia and friends) and
        // section teardowns (ctx.onClose) that dropping the panel would otherwise leak.
        const panelMediaCleanups: Array<() => void> = [];
        const runPanelCleanups = () => {
            if (shown === self) shown = null; // Nothing holds it any more: it gives its memory back.
            for (let cleanup = panelMediaCleanups.pop(); cleanup; cleanup = panelMediaCleanups.pop()) cleanup();
        };

        const page = createPageHold(help, 'jePanelSheet');
        /** On the screen. */
        let open = false;
        /** A list in it could not be loaded. */
        let incomplete = false;
        const hiding: Array<() => void> = [], showingAgain: Array<() => void> = [];
        /** What each section asks for once somebody goes for it, and the sections somebody went for in this opening. */
        const wishes = new Map<string, Array<() => void>>(), wantedPanes = new Set<string>();
        const wanted = (slug: string) => {
            if (!open || wantedPanes.has(slug)) return;
            wantedPanes.add(slug);
            wishes.get(slug)?.forEach(fn => fn());
        };
        const saveWhenLeft = () => { if (document.visibilityState === 'hidden') saveNow(); };
        /** Take the panel down for good. */
        const dispose = () => { closePanel(false); runPanelCleanups(); };
        /**
         * Close this panel: every close path (Escape/?, the close button,
         * auto-close, navigation, the toggle) goes through here.
         * @param keepIt Whether the next opening may show it again.
         */
        const closePanel = (keepIt = true) => {
            if (!open) return;
            // One that somebody has typed in without taking it over shows what is not set: the next one is built anew.
            // So does one whose settings were replaced as a whole, whose Media Tags are still on their way, or with a
            // save on its way: what a section shows after the answer would pass a closed panel by.
            const asSet = keepIt && !!JE.live && !use.inUse() && !help.querySelector('[aria-modal="true"]') && !mediaTagsMissing()
                && !JE.getSettingsSaveState?.().pending && !incomplete && Date.now() - builtAt < OLDEST_MS;
            open = false;
            if (autoCloseTimer) clearTimeout(autoCloseTimer);
            if (closeOpenPanel === closePanel) closeOpenPanel = null;
            for (const fn of hiding) fn();
            if (keepIt) saveNow();
            stopNavigation?.();
            backStep.close();
            help.remove();
            // Before giving focus back: the listeners would keep it, and the opener must not be hidden when it takes it.
            page.release();
            if (opener && opener.isConnected) { pressOnce(); opener.focus({ preventScroll: true }); }
            document.removeEventListener('keydown', closeHelp);
            document.removeEventListener('mousemove', handleMouseMove);
            document.removeEventListener('mouseup', handleMouseUp);
            document.removeEventListener('visibilitychange', saveWhenLeft);
            use.stop();
            document.addEventListener('keydown', JE.keyListener, true);
            // The loaded settings are another user's: so is this panel.
            const markup = asSet && JE.getSettingsSaveState?.().current ? markupNow() : '';
            if (markup && asStored(markup)) keep(self, self.shows(markup));
            else if (keepIt) runPanelCleanups();
        };

        const resetAutoCloseTimer = () => {
            if (!open) return;
            if (autoCloseTimer) clearTimeout(autoCloseTimer);
            // setTimeout coerces the configured delay exactly like Number().
            autoCloseTimer = setTimeout(() => {
                if (!isMouseInside && document.getElementById(PANEL_ID)) closePanel();
            }, Number(JE.CONFIG.HELP_PANEL_AUTOCLOSE_DELAY));
        };

        // The grab affordance lives on the header, the only draggable surface.
        const setHeaderCursor = (cursor: string) => {
            const header = queryElement(help, '.panel-header');
            if (header) header.style.cursor = cursor;
        };

        const handleMouseDown = (e: MouseEvent) => {
            // Drag only from the header bar: the panes host interactive surfaces
            // (subtitle position grid, selects, sliders) that must own their own
            // pointer gestures — a blanket panel-drag steals them now that the
            // old <details> exclusion no longer matches the pane markup.
            if (!closestTarget(e, '.panel-header')) return;
            if (closestTarget(e, '.preset-box, button, a, input, select')) return;
            isDragging = true;
            offset = { x: e.clientX - help.getBoundingClientRect().left, y: e.clientY - help.getBoundingClientRect().top };
            setHeaderCursor('grabbing');
            e.preventDefault();
            resetAutoCloseTimer();
        };

        const handleMouseMove = (e: MouseEvent) => {
            if (isDragging) {
                help.style.left = `${e.clientX - offset.x}px`;
                help.style.top = `${e.clientY - offset.y}px`;
                help.style.transform = 'none';
            }
            resetAutoCloseTimer();
        };

        const handleMouseUp = () => {
            isDragging = false;
            setHeaderCursor('grab');
            resetAutoCloseTimer();
        };

        help.addEventListener('mousedown', handleMouseDown);
        // Reset the auto-close timer when the mouse enters or leaves the panel.
        help.addEventListener('mouseenter', () => { isMouseInside = true; if (autoCloseTimer) clearTimeout(autoCloseTimer); });
        help.addEventListener('mouseleave', () => { isMouseInside = false; resetAutoCloseTimer(); });
        help.addEventListener('click', resetAutoCloseTimer);
        help.addEventListener('wheel', (e) => { e.stopPropagation(); resetAutoCloseTimer(); });
        // Keyboard, TV-remote and touch use sends no mouse events: it restarts the timer too.
        for (const type of ['keydown', 'focusin', 'touchstart'] as const) help.addEventListener(type, resetAutoCloseTimer, { capture: true, passive: true });

        const searchProviders: SearchProvider[] = [];

        // Shared context handed to the split panel modules
        // (ui-panel-template.ts and the ui-panel-*.ts wiring files).
        const ctx: PanelContext = {
            help,
            pluginShortcuts: pluginShortcutList(JE.pluginConfig.Shortcuts),
            resetAutoCloseTimer,
            onClose: (fn) => { panelMediaCleanups.push(fn); },
            onHide: (fn) => { hiding.push(fn); },
            onShowAgain: (fn) => { showingAgain.push(fn); },
            whenWanted: (pane, fn) => { wishes.set(pane, [...wishes.get(pane) ?? [], fn]); },
            saveLater: () => { unsaved = true; },
            incomplete: () => { incomplete = true; if (kept?.panel === self) dropKept(); },
            closePanel: () => closePanel(),
            /**
             * Let the settings search find a section's controls. Choosing a
             * result opens the provider's pane first, then runs the result.
             * Returns a function that unregisters it.
             */
            registerSearch: (provider) => {
                searchProviders.push(provider);
                return () => { const i = searchProviders.indexOf(provider); if (i >= 0) searchProviders.splice(i, 1); };
            },
            /** Show a pane by its data-pane slug (set by the section nav below). */
            openPane: () => false,
            /** Search again after a section arrived late (set by the section nav below). */
            refreshSearch: () => {},
            mediaTagsPending: mediaTags.pending(),
            ...theme
        };

        const placeholder = ctx.mediaTagsPending;
        /** What the panel's markup is made from, as it is now. */
        const partsNow = (colours: PanelTheme = theme): PanelContext => ({ ...ctx, ...colours, pluginShortcuts: pluginShortcutList(JE.pluginConfig.Shortcuts), mediaTagsPending: placeholder });
        const builtHtml = internal.buildPanelHtml?.(partsNow()) ?? '', builtSettings = JSON.stringify(JE.currentSettings);
        /** How often the settings were saved here. Once something was set in the panel, it shows other values than it was built with. */
        const savesNow = () => JE.getSettingsSaveState?.().version, builtSaves = savesNow();
        help.innerHTML = builtHtml;
        const coloursNow = (): PanelTheme => { const { blur: _, ...now } = readTheme(); return now; };
        const markupNow = () => internal.buildPanelHtml?.(partsNow(coloursNow())) ?? '';
        // The theme's box and toggle colours as custom properties, for markup that names them instead of writing the
        // values into its style text (the Subtitle Sync toggle's box).
        help.style.setProperty('--je-panel-box', ctx.presetBoxBackground ?? null);
        help.style.setProperty('--je-panel-toggle-accent', ctx.toggleAccentColor ?? null);

        document.body.appendChild(help);
        let stopNavigation: (() => void) | undefined;
        const builtAt = Date.now();
        /** What the sections go by from their wiring on: another client, sign-in or document leaves their controls dead. */
        const wiredTo = () => [apiClient(), apiClient().accessToken?.(), JE.userConfig, JE.currentSettings];
        const wired = wiredTo();
        const words = (markup: string) => markup.replace(/<[^>]*>/g, ''), builtWords = words(builtHtml);
        /**
         * Whether it says what a panel built now would, and every switch stands, and can be used, as in that one. What
         * Hidden Content and Spoiler Guard show is not in the settings: another device may have changed it, or a save may
         * not be answered yet.
         */
        const asStored = (markup: string) => {
            const tags = markup.match(/<input type="checkbox"[^>]*>/g) ?? [];
            const now = new Map(tags.map(tag => [/ id="([^"]+)"/.exec(tag)?.[1], tag]));
            return words(markup) === builtWords && queryElements(help, 'input[type="checkbox"][id]').every(box => {
                const tag = now.get(box.id);
                return !tag || !(box instanceof HTMLInputElement) || (box.checked === / checked\b/.test(tag) && box.disabled === / disabled\b/.test(tag));
            });
        };

        // Keep Tab inside the dialog: past the last control it wraps to the
        // first, and Shift+Tab before the first wraps to the last. Hidden and
        // inert controls (the phone layer not shown) don't count, nor what Tab passes by.
        const tabbables = () => {
            // An unchecked radio is skipped by Tab when its group has a checked one.
            const checkedGroups = new Set(queryElements(help, 'input[type="radio"]:checked').map((r) => r instanceof HTMLInputElement ? r.name : ''));
            return queryElements(help, 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')
                .filter((el) => el.tabIndex >= 0 && !el.closest('[inert], [hidden]') && el.getClientRects().length > 0
                    && !(el instanceof HTMLInputElement && el.type === 'radio' && !el.checked && checkedGroups.has(el.name)));
        };
        help.addEventListener('keydown', (e) => {
            if (e.key !== 'Tab') return;
            const list = tabbables();
            const first = list[0];
            const last = list[list.length - 1];
            if (!first || !last) return;
            const active = document.activeElement;
            if (e.shiftKey && (active === first || active === help)) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && active === last) {
                e.preventDefault();
                first.focus();
            }
        });

        internal.wirePanelResize?.(ctx);
        internal.wireShortcutEditor?.(ctx);

        // --- Section navigation (adaptive settings view) ---
        const nav = buildSectionNav({
            ctx, providers: searchProviders, wanted,
            // Remembered for the next opening.
            remember(slug) { JE.currentSettings.lastOpenedTab = slug; unsaved = true; },
        });
        if (nav) panelMediaCleanups.push(nav.dispose);

        // --- Event Handlers for Settings Panel ---
        // '?' is a close shortcut, so it must not fire while the caret sits in the
        // section search box (or any other panel text field) — otherwise typing a
        // question mark dismisses the panel mid-search.
        const sendBack = (to: Element) => { to.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); };
        /** The window that lies over the settings. */
        const windowOver = () => queryElements(help, '[aria-modal="true"]').pop();
        const closeHelp = (ev: Event) => {
            const isBack = ev.type === 'keydown' && isTvBackKey(ev);
            const isQuestion = ev instanceof KeyboardEvent && ev.type === 'keydown' && isQuestionMark(ev.key) && !isEditableKeyboardTarget(ev.target);
            // Jellyfin goes back a page with a Back that nobody took, and with what is left of one held too long.
            if (isBack) ev.preventDefault();
            // What is on top closes first, wherever the focus is: a press beside a window takes it out of there.
            const over = isBack && windowOver();
            if (over && !(ev.target instanceof Node && over.contains(ev.target))) { ev.stopPropagation(); sendBack(over); return; }
            if (isBack) JE.core?.ui?.swallowTvBack?.();
            if (isBack && (nav?.leaveSearch() || (stepping && nav?.leaveSection()))) { ev.stopPropagation(); return; }
            if (isBack || isQuestion || (ev.type === 'click' && ev.target instanceof Element && ev.target.id === 'closeSettingsPanel')) {
                ev.stopPropagation();
                closePanel();
            }
        };

        /** A step back in the history is the same as the key. (On a phone a section is on top of the list.) */
        let stepping = false;
        const stepBack = (left: number) => {
            const active = document.activeElement;
            stepping = true;
            sendBack(help.contains(active) && active || help);
            stepping = false;
            if (!left) closePanel(); // (A TV takes no second Back in half a second for one.)
        };
        /** How many such steps there are from here to the page: one for each thing that lies on another. */
        const levels = () => 1 + (nav?.levels() ?? 0) + Number(!!windowOver() || !!queryElement(help, '.shortcut-key:focus'));

        // Typed characters and Space stay inside the panel: otherwise jellyfin-web's player
        // handlers on document run too (K/J/L/Space pause and seek while typing in search).
        // Escape, Tab, Enter and arrows still bubble; '?' only outside text fields (closeHelp).
        help.addEventListener('keydown', (ev) => {
            if (ev.key.length !== 1) return;
            if (isQuestionMark(ev.key) && !isEditableKeyboardTarget(ev.target)) return;
            ev.stopPropagation();
        });
        const closeButton = document.getElementById('closeSettingsPanel');
        if (!closeButton) throw new TypeError('Missing panel control #closeSettingsPanel');
        closeButton.addEventListener('click', closeHelp);

        internal.wireSettingsListeners?.(ctx);
        if (!ctx.mediaTagsPending) internal.wireTagLooks?.(ctx);
        internal.wireHiddenContentListeners?.(ctx);
        featureCtx.peer('spoilerBlur')?.wireSettings?.(ctx);
        internal.wireMiscSettingsControls?.(ctx);
        if (!ctx.mediaTagsPending) internal.wireTagGroupEditor?.(ctx);
        internal.wireLanguageControls?.(ctx);
        // Last: the hub drives the tag sections wired above (tab switches, search).
        let mediaTagsMissing = () => false;
        if (ctx.mediaTagsPending) mediaTagsMissing = mediaTags.buildWhenWanted(ctx, () => open && help.isConnected && sameOpeningIdentity());
        else internal.wireMediaTagsHub?.(ctx);

        const search = () => queryInput(help, '#jePanelSearch');
        const use = watchUse(help, search, !!JE.userConfig.shortcuts);
        const main = () => queryElement(help, '.je-panel-main');
        /** Be where somebody was in the panel before it was built anew. */
        const goTo = (at: PanelPlace) => {
            const box = search();
            if (box && at.query) { box.value = at.query; box.focus(); box.dispatchEvent(new Event('input', { bubbles: true })); }
            const column = main();
            if (column) column.scrollTop = at.scroll;
            focusAgain(help, at.focused);
        };
        // Whole, and wired by its controls' ids: it leaves the page until it is shown.
        help.remove();
        let shownBefore = false;
        const self: ShownPanel = {
            isOpen: () => open && help.isConnected,
            shows: (markup = markupNow()) =>
                [currentUserKey(), wiredTo().every((part, i) => part === wired[i]), JSON.stringify(coloursNow()), JSON.stringify(JE.currentSettings), markup].join('\n'),
            show(same, at) {
                sameOpeningIdentity = same;
                opener = at?.opener ?? (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null);
                open = true;
                isMouseInside = at?.mouseInside ?? false;
                closeOpenPanel = closePanel;
                wantedPanes.clear();
                nav?.clearSearch();
                Object.assign(help.style, { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }, at?.moved && { ...at.moved, transform: 'none' });
                help.style.display = 'flex';
                document.body.appendChild(help);
                stopNavigation = JE.core?.navigation?.onNavigate(() => closePanel());
                document.addEventListener('mousemove', handleMouseMove);
                document.addEventListener('mouseup', handleMouseUp);
                document.addEventListener('keydown', closeHelp);
                document.addEventListener('visibilitychange', saveWhenLeft);
                use.watch();
                document.removeEventListener('keydown', JE.keyListener, true);
                if (shownBefore) for (const fn of showingAgain) fn();
                shownBefore = true;
                // Desktop restores the last-open section; a phone starts on the list of sections.
                nav?.start(at?.pane ?? JE.currentSettings.lastOpenedTab, !!at?.paneOpen);
                if (/\blayout-(?:tv|mobile)\b/.test(document.documentElement.className)) backStep.open(stepBack, levels);
                resetAutoCloseTimer();
                // Last: these style the panel and lay it out, which is then done once, for the section that is open.
                const column = main();
                if (column?.scrollTop) column.scrollTop = 0;
                page.hold();
                if (at) goTo(at);
            },
            dispose,
            inUse: () => open && help.isConnected && (!!JE.getSettingsSaveState?.().pending || use.inUse()),
            outdated: ({ config, settings, documents, words }) => words || documents.size > 0
                || ([...settings].some(name => name !== 'lastOpenedTab') && (builtSaves !== savesNow() || builtSettings !== JSON.stringify(JE.currentSettings)))
                || (config.size > 0 && (!ctx.mediaTagsPending || builtHtml !== internal.buildPanelHtml?.(partsNow()))),
            again() {
                const place = this.place();
                dispose();
                openPanel(sameOpeningIdentity, place);
            },
            // (A change on its way is no reason to wait: it is saved over what has arrived.)
            renew() {
                if (!use.inUse()) { this.again(); return; }
                incomplete = true; // Closed before that, it is not shown again.
                const look = setInterval(() => { if (!use.inUse()) this.again(); }, IN_USE_PAUSE_MS);
                panelMediaCleanups.push(() => { clearInterval(look); });
            },
            place: () => ({
                pane: queryElement(help, '.je-pane.active')?.dataset.pane,
                paneOpen: !!queryElement(help, '.je-panel-body')?.classList.contains('je-pane-open'),
                query: search()?.value ?? '', scroll: main()?.scrollTop ?? 0, focused: focusedControl(help), opener,
                moved: help.style.transform === 'none' ? { left: help.style.left, top: help.style.top } : null, mouseInside: isMouseInside,
            }),
        };
        return self;
    }
}

installUiPanel(panelHost());
