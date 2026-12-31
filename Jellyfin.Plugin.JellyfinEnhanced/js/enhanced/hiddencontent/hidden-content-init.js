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

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE, feature) {
    let started = false;
    return JE.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/generated-shared/stub/client/src/features/hidden-content/model.ts
  var shared = /* @__PURE__ */ sharedModule("features/hidden-content/model");
  var export9 = /* @__PURE__ */ sharedExport(shared, "isNamedByGuard");

  // client/src/features/hidden-content/hidden-content-init.ts
  (function(JE) {
    if (!installOnce(JE, "hidden-content-init")) return;
    "use strict";
    const internal = registry(JE, "hiddenContent");
    const {
      injectCSS,
      setupNativeObserver,
      filterAllNativeCards,
      resetFromUserConfig,
      isHidden,
      isHiddenByTmdbId,
      isHiddenOnSurface,
      hideItem,
      unhideItem,
      unhideTitle,
      confirmAndHide,
      getSettings,
      updateSettings,
      getAllHiddenItems,
      getHiddenCount,
      filterJellyseerrResults,
      filterCalendarEvents,
      filterRequestItems,
      filterNativeCards,
      showUndoToast,
      clearConfirmationSuppression,
      showManagementPanel,
      createItemCard,
      unhideAll,
      addLibraryHideButtons,
      removeLibraryHideButtons,
      refresh,
      takeStored,
      refreshNativeCardVisibility,
      markScopedHidden,
      flushPendingSave,
      fetchHiddenContentUsers,
      fetchUserHiddenItemsForAdmin,
      adminUnhideForUser,
      adminHideForUser
    } = internal;
    function start() {
      resetFromUserConfig();
      injectCSS();
      setupNativeObserver();
      if (getHiddenCount() > 0) filterAllNativeCards();
      JE.hiddenContent = {
        isLoadOk: internal.isLoadOk,
        isHidden,
        isHiddenByTmdbId,
        isHiddenOnSurface,
        hideItem,
        unhideItem,
        unhideTitle,
        confirmAndHide,
        getSettings,
        updateSettings,
        getAllHiddenItems,
        getHiddenCount,
        filterJellyseerrResults,
        filterCalendarEvents,
        filterRequestItems,
        filterNativeCards,
        showUndoToast,
        clearConfirmationSuppression,
        showManagementPanel,
        createItemCard,
        unhideAll,
        addLibraryHideButtons,
        removeLibraryHideButtons,
        refresh,
        markScopedHidden,
        flushPendingSave,
        // Admin-only cross-user visibility + editing
        fetchHiddenContentUsers,
        fetchUserHiddenItemsForAdmin,
        adminUnhideForUser,
        adminHideForUser
      };
      console.log(`🪼 Jellyfin Enhanced: Hidden Content initialized (${getHiddenCount()} items hidden)`);
      internal.askIfMissing();
    }
    JE.initializeHiddenContent = liveFeature(JE, {
      name: "hidden-content",
      config: ["HiddenContentEnabled"],
      documents: ["hiddenContent"],
      first: true,
      enabled: () => JE.pluginConfig?.HiddenContentEnabled !== false,
      start(undo) {
        start();
        undo(() => {
          Reflect.deleteProperty(JE, "hiddenContent");
          removeLibraryHideButtons();
          refreshNativeCardVisibility();
        });
        const guardChanged = () => {
          internal.guardChangedAt = Date.now();
          if (getAllHiddenItems().some(export9)) void refresh();
        };
        window.addEventListener("je:spoiler-state-changed", guardChanged);
        undo(() => {
          window.removeEventListener("je:spoiler-state-changed", guardChanged);
        });
        if (JE.initialized) {
          refreshNativeCardVisibility();
          internal.addLibraryHideButtons();
        }
        return (change) => {
          if (change.user || !change.stored.hiddenContent) return;
          const buttons = JSON.stringify(getSettings());
          takeStored(change.stored.hiddenContent);
          if (JSON.stringify(getSettings()) === buttons) return;
          removeLibraryHideButtons();
          internal.addLibraryHideButtons();
        };
      }
    });
    JE.live?.feature({
      name: "hidden-content-buttons-words",
      words: true,
      apply() {
        if (JE.hiddenContent) {
          removeLibraryHideButtons();
          internal.addLibraryHideButtons();
        }
      }
    });
  })(host.JellyfinEnhanced);
})();
})();
//# sourceMappingURL=hidden-content-init.js.map
