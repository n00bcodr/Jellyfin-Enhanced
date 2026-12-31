/**
 * @file Page-location helpers and the panel entry points: sidebar menu button,
 * video-OSD settings button and the user-preferences menu link.
 * Strict TypeScript replacement of the module split from ui.js (same markup, ids and behaviour).
 */
import { leaveSteps } from './back-step';
import { panelHost, type PanelBridge } from './host';
import { escapeHtml } from '../../core/ui/escape-html';
import { pressOnce } from '../../core/ui/held-key';
import { createCustomElement } from '../shared/dom';
import { openSettings } from '../shared/open-settings';
import { osdElement } from '../shared/osd-playback';

/**
 * Opens the panel through the facade (the panel module loads later), after the click: a menu of Jellyfin's that it closes
 * gives the focus back to its button and shows the page to a screen reader again, which the panel then finds as it is.
 * The key that pressed the entry, held too long, does not press that button. Two quick presses on a busy page open it once.
 */
const openPanel = (JE: Pick<PanelBridge, 'showEnhancedPanel'>): void => {
    pressOnce();
    clearTimeout(opening);
    opening = setTimeout(() => { openSettings(JE); });
};
let opening: ReturnType<typeof setTimeout> | undefined;

function installUiEntryPoints(JE: Pick<PanelBridge, 't' | 'live' | 'helpers' | 'core' | 'showEnhancedPanel' | 'isVideoPage' | 'isDetailsPage' | 'addPluginMenuButton' | 'addOsdSettingsButton' | 'addUserMenuLink' | 'addUserPreferencesLink'>): void {

    /**
     * Helper function to determine if the current page is the video player.
     * @returns {boolean} True if the current page is the video player.
     */
    JE.isVideoPage = () => window.location.hash.startsWith('#/video');

    /**
     * Helper function to determine if the current page is an item details page.
     * @returns {boolean} True if on an item details page.
     */
    JE.isDetailsPage = () => window.location.hash.includes('/details?id=');

    // JE.toast moved to js/core/ui-kit.js (JE.core.ui.toast); the JE.toast
    // alias is assigned there. Callers are unchanged.

    /**
     * Adds the "Jellyfin Enhanced" menu button to the sidebar.
     */
    JE.addPluginMenuButton = () => {
        const addMenuButton = (sidebar: Element) => {
            let jellyfinEnhancedSection = sidebar.querySelector('.jellyfinEnhancedSection');

            if (!jellyfinEnhancedSection) {
                jellyfinEnhancedSection = document.createElement('div');
                jellyfinEnhancedSection.className = 'jellyfinEnhancedSection';
                jellyfinEnhancedSection.innerHTML = '<h3 class="sidebarHeader">Jellyfin Enhanced</h3>';

                // Insert just above Media section
                const mediaSection = sidebar.querySelector('.libraryMenuOptions');
                if (mediaSection) {
                    sidebar.insertBefore(jellyfinEnhancedSection, mediaSection);
                } else {
                    sidebar.appendChild(jellyfinEnhancedSection);
                }
            }

            if (!jellyfinEnhancedSection.querySelector('#jellyfinEnhancedSettingsLink')) {
                const jellyfinEnhancedLink = createCustomElement('a', 'emby-linkbutton');
                jellyfinEnhancedLink.classList.add('lnkMediaFolder', 'navMenuOption', 'emby-button');
                jellyfinEnhancedLink.href = '#';
                jellyfinEnhancedLink.id = 'jellyfinEnhancedSettingsLink';
                jellyfinEnhancedLink.innerHTML = `
                    <span class="material-icons navMenuOptionIcon" aria-hidden="true">tune</span>
                    <span class="sectionName navMenuOptionText">${escapeHtml(JE.t('panel_menu_link'))}</span>
                `;

                jellyfinEnhancedLink.addEventListener('click', (e) => {
                    e.preventDefault();
                    openPanel(JE);
                });

                jellyfinEnhancedSection.appendChild(jellyfinEnhancedLink);
            }
        };

        // Debounced because getSidebarContainer() reads layout.
        const addMenuButtonDebounced = JE.helpers.debounce(() => {
            if (document.getElementById('jellyfinEnhancedSettingsLink')) return;
            // getSidebarContainer() falls back to the new MUI drawer (mobile only)
            // when the legacy sidebar is hidden under Jellyfin 12's experimental
            // layout. Every other module that looks for `.jellyfinEnhancedSection`
            // queries it unscoped, so creating it here - wherever it ends up - is
            // the only choke point that needs to know about the new drawer.
            const sidebar = JE.helpers.getSidebarContainer();
            if (sidebar && !sidebar.querySelector('#jellyfinEnhancedSettingsLink')) {
                addMenuButton(sidebar);
            }
        }, 300);
        /** @type {Element|null} */
        let menuLink: Element | null = null;
        JE.helpers.onBodyMutation('ui-menu-button', () => {
            // Cheap connected check first, so a mutation batch on a page whose
            // link is already in place never touches the debounce timer.
            if (menuLink && menuLink.isConnected) return;
            menuLink = document.getElementById('jellyfinEnhancedSettingsLink');
            if (menuLink) return;
            addMenuButtonDebounced();
        }, { outsideCards: true });
    };

    /**
     * Injects the "Jellyfin Enhanced" settings button into the video player OSD.
     */
    JE.addOsdSettingsButton = () => {
        if (osdElement('#enhancedSettingsBtn')) return;
        const controlsContainer = osdElement('.videoOsdBottom .buttons.focuscontainer-x');
        if (!controlsContainer) return;
        const nativeSettingsButton = controlsContainer.querySelector('.btnVideoOsdSettings');
        if (!nativeSettingsButton) return;

        const enhancedSettingsBtn = createCustomElement('button', 'paper-icon-button-light');
        enhancedSettingsBtn.id = 'enhancedSettingsBtn';
        enhancedSettingsBtn.classList.add('autoSize', 'paper-icon-button-light');
        enhancedSettingsBtn.title = 'Jellyfin Enhanced';
        enhancedSettingsBtn.innerHTML = '<span class="largePaperIconButton material-icons" aria-hidden="true">tune</span>';

        enhancedSettingsBtn.onclick = (e) => {
            e.stopPropagation();
            openPanel(JE);
        };

        const parent = nativeSettingsButton.parentElement;
        if (!parent) throw new TypeError('The OSD settings button has no parent');
        parent.insertBefore(enhancedSettingsBtn, nativeSettingsButton);
    };

    /**
     * Adds the "Jellyfin Enhanced" link to the avatar dropdown (`#app-user-menu`)
     * on Jellyfin 12's MUI toolbar, which has no sidebar to fall back to.
     * Clones the real "Settings" item so it inherits MUI's actual classes.
     */
    JE.addUserMenuLink = () => {
        const inject = () => {
            if (document.getElementById('jellyfinEnhancedUserMenuLink')) return;
            const settingsLink = document.querySelector('#app-user-menu a[href="#/mypreferencesmenu"]');
            if (!(settingsLink instanceof HTMLAnchorElement)) return;

            const link = settingsLink.cloneNode(true);
            if (!(link instanceof HTMLAnchorElement)) return;
            // MUI marks the item that has the focus, which this one may be a copy of, but knows nothing of this one.
            link.classList.remove('Mui-focusVisible');
            link.addEventListener('focus', () => { link.classList.add('Mui-focusVisible'); });
            link.addEventListener('blur', () => { link.classList.remove('Mui-focusVisible'); });
            link.id = 'jellyfinEnhancedUserMenuLink';
            link.href = '#';

            const icon = link.querySelector('svg');
            if (icon) {
                const replacement = document.createElement('span');
                replacement.className = 'material-icons';
                replacement.setAttribute('aria-hidden', 'true');
                replacement.textContent = 'tune';
                icon.replaceWith(replacement);
            }
            const text = link.querySelector('.MuiListItemText-primary');
            if (text) text.textContent = 'Jellyfin Enhanced';

            link.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                // Not a real MenuItem, so nothing calls onMenuClose -- clicking
                // the popover's own backdrop closes it instead.
                const backdrop = document.getElementById('app-user-menu')?.querySelector(':scope > .MuiBackdrop-root');
                if (backdrop instanceof HTMLElement) backdrop.click();
                openPanel(JE);
            });

            settingsLink.insertAdjacentElement('afterend', link);
        };

        inject();
        JE.helpers.onBodyMutation('user-menu-link', inject, { outsideCards: true });
    };

    /**
     * Injects the "Jellyfin Enhanced" link into the user preferences menu (mypreferencesmenu.html).
     * Adds it as the last item in the first vertical section (after Controls).
     */
    let userPrefsViewHookInstalled = false;

    JE.addUserPreferencesLink = () => {
        const addLinkToMenu = () => {
            const menuContainer = document.querySelector('#myPreferencesMenuPage:not(.hide) .verticalSection');
            if (!menuContainer) return false;

            // Check if link already exists
            if (document.querySelector('#jellyfinEnhancedUserPrefsLink')) return true;

            // Create the link element matching Jellyfin's structure
            const enhancedLink = createCustomElement('a', 'emby-linkbutton');
            enhancedLink.id = 'jellyfinEnhancedUserPrefsLink';
            enhancedLink.setAttribute('data-ripple', 'false');
            enhancedLink.href = '#';
            // On a TV Jellyfin shows the focus only on what has this class.
            enhancedLink.classList.add('listItem-border', 'emby-button');
            if (menuContainer.closest('.layout-tv')) enhancedLink.classList.add('show-focus');
            enhancedLink.style.display = 'block';
            enhancedLink.style.padding = '0';
            enhancedLink.style.margin = '0';

            enhancedLink.innerHTML = `
                <div class="listItem">
                    <span class="material-icons listItemIcon listItemIcon-transparent tune" aria-hidden="true"></span>
                    <div class="listItemBody">
                        <div class="listItemBodyText">${escapeHtml(JE.t('panel_menu_link_user_settings'))}</div>
                    </div>
                </div>
            `;

            enhancedLink.addEventListener('click', (e) => {
                e.preventDefault();
                openPanel(JE);
            });

            // Insert at the end of the first vertical section
            menuContainer.appendChild(enhancedLink);
            return true;
        };

        // Try to add immediately
        if (addLinkToMenu()) return;

        // Not visible yet. This function already runs on every body mutation
        // batch (see the dom-observer in events.js), which covers the menu's
        // content arriving. The remaining case is a cached menu page being
        // re-shown by a class toggle alone, which the shared childList observer
        // does not see: hook the view-show pipeline once for that instead of
        // the document-wide attribute observer that used to stay attached (and
        // fire on every class change anywhere) until the menu was first opened.
        if (userPrefsViewHookInstalled) return;
        userPrefsViewHookInstalled = true;
        JE.core.navigation.onViewPage(() => {
            if (!addLinkToMenu()) JE.core.dom.afterNextPaint(addLinkToMenu);
        });
    };

    /** The two entries stay where they are in another language. */
    const rename = (selector: string, key: string): void => { for (const text of document.querySelectorAll(selector)) text.textContent = JE.t(key); };
    JE.live?.feature({
        name: 'settings-menu-links', words: true,
        apply() {
            rename('#jellyfinEnhancedSettingsLink .navMenuOptionText', 'panel_menu_link');
            rename('#jellyfinEnhancedUserPrefsLink .listItemBodyText', 'panel_menu_link_user_settings');
        }
    });
}

/**
 * The steps of the settings without them would take a Back for themselves: those the page was loaded anew on, those behind a
 * page that was opened from them, and those a Forward goes to. (Seen before JE's own pages keep that event to themselves. Not by
 * `hashchange`: a slow page hears that one late, of two quick Backs both times on the second one's step.)
 */
const skipSteps = (): void => { if (!document.getElementById('jellyfin-enhanced-panel')) leaveSteps(); };
const JE = panelHost();
skipSteps();
JE.core.lifecycle?.register('settings-step').addListener(window, 'popstate', skipSteps, true);

installUiEntryPoints(JE);
