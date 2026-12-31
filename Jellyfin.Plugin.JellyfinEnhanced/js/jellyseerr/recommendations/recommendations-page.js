(() => {
"use strict";
(() => {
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

  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }

  // client/src/features/seerr/host-discovery.ts
  function discoveryHost() {
    const host = window;
    const JE = host.JellyfinEnhanced ?? (host.JellyfinEnhanced = {});
    return { JE, api: () => host.ApiClient };
  }
  var discoveryContexts = /* @__PURE__ */ new WeakMap();
  function discoveryContext(JE) {
    let ctx = discoveryContexts.get(JE);
    if (!ctx) {
      ctx = featureContext("seerr", JE, {
        internalSlots: ["recommendationsPage"],
        internalsObject: () => JE.internals ?? (JE.internals = {})
      });
      discoveryContexts.set(JE, ctx);
    }
    return ctx;
  }
  function translate(JE, key, params) {
    return JE.t?.(key, params) ?? key;
  }

  // client/src/features/seerr/recommendations/stage.ts
  var LOG_PREFIX = "🪼 Jellyfin Enhanced: Recommendations:";
  var PAGE_ID = "je-recommendations-page";
  var CATEGORY_PAGE_ID = "je-recommendations-category-page";
  var isPageHash = (hash) => /^#\/recommendations(?:\?[^#]*)?(?:#.*)?$/.test(String(hash || ""));
  function recommendationsHost() {
    const { JE } = discoveryHost();
    const own = discoveryContext(JE).own;
    return { JE, P: own.recommendationsPage ?? (own.recommendationsPage = {}) };
  }
  function part(P, key) {
    const value = P[key];
    if (value === void 0 || value === null) throw new Error(`Recommendations module "${key}" is not loaded`);
    return value;
  }

  // client/src/features/seerr/recommendations/standalone.ts
  function recommendationsStandalone(JE) {
    return {
      group: "recommendations",
      watcher: "recommendations",
      logPrefix: LOG_PREFIX,
      pluginPage: "RecommendationsPage",
      link: { className: "je-nav-recommendations-item", icon: "auto_awesome", title: () => translate(JE, "recommendations_title") },
      enabled: () => !!JE.pluginConfig?.RecommendationsPageEnabled,
      tabbed: () => !!(JE.pluginConfig?.RecommendationsUseCustomTabs || JE.pluginConfig?.RecommendationsUseNativeTab),
      // (The server does not tell pages: that plugin's own list says so.)
      forPluginPages: () => JE.pluginConfig?.RecommendationsUsePluginPages !== false,
      opensBesideTab: true,
      ownsAddress: (hash) => isPageHash(hash)
    };
  }

  // client/src/features/seerr/recommendations/recommendations-page.ts
  var HASH = "#/recommendations";
  var CONTAINER_ID = "je-recommendations-container";
  (function() {
    "use strict";
    const { JE, P } = recommendationsHost();
    const title = () => translate(JE, "recommendations_title");
    const address = recommendationsStandalone(JE);
    let rowsKept = false;
    let place = 0;
    let focusAgain;
    function createPageContainer() {
      const existing = document.getElementById(PAGE_ID);
      if (existing) return existing;
      const page = document.createElement("div");
      page.id = PAGE_ID;
      page.className = "page type-interior mainAnimatedPage hide";
      page.setAttribute("data-title", title());
      page.setAttribute("data-backbutton", "true");
      page.setAttribute("data-url", HASH);
      page.setAttribute("data-type", "custom");
      page.innerHTML = `
        <div data-role="content">
          <div class="content-primary je-recommendations-page">
            <div id="${CONTAINER_ID}"></div>
          </div>
        </div>
      `;
      (document.querySelector(".mainAnimatedPages") ?? document.body).appendChild(page);
      return page;
    }
    function showPage() {
      const state = part(P, "state");
      if (state.categoryPageVisible) part(P, "hideCategoryPage")();
      if (state.pageVisible) return;
      if (!opensAtAddress(address)) return;
      if (!isPageHash(window.location.hash)) history.pushState({ page: "recommendations" }, title(), HASH);
      if (state.pageVisible) return;
      state.pageVisible = true;
      const page = createPageContainer();
      const activePage = shownView(PAGE_ID);
      if (activePage) {
        state.previousPage = viewBehind(page, activePage);
        activePage.classList.add("hide");
        activePage.dispatchEvent(new CustomEvent("viewhide", { bubbles: true, detail: { type: "interior" } }));
      }
      page.classList.remove("hide");
      page.dispatchEvent(new CustomEvent("viewshow", { bubbles: true, detail: { type: "custom", isRestored: false, options: {} } }));
      page.dispatchEvent(new CustomEvent("pageshow", { bubbles: true, detail: {} }));
      if (rowsKept) {
        focusAgain?.();
        window.scrollTo(0, place);
      }
      const container = page.querySelector(`#${CONTAINER_ID}`);
      if (container) {
        const show = rowsKept ? part(P, "showRows") : part(P, "renderInto");
        rowsKept = false;
        Promise.resolve(show(container)).catch((error) => console.error(`${LOG_PREFIX} Failed to render`, error));
      }
    }
    function hidePage(keepRows = false) {
      const state = part(P, "state");
      if (!state.pageVisible) return;
      state.pageVisible = false;
      const page = document.getElementById(PAGE_ID);
      place = window.scrollY;
      focusAgain = JE.core?.ui?.isTvLayout?.() ? JE.core.ui.rememberFocus?.() : void 0;
      if (page) {
        page.classList.add("hide");
        page.dispatchEvent(new CustomEvent("viewhide", { bubbles: true, detail: { type: "custom" } }));
      }
      const previous = state.previousPage;
      state.previousPage = null;
      if (previous && !shownView(PAGE_ID, CATEGORY_PAGE_ID)) {
        restoreView(previous, page);
      }
      const container = page?.querySelector(`#${CONTAINER_ID}`);
      rowsKept = keepRows && !!container && !!P.holdRows?.(container);
      if (rowsKept) return;
      state.currentAbortController?.abort();
      if (container) P.disposeRender?.(container);
    }
    function dropRows() {
      const container = rowsKept && document.querySelector(`#${PAGE_ID} #${CONTAINER_ID}`);
      rowsKept = false;
      if (container) P.disposeRender?.(container);
    }
    P.isPageHash = isPageHash;
    P.createPageContainer = createPageContainer;
    P.showPage = showPage;
    P.hidePage = hidePage;
    P.dropRows = dropRows;
  })();
})();
})();
//# sourceMappingURL=recommendations-page.js.map
