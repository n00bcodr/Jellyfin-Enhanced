(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/generated-shared/stub/client/src/features/downloads/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/downloads/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "downloadsHost");

  // client/generated-shared/stub/client/src/features/downloads/runtime.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/downloads/runtime");
  var export02 = /* @__PURE__ */ sharedExport(shared2, "runtime");

  // client/src/features/downloads/active-container.ts
  var CONTAINER_ID = "je-downloads-container";
  function standaloneContainer(state) {
    if (!state.pageVisible) return null;
    const page = document.getElementById("je-downloads-page");
    return page && !page.classList.contains("hide") ? page.querySelector(`#${CONTAINER_ID}`) : null;
  }
  function tabContainer(state) {
    const tab = state._customTabContainer;
    return tab && document.contains(tab) && !window.location.hash.includes("userpluginsettings") ? tab : null;
  }
  function activeContainer(state) {
    return standaloneContainer(state) ?? tabContainer(state) ?? document.getElementById(CONTAINER_ID);
  }

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE, feature) {
    let started = false;
    return JE.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/src/features/shared/open-title.ts
  function openItem(id) {
    const host = window, router = host.Emby?.Page, at = router?.lastPath ?? "";
    const still = at.startsWith("/details?") && new URLSearchParams(at.slice(9)).get("id") === id && at !== window.location.hash.slice(1);
    if (still) window.location.hash = `#!${at}`;
    else void router?.showItem?.(id);
  }

  // client/src/features/shared/standalone-page.ts
  var BEHIND = /* @__PURE__ */ Symbol.for("jellyfin-enhanced.view-behind");
  var TITLE = /* @__PURE__ */ Symbol.for("jellyfin-enhanced.view-title");
  var pageHeading = () => document.querySelector(".headerLeft .pageTitle");
  var showsTitle = (name, heading = pageHeading()) => !!name && document.title === name && (!heading || heading.textContent === name);
  var NOT_FOUND = "fallbackPage";
  var SHOWN = ".mainAnimatedPage:not(.hide), #displayPreferencesPage:not(.hide)";
  function shownView(...own) {
    return [...document.querySelectorAll(SHOWN)].find((view) => !own.includes(view.id)) ?? null;
  }
  function viewBehind(page, covered) {
    for (const view of document.querySelectorAll(SHOWN)) if (view !== page && view !== covered) view.classList.add("hide");
    const behind = document.querySelector(`#${NOT_FOUND}`) ?? covered[BEHIND] ?? covered;
    if (behind === covered) {
      const heading = pageHeading();
      behind[TITLE] = heading?.classList.contains("pageTitleWithLogo") ? null : heading?.textContent ?? "";
    }
    return page[BEHIND] = behind;
  }
  function restoreView(previous, closing, detail) {
    previous.classList.remove("hide");
    const saved = previous.id === NOT_FOUND ? previous.getAttribute("data-title") : previous[TITLE];
    if (saved !== void 0 && showsTitle(closing?.getAttribute("data-title"))) {
      window.LibraryMenu?.setTitle(saved);
    }
    previous.dispatchEvent(new CustomEvent("viewshow", { bubbles: true, detail: { type: "interior", isRestored: true, ...detail } }));
  }
  var DRAWER = ".mainDrawer-scrollContainer";
  var pluginPageLink = (page) => `a[is="emby-linkbutton"][data-itemid="Jellyfin.Plugin.JellyfinEnhanced.${page}"]`;
  var findPluginPageLink = (pluginPage) => document.querySelector(DRAWER)?.querySelector(pluginPageLink(pluginPage)) ?? null;
  var onPluginPages = (page) => page.forPluginPages() && !!findPluginPageLink(page.pluginPage);
  var hasAddress = (page) => page.enabled() && (page.opensBesideTab === true || !page.tabbed());
  var opensAtAddress = (page) => hasAddress(page) && !onPluginPages(page);

  // client/src/features/downloads/standalone.ts
  function downloadsStandalone(JE) {
    const ownsAddress = (hash, path) => hash === "#/downloads" || path === "/downloads";
    return {
      group: "requests-page",
      watcher: "downloads",
      logPrefix: "🪼 Jellyfin Enhanced: Requests Page:",
      pluginPage: "DownloadsPage",
      link: { className: "je-nav-downloads-item", icon: "download", title: () => JE.t("requests_requests") || "Requests" },
      enabled: () => !!JE.pluginConfig?.DownloadsPageEnabled,
      tabbed: () => !!(JE.pluginConfig?.DownloadsUseCustomTabs || JE.pluginConfig?.DownloadsUseNativeTab),
      forPluginPages: () => !!JE.pluginConfig?.DownloadsUsePluginPages,
      opensBesideTab: true,
      ownsAddress,
      intercepts: ownsAddress
    };
  }

  // client/src/features/downloads/init.ts
  function install(deps) {
    const { JE, P, host, ctx } = deps;
    const life = export02(deps);
    if (life.installed.has("init")) return;
    life.installed.add("init");
    const state = P.state;
    const injectStyles = P.injectStyles;
    const createPageContainer = P.createPageContainer;
    const renderPage = P.renderPage;
    const loadAllData = P.loadAllData;
    const lifecycle = JE.core.lifecycle.register("arr-requests-page");
    const page = downloadsStandalone(JE);
    const LINKS_AND_SEERR = ["ArrLinksEnabled", "JellyseerrEnabled", "JellyseerrShowDetailPageLink", "JellyseerrBaseUrl", "JellyseerrUrlMappings"];
    const logPrefix = "🪼 Jellyfin Enhanced: Requests Page:";
    function showPage() {
      if (state.pageVisible || !opensAtAddress(page)) return;
      state.pageVisible = true;
      startLocationWatcher();
      injectStyles();
      const view = createPageContainer();
      if (!view) {
        console.error(`${logPrefix} Failed to create page container`);
        state.pageVisible = false;
        return;
      }
      if (window.location.hash !== "#/downloads") {
        history.pushState({ page: "downloads" }, "Requests", "#/downloads");
      }
      const activePage = shownView("je-downloads-page");
      if (activePage) {
        state.previousPage = viewBehind(view, activePage);
        activePage.classList.add("hide");
        activePage.dispatchEvent(
          new CustomEvent("viewhide", {
            bubbles: true,
            detail: { type: "interior" }
          })
        );
      }
      view.classList.remove("hide");
      view.dispatchEvent(
        new CustomEvent("viewshow", {
          bubbles: true,
          detail: {
            type: "custom",
            isRestored: false,
            options: {}
          }
        })
      );
      view.dispatchEvent(
        new CustomEvent("pageshow", {
          bubbles: true,
          detail: {
            type: "custom",
            isRestored: false
          }
        })
      );
      if (!state.isLoading) {
        P.beginVisit();
        loadAllData();
        startPolling();
      }
    }
    function hidePage() {
      if (!state.pageVisible) return;
      const page2 = document.getElementById("je-downloads-page");
      if (page2) {
        page2.classList.add("hide");
        page2.dispatchEvent(
          new CustomEvent("viewhide", {
            bubbles: true,
            detail: { type: "custom" }
          })
        );
      }
      if (state.previousPage && !shownView("je-downloads-page")) {
        restoreView(state.previousPage, page2);
      }
      state.pageVisible = false;
      state.previousPage = null;
      stopPolling();
    }
    function viewIsVisible() {
      const container = activeContainer(state);
      if (!container?.isConnected || container.closest(".hide, [hidden]")) return false;
      const tab = container.closest(".tabContent");
      if (tab && !tab.classList.contains("is-active")) return false;
      return !!(state.pageVisible || state._pluginPageVisible || state._customTabMode);
    }
    function startPolling() {
      stopPolling(false);
      const config = JE.pluginConfig || {};
      if (!config.DownloadsPagePollingEnabled) {
        return;
      }
      const configured = config.DownloadsPollIntervalSeconds == null ? NaN : Number(config.DownloadsPollIntervalSeconds);
      const intervalSeconds = Number.isFinite(configured) ? Math.min(300, Math.max(5, configured)) : 30;
      const isVisible = viewIsVisible();
      if (!isVisible) {
        return;
      }
      const interval = (Number.isFinite(intervalSeconds) ? Math.max(1, intervalSeconds) : 30) * 1e3;
      state.pollTimer = lifecycle.track(setInterval(() => {
        const currentlyVisible = viewIsVisible();
        if (!currentlyVisible) {
          stopPolling();
          return;
        }
        if (document.visibilityState === "hidden") return;
        if (!state.isLoading) {
          loadAllData();
        }
      }, interval));
    }
    function stopPolling(invalidate = true) {
      if (invalidate) life.invalidate();
      if (state.pollTimer) {
        lifecycle.untrack(state.pollTimer);
        clearInterval(state.pollTimer);
        state.pollTimer = null;
      }
    }
    function handleNavigation() {
      const hash = window.location.hash;
      const path = window.location.pathname;
      if (hash === "#/downloads" || path === "/downloads") {
        console.log(`${logPrefix} handleNavigation matched downloads (hash=${hash} path=${path})`);
        showPage();
      } else if (state.pageVisible) {
        console.log(`${logPrefix} handleNavigation hiding page (hash=${hash} path=${path})`);
        hidePage();
      }
    }
    const initialize = liveFeature(JE, {
      name: "requests-page",
      answers: true,
      words: true,
      config: [
        "DownloadsPageEnabled",
        "DownloadsPagePollingEnabled",
        "DownloadsPollIntervalSeconds",
        "DownloadsPageShowIssues",
        "DownloadsShowHistory",
        "DownloadsHistoryAdminOnly",
        "DownloadsFilterByUserRequests",
        "ShowDownloadsInRequests",
        ...LINKS_AND_SEERR
      ],
      enabled: page.enabled,
      start
    });
    function start(undo) {
      const run = lifecycle.track(new AbortController());
      undo(() => {
        lifecycle.untrack(run);
        run.abort();
      });
      const listen = (target, type, callback, capture = false) => {
        target.addEventListener(type, callback, { capture, signal: run.signal });
      };
      undo(stopLocationWatcher);
      undo(() => {
        stopPolling();
        P.forget();
      });
      undo(hidePage);
      injectStyles(false);
      createPageContainer();
      listen(window, "hashchange", handleNavigation);
      listen(window, "popstate", handleNavigation);
      startLocationWatcher();
      listen(document, "viewshow", (e) => {
        const targetPage = e.target;
        if (!(targetPage instanceof Element) || targetPage.id === "je-downloads-page") return;
        if (state.pageVisible) hidePage();
        queueMicrotask(handleNavigation);
      });
      listen(
        document,
        "click",
        (e) => {
          if (!state.pageVisible || !(e.target instanceof Element)) return;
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
          const externalLink = e.target.closest(".je-request-external-link");
          if (externalLink) {
            if (JE.core.ui.isTvLayout()) e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            return;
          }
          const btn = e.target.closest(
            ".headerTabs button, .navMenuOption, .headerButton"
          );
          if (btn && !btn.classList.contains("je-nav-downloads-item")) {
            hidePage();
          }
        },
        true
      );
      handleNavigation();
      console.log(`${logPrefix} Downloads page module initialized`);
      return (change) => {
        const shown = viewIsVisible();
        P.takeOver(change, shown);
        if (shown && (change.config.has("DownloadsPagePollingEnabled") || change.config.has("DownloadsPollIntervalSeconds"))) startPolling();
      };
    }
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
      state.locationUnsubscribe = lifecycle.track(
        JE.helpers?.onNavigate ? JE.helpers.onNavigate(check) : (() => {
          const t = setInterval(check, 150);
          return () => clearInterval(t);
        })()
      );
    }
    function stopLocationWatcher() {
      if (!state.locationUnsubscribe) return;
      lifecycle.untrack(state.locationUnsubscribe);
      state.locationUnsubscribe();
      state.locationUnsubscribe = null;
    }
    function renderForCustomTab(targetContainer) {
      life.invalidate();
      state._customTabMode = true;
      injectStyles();
      P.beginVisit();
      renderPage(targetContainer);
      loadAllData();
      startPolling();
    }
    ctx.own.downloadsPage = {
      initialize,
      // (The page that is on screen keeps its lists, however old: they are drawn, and the buttons on them work with them.)
      prepare: () => {
        if (!viewIsVisible()) P.prepare();
      },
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

  // client/src/features/downloads/init-entry.ts
  install(export0());
})();
})();
//# sourceMappingURL=requests-page-init.js.map
