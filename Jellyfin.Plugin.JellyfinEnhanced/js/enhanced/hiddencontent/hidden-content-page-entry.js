/**
 * @file Hidden Content Page — what stands in for the page while it is delivered
 * standalone (its sidebar link; no Home tab, not Plugin Pages). The page's own
 * modules then load when it is opened (js/plugin.js, isEntryDelivered). At the
 * moment the page's start-up used to run at boot (stage 6, right after it in
 * FEATURE_INITIALIZERS order), initializeEntry injects the page's CSS, the same
 * sidebar link and the same interception of the page's address; using either
 * loads the page and shows it.
 * This module also resolves, as it loads, the drawer and the Plugin Pages link
 * that the later hidden-content-page-* modules read (hidden-content-page-state.js
 * did so when it always loaded at boot). It loads with the page in every
 * delivery, and does nothing once the page has run.
 */
(function () {
  "use strict";

  const JE = window.JellyfinEnhanced;
  JE.internals = JE.internals || {};
  const internal = JE.internals.hiddenContentPage = JE.internals.hiddenContentPage || {};

  /** The page's component group (js/component-groups.json). */
  const GROUP = "hidden-content-page";

  // Resolved once at load, as hidden-content-page-state.js did when it loaded at boot.
  const sidebar = document.querySelector('.mainDrawer-scrollContainer');
  const pluginPagesExists = !!sidebar?.querySelector(
    'a[is="emby-linkbutton"][data-itemid="Jellyfin.Plugin.JellyfinEnhanced.HiddenContentPage"]'
  );
  internal.sidebar = sidebar;
  internal.pluginPagesExists = pluginPagesExists;

  const logPrefix = '🪼 Jellyfin Enhanced: Hidden Content Page:';

  /**
   * The page's own show function, once its modules have run.
   * @returns {Function|null}
   */
  function pageShow() {
    return JE.hiddenContentPage && typeof JE.hiddenContentPage.showPage === "function" ? JE.hiddenContentPage.showPage : null;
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
   * router (the same test as hidden-content-page-nav.js).
   * @param {HashChangeEvent|PopStateEvent} e The navigation event.
   */
  function interceptNavigation(e) {
    const url = e?.newURL ? new URL(e.newURL) : window.location;
    const hash = url.hash;
    const path = url.pathname;
    const matches = hash.startsWith("#/hidden-content") || path === "/hidden-content";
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
    if (hash.startsWith("#/hidden-content") || path === "/hidden-content") {
      openPage();
    }
  }

  /**
   * Injects the "Hidden Content" sidebar link: the markup and place of
   * hidden-content-page-nav.js's own link, opening the page through the loader.
   */
  function injectNavigation() {
    const config = JE.pluginConfig || {};
    if (!config.HiddenContentEnabled) return;
    if (pluginPagesExists && config.HiddenContentUsePluginPages) return;
    if (config.HiddenContentUseCustomTabs) return;
    if (config.HiddenContentUseNativeTab) return;

    const pluginPageItem = sidebar?.querySelector(
      'a[is="emby-linkbutton"][data-itemid="Jellyfin.Plugin.JellyfinEnhanced.HiddenContentPage"]'
    );

    if (pluginPageItem) {
      pluginPageItem.style.setProperty('display', 'none', 'important');
    }

    if (document.querySelector(".je-nav-hidden-content-item")) return;

    const jellyfinEnhancedSection = document.querySelector('.jellyfinEnhancedSection');

    if (jellyfinEnhancedSection) {
      const navItem = document.createElement("a");
      navItem.setAttribute('is', 'emby-linkbutton');
      navItem.className =
        "navMenuOption lnkMediaFolder emby-button je-nav-hidden-content-item";
      navItem.href = "#";

      const iconSpan = document.createElement("span");
      iconSpan.className = "navMenuOptionIcon material-icons";
      iconSpan.textContent = "visibility_off";
      navItem.appendChild(iconSpan);

      const textSpan = document.createElement("span");
      textSpan.className = "sectionName navMenuOptionText";
      textSpan.textContent = JE.t("hidden_content_manage_title");
      navItem.appendChild(textSpan);

      navItem.addEventListener("click", (e) => {
        e.preventDefault();
        openPage();
      });
      navItem.addEventListener("pointerenter", prefetchPage);
      navItem.addEventListener("focus", prefetchPage);

      const calendarNavItem = jellyfinEnhancedSection.querySelector('.je-nav-calendar-item');
      if (calendarNavItem && calendarNavItem.nextSibling) {
        jellyfinEnhancedSection.insertBefore(navItem, calendarNavItem.nextSibling);
      } else if (calendarNavItem) {
        jellyfinEnhancedSection.appendChild(navItem);
      } else {
        jellyfinEnhancedSection.appendChild(navItem);
      }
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
    if (!config.HiddenContentEnabled) return;
    if (pluginPagesExists && config.HiddenContentUsePluginPages) return;
    if (config.HiddenContentUseCustomTabs) return;
    if (config.HiddenContentUseNativeTab) return;

    JE.helpers.onSidebarRebuilt('hidden-content', '.je-nav-hidden-content-item', () => {
      const currentConfig = JE.pluginConfig || {};
      if (currentConfig.HiddenContentUseCustomTabs) return;
      if (currentConfig.HiddenContentUseNativeTab) return;
      if (pluginPagesExists && currentConfig.HiddenContentUsePluginPages) return;
      console.log(`${logPrefix} Sidebar rebuilt, re-injecting navigation`);
      injectNavigation();
    });
  }

  /**
   * Stage 6, right after the page's own initializer: when the page has not
   * loaded, does what its start-up did at boot until the page is opened (the
   * page CSS, the sidebar link, the address interception), under the same
   * conditions (Hidden Content on and started).
   */
  function initializeEntry() {
    if (pageLoaded()) return;
    const config = JE.pluginConfig || {};
    if (!config.HiddenContentEnabled) return;
    if (!JE.hiddenContent) return;

    internal.injectStyles();

    if (pluginPagesExists && config.HiddenContentUsePluginPages) return;

    injectNavigation();
    setupNavigationWatcher();

    window.addEventListener("hashchange", interceptNavigation, true);
    window.addEventListener("popstate", interceptNavigation, true);

    handleNavigation();
  }

  internal.initializeEntry = initializeEntry;

})();
