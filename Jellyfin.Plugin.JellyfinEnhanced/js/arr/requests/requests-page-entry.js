// /js/arr/requests/requests-page-entry.js
// Requests Page — what stands in for the page while it is delivered standalone (its
// sidebar link; no Home tab, not Plugin Pages). The page's own modules then load when
// it is opened (js/plugin.js, isEntryDelivered). At the moment the page's start-up
// used to run at boot (stage 6, right after it in FEATURE_INITIALIZERS order),
// initializeEntry injects the page's CSS, the same sidebar link and the same
// interception of the page's address; using either loads the page and shows it.
// The page's hidden container is made when the page loads, not at boot.
// This module also resolves, as it loads, the drawer and the Plugin Pages link that
// requests-page-init.js reads (it did so itself when it always loaded at boot).
// It loads with the page in every delivery, and does nothing once the page has run.
(function () {
  "use strict";

  const JE = window.JellyfinEnhanced;
  JE.internals = JE.internals || {};
  const P = (JE.internals.requestsPage = JE.internals.requestsPage || {});

  /** The page's component group (js/component-groups.json). */
  const GROUP = "requests-page";

  // Resolved once at load, as requests-page-init.js did when it loaded at boot.
  const sidebar = document.querySelector('.mainDrawer-scrollContainer');
  const pluginPagesExists = !!sidebar?.querySelector(
    'a[is="emby-linkbutton"][data-itemid="Jellyfin.Plugin.JellyfinEnhanced.DownloadsPage"]',
  );
  P.sidebar = sidebar;
  P.pluginPagesExists = pluginPagesExists;

  const logPrefix = '🪼 Jellyfin Enhanced: Requests Page:';

  /**
   * The page's own show function, once its modules have run.
   * @returns {Function|null}
   */
  function pageShow() {
    return JE.downloadsPage && typeof JE.downloadsPage.showPage === "function" ? JE.downloadsPage.showPage : null;
  }

  /**
   * Whether the page's own modules have run, or have been asked for: its own
   * start-up then adds the link and the interception.
   * @returns {boolean}
   */
  function pageLoaded() {
    return !!pageShow() || !!(JE.loader && JE.loader.state()[GROUP]);
  }

  /** Shows the page, loading it first if it has not loaded. */
  function openPage() {
    if (JE.loader) JE.loader.openPage(GROUP, pageShow);
  }

  /** Starts loading the page when the pointer or focus reaches its link. */
  function prefetchPage() {
    if (JE.loader && !pageLoaded()) JE.loader.prefetch(GROUP);
  }

  /**
   * Intercepts hash/popstate changes to the page's address before Jellyfin's
   * router (the same test as requests-page-init.js).
   * @param {HashChangeEvent|PopStateEvent} e
   */
  function interceptNavigation(e) {
    const url = e?.newURL ? new URL(e.newURL) : window.location;
    const hash = url.hash;
    const path = url.pathname;
    const matches = hash === "#/downloads" || path === "/downloads";
    if (matches) {
      if (e?.stopImmediatePropagation) e.stopImmediatePropagation();
      if (e?.preventDefault) e.preventDefault();
      openPage();
    }
  }

  /** Opens the page when the address is already its own (as its start-up did). */
  function handleNavigation() {
    const hash = window.location.hash;
    const path = window.location.pathname;
    if (hash === "#/downloads" || path === "/downloads") {
      openPage();
    }
  }

  /**
   * Injects the sidebar link: the markup and place of requests-page-init.js's
   * own link, opening the page through the loader.
   */
  function injectNavigation() {
    const config = JE.pluginConfig || {};
    if (!config.DownloadsPageEnabled) return;
    if (pluginPagesExists && config.DownloadsUsePluginPages) return;
    if (config.DownloadsUseCustomTabs) return; // Skip sidebar injection if using custom tabs
    if (config.DownloadsUseNativeTab) return; // Skip sidebar injection if using the native tab

    // Hide plugin page link if it exists
    const pluginPageItem = sidebar?.querySelector(
      'a[is="emby-linkbutton"][data-itemid="Jellyfin.Plugin.JellyfinEnhanced.DownloadsPage"]'
    );

    if (pluginPageItem) {
      pluginPageItem.style.setProperty('display', 'none', 'important');
    }

    // Check if already exists
    if (document.querySelector(".je-nav-downloads-item")) {
      return;
    }

    const jellyfinEnhancedSection = document.querySelector('.jellyfinEnhancedSection');

    if (jellyfinEnhancedSection) {
      const navItem = document.createElement("a");
      navItem.setAttribute('is', 'emby-linkbutton');
      navItem.className =
        "navMenuOption lnkMediaFolder emby-button je-nav-downloads-item";
      navItem.href = "#";
      const labelRequests = (JE.t && JE.t('requests_requests')) || 'Requests';
      navItem.innerHTML = `
        <span class="navMenuOptionIcon material-icons">download</span>
        <span class="sectionName navMenuOptionText">${labelRequests}</span>
      `;
      navItem.addEventListener("click", (e) => {
        e.preventDefault();
        openPage();
      });
      navItem.addEventListener("pointerenter", prefetchPage);
      navItem.addEventListener("focus", prefetchPage);

      jellyfinEnhancedSection.appendChild(navItem);
      console.log(`${logPrefix} Navigation item injected`);
    } else {
      console.log(`${logPrefix} jellyfinEnhancedSection not found, will wait for it`);
    }
  }

  /**
   * Puts the link back when Jellyfin rebuilds the sidebar (the same watcher id
   * as the page, whose own registration replaces this one when it loads).
   */
  function setupNavigationWatcher() {
    const config = JE.pluginConfig || {};
    if (!config.DownloadsPageEnabled) return;
    if (pluginPagesExists && config.DownloadsUsePluginPages) return;
    if (config.DownloadsUseCustomTabs) return; // Don't watch if using custom tabs
    if (config.DownloadsUseNativeTab) return; // Don't watch if using the native tab

    JE.helpers.onSidebarRebuilt('downloads', '.je-nav-downloads-item', () => {
      // Re-check config each time to avoid injecting when settings change
      const currentConfig = JE.pluginConfig || {};
      if (currentConfig.DownloadsUseCustomTabs) return;
      if (currentConfig.DownloadsUseNativeTab) return;
      if (pluginPagesExists && currentConfig.DownloadsUsePluginPages) return;
      console.log(`${logPrefix} Sidebar rebuilt, re-injecting navigation`);
      injectNavigation();
    });
  }

  /**
   * Stage 6, right after the page's own initializer: when the page has not
   * loaded, does what its start-up did at boot until the page is opened (the
   * page CSS, the sidebar link, the address interception).
   */
  function initializeEntry() {
    if (pageLoaded()) return;
    const config = JE.pluginConfig || {};
    if (!config.DownloadsPageEnabled) return;

    P.injectStyles();

    if (pluginPagesExists && config.DownloadsUsePluginPages) return;

    injectNavigation();
    setupNavigationWatcher();

    window.addEventListener("hashchange", interceptNavigation, true);
    window.addEventListener("popstate", interceptNavigation, true);

    handleNavigation();
  }

  P.initializeEntry = initializeEntry;
})();
