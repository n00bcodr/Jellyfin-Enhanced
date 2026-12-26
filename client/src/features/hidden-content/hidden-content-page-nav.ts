import { installOnce } from './host';
import type { PageSurface } from './page-model';
import { host, registry } from './host';
import { opensAtAddress, restoreView, shownView, viewBehind } from '../shared/standalone-page';
import { hiddenContentStandalone } from './standalone';
/**
 * @file Hidden Content Page — standalone page container, show/hide,
 * and custom-tab rendering (hidden-content-page-entry.ts has the sidebar link and the address).
 * Split from hidden-content-page.js (code motion; bodies verbatim).
 */
(function () {
    if(!installOnce(host.JellyfinEnhanced,'hidden-content-page-nav'))return;
  "use strict";

  const JE = host.JellyfinEnhanced;
  const internal = registry(JE, 'hiddenContentPage');

  const { state, injectStyles } = internal;
  const page = hiddenContentStandalone(JE);
  const renderPage = (...args: Parameters<PageSurface["renderPage"]>) => internal.renderPage(...args);

  /** Polling interval for detecting pushState navigations. */
  const LOCATION_WATCH_INTERVAL_MS = 150;

  // ============================================================
  // Navigation & Page Management
  // ============================================================

  /**
   * Starts polling for pushState-based navigation changes.
   * Jellyfin's router uses pushState which doesn't fire popstate/hashchange.
   */
  function startLocationWatcher() {
    if (state.locationTimer) return;
    state.locationSignature = `${window.location.pathname}${window.location.hash}`;
    state.locationTimer = setInterval(() => {
      const signature = `${window.location.pathname}${window.location.hash}`;
      if (signature !== state.locationSignature) {
        state.locationSignature = signature;
        handleNavigation();
      }
    }, LOCATION_WATCH_INTERVAL_MS);
  }

  /**
   * Stops the location polling interval.
   */
  function stopLocationWatcher() {
    if (state.locationTimer) {
      clearInterval(state.locationTimer);
      state.locationTimer = null;
    }
  }

  /**
   * Creates or retrieves the hidden-content page container element.
   * Inserts it into Jellyfin's animated-pages container on first call.
   * @returns {HTMLElement} The page container element.
   */
  function createPageContainer() {
    let page = document.getElementById("je-hidden-content-page");
    if (!page) {
      page = document.createElement("div");
      page.id = "je-hidden-content-page";
      page.className = "page type-interior mainAnimatedPage hide";
      page.setAttribute("data-title", JE.t("hidden_content_manage_title"));
      page.setAttribute("data-backbutton", "true");
      page.setAttribute("data-url", "#/hidden-content");
      page.setAttribute("data-type", "custom");

      const contentWrapper = document.createElement("div");
      contentWrapper.setAttribute("data-role", "content");

      const contentPrimary = document.createElement("div");
      contentPrimary.className = "content-primary je-hidden-content-page";

      const container = document.createElement("div");
      container.id = "je-hidden-content-container";
      container.style.cssText = "padding-top: 5em; padding-left: 0.5em; padding-right: 0.5em;";

      contentPrimary.appendChild(container);
      contentWrapper.appendChild(contentPrimary);
      page.appendChild(contentWrapper);

      const mainContent = document.querySelector(".mainAnimatedPages");
      if (mainContent) {
        mainContent.appendChild(page);
      } else {
        document.body.appendChild(page);
      }
    }

    return page;
  }

  // ============================================================
  // Page Show/Hide
  // ============================================================

  /**
   * Shows the hidden content page, hiding the currently active Jellyfin page.
   * @returns Whether the page is showing: false when it is placed as a Plugin Page, a Custom Tabs tab or a native Home
   *   tab, where it never opens over the current view.
   */
  function showPage(): boolean {
    if (state.pageVisible) return true;
    if (!opensAtAddress(page)) return false;

    state.pageVisible = true;

    startLocationWatcher();
    injectStyles();
    const view = createPageContainer();

    const expectedHash = '#/hidden-content';
    if (window.location.hash !== expectedHash) {
      history.pushState({ page: "hidden-content" }, "Hidden Content", expectedHash);
    }

    const activePage = shownView("je-hidden-content-page");
    if (activePage) {
      state.previousPage = viewBehind(view, activePage);
      activePage.classList.add("hide");
      activePage.dispatchEvent(
        new CustomEvent("viewhide", {
          bubbles: true,
          detail: { type: "interior" },
        }),
      );
    }

    view.classList.remove("hide");

    view.dispatchEvent(
      new CustomEvent("viewshow", {
        bubbles: true,
        detail: {
          type: "custom",
          isRestored: false,
          options: {},
        },
      }),
    );

    view.dispatchEvent(
      new CustomEvent("pageshow", {
        bubbles: true,
        detail: {},
      }),
    );

    renderPage();
    return true;
  }

  /**
   * Hides the hidden content page and restores the previous Jellyfin page.
   */
  function hidePage() {
    if (!state.pageVisible) return;

    const page = document.getElementById("je-hidden-content-page");
    if (page) {
      page.classList.add("hide");
      page.dispatchEvent(
        new CustomEvent("viewhide", {
          bubbles: true,
          detail: { type: "custom" },
        }),
      );
    }

    if (state.previousPage && !shownView("je-hidden-content-page")) {
      restoreView(state.previousPage, page);
    }

    state.pageVisible = false;
    state.previousPage = null;
    state.searchQuery = '';
    // Reset admin cross-user view so re-opening the page starts on the admin's own
    // list rather than a stale "Viewing: <user>" snapshot, and the dropdown re-initialises fresh.
    // Bumping adminLoadToken invalidates any in-flight cross-user fetch so a late completion can't
    // repopulate adminItems after the page has been left.
    state.adminLoadToken++;
    state.selectedAdminUserId = null;
    state.adminEditMode = false;
    state.adminItems = null;
    state.adminItemsUserId = null;
    state.adminLoadError = false;
    state.adminUserName = '';
    state.scopedOnly = false;
    state.groupsOpen = false;
    state.openGroups.clear();
    state.adminUsers = null;
    // Clear the loading flag too: an in-flight user-list fetch now discards its result via the token
    // check, so re-opening the page must be free to start a fresh fetch.
    state.adminUsersLoading = null;
    stopLocationWatcher();
  }

  // ============================================================
  // Event Handlers
  // ============================================================

  /**
   * Handles navigation events — shows or hides the page based on the URL.
   */
  function handleNavigation() {
    const hash = window.location.hash;
    const path = window.location.pathname;
    if (hash.startsWith("#/hidden-content") || path === "/hidden-content") {
      showPage();
    } else if (state.pageVisible) {
      hidePage();
    }
  }

  /**
   * Handles viewshow events from Jellyfin's page system.
   * Hides our page when Jellyfin shows a different page.
   * @param {CustomEvent} e The viewshow event.
   */
  function handleViewShow(e: Event) {
    const targetPage = e.target;
    if (!(targetPage instanceof Element) || targetPage.id === "je-hidden-content-page") return;
    if (state.pageVisible) hidePage();
    // Jellyfin's router answers an in-app visit to our route with "Page not found"; once that has shown, show ours over it as a full load does.
    queueMicrotask(handleNavigation);
  }

  /**
   * Handles clicks on Jellyfin navigation elements.
   * Hides our page when the user clicks a nav button that isn't ours.
   * @param {MouseEvent} e The click event.
   */
  function handleNavClick(e: MouseEvent) {
    if (!state.pageVisible) return;

    if (!(e.target instanceof Element)) return;
    const btn = e.target.closest(".headerTabs button, .navMenuOption, .headerButton");
    if (btn && !btn.classList.contains("je-nav-hidden-content-item")) {
      hidePage();
    }
  }

  /**
   * Render content for custom tabs (without page state management).
   * @param {HTMLElement} [targetContainer] - Optional container element to
   *   render into, avoiding global getElementById lookups.
   */
  function renderForCustomTab(targetContainer?: HTMLElement) {
    injectStyles();
    if (targetContainer && internal.showsNow(targetContainer)) {
      void internal.maybeInitAdminFilter(); // Asks once more for a choice of users that did not come before.
      return;
    }
    renderPage(targetContainer);
  }

  Object.assign(internal, {
    createPageContainer,
    showPage,
    hidePage,
    handleNavigation,
    handleViewShow,
    handleNavClick,
    renderForCustomTab,
  });

})();
