/**
 * @file Settings/help panel host (JE.showEnhancedPanel): open/close lifecycle,
 * settings refresh, dragging, auto-close, tab switching; delegates the
 * HTML template and section wiring to the ui-panel-*.js modules.
 * The host owns the one dialog contract every section relies on: dialog
 * semantics, initial focus, Tab kept inside, the page behind inert while it
 * is open, focus given back on close, and
 * the settings search (sections add their controls through ctx.registerSearch).
 * Split from ui.js (code motion; bodies verbatim).
 */
(function(JE) {
    'use strict';

    JE.internals = JE.internals || {};
    const internal = JE.internals.enhancedUi = JE.internals.enhancedUi || {};

    /** @type {Function|null} closes the open panel through its full teardown */
    let closeOpenPanel = null;

    /**
     * The component group holding the Media Tags section (hub, group editor,
     * rules, preview, presets) and, through its "after", every tag group.
     * The panel opens without it and builds the section once it has loaded.
     */
    const MEDIA_TAGS_GROUP = 'settings-media-tags';
    /** The viewport width at or below which the panel opens on its section list (the panel stylesheet's phone layout). */
    const PHONE_QUERY = '(max-width: 760px)';

    /** @returns {boolean} Whether the Media Tags section's code has run. */
    const mediaTagsLoaded = () => typeof internal.buildMediaTagsHubHtml === 'function' && typeof internal.wireMediaTagsHub === 'function';

    /** @returns {boolean} Whether the component-group loader can load the Media Tags section on demand. */
    const canLoadMediaTags = () => typeof JE.loader?.ensure === 'function';

    /**
     * Whether the panel would show the Media Tags section as it opens: on a
     * wide viewport it restores the last-open section; a phone-sized one
     * starts on the section list (buildSectionNav's initial view).
     * @returns {boolean}
     */
    const mediaTagsShownAtOpen = () => JE.currentSettings?.lastOpenedTab === 'media-tags'
        && !(typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches);

    /**
     * Toggles the main settings and help panel for the plugin.
     */
    JE.showEnhancedPanel = async () => {
        // Refresh user settings when panel opens to ensure correct user's settings are displayed
        const currentUserId = ApiClient.getCurrentUserId();
        const openingEpoch = JE.session?.getEpoch();
        /** Read the host's server identity, including clients exposing it as a property. */
        const serverId = () => typeof ApiClient.serverId === 'function' ? ApiClient.serverId() : ApiClient.serverId;
        const openingServerId = serverId();
        /** Reject replies from an earlier session, even after an A → B → A switch. */
        const sameOpeningIdentity = () => ApiClient.getCurrentUserId() === currentUserId
            && serverId() === openingServerId && JE.session?.getEpoch() === openingEpoch;
        const panelId = 'jellyfin-enhanced-panel';
        // The Media Tags section loads on its own (MEDIA_TAGS_GROUP). A panel
        // that opens on it waits for it; any other opens at once and builds
        // the section in when it arrives. Closing never waits.
        /** @returns {boolean} Whether this open shows Media Tags first and its code has not loaded. */
        const waitsForMediaTags = () => !mediaTagsLoaded() && canLoadMediaTags() && !document.getElementById(panelId) && mediaTagsShownAtOpen();
        // Asked for now, alongside the settings refresh below, so the wait is
        // not one more request after it.
        const earlyMediaTags = waitsForMediaTags() ? JE.loader.ensure([MEDIA_TAGS_GROUP]) : null;
        if (currentUserId) {
            try {
                // Fetch fresh settings for the current user
                const settingsResponse = await ApiClient.ajax({
                    type: 'GET',
                    url: ApiClient.getUrl(`/JellyfinEnhanced/user-settings/${currentUserId}/settings.json?_=${Date.now()}`),
                    dataType: 'json'
                });
                if (!sameOpeningIdentity()) return;

                // Update the userConfig with fresh data
                if (settingsResponse) {
                    JE.userConfig = JE.userConfig || {};
                    JE.userConfig.settings = window.JellyfinEnhanced.toCamelCase(settingsResponse);

                    // Reload current settings
                    if (typeof JE.loadSettings === 'function') {
                        JE.currentSettings = JE.loadSettings();
                    }
                }
            } catch (e) {
                if (!sameOpeningIdentity()) return;
                console.warn("🪼 Jellyfin Enhanced: Could not refresh settings for panel display:", e);
            }
        }

        if (!sameOpeningIdentity()) return;

        // Re-initialize shortcuts to ensure they're populated before building the panel
        if (typeof JE.initializeShortcuts === 'function') {
            JE.initializeShortcuts();
        }

        // Read again: the refreshed settings may name another section.
        if (waitsForMediaTags()) {
            await (earlyMediaTags || JE.loader.ensure([MEDIA_TAGS_GROUP]));
            if (!sameOpeningIdentity()) return;
        }
        const mediaTagsPending = !mediaTagsLoaded() && canLoadMediaTags();
        const existing = document.getElementById(panelId);
        if (existing) {
            if (closeOpenPanel) closeOpenPanel();
            else existing.remove();
            return;
        }
        // Get theme-appropriate styles
        const themeVars = JE.themer.getThemeVariables();

        // Define theme-aware variables
        const panelBgColor = themeVars.panelBg;
        const headerFooterBg = themeVars.secondaryBg;
        const detailsBackground = themeVars.secondaryBg;
        const primaryAccentColor = themeVars.primaryAccent;
        const toggleAccentColor = primaryAccentColor;
        const kbdBackground = themeVars.altAccent;
        const presetBoxBackground = themeVars.altAccent;
        const panelBlurValue = themeVars.blur;
        const githubButtonBg = `rgba(102, 179, 255, 0.1)`;
        const releaseNotesBg = primaryAccentColor;
        const checkUpdatesBorder = `1px solid ${primaryAccentColor}`;
        const releaseNotesTextColor = themeVars.textColor;
        const logoUrl = themeVars.logo;

        // Focus goes back here when the panel closes (the menu button that opened it).
        const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
        const help = document.createElement('div');
        help.id = panelId;
        help.setAttribute('role', 'dialog');
        help.setAttribute('aria-modal', 'true');
        help.setAttribute('aria-labelledby', 'jePanelTitle');
        help.tabIndex = -1;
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
            backdropFilter: `blur(${panelBlurValue})`,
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
            display: 'flex',
            fontFamily: 'inherit',
            flexDirection: 'column'
        });

        const pluginShortcuts = Array.isArray(JE.pluginConfig.Shortcuts) ? JE.pluginConfig.Shortcuts : [];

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
        let autoCloseTimer = null;
        let isMouseInside = false;
        // Listeners bound outside the panel element (matchMedia and friends) and
        // section teardowns (ctx.onClose) that removing the panel would otherwise
        // leak; drained on every close path.
        const panelMediaCleanups = [];
        const runPanelCleanups = () => {
            while (panelMediaCleanups.length) panelMediaCleanups.pop()();
        };

        // --- The page behind is inert while the dialog is open ---------
        // Native inert retargets background clicks to body; newly appended
        // controls also belong to the background. Guard by dialog containment,
        // rather than membership in the list of nodes made inert at opening.
        /** @type {HTMLElement[]} body children this panel made inert */
        const inertBackground = [];
        /** @type {HTMLElement|null} the last control focused inside the dialog */
        let lastFocusInside = null;
        /** @param {EventTarget|null} target @returns {boolean} */
        const isInside = (target) => target instanceof Node && help.contains(target);
        /** Restore focus after an outside press, script focus or destinationless blur. */
        const restoreFocus = () => {
            if (!help.isConnected || isInside(document.activeElement)) return;
            const back = lastFocusInside && lastFocusInside.isConnected
                && help.contains(lastFocusInside) && !lastFocusInside.matches(':disabled')
                && !lastFocusInside.closest('[inert], [hidden]')
                ? lastFocusInside : help;
            back.focus({ preventScroll: true });
            // A control disabled since it last had focus cannot take focus again.
            if (!isInside(document.activeElement)) help.focus({ preventScroll: true });
        };
        /** Remember the most recent control inside the active dialog. */
        const trackFocusInside = (e) => {
            if (e.target instanceof HTMLElement) lastFocusInside = e.target;
        };
        /** Reject focus into any element outside the dialog, including late additions. */
        const guardFocus = (e) => {
            if (!isInside(e.target)) restoreFocus();
        };
        /** A blur to body need not emit focusin; wait for the browser's focus move to finish. */
        const guardBlur = (e) => {
            if (!isInside(e.relatedTarget)) queueMicrotask(restoreFocus);
        };
        /** Prevent outside activation and the default pointer action that blurs to body. */
        const guardPointer = (e) => {
            if (isInside(e.target)) return;
            e.preventDefault();
            e.stopPropagation();
            restoreFocus();
        };
        /** Hold the page and install the active dialog's focus/pointer boundary. */
        const holdBackground = () => {
            for (const node of Array.from(document.body.children)) {
                if (node === help || !(node instanceof HTMLElement) || node.hasAttribute('inert')) continue;
                node.setAttribute('inert', '');
                inertBackground.push(node);
            }
            help.addEventListener('focusin', trackFocusInside);
            help.addEventListener('focusout', guardBlur);
            document.addEventListener('focusin', guardFocus, true);
            for (const type of ['pointerdown', 'mousedown', 'click']) document.addEventListener(type, guardPointer, true);
        };
        /** Release only nodes held by this dialog and remove every boundary listener. */
        const releaseBackground = () => {
            while (inertBackground.length) inertBackground.pop().removeAttribute('inert');
            help.removeEventListener('focusin', trackFocusInside);
            help.removeEventListener('focusout', guardBlur);
            document.removeEventListener('focusin', guardFocus, true);
            for (const type of ['pointerdown', 'mousedown', 'click']) document.removeEventListener(type, guardPointer, true);
        };

        let closed = false;
        /**
         * Close this panel: every close path (Escape/?, the close button,
         * auto-close, navigation, the toggle) goes through here.
         */
        const closePanel = () => {
            if (closed) return;
            closed = true;
            if (autoCloseTimer) clearTimeout(autoCloseTimer);
            if (closeOpenPanel === closePanel) closeOpenPanel = null;
            help.remove();
            runPanelCleanups();
            // Before giving focus back: an inert opener can't take it.
            releaseBackground();
            if (opener && opener.isConnected) opener.focus({ preventScroll: true });
            document.removeEventListener('keydown', closeHelp);
            document.removeEventListener('mousemove', handleMouseMove);
            document.removeEventListener('mouseup', handleMouseUp);
            if (!JE.pluginConfig.DisableAllShortcuts) {
                document.addEventListener('keydown', JE.keyListener, true);
            }
        };

        const resetAutoCloseTimer = () => {
            if (closed) return;
            if (autoCloseTimer) clearTimeout(autoCloseTimer);
            autoCloseTimer = setTimeout(() => {
                if (!isMouseInside && document.getElementById(panelId)) closePanel();
            }, JE.CONFIG.HELP_PANEL_AUTOCLOSE_DELAY);
        };

        // The grab affordance lives on the header, the only draggable surface.
        const setHeaderCursor = (cursor) => {
            const header = help.querySelector('.panel-header');
            if (header) header.style.cursor = cursor;
        };

        const handleMouseDown = (e) => {
            // Drag only from the header bar: the panes host interactive surfaces
            // (subtitle position grid, selects, sliders) that must own their own
            // pointer gestures — a blanket panel-drag steals them now that the
            // old <details> exclusion no longer matches the pane markup.
            if (!e.target.closest('.panel-header')) return;
            if (e.target.closest('.preset-box, button, a, input, select')) return;
            isDragging = true;
            offset = { x: e.clientX - help.getBoundingClientRect().left, y: e.clientY - help.getBoundingClientRect().top };
            setHeaderCursor('grabbing');
            e.preventDefault();
            resetAutoCloseTimer();
        };

        const handleMouseMove = (e) => {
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
        document.addEventListener('mousemove', handleMouseMove);
        document.addEventListener('mouseup', handleMouseUp);
        // Reset the auto-close timer when the mouse enters or leaves the panel.
        help.addEventListener('mouseenter', () => { isMouseInside = true; if (autoCloseTimer) clearTimeout(autoCloseTimer); });
        help.addEventListener('mouseleave', () => { isMouseInside = false; resetAutoCloseTimer(); });
        help.addEventListener('click', resetAutoCloseTimer);
        help.addEventListener('wheel', (e) => { e.stopPropagation(); resetAutoCloseTimer(); });

        /**
         * Settings search providers: each section that wants its controls
         * found by name registers { search(query) → [{ label, path, run }] }.
         * @type {Array<{pane: string, search: (query: string) => Array<{label: string, path: string, run: () => void}>}>}
         */
        const searchProviders = [];

        // Shared context handed to the split panel modules
        // (ui-panel-template.js and the ui-panel-*.js wiring files).
        const ctx = {
            help,
            pluginShortcuts,
            resetAutoCloseTimer,
            /** Register a teardown that runs when the panel closes (any path). */
            onClose: (fn) => { panelMediaCleanups.push(fn); },
            /** Close the panel through its full teardown. */
            closePanel: () => closePanel(),
            /**
             * Let the settings search find a section's controls. Choosing a
             * result opens the provider's pane first, then runs the result.
             * @param {{pane: string, search: (query: string) => Array<{label: string, path: string, run: () => void}>}} provider
             * @returns {() => void} Unregisters it.
             */
            registerSearch: (provider) => {
                searchProviders.push(provider);
                return () => { const i = searchProviders.indexOf(provider); if (i >= 0) searchProviders.splice(i, 1); };
            },
            /** Show a pane by its data-pane slug (set by the section nav below). */
            openPane: (slug) => {},
            /** Filter the section nav and list the matching controls again for the current search (set by the section nav below). */
            refreshSearch: () => {},
            /** The Media Tags section is a placeholder until its code loads (attachMediaTags). */
            mediaTagsPending,
            panelBgColor,
            headerFooterBg,
            detailsBackground,
            primaryAccentColor,
            toggleAccentColor,
            kbdBackground,
            presetBoxBackground,
            githubButtonBg,
            releaseNotesBg,
            checkUpdatesBorder,
            releaseNotesTextColor,
            logoUrl
        };

        help.innerHTML = internal.buildPanelHtml(ctx);

        document.body.appendChild(help);
        closeOpenPanel = closePanel;
        holdBackground();
        const stopNavigation = JE.core?.navigation?.onNavigate(closePanel);
        if (stopNavigation) panelMediaCleanups.push(stopNavigation);
        // The dialog itself takes focus first (no ring: it is not a control).
        help.focus({ preventScroll: true });

        // Keep Tab inside the dialog: past the last control it wraps to the
        // first, and Shift+Tab before the first wraps to the last. Hidden and
        // inert controls (the phone layer not shown) don't count.
        const tabbables = () => {
            // An unchecked radio is skipped by Tab when its group has a checked one.
            const checkedGroups = new Set(Array.from(help.querySelectorAll('input[type="radio"]:checked'), (r) => r.name));
            return Array.from(help.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
                .filter((el) => !el.closest('[inert], [hidden]') && el.getClientRects().length > 0
                    && !(el.type === 'radio' && !el.checked && checkedGroups.has(el.name)));
        };
        help.addEventListener('keydown', (e) => {
            if (e.key !== 'Tab') return;
            const list = tabbables();
            if (!list.length) return;
            const first = list[0];
            const last = list[list.length - 1];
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
        internal.wireShortcutEditor(ctx);
        resetAutoCloseTimer();

        // --- Section navigation (adaptive settings view) ---
        // The nav rail is built FROM the panes, so nav and content can never
        // drift: every .je-pane's title becomes a nav item (icon included).
        (function buildSectionNav() {
            const navHost = help.querySelector('.je-panel-nav-items');
            const body = help.querySelector('.je-panel-body');
            const panes = Array.from(help.querySelectorAll('.je-pane'));
            if (!navHost || !body || panes.length === 0) return;

            const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
            const items = [];

            // Phone-mode focus ownership: the list and the detail pane are stacked
            // layers, so exactly one of them may own focus at a time. `inert`
            // removes the hidden layer from the tab order and the a11y tree;
            // desktop shows both columns side by side, so neither is inert there.
            const navColumn = help.querySelector('.je-panel-nav');
            const mainColumn = help.querySelector('.je-panel-main');
            const phoneMedia = window.matchMedia(PHONE_QUERY);
            const dock = help.querySelector('.je-panel-dock');
            const sectionSelect = help.querySelector('#jePanelSection');
            const searchInput = help.querySelector('#jePanelSearch');
            const searchResults = help.querySelector('#jePanelSearchResults');
            const syncLayerFocus = (moveFocus) => {
                if (!navColumn || !mainColumn) return;
                if (dock && navColumn && searchInput && searchResults) {
                    if (phoneMedia.matches) dock.append(searchInput, searchResults);
                    else navColumn.prepend(searchInput, searchResults);
                }
                if (phoneMedia.matches) {
                    const detailOpen = body.classList.contains('je-pane-open');
                    navColumn.inert = detailOpen;
                    mainColumn.inert = !detailOpen;
                    if (moveFocus) {
                        const target = detailOpen
                            ? help.querySelector('#jePanelBack')
                            : (items.find(b => b.classList.contains('active')) || items[0]);
                        if (target) target.focus();
                    }
                } else {
                    navColumn.inert = false;
                    mainColumn.inert = false;
                }
            };
            const handlePhoneMediaChange = () => syncLayerFocus(false);
            phoneMedia.addEventListener('change', handlePhoneMediaChange);

            const activate = (pane, persist) => {
                panes.forEach(p => p.classList.toggle('active', p === pane));
                items.forEach(b => b.classList.toggle('active', b.dataset.tab === pane.dataset.pane));
                if (sectionSelect) sectionSelect.value = pane.dataset.pane;
                body.classList.add('je-pane-open');
                syncLayerFocus(persist);
                if (persist) {
                    JE.currentSettings.lastOpenedTab = pane.dataset.pane;
                    JE.saveUserSettings('settings.json', JE.currentSettings);
                }
                resetAutoCloseTimer();
            };

            panes.forEach((pane, index) => {
                const title = pane.querySelector('.je-pane-title');
                const label = (pane.dataset.paneLabel || (title && title.textContent) || '').trim();
                if (!pane.dataset.pane) pane.dataset.pane = slug(label) || `pane-${index}`;
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'tab-button';
                button.dataset.tab = pane.dataset.pane;
                // Title markup is template-authored (same document, already rendered),
                // duplicated verbatim so the nav item carries the pane heading's icon;
                // the fallback label is plain text.
                if (title) {
                    button.innerHTML = title.innerHTML;
                } else {
                    button.textContent = label;
                }
                button.addEventListener('click', () => activate(pane, true));
                navHost.appendChild(button);
                items.push(button);
                if (sectionSelect) {
                    const option = document.createElement('option');
                    option.value = pane.dataset.pane;
                    option.textContent = label;
                    sectionSelect.appendChild(option);
                }
            });

            sectionSelect?.addEventListener('change', () => ctx.openPane(sectionSelect.value));
            ctx.openPane = (slug) => {
                const pane = panes.find(p => p.dataset.pane === slug);
                if (pane) activate(pane, true);
                return !!pane;
            };
            // "Open Media Tags" (and any other pointer) buttons in a pane.
            help.addEventListener('click', (e) => {
                const pointer = e.target.closest?.('[data-je-open-pane]');
                if (!pointer) return;
                ctx.openPane(pointer.dataset.jeOpenPane);
                const pane = panes.find(p => p.dataset.pane === pointer.dataset.jeOpenPane);
                const heading = pane?.querySelector('[role="tab"][aria-selected="true"]') || pane?.querySelector('.je-pane-title');
                if (heading) {
                    if (!heading.matches('button')) heading.tabIndex = -1;
                    heading.focus();
                }
            });

            // Mobile back button returns to the section list.
            const backButton = help.querySelector('#jePanelBack');
            if (backButton) {
                backButton.addEventListener('click', () => {
                    body.classList.remove('je-pane-open');
                    syncLayerFocus(true);
                    resetAutoCloseTimer();
                });
            }

            // Search filters the section list by each pane's full text, and
            // lists the controls registered sections match by name: choosing
            // one opens its pane and lets the section reveal and focus it.
            const search = help.querySelector('#jePanelSearch');
            const results = help.querySelector('#jePanelSearchResults');
            const MAX_RESULTS = 8;
            const renderResults = (query) => {
                if (!results) return;
                const found = [];
                if (query) {
                    for (const provider of searchProviders) {
                        try {
                            for (const hit of provider.search(query) || []) found.push({ ...hit, pane: provider.pane });
                        } catch (err) {
                            console.warn('🪼 Jellyfin Enhanced: settings search provider failed', err);
                        }
                    }
                }
                const shown = found.slice(0, MAX_RESULTS);
                results.replaceChildren(...shown.map((hit) => {
                    const li = document.createElement('li');
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.className = 'je-panel-search-result';
                    button.textContent = hit.label;
                    const where = document.createElement('span');
                    where.textContent = hit.path;
                    button.appendChild(where);
                    button.addEventListener('click', () => {
                        if (hit.pane) ctx.openPane(hit.pane);
                        hit.run();
                        resetAutoCloseTimer();
                    });
                    li.appendChild(button);
                    return li;
                }));
                results.hidden = shown.length === 0;
            };
            /** Filter the section list by the search text and list the matching controls. */
            const applySearch = () => {
                const query = search.value.trim().toLowerCase();
                items.forEach((button) => {
                    const pane = panes.find(p => p.dataset.pane === button.dataset.tab);
                    const hit = !query || (!!pane && (pane.textContent || '').toLowerCase().includes(query));
                    button.style.display = hit ? '' : 'none';
                });
                renderResults(query);
            };
            if (search) {
                search.addEventListener('input', () => {
                    applySearch();
                    resetAutoCloseTimer();
                });
                // A section that arrives later (Media Tags) is searched as soon as it is there.
                ctx.refreshSearch = () => {
                    if (!search.value.trim()) return;
                    const hadResultFocus = !!results && results.contains(document.activeElement);
                    const at = hadResultFocus ? Array.from(results.querySelectorAll('button')).indexOf(document.activeElement) : -1;
                    applySearch();
                    if (!hadResultFocus) return;
                    // The same result: the providers list in the same order, and
                    // the late section's provider is the last one.
                    const buttons = results.querySelectorAll('button');
                    (buttons[Math.min(Math.max(at, 0), buttons.length - 1)] || search).focus();
                };
                // Enter runs the first match; Down moves into the list.
                search.addEventListener('keydown', (e) => {
                    const first = results?.querySelector('button');
                    if (!first) return;
                    if (e.key === 'Enter') { e.preventDefault(); first.click(); }
                    else if (e.key === 'ArrowDown') { e.preventDefault(); first.focus(); }
                });
                results?.addEventListener('keydown', (e) => {
                    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
                    const buttons = Array.from(results.querySelectorAll('button'));
                    const at = buttons.indexOf(document.activeElement);
                    if (at < 0) return;
                    e.preventDefault();
                    const next = at + (e.key === 'ArrowDown' ? 1 : -1);
                    (next < 0 ? search : buttons[Math.min(next, buttons.length - 1)]).focus();
                });
            }

            // Initial view: desktop restores the last-open section; a phone-sized
            // viewport starts on the section list (nothing pre-opened).
            const lastTab = JE.currentSettings.lastOpenedTab;
            const initial = panes.find(p => p.dataset.pane === lastTab) || panes[0];
            if (phoneMedia.matches) {
                panes.forEach(p => p.classList.remove('active'));
                syncLayerFocus(false);
            } else {
                activate(initial, false);
            }

            // The panel is destroyed by removal, so the media listener has to be
            // dropped alongside it or it outlives every closed panel.
            panelMediaCleanups.push(() => phoneMedia.removeEventListener('change', handlePhoneMediaChange));
        })();

        // --- Event Handlers for Settings Panel ---
        // '?' is a close shortcut, so it must not fire while the caret sits in the
        // section search box (or any other panel text field) — otherwise typing a
        // question mark dismisses the panel mid-search.
        const isEditableKeyboardTarget = (target) => {
            if (!(target instanceof HTMLElement)) return false;
            if (target.isContentEditable) return true;
            const tag = target.tagName;
            if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
            return tag === 'INPUT' && !['checkbox', 'radio', 'button', 'range', 'color'].includes(target.type);
        };
        const closeHelp = (ev) => {
            const keyboardClose = ev.type === 'keydown'
                && (ev.key === 'Escape' || (ev.key === '?' && !isEditableKeyboardTarget(ev.target)));
            if (keyboardClose || (ev.type === 'click' && ev.target.id === 'closeSettingsPanel')) {
                ev.stopPropagation();
                closePanel();
            }
        };

        const createToast = (featureKey, isEnabled) => {
            const feature = JE.t(featureKey);
            const status = JE.t(isEnabled ? 'status_enabled' : 'status_disabled');
            return JE.t('toast_feature_status', { feature, status });
        };
        document.addEventListener('keydown', closeHelp);
        // Typed characters and Space stay inside the panel: otherwise jellyfin-web's player
        // handlers on document run too (K/J/L/Space pause and seek while typing in search).
        // Escape, Tab, Enter and arrows still bubble; '?' only outside text fields (closeHelp).
        help.addEventListener('keydown', (ev) => {
            if (ev.key.length !== 1) return;
            if (ev.key === '?' && !isEditableKeyboardTarget(ev.target)) return;
            ev.stopPropagation();
        });
        document.getElementById('closeSettingsPanel').addEventListener('click', closeHelp);

        if (!JE.pluginConfig.DisableAllShortcuts) {
            document.removeEventListener('keydown', JE.keyListener, true);
        }
        ctx.createToast = createToast;

        internal.wireSettingsListeners(ctx);
        if (!mediaTagsPending) internal.wireTagLooks?.(ctx);
        internal.wireHiddenContentListeners(ctx);
        JE.internals.spoilerGuard?.wireSettings?.(ctx);
        internal.wireMiscSettingsControls(ctx);
        if (!mediaTagsPending) internal.wireTagGroupEditor(ctx);
        internal.wireLanguageControls(ctx);
        // Last: the hub drives the tag sections wired above (tab switches, search).
        if (!mediaTagsPending) {
            internal.wireMediaTagsHub?.(ctx);
            return;
        }

        /**
         * Build the Media Tags section into its placeholder once its code has
         * loaded, and wire it exactly as an open with the code loaded would
         * (the same element, so the section nav and its pointers still find it;
         * the Media Tags wiring in the same order, after the rest of the panel).
         */
        const attachMediaTags = () => {
            if (closed || !help.isConnected || !sameOpeningIdentity()) return;
            const section = help.querySelector('.je-pane[data-pane="media-tags"]');
            if (!section) return;
            let built = null;
            if (mediaTagsLoaded()) {
                // A build that throws (a tag module it reads did not arrive) fails like a load that did not.
                try {
                    const template = document.createElement('template');
                    template.innerHTML = internal.buildMediaTagsHubHtml(ctx);
                    built = template.content.querySelector('.je-pane[data-pane="media-tags"]');
                } catch (err) {
                    console.error('🪼 Jellyfin Enhanced: Could not build the Media Tags settings:', err);
                }
            }
            if (!built) {
                console.warn('🪼 Jellyfin Enhanced: The Media Tags settings did not load.');
                showMediaTagsLoadFailed(section);
                return;
            }
            ctx.mediaTagsPending = false;
            const hadFocus = section.contains(document.activeElement);
            section.removeAttribute('aria-busy');
            section.replaceChildren(...built.childNodes);
            internal.wireMediaTagsSettings?.(ctx);
            internal.wireTagLooks?.(ctx);
            internal.wireTagGroupEditor?.(ctx);
            internal.wireMediaTagsHub(ctx);
            ctx.refreshSearch();
            if (hadFocus) {
                // Where a pointer to the section puts focus (buildSectionNav).
                const heading = section.querySelector('[role="tab"][aria-selected="true"]') || section.querySelector('.je-pane-title');
                if (heading) {
                    if (!heading.matches('button')) heading.tabIndex = -1;
                    heading.focus({ preventScroll: true });
                }
            }
        };
        /**
         * The section's code did not load: the placeholder says so instead of
         * "Loading". When nothing of it arrived, the loader asks again for it,
         * so a button does that; when part of it ran, the loader counts the
         * group as loaded and only a page reload brings the rest.
         * @param {HTMLElement} section The placeholder section.
         */
        const showMediaTagsLoadFailed = (section) => {
            const status = section.querySelector('.je-pane-loading');
            if (!status) return;
            const hadFocus = section.contains(document.activeElement);
            const loadingText = status.textContent;
            const retryable = JE.loader.state?.()?.[MEDIA_TAGS_GROUP] !== 'ready';
            section.removeAttribute('aria-busy');
            status.textContent = JE.t(retryable ? 'panel_media_tags_load_failed' : 'panel_media_tags_load_failed_reload');
            if (!retryable) return;
            const retry = document.createElement('button');
            retry.type = 'button';
            retry.className = 'je-pane-loading-retry';
            retry.style.cssText = 'margin-top:12px; font-family:inherit; font-size:13px; font-weight:600; color:#fff; background:rgba(255,255,255,0.08); border:1px solid rgba(255,255,255,0.22); border-radius:6px; min-height:36px; padding:0 12px; cursor:pointer;';
            retry.textContent = JE.t('panel_media_tags_retry');
            retry.addEventListener('click', () => {
                // Focus stays in the section as the button goes, so it moves on to the hub when that arrives.
                const heading = section.querySelector('.je-pane-title');
                if (heading && section.contains(document.activeElement)) {
                    heading.tabIndex = -1;
                    heading.focus({ preventScroll: true });
                }
                retry.remove();
                status.textContent = loadingText;
                section.setAttribute('aria-busy', 'true');
                resetAutoCloseTimer();
                loadMediaTags();
            });
            section.appendChild(retry);
            if (hadFocus) retry.focus({ preventScroll: true });
        };
        /** Load the section's code (even if the panel has closed meanwhile, as opening it always has), then build it in. */
        const loadMediaTags = () => Promise.resolve(JE.loader.ensure([MEDIA_TAGS_GROUP])).then(attachMediaTags)
            .catch((err) => console.error('🪼 Jellyfin Enhanced: Could not show the Media Tags settings:', err));
        // Asked for after the panel's first paint, so that paint neither waits
        // for the tag code nor shares the main thread with its arrival.
        if (typeof JE.core?.dom?.afterNextPaint === 'function') JE.core.dom.afterNextPaint(loadMediaTags);
        else loadMediaTags();
    };
})(window.JellyfinEnhanced);
