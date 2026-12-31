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

  // client/generated-shared/stub/client/src/features/bookmarks/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/bookmarks/host");
  var export1 = /* @__PURE__ */ sharedExport(shared, "bookmarksHost");

  // client/generated-shared/stub/client/src/features/bookmarks/lifetime.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/bookmarks/lifetime");
  var export0 = /* @__PURE__ */ sharedExport(shared2, "createLifetime");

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

  // client/src/features/bookmarks/library-standalone.ts
  function libraryStandalone(JE) {
    const ownsAddress = (hash, path) => hash.startsWith("#/bookmarks") || path === "/bookmarks";
    return {
      group: "bookmarks-library",
      watcher: "bookmarks",
      logPrefix: "🪼 Jellyfin Enhanced: Bookmarks Library:",
      pluginPage: "BookmarksPage",
      link: {
        className: "je-nav-bookmarks-item",
        icon: "bookmarks",
        title: () => JE.t("bookmarks_library_title"),
        after: ["je-nav-hidden-content-item", "je-nav-calendar-item"]
      },
      enabled: () => !!JE.pluginConfig?.BookmarksEnabled,
      tabbed: () => !!(JE.pluginConfig?.BookmarksUseCustomTabs || JE.pluginConfig?.BookmarksUseNativeTab),
      forPluginPages: () => !!JE.pluginConfig?.BookmarksUsePluginPages,
      ownsAddress,
      intercepts: ownsAddress
    };
  }

  // client/src/features/bookmarks/library-page.ts
  var { ctx } = export1();
  function install(JE) {
    const lifetime = export0(ctx, "library-page");
    const setInterval = lifetime.interval;
    const internal = ctx.own.bookmarksLibrary = ctx.own.bookmarksLibrary || {};
    if (!JE?.pluginConfig?.BookmarksEnabled) return;
    const renderIfSectionExists = (...args) => {
      const fn = internal.renderIfSectionExists;
      if (!fn) throw new Error("Missing bookmark module: renderIfSectionExists");
      return fn(...args);
    };
    const LOCATION_WATCH_INTERVAL_MS = 150;
    const pageState = {
      pageVisible: false,
      previousPage: null,
      locationSignature: null,
      locationTimer: null
    };
    const address = libraryStandalone(JE);
    function createPageContainer() {
      let page = document.getElementById("je-bookmarks-standalone-page");
      if (!page) {
        page = document.createElement("div");
        page.id = "je-bookmarks-standalone-page";
        page.className = "page type-interior mainAnimatedPage hide";
        page.setAttribute("data-title", JE.t("bookmarks_library_title"));
        page.setAttribute("data-backbutton", "true");
        page.setAttribute("data-url", "#/bookmarks");
        page.setAttribute("data-type", "custom");
        const contentWrapper = document.createElement("div");
        contentWrapper.setAttribute("data-role", "content");
        const contentPrimary = document.createElement("div");
        contentPrimary.className = "content-primary je-bookmarks-page";
        const container = document.createElement("div");
        container.className = "sections bookmarks";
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
    function showPage() {
      if (pageState.pageVisible) return;
      if (!opensAtAddress(address)) return;
      pageState.pageVisible = true;
      startLocationWatcher();
      const page = createPageContainer();
      const expectedHash = "#/bookmarks";
      if (window.location.hash !== expectedHash) {
        history.pushState({ page: "bookmarks" }, "Bookmarks", expectedHash);
      }
      const activePage = shownView("je-bookmarks-standalone-page");
      if (activePage) {
        pageState.previousPage = viewBehind(page, activePage);
        activePage.classList.add("hide");
        activePage.dispatchEvent(
          new CustomEvent("viewhide", {
            bubbles: true,
            detail: { type: "interior" }
          })
        );
      }
      page.classList.remove("hide");
      page.dispatchEvent(
        new CustomEvent("viewshow", {
          bubbles: true,
          detail: {
            type: "custom",
            isRestored: false,
            options: {}
          }
        })
      );
      page.dispatchEvent(
        new CustomEvent("pageshow", {
          bubbles: true,
          detail: {}
        })
      );
      renderIfSectionExists();
    }
    function hidePage() {
      if (!pageState.pageVisible) return;
      const page = document.getElementById("je-bookmarks-standalone-page");
      if (page) {
        page.classList.add("hide");
        page.dispatchEvent(
          new CustomEvent("viewhide", {
            bubbles: true,
            detail: { type: "custom" }
          })
        );
      }
      if (pageState.previousPage && !shownView("je-bookmarks-standalone-page")) {
        restoreView(pageState.previousPage, page);
      }
      pageState.pageVisible = false;
      pageState.previousPage = null;
      stopLocationWatcher();
    }
    function startLocationWatcher() {
      if (pageState.locationTimer) return;
      pageState.locationSignature = `${window.location.pathname}${window.location.hash}`;
      pageState.locationTimer = setInterval(() => {
        const signature = `${window.location.pathname}${window.location.hash}`;
        if (signature !== pageState.locationSignature) {
          pageState.locationSignature = signature;
          handleNavigation();
        }
      }, LOCATION_WATCH_INTERVAL_MS);
    }
    function stopLocationWatcher() {
      if (pageState.locationTimer) {
        clearInterval(pageState.locationTimer);
        pageState.locationTimer = null;
      }
    }
    function handleNavigation() {
      const hash = window.location.hash;
      const path = window.location.pathname;
      if (hash.startsWith("#/bookmarks") || path === "/bookmarks") {
        showPage();
      } else if (pageState.pageVisible) {
        hidePage();
      }
    }
    function handleViewShow(e) {
      const targetPage = e.target;
      if (!(targetPage instanceof Element) || targetPage.id === "je-bookmarks-standalone-page") return;
      if (pageState.pageVisible) hidePage();
      queueMicrotask(handleNavigation);
    }
    function handleNavClick(e) {
      if (!(e.target instanceof Element)) return;
      if (!pageState.pageVisible) return;
      const btn = e.target.closest(".headerTabs button, .navMenuOption, .headerButton");
      if (btn && !btn.classList.contains("je-nav-bookmarks-item")) {
        hidePage();
      }
    }
    Object.assign(internal, {
      showPage,
      hidePage,
      handleNavigation,
      handleViewShow,
      handleNavClick
    });
  }
  install(ctx.core);
})();
})();
//# sourceMappingURL=bookmarks-library-page.js.map
