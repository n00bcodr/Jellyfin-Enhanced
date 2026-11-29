// /js/jellyseerr/recommendations/recommendations-entry.js
// Recommendations Page — what stands in for the page while it is delivered standalone
// (its sidebar link; no Home tab, not Plugin Pages). The page's own modules, and the
// Seerr group they need, then load when it is opened (js/plugin.js, isEntryDelivered).
// As it loads, where the page's start-up used to run at boot, this module adds the
// same sidebar link; using it loads the page and shows it. The page's own addresses
// (its page, a category over Home) load it through the loader's rules, as for a Home tab.
// This module also resolves, as it loads, the drawer and the Plugin Pages link that
// the page's modules read (recommendations-data.js did so when it always loaded at boot).
// It loads with the page in every delivery, and does nothing once the page has run.
(function () {
  "use strict";

  const JE = window.JellyfinEnhanced;
  JE.internals = JE.internals || {};
  const P = (JE.internals.recommendationsPage = JE.internals.recommendationsPage || {});

  /** The page's component group (js/component-groups.json). */
  const GROUP = "recommendations";

  // Resolved once at load, exactly as the pre-split module did: the sidebar
  // node and whether the Plugin Pages link for this page already exists.
  const sidebar = document.querySelector('.mainDrawer-scrollContainer');
  const pluginPagesExists = !!sidebar?.querySelector(
    'a[is="emby-linkbutton"][data-itemid="Jellyfin.Plugin.JellyfinEnhanced.RecommendationsPage"]'
  );
  P.sidebar = sidebar;
  P.pluginPagesExists = pluginPagesExists;

  const logPrefix = '🪼 Jellyfin Enhanced: Recommendations:';

  /**
   * The page's own show function, once its modules have run.
   * @returns {Function|null}
   */
  function pageShow() {
    const page = JE.recommendationsPage;
    return page && typeof page.showPage === "function" ? page.showPage : null;
  }

  /**
   * Whether the page's own modules have run, or have been asked for: its own
   * start-up then adds the link.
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
   * Whether an address is the page's own: `#/recommendations`, with or without
   * a query (the same test as recommendations-page.js).
   * @param {string} hash
   * @returns {boolean}
   */
  function isPageHash(hash) {
    return /^#\/recommendations(?:\?[^#]*)?(?:#.*)?$/.test(String(hash || ''));
  }

  /**
   * Injects the sidebar link: the markup and place of recommendations-init.js's
   * own link, opening the page through the loader.
   */
  function injectNavigation() {
    const config = JE.pluginConfig || {};
    if (!config.RecommendationsPageEnabled) return;
    if (pluginPagesExists && config.RecommendationsUsePluginPages) return;
    if (config.RecommendationsUseCustomTabs) return;
    if (config.RecommendationsUseNativeTab) return;

    // Hide plugin page link if it exists
    const pluginPageItem = sidebar?.querySelector(
      'a[is="emby-linkbutton"][data-itemid="Jellyfin.Plugin.JellyfinEnhanced.RecommendationsPage"]'
    );
    if (pluginPageItem) {
      pluginPageItem.style.setProperty('display', 'none', 'important');
    }

    if (document.querySelector(".je-nav-recommendations-item")) return;

    const jellyfinEnhancedSection = document.querySelector('.jellyfinEnhancedSection');
    if (!jellyfinEnhancedSection) {
      console.log(`${logPrefix} jellyfinEnhancedSection not found, will wait for it`);
      return;
    }

    const navItem = document.createElement("a");
    navItem.setAttribute('is', 'emby-linkbutton');
    navItem.className = "navMenuOption lnkMediaFolder emby-button je-nav-recommendations-item";
    navItem.href = "#";
    navItem.innerHTML = `
      <span class="navMenuOptionIcon material-icons">auto_awesome</span>
      <span class="sectionName navMenuOptionText">${JE.t("recommendations_title")}</span>
    `;
    navItem.addEventListener("click", (e) => {
      e.preventDefault();
      openPage();
    });
    navItem.addEventListener("pointerenter", prefetchPage);
    navItem.addEventListener("focus", prefetchPage);

    jellyfinEnhancedSection.appendChild(navItem);
    console.log(`${logPrefix} Navigation item injected`);
  }

  /**
   * Puts the link back when Jellyfin rebuilds the sidebar (the same watcher id
   * as the page, whose own registration replaces this one when it loads).
   */
  function setupNavigationWatcher() {
    const config = JE.pluginConfig || {};
    if (!config.RecommendationsPageEnabled) return;
    if (pluginPagesExists && config.RecommendationsUsePluginPages) return;
    if (config.RecommendationsUseCustomTabs) return;
    if (config.RecommendationsUseNativeTab) return;

    JE.helpers.onSidebarRebuilt('recommendations', '.je-nav-recommendations-item', () => {
      const currentConfig = JE.pluginConfig || {};
      if (pluginPagesExists && currentConfig.RecommendationsUsePluginPages) return;
      if (currentConfig.RecommendationsUseCustomTabs) return;
      if (currentConfig.RecommendationsUseNativeTab) return;
      console.log(`${logPrefix} Sidebar rebuilt, re-injecting navigation`);
      injectNavigation();
    });
  }

  /**
   * As the page's start-up did when it loaded at boot: when the page has not
   * loaded, adds its sidebar link, and opens it when the address is its own.
   */
  function init() {
    if (pageLoaded()) return;
    const config = JE.pluginConfig || {};
    if (!config.RecommendationsPageEnabled) return;

    injectNavigation();
    setupNavigationWatcher();

    if (isPageHash(window.location.hash)) openPage();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
