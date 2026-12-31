(() => {
"use strict";
(() => {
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
  function translate(JE, key, params) {
    return JE.t?.(key, params) ?? key;
  }

  // client/src/features/shared/tab-container.ts
  function findActiveTabContainer(helpers, selector, matches) {
    const all = matches ?? document.querySelectorAll(selector);
    for (let i = all.length - 1; i >= 0; i--) {
      const element = all[i];
      if (element instanceof HTMLElement && helpers?.isActiveTabContainer?.(element)) return element;
    }
    return null;
  }
  var KEEP_MS = 30 * 6e4;

  // client/src/features/seerr/recommendations/stage.ts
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

  // client/src/features/seerr/recommendations/recommendations-custom-tab.ts
  var CONTAINER_SELECTOR = ".jellyfinenhanced.recommendations";
  (function() {
    "use strict";
    const { JE, P } = recommendationsHost();
    let mounted = null;
    let outdated = false;
    function unmount() {
      outdated = false;
      if (!mounted) return;
      part(P, "disposeRender")(mounted.child);
      mounted.container.replaceChildren();
      mounted = null;
    }
    const isOnHomePage = () => /^(?:#\/home(?:\.html)?(?:[?#].*)?)?$/.test(window.location.hash);
    function reconcile(matches) {
      if (!isOnHomePage()) {
        unmount();
        return;
      }
      const container = findActiveTabContainer(JE.helpers, CONTAINER_SELECTOR, matches);
      if (!container) {
        if (outdated || !mounted?.container.isConnected) unmount();
        return;
      }
      if (container === mounted?.container && mounted.child.isConnected) return;
      unmount();
      container.classList.remove("hide");
      container.style.display = "";
      const child = document.createElement("div");
      child.id = "je-recommendations-container-tab";
      container.replaceChildren(child);
      mounted = { container, child };
      JE.recommendationsPage?.renderForCustomTab(child);
    }
    function watch() {
      reconcile();
      const watcher = JE.helpers?.observeTabContainers?.("recommendations-custom-tab", CONTAINER_SELECTOR, reconcile, { passMatches: true });
      const stopListening = JE.session?.onUserChange("recommendations-custom-tab", unmount);
      const guardChanged = () => {
        outdated = true;
        if (!findActiveTabContainer(JE.helpers, CONTAINER_SELECTOR)) unmount();
      };
      window.addEventListener("je:spoiler-state-changed", guardChanged);
      return () => {
        watcher?.teardown();
        stopListening?.();
        window.removeEventListener("je:spoiler-state-changed", guardChanged);
        unmount();
      };
    }
    liveFeature(JE, {
      name: "recommendations-tab",
      config: ["RecommendationsPageEnabled", "RecommendationsUseCustomTabs", "RecommendationsUseNativeTab"],
      enabled: () => !!JE.pluginConfig?.RecommendationsPageEnabled && !!(JE.pluginConfig.RecommendationsUseCustomTabs || JE.pluginConfig.RecommendationsUseNativeTab),
      start(undo) {
        if (JE.pluginConfig?.RecommendationsUseNativeTab) {
          JE.nativeTabs?.register("recommendations", translate(JE, "recommendations_title"), (panel) => {
            const marker = document.createElement("div");
            marker.className = "jellyfinenhanced recommendations";
            panel.appendChild(marker);
          }, "auto_awesome");
        }
        const style = document.createElement("style");
        style.textContent = [
          ".backgroundContainer.withBackdrop:has(~ div #indexPage .tabContent.is-active .jellyfinenhanced.recommendations) {",
          "  background: rgba(var(--jf-palette-common-backgroundChannel, 0 0 0) / 0.7) !important;",
          "  opacity: 1 !important;",
          "}"
        ].join("\n");
        document.head.appendChild(style);
        undo(() => {
          style.remove();
        });
        undo(watch());
        return () => void 0;
      }
    })();
  })();
})();
})();
//# sourceMappingURL=recommendations-custom-tab.js.map
