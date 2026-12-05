/**
 * Recommendations Custom Tab
 * Creates <div class="jellyfinenhanced recommendations"></div>, either inside a tab
 * panel managed by the external Custom Tabs plugin (RecommendationsUseCustomTabs),
 * or inside a panel JE creates itself via the shared native-tabs registry
 * (RecommendationsUseNativeTab, see enhanced/native-tabs.js) -- no external plugin
 * needed for the latter. The rest of this file doesn't care which one
 * created the wrapping panel.
 *
 * Uses a persistent observer to remount whenever the home page DOM is rebuilt
 * (e.g. after SPA navigation). Only runs when on the home page; suspends
 * when navigated away.
 */

(function () {
  'use strict';

  if (!window.JellyfinEnhanced?.pluginConfig?.RecommendationsPageEnabled) {
    return;
  }

  var useCustomTabs = !!window.JellyfinEnhanced?.pluginConfig?.RecommendationsUseCustomTabs;
  var useNativeTab = !!window.JellyfinEnhanced?.pluginConfig?.RecommendationsUseNativeTab;

  if (!useCustomTabs && !useNativeTab) {
    return;
  }

  if (useNativeTab) {
    window.JellyfinEnhanced.nativeTabs.register('recommendations', window.JellyfinEnhanced.t('recommendations_title'), function (panel) {
      var marker = document.createElement('div');
      marker.className = 'jellyfinenhanced recommendations';
      panel.appendChild(marker);
    }, 'auto_awesome');
  }

  var style = document.createElement('style');
  style.textContent = [
    '.backgroundContainer.withBackdrop:has(~ * #indexPage .tabContent.is-active .jellyfinenhanced.recommendations) {',
    '  background: rgba(0, 0, 0, 0.7) !important;',
    '  opacity: 1 !important;',
    '}'
  ].join('\n');
  document.head.appendChild(style);

  /** The last DOM node we mounted into. */
  var lastMountedContainer = null;

  /** @returns {boolean} Whether the current URL hash is the home page. */
  function isOnHomePage() {
    var hash = window.location.hash;
    return hash === '' || hash === '#/home' || hash === '#/home.html'
      || hash.indexOf('#/home?') !== -1 || hash.indexOf('#/home.html?') !== -1
      // (Or only the Recommendations filters' fragment after it: see discovery-address.js.)
      || hash.indexOf('#/home#') === 0 || hash.indexOf('#/home.html#') === 0;
  }

  /** Wait for JE.recommendationsPage to be ready before initializing (30s timeout). */
  function waitForRecommendations(callback) {
    var attempts = 0;
    var check = setInterval(function () {
      if (++attempts > 300) { clearInterval(check); return; }
      var JE = window.JE || window.JellyfinEnhanced;
      if (JE?.recommendationsPage) {
        clearInterval(check);
        callback(JE);
      }
    }, 100);
  }

  /**
   * Find the recommendations container inside the active (non-hidden) home page.
   * Returns null if no visible container exists -- never falls back to a
   * stale DOM-cached copy.
   *
   * Requires both the page and its enclosing tab to be active.
   *
   * @param {NodeList} [matches] - The tab watcher's own query of this
   *   selector, made just before; anything else queries the document.
   * @returns {HTMLElement|null}
   */
  function findActiveContainer(matches) {
    var all = matches instanceof NodeList ? matches : document.querySelectorAll('.jellyfinenhanced.recommendations');
    for (var i = all.length - 1; i >= 0; i--) {
      var el = all[i];
      if (window.JellyfinEnhanced.helpers.isActiveTabContainer(el)) return el;
    }
    return null;
  }

  /**
   * Render recommendations into the given container using a scoped child element.
   * @param {HTMLElement} container - The active .jellyfinenhanced.recommendations element.
   * @param {Object} JE - The JellyfinEnhanced global object.
   */
  function renderRecommendations(container, JE) {
    container.classList.remove('hide');
    container.style.display = '';

    var child = document.createElement('div');
    child.id = 'je-recommendations-container-tab';
    container.textContent = '';
    container.appendChild(child);

    JE.recommendationsPage.renderForCustomTab?.(child);

    lastMountedContainer = container;
  }

  /**
   * Persistent watcher -- observes document.body (via shared observer) for
   * DOM rebuilds and remounts recommendations when a new active container
   * appears. Suspends checks when not on the home page.
   * @param {Object} JE - The JellyfinEnhanced global object.
   */
  function watchForContainer(JE) {
    /**
     * @param {NodeList} [matches] - The tab watcher's query of the
     *   placeholders, when it is the caller.
     */
    function tryMount(matches) {
      if (!isOnHomePage()) return;

      // A rendered container that is only hidden (another Home tab, or the category page over
      // #indexPage) keeps its content; remounting wiped it and reloaded every row on return.
      var container = findActiveContainer(matches);
      if (!container) return;

      var shouldMount = container !== lastMountedContainer
        || !container.hasChildNodes()
        || (lastMountedContainer && !document.contains(lastMountedContainer));

      if (shouldMount) {
        renderRecommendations(container, JE);
      }
    }

    tryMount();

    JE.helpers.observeTabContainers('recommendations-custom-tab', '.jellyfinenhanced.recommendations', tryMount, { passMatches: true });
  }

  waitForRecommendations(function (JE) {
    watchForContainer(JE);
  });

})();
