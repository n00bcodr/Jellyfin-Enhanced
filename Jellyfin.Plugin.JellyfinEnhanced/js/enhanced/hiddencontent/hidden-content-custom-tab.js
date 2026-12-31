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

  // client/src/features/hidden-content/host.ts
  var browser = window;
  if (!browser.JellyfinEnhanced || !browser.ApiClient) throw new Error("Hidden Content host unavailable");
  var host = { JellyfinEnhanced: browser.JellyfinEnhanced, Dashboard: browser.Dashboard };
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

  // client/src/features/hidden-content/hidden-content-custom-tab.ts
  (function() {
    "use strict";
    const JE = host.JellyfinEnhanced;
    if (!installOnce(JE, "hidden-content-custom-tab")) return;
    liveFeature(JE, {
      name: "hidden-content-tab",
      config: ["HiddenContentEnabled", "HiddenContentUseCustomTabs", "HiddenContentUseNativeTab"],
      enabled: () => !!JE.pluginConfig?.HiddenContentEnabled && !!(JE.pluginConfig.HiddenContentUseCustomTabs || JE.pluginConfig.HiddenContentUseNativeTab),
      start(undo) {
        if (JE.pluginConfig?.HiddenContentUseNativeTab) {
          JE.nativeTabs.register("hidden-content", JE.t("hidden_content_manage_title") || "Hidden Content", function(panel) {
            var marker = document.createElement("div");
            marker.className = "jellyfinenhanced hidden-content";
            panel.appendChild(marker);
          }, "remove_red_eye");
        }
        var style = document.createElement("style");
        style.textContent = [
          ".jellyfinenhanced.hidden-content {",
          "  padding: 12px 3vw;",
          "}",
          ".backgroundContainer.withBackdrop:has(~ div #indexPage .tabContent.is-active .jellyfinenhanced.hidden-content) {",
          "  background: rgba(var(--jf-palette-common-backgroundChannel, 0 0 0) / 0.7) !important;",
          "  opacity: 1 !important;",
          "}"
        ].join("\n");
        document.head.appendChild(style);
        undo(() => {
          style.remove();
        });
        undo(watchTabPage(JE, {
          id: "hidden-content-custom-tab",
          selector: ".jellyfinenhanced.hidden-content",
          childId: "je-hidden-content-container-tab",
          show: (child) => {
            JE.hiddenContentPage?.renderForCustomTab?.(child);
          }
        }));
        return () => void 0;
      }
    })();
  })();
})();
})();
//# sourceMappingURL=hidden-content-custom-tab.js.map
