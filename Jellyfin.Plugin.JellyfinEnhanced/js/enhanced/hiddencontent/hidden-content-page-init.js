(() => {
"use strict";
(() => {
  // client/src/features/shared/tab-container.ts
  var KEEP_MS = 30 * 6e4;

  // client/src/host/context.ts
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/src/features/hidden-content/host.ts
  var browser = window;
  if (!browser.JellyfinEnhanced || !browser.ApiClient) throw new Error("Hidden Content host unavailable");
  var host = { JellyfinEnhanced: browser.JellyfinEnhanced, Dashboard: browser.Dashboard };
  function getApi() {
    const api = browser.ApiClient;
    if (!api) throw new Error("Hidden Content API unavailable");
    return api;
  }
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
  function lease(JE, view = false) {
    JE.session?.checkNow?.("hidden-content-operation");
    const state = runtime(JE), version = state.view, api = getApi();
    const epoch = JE.session?.getEpoch(), userId = api.getCurrentUserId(), root = api.getUrl("/"), token = api.accessToken?.(), route = location.hash;
    return { api, destination: JSON.stringify([root, userId]), current: () => {
      try {
        return !!browser.document && browser.ApiClient === api && (epoch === void 0 || JE.session?.isCurrent(epoch) === true) && api.getCurrentUserId() === userId && api.getUrl("/") === root && api.accessToken?.() === token && (!view || state.view === version && browser.location.hash === route);
      } catch {
        return false;
      }
    } };
  }

  // client/generated-shared/stub/client/src/features/hidden-content/model.ts
  var shared = /* @__PURE__ */ sharedModule("features/hidden-content/model");
  var export9 = /* @__PURE__ */ sharedExport(shared, "isNamedByGuard");

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE, feature) {
    let started = false;
    return JE.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/src/features/hidden-content/hidden-content-page-init.ts
  (function() {
    if (!installOnce(host.JellyfinEnhanced, "hidden-content-page-init")) return;
    "use strict";
    const JE = host.JellyfinEnhanced;
    const internal = registry(JE, "hiddenContentPage");
    const {
      state,
      injectStyles,
      renderPage,
      showPage,
      hidePage,
      handleNavigation,
      handleViewShow,
      handleNavClick,
      renderForCustomTab
    } = internal;
    const logPrefix = "🪼 Jellyfin Enhanced: Hidden Content Page:";
    const NOT_SEEN = ".hide, .tabContent:not(.is-active)";
    const closeOverList = () => {
      document.querySelector(".je-hidden-admin-add-overlay .je-hidden-management-close")?.click();
    };
    const shownContainer = () => state._customTabContainer || document.getElementById("je-hidden-content-container");
    const initialize = liveFeature(JE, {
      name: "hidden-content-page",
      config: ["HiddenContentEnabled"],
      first: true,
      enabled: () => !!JE.pluginConfig?.HiddenContentEnabled && !!JE.hiddenContent,
      start(undo) {
        const listen = (target, type, callback) => {
          target.addEventListener(type, callback);
          undo(() => {
            target.removeEventListener(type, callback);
          });
        };
        undo(() => {
          closeOverList();
          state.adminLoadToken++;
          shownContainer()?.replaceChildren();
          if (!state.pageVisible) return;
          hidePage();
          window.location.hash = "#/home";
        });
        injectStyles();
        listen(window, "je-hidden-content-changed", onOwnListChanged);
        listen(window, "je:spoiler-state-changed", () => {
          state.guardChangedAt = Date.now();
          void readOtherListAgain();
        });
        listen(document, "viewshow", handleViewShow);
        listen(document, "click", handleNavClick);
        listen(window, "hashchange", handleNavigation);
        listen(window, "popstate", handleNavigation);
        handleNavigation();
        const container = shownContainer();
        if (container?.isConnected && !state.pageVisible && !container.closest(NOT_SEEN)) renderPage(container);
        console.log(`${logPrefix} Hidden content page module initialized`);
        return () => void 0;
      }
    });
    JE.live?.feature({ name: "hidden-content-page-words", words: true, apply() {
      internal.sayAgain(shownContainer());
    } });
    function onOwnListChanged() {
      if (state.adminIsAdmin === true && !state.selectedAdminUserId) {
        state.adminUsers = null;
      }
      const container = shownContainer();
      if (container?.closest(NOT_SEEN)) return;
      if (container && document.contains(container) && !state.selectedAdminUserId) {
        renderPage(container);
      }
    }
    let rereads = 0;
    async function readOtherListAgain() {
      const userId = state.selectedAdminUserId;
      if (!userId || state.adminItems && !state.adminItems.some(export9)) return;
      if (!state.adminItems) {
        closeOverList();
        state.adminLoadToken++;
      }
      const user = lease(JE), token = state.adminLoadToken, reread = ++rereads;
      const draw = () => {
        const container = shownContainer();
        if (container?.isConnected && !container.closest(NOT_SEEN)) renderPage(container);
      };
      Object.assign(state, { adminItemsUserId: null, adminLoadError: false });
      draw();
      let known, items;
      do {
        known = state.adminItems;
        items = await JE.hiddenContent.fetchUserHiddenItemsForAdmin(userId);
        if (!user.current() || token !== state.adminLoadToken || reread !== rereads) return;
      } while (items && known !== state.adminItems);
      Object.assign(state, items ? { adminItems: items, adminItemsUserId: userId } : { adminItems: null, adminLoadError: true });
      draw();
    }
    JE.hiddenContentPage = {
      initialize,
      showPage,
      hidePage,
      renderPage,
      renderForCustomTab,
      injectStyles
    };
    JE.initializeHiddenContentPage = initialize;
  })();
})();
})();
//# sourceMappingURL=hidden-content-page-init.js.map
