(() => {
"use strict";
(() => {
  // client/src/features/shared/tab-container.ts
  var KEEP_MS = 30 * 6e4;

  // client/src/features/hidden-content/host.ts
  var browser = window;
  if (!browser.JellyfinEnhanced || !browser.ApiClient) throw new Error("Hidden Content host unavailable");
  var host = { JellyfinEnhanced: browser.JellyfinEnhanced, Dashboard: browser.Dashboard };
  function registry(JE, name) {
    const internals = JE.internals ?? (JE.internals = {});
    if (name === "features") return internals.features ?? (internals.features = {});
    if (name === "hiddenContentPage") return internals.hiddenContentPage ?? (internals.hiddenContentPage = {});
    const surface = internals.hiddenContent ?? (internals.hiddenContent = {});
    return new Proxy(surface, { get(target, key) {
      if (typeof key !== "string") return Reflect.get(target, key);
      const value = Reflect.get(target, key);
      if (value === void 0) throw new Error(`Missing hidden-content loader dependency: ${key}`);
      return value;
    } });
  }
  function runtime(JE) {
    const internals = JE.internals ?? (JE.internals = {});
    if (internals.hiddenContentRuntime) return internals.hiddenContentRuntime;
    const state = { modules: /* @__PURE__ */ new Set(), arrived() {
      counted = location.href;
    }, view: 0, policy: 0, queues: /* @__PURE__ */ new Map(), cleanups: /* @__PURE__ */ new Set(), identityCleanups: /* @__PURE__ */ new Set() };
    internals.hiddenContentRuntime = state;
    let counted = location.href;
    const invalidate = () => {
      counted = location.href;
      state.view++;
      for (const cleanup of [...state.cleanups]) cleanup();
    };
    const navigated = () => {
      if (location.href !== counted) invalidate();
    };
    window.addEventListener("hashchange", navigated);
    window.addEventListener("popstate", navigated);
    document.addEventListener("viewhide", invalidate);
    const invalidateIdentity = () => {
      invalidate();
      for (const cleanup of [...state.identityCleanups]) cleanup();
    };
    window.addEventListener("pagehide", (event) => {
      if ((event.target === window || event.target === document) && !event.persisted) invalidateIdentity();
    });
    JE.session?.onUserChange("hidden-content-runtime", invalidateIdentity);
    return state;
  }
  function installOnce(JE, name) {
    const modules = runtime(JE).modules;
    if (modules.has(name)) return false;
    modules.add(name);
    return true;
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

  // client/src/features/hidden-content/standalone.ts
  function hiddenContentStandalone(JE) {
    const ownsAddress = (hash, path) => hash.startsWith("#/hidden-content") || path === "/hidden-content";
    return {
      group: "hidden-content-page",
      watcher: "hidden-content",
      logPrefix: "🪼 Jellyfin Enhanced: Hidden Content Page:",
      pluginPage: "HiddenContentPage",
      link: {
        className: "je-nav-hidden-content-item",
        icon: "visibility_off",
        title: () => JE.t("hidden_content_manage_title"),
        after: ["je-nav-calendar-item"]
      },
      // Switched off server-wide there is no JE.hiddenContent: the page has nothing to show then.
      enabled: () => !!JE.pluginConfig?.HiddenContentEnabled && !!JE.hiddenContent,
      tabbed: () => !!(JE.pluginConfig?.HiddenContentUseCustomTabs || JE.pluginConfig?.HiddenContentUseNativeTab),
      forPluginPages: () => !!JE.pluginConfig?.HiddenContentUsePluginPages,
      ownsAddress,
      intercepts: ownsAddress
    };
  }

  // client/src/features/hidden-content/hidden-content-page-nav.ts
  (function() {
    if (!installOnce(host.JellyfinEnhanced, "hidden-content-page-nav")) return;
    "use strict";
    const JE = host.JellyfinEnhanced;
    const internal = registry(JE, "hiddenContentPage");
    const { state, injectStyles } = internal;
    const page = hiddenContentStandalone(JE);
    const renderPage = (...args) => internal.renderPage(...args);
    const LOCATION_WATCH_INTERVAL_MS = 150;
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
    function stopLocationWatcher() {
      if (state.locationTimer) {
        clearInterval(state.locationTimer);
        state.locationTimer = null;
      }
    }
    function createPageContainer() {
      let page2 = document.getElementById("je-hidden-content-page");
      if (!page2) {
        page2 = document.createElement("div");
        page2.id = "je-hidden-content-page";
        page2.className = "page type-interior mainAnimatedPage hide";
        page2.setAttribute("data-title", JE.t("hidden_content_manage_title"));
        page2.setAttribute("data-backbutton", "true");
        page2.setAttribute("data-url", "#/hidden-content");
        page2.setAttribute("data-type", "custom");
        const contentWrapper = document.createElement("div");
        contentWrapper.setAttribute("data-role", "content");
        const contentPrimary = document.createElement("div");
        contentPrimary.className = "content-primary je-hidden-content-page";
        const container = document.createElement("div");
        container.id = "je-hidden-content-container";
        container.style.cssText = "padding-top: 5em; padding-left: 0.5em; padding-right: 0.5em;";
        contentPrimary.appendChild(container);
        contentWrapper.appendChild(contentPrimary);
        page2.appendChild(contentWrapper);
        const mainContent = document.querySelector(".mainAnimatedPages");
        if (mainContent) {
          mainContent.appendChild(page2);
        } else {
          document.body.appendChild(page2);
        }
      }
      return page2;
    }
    function showPage() {
      if (state.pageVisible) return true;
      if (!opensAtAddress(page)) return false;
      state.pageVisible = true;
      startLocationWatcher();
      injectStyles();
      const view = createPageContainer();
      const expectedHash = "#/hidden-content";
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
          detail: {}
        })
      );
      renderPage();
      return true;
    }
    function hidePage() {
      if (!state.pageVisible) return;
      const page2 = document.getElementById("je-hidden-content-page");
      if (page2) {
        page2.classList.add("hide");
        page2.dispatchEvent(
          new CustomEvent("viewhide", {
            bubbles: true,
            detail: { type: "custom" }
          })
        );
      }
      if (state.previousPage && !shownView("je-hidden-content-page")) {
        restoreView(state.previousPage, page2);
      }
      state.pageVisible = false;
      state.previousPage = null;
      state.searchQuery = "";
      state.adminLoadToken++;
      state.selectedAdminUserId = null;
      state.adminEditMode = false;
      state.adminItems = null;
      state.adminItemsUserId = null;
      state.adminLoadError = false;
      state.adminUserName = "";
      state.scopedOnly = false;
      state.groupsOpen = false;
      state.openGroups.clear();
      state.adminUsers = null;
      state.adminUsersLoading = null;
      stopLocationWatcher();
    }
    function handleNavigation() {
      const hash = window.location.hash;
      const path = window.location.pathname;
      if (hash.startsWith("#/hidden-content") || path === "/hidden-content") {
        showPage();
      } else if (state.pageVisible) {
        hidePage();
      }
    }
    function handleViewShow(e) {
      const targetPage = e.target;
      if (!(targetPage instanceof Element) || targetPage.id === "je-hidden-content-page") return;
      if (state.pageVisible) hidePage();
      queueMicrotask(handleNavigation);
    }
    function handleNavClick(e) {
      if (!state.pageVisible) return;
      if (!(e.target instanceof Element)) return;
      const btn = e.target.closest(".headerTabs button, .navMenuOption, .headerButton");
      if (btn && !btn.classList.contains("je-nav-hidden-content-item")) {
        hidePage();
      }
    }
    function renderForCustomTab(targetContainer) {
      injectStyles();
      if (targetContainer && internal.showsNow(targetContainer)) {
        void internal.maybeInitAdminFilter();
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
      renderForCustomTab
    });
  })();
})();
})();
//# sourceMappingURL=hidden-content-page-nav.js.map
