(() => {
"use strict";
(() => {
  // client/src/features/seerr/discovery/domain.ts
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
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

  // client/src/features/seerr/recommendations/stage.ts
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

  // client/src/features/seerr/recommendations/recommendations-init.ts
  (function() {
    "use strict";
    const { JE, P } = recommendationsHost();
    part(P, "injectTileStyles")();
    const state = part(P, "state");
    const showPage = () => part(P, "showPage")();
    const hidePage = () => part(P, "hidePage")();
    const hideCategoryPage = () => part(P, "hideCategoryPage")();
    function handleNavigation() {
      part(P, "sweepRenders")();
      if (part(P, "followUrl")()) return;
      if (state.categoryPageVisible && part(P, "categoryOnOwnEntry")()) return;
      if (state.categoryPageVisible) hideCategoryPage();
      if (isPageHash(window.location.hash)) showPage();
      else if (state.pageVisible) hidePage();
      else P.dropRows?.();
    }
    function handleViewShow(event) {
      if (!(event.target instanceof Element)) return;
      const { id } = event.target;
      if (id === PAGE_ID || id === CATEGORY_PAGE_ID) return;
      if (state.pageVisible) hidePage();
      if (state.categoryPageVisible) hideCategoryPage();
      const detail = event instanceof CustomEvent && isRecord(event.detail) ? event.detail : {};
      const restored = detail.jeRestored === true;
      const address = JE.discoveryAddress;
      if (!restored && address?.isHomeHash(window.location.hash) && address.categoryOfHash(window.location.hash)) {
        requestAnimationFrame(() => {
          part(P, "followUrl")();
        });
      }
      if (!restored && detail.isRestored !== true) queueMicrotask(() => {
        if (isPageHash(window.location.hash)) showPage();
      });
    }
    const init = liveFeature(JE, {
      name: "recommendations-page",
      config: ["RecommendationsPageEnabled"],
      enabled: () => !!JE.pluginConfig?.RecommendationsPageEnabled,
      start(undo) {
        document.addEventListener("viewshow", handleViewShow);
        undo(() => {
          document.removeEventListener("viewshow", handleViewShow);
        });
        undo(JE.helpers?.onNavigate?.(handleNavigation));
        undo(() => {
          if (state.pageVisible) hidePage();
          if (state.categoryPageVisible) hideCategoryPage();
          P.dropRows?.();
        });
        handleNavigation();
      }
    });
    P.handleNavigation = handleNavigation;
    P.handleViewShow = handleViewShow;
    JE.recommendationsPage = { renderForCustomTab: (element) => part(P, "renderForCustomTab")(element), showPage, hidePage };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
    else init();
  })();
})();
})();
//# sourceMappingURL=recommendations-init.js.map
