import type { Dependencies } from "./types";

import type { LiveChange, Undo } from '../../core/live';
import { runtime } from './runtime';
import { activeContainer } from './active-container';
import { liveFeature } from '../shared/live-feature';
import { openItem } from '../shared/open-title';
import { opensAtAddress, restoreView, shownView, viewBehind } from '../shared/standalone-page';
import { downloadsStandalone } from './standalone';
export function install(deps: Dependencies) {
  const {JE, P, host, ctx} = deps;
  const life = runtime(deps);
  if(life.installed.has('init'))return;
  life.installed.add('init');

  



  const state = P.state;
  const injectStyles = P.injectStyles;
  const createPageContainer = P.createPageContainer;
  const renderPage = P.renderPage;
  const loadAllData = P.loadAllData;

  // Feature-scoped resource registry (poll interval, unsubscribe fns).
  const lifecycle = JE.core.lifecycle.register('arr-requests-page');

  const page = downloadsStandalone(JE);
  /** Other features' settings that change what the cards link to and whether there are requests at all. */
  const LINKS_AND_SEERR = ['ArrLinksEnabled', 'JellyseerrEnabled', 'JellyseerrShowDetailPageLink', 'JellyseerrBaseUrl', 'JellyseerrUrlMappings'];

  const logPrefix = '🪼 Jellyfin Enhanced: Requests Page:';

  /**
   * Show the downloads page with proper Jellyfin integration
   */
  function showPage() {
    if (state.pageVisible || !opensAtAddress(page)) return;

    state.pageVisible = true;

    startLocationWatcher();
    injectStyles();
    // Ensure page exists first
    const view = createPageContainer();
    if (!view) {
      console.error(`${logPrefix} Failed to create page container`);
      state.pageVisible = false;
      return;
    }

    if (window.location.hash !== "#/downloads") {
      history.pushState({ page: "downloads" }, "Requests", "#/downloads");
    }

    // Hide other Jellyfin pages - but track which one was active so we can restore it
    const activePage = shownView("je-downloads-page");
    if (activePage) {
      state.previousPage = viewBehind(view, activePage);
      activePage.classList.add("hide");
      // Dispatch viewhide for the page we're leaving
      activePage.dispatchEvent(
        new CustomEvent("viewhide", {
          bubbles: true,
          detail: { type: "interior" },
        }),
      );
    }

    // Show our page
    view.classList.remove("hide");

    // Dispatch viewshow event so Jellyfin's libraryMenu updates header/back button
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

    // Also dispatch pageshow for other integrations
    view.dispatchEvent(
      new CustomEvent("pageshow", {
        bubbles: true,
        detail: {
          type: "custom",
          isRestored: false,
        },
      }),
    );

    // Only load data once (guard against showPage retries)
    if (!state.isLoading) {
      P.beginVisit();
      loadAllData();
      startPolling();
    }
  }

  /**
   * Hide the downloads page and clean up header state
   */
  function hidePage() {
    if (!state.pageVisible) return;

    const page = document.getElementById("je-downloads-page");
    if (page) {
      page.classList.add("hide");

      // Dispatch viewhide event so Jellyfin knows we're leaving
      page.dispatchEvent(
        new CustomEvent("viewhide", {
          bubbles: true,
          detail: { type: "custom" },
        }),
      );
    }

    // Restore the previous page if Jellyfin's router hasn't already shown another page
    // This handles the case where user clicks browser back button
    // But NOT when clicking header tabs (Jellyfin handles those via viewshow events)
    if (state.previousPage && !shownView("je-downloads-page")) {
      restoreView(state.previousPage, page);
    }

    state.pageVisible = false;
    state.previousPage = null;
    stopPolling();
    // Keep route detection alive for returning through pushState.
  }

  /**
   * Start polling for updates
   */
  function viewIsVisible() {
    const container=activeContainer(state);
    if(!container?.isConnected || container.closest('.hide, [hidden]'))return false;
    const tab=container.closest('.tabContent');
    if(tab && !tab.classList.contains('is-active'))return false;
    return !!(state.pageVisible || state._pluginPageVisible || state._customTabMode);
  }

  function startPolling() {
    stopPolling(false);
    const config = JE.pluginConfig || {};

    // Check if polling is enabled
    if (!config.DownloadsPagePollingEnabled) {
      return;
    }

    // Held to 5..300 s, 30 for a missing or bad value (upstream 87c20b8c).
    const configured = config.DownloadsPollIntervalSeconds == null ? NaN : Number(config.DownloadsPollIntervalSeconds);
    const intervalSeconds = Number.isFinite(configured) ? Math.min(300, Math.max(5, configured)) : 30;


    // Check visibility across all view modes: normal page, plugin pages, or custom tabs
    const isVisible = viewIsVisible();
    if (!isVisible) {
      return;
    }

    const interval = (Number.isFinite(intervalSeconds) ? Math.max(1, intervalSeconds) : 30) * 1000;
    // Tracked with the feature lifecycle so teardownAll() can dispose it.
    state.pollTimer = lifecycle.track(setInterval(() => {
      // Stop the timer entirely if the page is no longer visible in any mode —
      // this catches navigation away via custom tabs / plugin pages where hidePage()
      // is never called and the timer would otherwise run indefinitely.
      const currentlyVisible = viewIsVisible();
      if (!currentlyVisible) {
        stopPolling();
        return;
      }
      // Also skip if the browser tab is hidden (user switched tabs / minimised)
      if (document.visibilityState === 'hidden') return;
      if (!state.isLoading) {
        loadAllData();
      }
    }, interval));

  }

  /**
   * Stop polling
   */
  function stopPolling(invalidate=true) {
    if(invalidate)life.invalidate();
    if (state.pollTimer) {
      lifecycle.untrack(state.pollTimer);
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  /**
   * Handle URL hash changes
   */
  function handleNavigation() {
    const hash = window.location.hash;
    const path = window.location.pathname;
    if (hash === "#/downloads" || path === "/downloads") {
      console.log(`${logPrefix} handleNavigation matched downloads (hash=${hash} path=${path})`);
      // Show page to win races against Jellyfin's router rendering 404
      showPage();
    } else if (state.pageVisible) {
      // (On Plugin Pages the page's own script knows when it is left. Here a step back at the same address looked the same,
      // which is how each of Jellyfin's dialogs closes.)
      console.log(`${logPrefix} handleNavigation hiding page (hash=${hash} path=${path})`);
      hidePage();
    }
  }

  /**
   * The page's modules follow its settings for as long as it is on (page-entry.ts has the link and the address).
   */
  const initialize = liveFeature(JE, {
    name: 'requests-page', answers: true, words: true,
    config: ['DownloadsPageEnabled', 'DownloadsPagePollingEnabled', 'DownloadsPollIntervalSeconds', 'DownloadsPageShowIssues', 'DownloadsShowHistory',
      'DownloadsHistoryAdminOnly', 'DownloadsFilterByUserRequests', 'ShowDownloadsInRequests', ...LINKS_AND_SEERR],
    enabled: page.enabled,
    start
  });

  function start(undo: Undo) {
    const run = lifecycle.track(new AbortController());
    undo(() => { lifecycle.untrack(run); run.abort(); });
    const listen = (target: EventTarget, type: string, callback: EventListener, capture = false) => {
      target.addEventListener(type, callback, { capture, signal: run.signal });
    };
    undo(stopLocationWatcher);
    // What is under way for the page counts no more, and what it holds is read anew when it is on again.
    undo(() => { stopPolling(); P.forget(); });
    undo(hidePage);

    injectStyles(false);
    // Page-specific setup for custom tabs or dedicated page mode
    createPageContainer();

    // Listen for hash changes - handles browser back/forward and direct URL changes
    listen(window,"hashchange", handleNavigation);
    listen(window,"popstate", handleNavigation);

    startLocationWatcher();

    // Listen for Jellyfin's viewshow events - hide our page when other pages show
    listen(document,"viewshow", (e) => {
      const targetPage = e.target;
      if (!(targetPage instanceof Element) || targetPage.id === "je-downloads-page") return;
      if (state.pageVisible) hidePage();
      // Jellyfin's router answers an in-app visit to our route with "Page not found"; once that has shown, show ours over it as a full load does.
      queueMicrotask(handleNavigation);
    });

    // Listen for clicks on header navigation buttons (Home, Favorites, etc.)
    // These buttons use Jellyfin's internal router and may not change the hash immediately
    listen(document,
      "click",
      (e) => {
        if (!state.pageVisible || !(e.target instanceof Element)) return;

        // Handle play button clicks
        const playBtn = e.target.closest(".je-request-watch-btn");
        if (playBtn) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          const mediaId = playBtn.getAttribute("data-media-id");
          if (mediaId && host.Emby?.Page?.showItem) {
            openItem(mediaId);
          }
          return;
        }

        // Handle title clicks
        const titleLink = e.target.closest(".je-request-title-link");
        if (titleLink) {
          if (titleLink.matches("a[href]") && e instanceof MouseEvent && (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) return;
          const mediaId = titleLink.getAttribute("data-media-id");
          if (mediaId && host.Emby?.Page?.showItem) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            openItem(mediaId);
          }
          return;
        }

        // External links - stop the click bubbling any further
        const externalLink = e.target.closest(".je-request-external-link");
        if (externalLink) {
          if (JE.core.ui.isTvLayout()) e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          return;
        }

        const btn = e.target.closest(
          ".headerTabs button, .navMenuOption, .headerButton",
        );
        if (btn && !btn.classList.contains("je-nav-downloads-item")) {
          // Hide our page immediately - don't try to manage other pages
          // Jellyfin's router will handle showing the correct page
          hidePage();
        }
      },
      true,
    );

    // Check current URL on init
    handleNavigation();

    console.log(`${logPrefix} Downloads page module initialized`);
    return (change: LiveChange) => {
      const shown = viewIsVisible();
      P.takeOver(change, shown);
      if (shown && (change.config.has('DownloadsPagePollingEnabled') || change.config.has('DownloadsPollIntervalSeconds'))) startPolling();
    };
  }

  // Use event-based navigation detection (pushState/hashchange/popstate via je:navigate)
  function startLocationWatcher() {
    if (state.locationUnsubscribe) return;

    state.locationSignature = `${window.location.pathname}${window.location.hash}`;

    const check = () => {
      const signature = `${window.location.pathname}${window.location.hash}`;
      if (signature !== state.locationSignature) {
        state.locationSignature = signature;
        handleNavigation();
      }
    };

    // Tracked with the feature lifecycle so teardownAll() can dispose it.
    state.locationUnsubscribe = lifecycle.track(
      JE.helpers?.onNavigate
        ? JE.helpers.onNavigate(check)
        : (() => {
            // Fallback: narrow poller if helpers not yet available
            const t = setInterval(check, 150);
            return () => clearInterval(t);
          })(),
    );
  }

  function stopLocationWatcher() {
    if (!state.locationUnsubscribe) return;
    lifecycle.untrack(state.locationUnsubscribe);
    state.locationUnsubscribe();
    state.locationUnsubscribe = null;
  }

  /**
   * Render content for custom tabs (without page state management).
   * @param {HTMLElement} [targetContainer] - Optional container element to
   *   render into, avoiding global getElementById lookups.
   */
  function renderForCustomTab(targetContainer?: HTMLElement) {
    life.invalidate();
    state._customTabMode = true;
    injectStyles();
    P.beginVisit();
    renderPage(targetContainer);
    loadAllData();
    startPolling();
  }

  // Export to JE namespace
  ctx.own.downloadsPage = {
    initialize,
    // (The page that is on screen keeps its lists, however old: they are drawn, and the buttons on them work with them.)
    prepare: () => { if (!viewIsVisible()) P.prepare(); },
    beginVisit: P.beginVisit,
    showPage,
    hidePage,
    refresh: loadAllData,
    startPolling,
    stopPolling,
    filterDownloads: P.filterDownloads,
    searchDownloads: P.searchDownloads,
    filterRequests: P.filterRequests,
    filterIssues: P.filterIssues,
    nextPage: P.nextPage,
    prevPage: P.prevPage,
    nextIssuesPage: P.nextIssuesPage,
    prevIssuesPage: P.prevIssuesPage,
    nextHistoryPage: P.nextHistoryPage,
    prevHistoryPage: P.prevHistoryPage,
    renderPage,
    renderForCustomTab,
    injectStyles,
    _state: state
  };

  ctx.own.initializeDownloadsPage = initialize;

}
