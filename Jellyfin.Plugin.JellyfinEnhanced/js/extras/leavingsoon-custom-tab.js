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

  // client/generated-shared/stub/client/src/features/media-tags/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/media-tags/host");
  var export5 = /* @__PURE__ */ sharedExport(shared, "tagRuntimeHost");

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

  // client/src/features/media-tags/leaving-soon/leaving-soon-custom-tab.ts
  function mountLeavingSoonTab(JE) {
    liveFeature(JE, {
      name: "leaving-soon-tab",
      words: true,
      config: ["LeavingSoonPageEnabled", "LeavingSoonPageUseCustomTabs", "LeavingSoonPageUseNativeTab"],
      enabled: () => JE.pluginConfig?.LeavingSoonPageEnabled === true && (JE.pluginConfig.LeavingSoonPageUseCustomTabs === true || JE.pluginConfig.LeavingSoonPageUseNativeTab === true),
      start(undo) {
        if (JE.pluginConfig?.LeavingSoonPageUseNativeTab === true) {
          JE.nativeTabs?.register("leavingsoon", JE.t("leavingsoon_title") || "Leaving Soon", (panel) => {
            const marker = document.createElement("div");
            marker.className = "jellyfinenhanced leavingsoon";
            panel.appendChild(marker);
          }, "auto_delete");
        }
        JE.core.ui?.injectCss?.("je-leavingsoon-tab", [
          ".backgroundContainer.withBackdrop:has(~ div #indexPage .tabContent.is-active .jellyfinenhanced.leavingsoon) {",
          "  background: rgba(var(--jf-palette-common-backgroundChannel, 0 0 0) / 0.7) !important;",
          "  opacity: 1 !important;",
          "}"
        ].join("\n"));
        const page = watchTabPage(JE, {
          id: "leavingsoon-custom-tab",
          selector: ".jellyfinenhanced.leavingsoon",
          childId: "je-leavingsoon-container-tab",
          show: (child, again) => {
            JE.leavingSoonPage?.renderForCustomTab(child, again);
          },
          hide: () => {
            JE.leavingSoonPage?.stopPolling();
          }
        });
        undo(page);
        return (change) => {
          if (change.words) page.update(true);
        };
      }
    })();
  }

  // client/src/features/media-tags/leaving-soon/leaving-soon-custom-tab-entry.ts
  mountLeavingSoonTab(export5());
})();
})();
//# sourceMappingURL=leavingsoon-custom-tab.js.map
