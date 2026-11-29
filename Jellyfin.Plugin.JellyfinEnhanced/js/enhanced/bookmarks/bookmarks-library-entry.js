/**
 * Bookmarks Library View — what stands in for the page while it is delivered
 * standalone (its sidebar link; no Home tab, not Plugin Pages). The library's own
 * modules then load when it is opened (js/plugin.js, isEntryDelivered); its styles
 * (bookmarks-library-styles.js) still load at boot, with this module. On the same
 * readiness timer the library's start-up used (bookmarks-library-init.js), or at once
 * where that keeps the links' order (see init), this adds the same sidebar link, in
 * the same place, and the same interception of the page's address; using either
 * loads the library and shows it. A Bookmarks placeholder in a tab (Custom Tabs made
 * by hand) loads the library through the loader's placeholder watcher.
 * It loads with the library in every delivery, and does nothing once the library has run.
 */
(function (JE) {
  'use strict';

  JE.internals = JE.internals || {};
  const internal = JE.internals.bookmarksLibrary = JE.internals.bookmarksLibrary || {};

  if (!JE?.pluginConfig?.BookmarksEnabled) return;

  /** The library's component group (js/component-groups.json). */
  const GROUP = 'bookmarks-library';

  const logPrefix = '🪼 Jellyfin Enhanced: Bookmarks Library:';

  /**
   * The library's own show function, once its modules have run.
   * @returns {Function|null}
   */
  function pageShow() {
    return typeof internal.showPage === 'function' ? internal.showPage : null;
  }

  /**
   * Whether the library's own modules have run, or have been asked for: its
   * own start-up then adds the link and the interception.
   * @returns {boolean}
   */
  function pageLoaded() {
    return !!pageShow() || !!(JE.loader && JE.loader.state()[GROUP]);
  }

  /** Shows the library, loading it first if it has not loaded. */
  function openPage() {
    if (JE.loader) JE.loader.openPage(GROUP, pageShow);
  }

  /** Starts loading the library when the pointer or focus reaches its link. */
  function prefetchPage() {
    if (JE.loader && !pageLoaded()) JE.loader.prefetch(GROUP);
  }

  /** Re-evaluated each call so it stays correct even when the sidebar renders late. */
  function isPluginPagesActive() {
    const config = JE?.pluginConfig || {};
    if (!config.BookmarksUsePluginPages) return false;
    const sb = document.querySelector('.mainDrawer-scrollContainer');
    return !!sb?.querySelector('a[is="emby-linkbutton"][data-itemid="Jellyfin.Plugin.JellyfinEnhanced.BookmarksPage"]');
  }

  /**
   * Intercepts hash/popstate changes to the page's address before Jellyfin's
   * router (the same test as bookmarks-library-page.js).
   * @param {HashChangeEvent|PopStateEvent} e The navigation event.
   */
  function interceptNavigation(e) {
    const url = e?.newURL ? new URL(e.newURL) : window.location;
    const hash = url.hash;
    const path = url.pathname;
    if (hash.startsWith('#/bookmarks') || path === '/bookmarks') {
      if (e?.stopImmediatePropagation) e.stopImmediatePropagation();
      if (e?.preventDefault) e.preventDefault();
      openPage();
    }
  }

  /** Opens the library when the address is already its own (as its start-up did). */
  function handleNavigation() {
    const hash = window.location.hash;
    const path = window.location.pathname;
    if (hash.startsWith('#/bookmarks') || path === '/bookmarks') {
      openPage();
    }
  }

  /**
   * Injects the Bookmarks sidebar link: the markup and place of
   * bookmarks-library-page.js's own link, opening the library through the loader.
   */
  function injectNavigation() {
    if (!JE?.pluginConfig?.BookmarksEnabled) return;
    if (isPluginPagesActive()) return;
    if (JE?.pluginConfig?.BookmarksUseCustomTabs) return;
    if (JE?.pluginConfig?.BookmarksUseNativeTab) return;

    // Hide plugin page link if it exists
    const sb = document.querySelector('.mainDrawer-scrollContainer');
    const pluginPageItem = sb?.querySelector(
      'a[is="emby-linkbutton"][data-itemid="Jellyfin.Plugin.JellyfinEnhanced.BookmarksPage"]'
    );
    if (pluginPageItem) {
      pluginPageItem.style.setProperty('display', 'none', 'important');
    }

    if (document.querySelector('.je-nav-bookmarks-item')) return;

    const jellyfinEnhancedSection = document.querySelector('.jellyfinEnhancedSection');
    if (jellyfinEnhancedSection) {
      const navItem = document.createElement('a');
      navItem.setAttribute('is', 'emby-linkbutton');
      navItem.className = 'navMenuOption lnkMediaFolder emby-button je-nav-bookmarks-item';
      navItem.href = '#';

      const iconSpan = document.createElement('span');
      iconSpan.className = 'navMenuOptionIcon material-icons';
      iconSpan.textContent = 'bookmarks';
      navItem.appendChild(iconSpan);

      const textSpan = document.createElement('span');
      textSpan.className = 'sectionName navMenuOptionText';
      textSpan.textContent = JE.t('bookmarks_library_title') !== 'bookmarks_library_title'
        ? JE.t('bookmarks_library_title') : 'Bookmarks';
      navItem.appendChild(textSpan);

      navItem.addEventListener('click', (e) => {
        e.preventDefault();
        openPage();
      });
      navItem.addEventListener('pointerenter', prefetchPage);
      navItem.addEventListener('focus', prefetchPage);

      // Insert after hidden-content, or after calendar, or at end
      const hiddenNav = jellyfinEnhancedSection.querySelector('.je-nav-hidden-content-item');
      const calendarNav = jellyfinEnhancedSection.querySelector('.je-nav-calendar-item');
      const insertAfter = hiddenNav || calendarNav;
      if (insertAfter && insertAfter.nextSibling) {
        jellyfinEnhancedSection.insertBefore(navItem, insertAfter.nextSibling);
      } else {
        jellyfinEnhancedSection.appendChild(navItem);
      }
      console.log(`${logPrefix} Navigation item injected`);
    }
  }

  /**
   * Puts the link back when Jellyfin rebuilds the sidebar (the same watcher id
   * as the library, whose own registration replaces this one when it loads).
   */
  function setupNavigationWatcher() {
    if (!JE?.pluginConfig?.BookmarksEnabled) return;
    if (isPluginPagesActive()) return;
    if (JE?.pluginConfig?.BookmarksUseCustomTabs) return;
    if (JE?.pluginConfig?.BookmarksUseNativeTab) return;

    JE.helpers.onSidebarRebuilt('bookmarks', '.je-nav-bookmarks-item', () => {
      if (isPluginPagesActive()) return;
      injectNavigation();
    });
  }

  /**
   * The library's readiness check: when the library has not loaded, adds its
   * sidebar link and the interception of its address, and opens it when the
   * address is its own.
   * @returns {boolean} Whether there is nothing left to wait for.
   */
  function checkReady() {
    if (pageLoaded()) return true;
    if (!JE.userConfig) return false;

    if (!isPluginPagesActive() && !JE.pluginConfig?.BookmarksUseCustomTabs && !JE.pluginConfig?.BookmarksUseNativeTab) {
      injectNavigation();
      setupNavigationWatcher();
      window.addEventListener('hashchange', interceptNavigation, true);
      window.addEventListener('popstate', interceptNavigation, true);
      handleNavigation();
    }
    return true;
  }

  /**
   * Whether the Recommendations page stands in from this same batch rather than
   * loading in it. When that page booted, the Seerr group ran after the library
   * in the boot batch and outlasted the first 100 ms check, so the Bookmarks link
   * went in ahead of Recommendations' link and the stage-6 pages' links (and its
   * sidebar watcher first). Without Seerr the batch ends well before that check.
   * @returns {boolean}
   */
  function recommendationsDeferred() {
    const state = JE.loader ? JE.loader.state() : {};
    return !!state['recommendations-entry'] && !state.recommendations;
  }

  /**
   * On the readiness timer of the library's start-up (first look 100 ms after
   * load), or at once when the Recommendations page no longer boots after the
   * library (see recommendationsDeferred), so the links keep their order.
   */
  function init() {
    if (recommendationsDeferred() && checkReady()) return;
    const timer = setInterval(() => {
      if (checkReady()) clearInterval(timer);
    }, 100);
  }

  if (pageLoaded()) return;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})(window.JellyfinEnhanced);
