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

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE, feature) {
    let started = false;
    return JE.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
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
  var isHomeAddress = (hash) => /^(?:#!?\/home(?:\.html)?(?:[?#].*)?)?$/.test(hash);
  var KEEP_MS = 30 * 6e4;
  function watchTabPage(JE, page) {
    let child = null;
    let shown = false;
    let leftAt = 0;
    let ended = false;
    let outdated = false;
    const drop = () => {
      child?.replaceChildren();
      child?.remove();
      child = null;
    };
    const leave = () => {
      if (!shown) return;
      shown = false;
      leftAt = Date.now();
      page.hide?.();
      if (outdated) drop();
    };
    const forget = () => {
      drop();
      leave();
    };
    const outdate = () => {
      outdated = true;
      if (!shown) drop();
    };
    const reconcile = (matches) => {
      const container = isHomeAddress(window.location.hash) ? findActiveTabContainer(JE.helpers, page.selector, matches) : null;
      if (!container) {
        leave();
        return;
      }
      if (ended || shown && child?.parentElement === container) return;
      const reading = JE.live?.kept.known?.ready;
      if (reading) {
        void reading.then(() => {
          reconcile();
        });
        return;
      }
      const again = child !== null && !outdated && (shown || Date.now() - leftAt < KEEP_MS);
      if (!child || !again) {
        child = document.createElement("div");
        child.id = page.childId;
      }
      outdated = false;
      if (child.parentElement !== container) container.replaceChildren(child);
      container.classList.remove("hide");
      container.style.display = "";
      shown = true;
      page.show(child, again);
    };
    const onAddress = () => {
      reconcile();
    };
    window.addEventListener("hashchange", onAddress);
    window.addEventListener("je:spoiler-state-changed", outdate);
    const stopListening = JE.session?.onUserChange?.(page.id, forget);
    const watcher = JE.helpers?.observeTabContainers?.(page.id, page.selector, reconcile, { passMatches: true });
    reconcile();
    return { update(anew) {
      if (anew) {
        outdate();
        if (!shown) return;
        leave();
        reconcile();
      } else if (shown && child) page.show(child, true);
    }, teardown() {
      ended = true;
      window.removeEventListener("hashchange", onAddress);
      window.removeEventListener("je:spoiler-state-changed", outdate);
      if (typeof stopListening === "function") stopListening();
      if (typeof watcher === "function") watcher();
      else if (typeof watcher === "object" && watcher !== null && "teardown" in watcher && typeof watcher.teardown === "function") watcher.teardown();
      forget();
    } };
  }

  // client/generated-shared/stub/client/src/features/downloads/runtime.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/downloads/runtime");
  var export02 = /* @__PURE__ */ sharedExport(shared2, "runtime");

  // client/src/features/downloads/custom-tab.ts
  function install(deps) {
    const { JE, ctx } = deps;
    const life = export02(deps);
    if (life.installed.has("custom-tab")) return;
    life.installed.add("custom-tab");
    liveFeature(JE, {
      name: "requests-tab",
      config: ["DownloadsPageEnabled", "DownloadsUseCustomTabs", "DownloadsUseNativeTab"],
      enabled: () => !!JE.pluginConfig?.DownloadsPageEnabled && !!(JE.pluginConfig.DownloadsUseCustomTabs || JE.pluginConfig.DownloadsUseNativeTab),
      start(undo) {
        if (JE.pluginConfig?.DownloadsUseNativeTab) {
          JE.nativeTabs.register("requests", JE.t("requests_requests") || "Requests", function(panel) {
            var marker = document.createElement("div");
            marker.className = "jellyfinenhanced requests";
            panel.appendChild(marker);
          }, "download");
        }
        var style = document.createElement("style");
        style.textContent = [
          ".jellyfinenhanced.requests {",
          "  padding: 12px 3vw;",
          "}",
          ".backgroundContainer.withBackdrop:has(~ div #indexPage .tabContent.is-active .jellyfinenhanced.requests) {",
          "  background: rgba(var(--jf-palette-common-backgroundChannel, 0 0 0) / 0.7) !important;",
          "  opacity: 1 !important;",
          "}"
        ].join("\n");
        document.head.appendChild(style);
        undo(() => {
          style.remove();
        });
        const watch = watchTabPage(JE, {
          id: "arr-requests-custom-tab",
          selector: ".jellyfinenhanced.requests",
          childId: "je-downloads-container-tab",
          show: (child) => {
            ctx.own.downloadsPage.renderForCustomTab?.(child);
          },
          hide: () => {
            ctx.own.downloadsPage.stopPolling?.();
            if (ctx.own.downloadsPage._state) ctx.own.downloadsPage._state._customTabMode = false;
          }
        });
        undo(watch);
        life.cleanup(watch.teardown);
        return () => void 0;
      }
    })();
  }

  // client/src/features/downloads/custom-tab-entry.ts
  install(export0());
})();
})();
//# sourceMappingURL=requests-custom-tab.js.map
