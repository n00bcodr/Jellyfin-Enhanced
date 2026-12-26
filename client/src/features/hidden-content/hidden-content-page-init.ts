import { installOnce, lease } from './host';
import { isNamedByGuard } from './model';
import { host, registry } from './host';
import type { PageState } from './page-model';
import { liveFeature } from '../shared/live-feature';
/**
 * @file Hidden Content Page — initialization and the frozen public surface
 * (JE.hiddenContentPage / JE.initializeHiddenContentPage).
 * Split from hidden-content-page.js (code motion; bodies verbatim). Loads
 * last among the hidden-content-page-* modules.
 */
(function () {
    if(!installOnce(host.JellyfinEnhanced,'hidden-content-page-init'))return;
  "use strict";

  const JE = host.JellyfinEnhanced;
  const internal = registry(JE, 'hiddenContentPage');

  const {
    state,
    injectStyles,
    renderPage,
    showPage,
    hidePage,
    handleNavigation,
    handleViewShow,
    handleNavClick,
    renderForCustomTab,
  } = internal;

  const logPrefix = '🪼 Jellyfin Enhanced: Hidden Content Page:';

  // ============================================================
  // Initialization & Setup
  // ============================================================

  const NOT_SEEN = '.hide, .tabContent:not(.is-active)';
  /** The window for adding titles to another user's list, which lies over the page. */
  const closeOverList = () => { document.querySelector<HTMLElement>('.je-hidden-admin-add-overlay .je-hidden-management-close')?.click(); };
  const shownContainer = () => state._customTabContainer || document.getElementById('je-hidden-content-container');

  /**
   * The page's modules, for as long as Hidden Content is on (hidden-content-page-entry.ts has the link and the address).
   * Switched off, the page is left and holds nothing any more, before anything else on the page is drawn without it.
   */
  const initialize = liveFeature(JE, {
    name: 'hidden-content-page', config: ['HiddenContentEnabled'], first: true,
    enabled: () => !!JE.pluginConfig?.HiddenContentEnabled && !!JE.hiddenContent,
    start(undo) {
      const listen = (target: EventTarget, type: string, callback: (event: never) => void) => {
        target.addEventListener(type, callback as EventListener);
        undo(() => { target.removeEventListener(type, callback as EventListener); });
      };
      undo(() => {
        closeOverList();
        // What is on its way for the page (a press, an answer) counts no more.
        state.adminLoadToken++;
        shownContainer()?.replaceChildren();
        if (!state.pageVisible) return;
        hidePage();
        window.location.hash = '#/home';
      });
      injectStyles();
      listen(window, 'je-hidden-content-changed', onOwnListChanged);
      listen(window, 'je:spoiler-state-changed', () => { state.guardChangedAt = Date.now(); void readOtherListAgain(); });
      listen(document, 'viewshow', handleViewShow);
      listen(document, 'click', handleNavClick);
      listen(window, 'hashchange', handleNavigation);
      listen(window, 'popstate', handleNavigation);
      handleNavigation();
      // Switched on again with its tab or its Plugin Pages view on screen.
      const container = shownContainer();
      if (container?.isConnected && !state.pageVisible && !container.closest(NOT_SEEN)) renderPage(container);
      console.log(`${logPrefix} Hidden content page module initialized`);
      return () => undefined;
    }
  });

  // On its own: the page is told of privacy first, and of words only when they have been read.
  JE.live?.feature({ name: 'hidden-content-page-words', words: true, apply() { internal.sayAgain(shownContainer()); } });

  /** This event is only for the user's own hidden content. */
  function onOwnListChanged() {
    // The kept list of users is dropped so the administrator's dropdown picks up new and emptied users on the next render.
    // Only when on the admin's own view: while viewing another user, nulling the cache would strip
    // the dropdown on the next admin-edit render until it re-fetches (a visible flicker).
    if (state.adminIsAdmin === true && !state.selectedAdminUserId) {
      state.adminUsers = null;
    }
    const container = shownContainer();
    // Nobody sees it (something is hidden from a row of Home, with the page's tab kept): it is drawn when it is shown.
    if (container?.closest(NOT_SEEN)) return;
    // Don't repaint while viewing another user — the admin's own change must not clobber that
    // read-only view with own-list data under the wrong badge.
    if (container && document.contains(container) && !state.selectedAdminUserId) {
      renderPage(container);
    }
  }

  let rereads = 0;
  /**
   * The administrator's Spoiler Guard changed: the server names the episodes in another user's list by it. Until they are
   * read again the page waits, on screen or not. A window for adding titles stays as it is, and works.
   */
  async function readOtherListAgain() {
    const userId = state.selectedAdminUserId;
    if (!userId || state.adminItems && !state.adminItems.some(isNamedByGuard)) return;
    // The list has not come yet: this reading takes the place of the one under way.
    if (!state.adminItems) { closeOverList(); state.adminLoadToken++; }
    const user = lease(JE), token = state.adminLoadToken, reread = ++rereads;
    const draw = () => { const container = shownContainer(); if (container?.isConnected && !container.closest(NOT_SEEN)) renderPage(container); };
    // (Whose items they are is what lets the page draw them.)
    Object.assign(state, { adminItemsUserId: null, adminLoadError: false });
    draw();
    let known: PageState['adminItems'], items: PageState['adminItems'];
    do {
      known = state.adminItems;
      items = await JE.hiddenContent.fetchUserHiddenItemsForAdmin(userId);
      if (!user.current() || token !== state.adminLoadToken || reread !== rereads) return;
      // Something was hidden or unhidden for the user meanwhile: the answer may be from before it.
    } while (items && known !== state.adminItems);
    Object.assign(state, items ? { adminItems: items, adminItemsUserId: userId } : { adminItems: null, adminLoadError: true });
    draw();
  }

  // ============================================================
  // Public API
  // ============================================================

  JE.hiddenContentPage = {
    initialize,
    showPage,
    hidePage,
    renderPage,
    renderForCustomTab,
    injectStyles,
  };

  JE.initializeHiddenContentPage = initialize;

})();
