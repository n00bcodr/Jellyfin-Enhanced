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
  var export2 = /* @__PURE__ */ sharedExport(shared, "findBridge");

  // client/generated-shared/stub/client/src/features/bookmarks/lifetime.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/bookmarks/lifetime");
  var export0 = /* @__PURE__ */ sharedExport(shared2, "createLifetime");

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE, feature) {
    let started = false;
    return JE.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/src/features/bookmarks/library-init.ts
  var { ctx, host } = export1();
  function install(JE) {
    const lifetime = export0(ctx, "library-init");
    const setInterval = lifetime.interval;
    const internal = ctx.own.bookmarksLibrary = ctx.own.bookmarksLibrary || {};
    if (!JE?.pluginConfig?.BookmarksEnabled) return;
    const {
      hidePage,
      handleNavigation,
      handleViewShow,
      handleNavClick,
      renderIfSectionExists,
      redraw,
      clear,
      hookViewEvents
    } = internal;
    if (!hidePage || !handleNavigation || !handleViewShow || !handleNavClick || !renderIfSectionExists || !redraw || !clear || !hookViewEvents) throw new Error("Bookmarks library entry order invalid");
    const logPrefix = "🪼 Jellyfin Enhanced: Bookmarks Library:";
    function getJE() {
      return export2(host);
    }
    const start = liveFeature(JE, {
      name: "bookmarks-library",
      config: ["BookmarksEnabled", "BookmarksUseCustomTabs", "BookmarksUseNativeTab"],
      words: true,
      enabled: () => !!JE.pluginConfig?.BookmarksEnabled,
      start(undo) {
        const run = export0(ctx, "library-run");
        undo(run.dispose);
        undo(clear);
        undo(hidePage);
        run.listen(document, "click", handleNavClick);
        run.keep(JE.core.navigation.onViewPage((_view, _element, _hash, _itemPromise, rawEvent) => {
          if (rawEvent) handleViewShow(rawEvent);
        }));
        run.keep(JE.core.navigation.onNavigate(handleNavigation));
        handleNavigation();
        if (JE.pluginConfig?.BookmarksUseNativeTab) {
          JE.nativeTabs.register("bookmarks", JE.t("bookmarks_library_title"), (panel) => {
            const marker = document.createElement("div");
            marker.className = "sections bookmarks";
            panel.appendChild(marker);
          }, "location_on");
        }
        run.keep(JE.helpers.observeTabContainers("bookmarks-library-custom-tab", ".sections.bookmarks", renderIfSectionExists, { passMatches: true }));
        renderIfSectionExists();
        return (change) => {
          if (change.words) redraw();
        };
      }
    });
    const init = () => {
      console.log(`${logPrefix} Initializing (build id: ${Date.now()})...`);
      let attempts = 0;
      let checkReady;
      const check = () => {
        attempts += 1;
        if (attempts > 300) {
          clearInterval(checkReady);
          return false;
        }
        const je = getJE();
        const ready = !!(je && je.userConfig && je.bookmarks);
        if (attempts % 10 === 0 || attempts <= 5) {
          console.log(`${logPrefix} ready check #${attempts} (JE=${!!je}, userConfig=${!!(je && je.userConfig)}, bookmarks=${!!(je && je.bookmarks)})`);
        }
        if (ready) {
          clearInterval(checkReady);
          if (!host.JE && je) {
            host.JE = je;
          }
          hookViewEvents();
          start();
          console.log(`${logPrefix} ✓ Ready`);
          return true;
        }
        return false;
      };
      queueMicrotask(() => {
        if (!check()) checkReady = setInterval(check, 100);
      });
    };
    if (document.readyState === "loading") {
      lifetime.listen(document, "DOMContentLoaded", init);
    } else {
      init();
    }
  }
  install(ctx.core);
})();
})();
//# sourceMappingURL=bookmarks-library-init.js.map
