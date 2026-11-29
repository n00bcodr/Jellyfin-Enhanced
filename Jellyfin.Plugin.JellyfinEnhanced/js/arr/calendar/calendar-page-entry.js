// /js/arr/calendar/calendar-page-entry.js
// Calendar Page — what stands in for the page while it is delivered standalone (its
// sidebar link; no Home tab, not Plugin Pages). The page's own modules then load when
// it is opened (js/plugin.js, isEntryDelivered). At the moment the page's start-up
// used to run at boot (stage 6, before it in FEATURE_INITIALIZERS order: right after
// it), initializeEntry injects the page's CSS, the same sidebar link and the same
// interception of the page's address; using either loads the page and shows it.
// This module also resolves, as it loads, the drawer and the Plugin Pages link that
// calendar-page-init.js reads (it did so itself when it always loaded at boot).
// It loads with the page in every delivery, and does nothing once the page has run.
(function () {
  "use strict";

  const JE = window.JellyfinEnhanced;
  JE.internals = JE.internals || {};
  const P = (JE.internals.calendarPage = JE.internals.calendarPage || {});

  /** The page's component group (js/component-groups.json). */
  const GROUP = "calendar-page";

  // Resolved once at load, as calendar-page-init.js did when it loaded at boot.
  const sidebar = document.querySelector('.mainDrawer-scrollContainer');
  const pluginPagesExists = !!sidebar?.querySelector(
    'a[is="emby-linkbutton"][data-itemid="Jellyfin.Plugin.JellyfinEnhanced.CalendarPage"]'
  );
  P.sidebar = sidebar;
  P.pluginPagesExists = pluginPagesExists;

  const logPrefix = '🪼 Jellyfin Enhanced: Calendar Page:';

  /**
   * The page's own show function, once its modules have run.
   * @returns {Function|null}
   */
  function pageShow() {
    return JE.calendarPage && typeof JE.calendarPage.showPage === "function" ? JE.calendarPage.showPage : null;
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
   * router (the same test as calendar-page-init.js).
   * @param {HashChangeEvent|PopStateEvent} e
   */
  function interceptNavigation(e) {
    const url = e?.newURL ? new URL(e.newURL) : window.location;
    const hash = url.hash;
    const path = url.pathname;
    const matches = hash.startsWith("#/calendar") || path === "/calendar";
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
    if (hash === "#/calendar" || path === "/calendar") {
      openPage();
    }
  }

  /**
   * Injects the sidebar link: the markup and place of calendar-page-init.js's
   * own link, opening the page through the loader.
   */
  function injectNavigation() {
    const config = JE.pluginConfig || {};
    if (!config.CalendarPageEnabled) return;
    if (pluginPagesExists && config.CalendarUsePluginPages) return;
    if (config.CalendarUseCustomTabs) return; // Skip if using custom tabs
    if (config.CalendarUseNativeTab) return; // Skip if using the native tab

    // Hide plugin page link if it exists
    const pluginPageItem = sidebar?.querySelector(
      'a[is="emby-linkbutton"][data-itemid="Jellyfin.Plugin.JellyfinEnhanced.CalendarPage"]'
    );

    if (pluginPageItem) {
      pluginPageItem.style.setProperty('display', 'none', 'important');
    }

    // Check if already exists
    if (document.querySelector(".je-nav-calendar-item")) {
      return;
    }

    const jellyfinEnhancedSection = document.querySelector('.jellyfinEnhancedSection');

    if (jellyfinEnhancedSection) {
      const navItem = document.createElement("a");
      navItem.setAttribute('is', 'emby-linkbutton');
      navItem.className =
        "navMenuOption lnkMediaFolder emby-button je-nav-calendar-item";
      navItem.href = "#";
      navItem.innerHTML = `
        <span class="navMenuOptionIcon material-icons">calendar_today</span>
        <span class="sectionName navMenuOptionText">${window.JellyfinEnhanced.t("calendar_title")}</span>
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
    if (!config.CalendarPageEnabled) return;
    if (pluginPagesExists && config.CalendarUsePluginPages) return;
    if (config.CalendarUseCustomTabs) return; // Don't watch if using custom tabs
    if (config.CalendarUseNativeTab) return; // Don't watch if using the native tab

    JE.helpers.onSidebarRebuilt('calendar', '.je-nav-calendar-item', () => {
      // Re-check config each time to avoid injecting when settings change
      const currentConfig = JE.pluginConfig || {};
      if (currentConfig.CalendarUseCustomTabs) return;
      if (currentConfig.CalendarUseNativeTab) return;
      if (pluginPagesExists && currentConfig.CalendarUsePluginPages) return;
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
    if (!config.CalendarPageEnabled) return;

    P.injectStyles();

    if (pluginPagesExists && config.CalendarUsePluginPages) return;

    injectNavigation();
    setupNavigationWatcher();

    window.addEventListener("hashchange", interceptNavigation, true);
    window.addEventListener("popstate", interceptNavigation, true);

    handleNavigation();
  }

  P.initializeEntry = initializeEntry;
})();
