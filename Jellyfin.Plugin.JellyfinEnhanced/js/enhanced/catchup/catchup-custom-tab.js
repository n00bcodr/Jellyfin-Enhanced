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

  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }

  // client/src/features/catchup/host.ts
  function catchupHost() {
    const host = window, JE = host.JellyfinEnhanced;
    const ctx = JE && featureContext("catchup", JE, {
      facades: ["catchUpPage"],
      internalSlots: ["catchUp"],
      internalsObject: () => JE.internals ?? (JE.internals = {})
    });
    return { host, ctx, getApi: () => host.ApiClient, Emby: host.Emby };
  }

  // client/src/features/catchup/catchup-custom-tab.ts
  (function() {
    "use strict";
    const { ctx: context } = catchupHost();
    if (!context) return;
    const ctx = context, JE = ctx.core;
    liveFeature(JE, {
      name: "catchup-tab",
      words: true,
      config: ["CatchUpEnabled", "CatchUpUseCustomTabs", "CatchUpUseNativeTab"],
      enabled: () => !!JE.pluginConfig?.CatchUpEnabled && !!(JE.pluginConfig.CatchUpUseCustomTabs || JE.pluginConfig.CatchUpUseNativeTab),
      start(undo) {
        if (JE.pluginConfig?.CatchUpUseNativeTab) {
          JE.nativeTabs.register("catchup", JE.t("catchup_title") || "Catch Up", (panel) => {
            const marker = document.createElement("div");
            marker.className = "jellyfinenhanced catchup";
            panel.appendChild(marker);
          }, "style");
        }
        const style = document.createElement("style");
        style.textContent = [
          ".backgroundContainer.withBackdrop:has(~ div #indexPage .tabContent.is-active .jellyfinenhanced.catchup) {",
          "  background: rgba(var(--jf-palette-common-backgroundChannel, 0 0 0) / 0.7) !important;",
          "  opacity: 1 !important;",
          "}"
        ].join("\n");
        document.head.appendChild(style);
        undo(() => {
          style.remove();
        });
        const page = watchTabPage(JE, {
          id: "catchup-custom-tab",
          selector: ".jellyfinenhanced.catchup",
          childId: "je-catchup-container-tab",
          show: (child) => {
            ctx.own.catchUpPage?.renderPage(child);
          },
          // The deck's keys and the administrators' feed belong to the page while it is on screen.
          hide: () => {
            ctx.own.catchUp?.deck?.dispose();
          }
        });
        undo(page);
        return (change) => {
          if (change.words) page.update(true);
        };
      }
    })();
  })();
})();
})();
//# sourceMappingURL=catchup-custom-tab.js.map
