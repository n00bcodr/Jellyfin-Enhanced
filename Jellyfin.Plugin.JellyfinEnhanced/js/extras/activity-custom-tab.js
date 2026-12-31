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

  // client/src/features/activity/host.ts
  function activityHost() {
    const host = window, JE = host.JellyfinEnhanced;
    const ctx = JE && featureContext("activity", JE, {
      facades: ["activityPage", "initializeActivityIcons", "stopActivityIconsMonitoring"]
    });
    return { host, ctx, getApi: () => host.ApiClient, Emby: host.Emby };
  }

  // client/src/features/activity/activity-custom-tab.ts
  (function() {
    "use strict";
    const { ctx: context } = activityHost();
    if (!context) return;
    const ctx = context, JE = ctx.core;
    liveFeature(JE, {
      name: "activity-tab",
      answers: true,
      words: true,
      config: ["ActivityFeedEnabled", "ActivityFeedUseCustomTabs", "ActivityFeedUseNativeTab", "ActivityFeedShowActiveStreams", "ActivityFeedShowWatched", "ActivityFeedShowFavorited", "ActivityFeedShowReviewed", "ShowUserReviews", "ActiveStreamsEnabled"],
      enabled: () => !!JE.pluginConfig?.ActivityFeedEnabled && !!(JE.pluginConfig.ActivityFeedUseCustomTabs || JE.pluginConfig.ActivityFeedUseNativeTab),
      start(undo) {
        if (JE.pluginConfig?.ActivityFeedUseNativeTab) {
          JE.nativeTabs.register("activity", JE.t("activity_title") || "Activity", function(panel) {
            const marker = document.createElement("div");
            marker.className = "jellyfinenhanced activity";
            panel.appendChild(marker);
          }, "history");
        }
        const style = document.createElement("style");
        style.textContent = [
          ".backgroundContainer.withBackdrop:has(~ div #indexPage .tabContent.is-active .jellyfinenhanced.activity) {",
          "  background: rgba(var(--jf-palette-common-backgroundChannel, 0 0 0) / 0.7) !important;",
          "  opacity: 1 !important;",
          "}"
        ].join("\n");
        document.head.appendChild(style);
        undo(() => {
          style.remove();
        });
        let onScreen = false;
        const page = watchTabPage(JE, {
          id: "activity-custom-tab",
          selector: ".jellyfinenhanced.activity",
          childId: "je-activity-container-tab",
          show: (child, again) => {
            onScreen = true;
            ctx.own.activityPage?.injectStyles();
            ctx.own.activityPage?.renderForCustomTab(child, again);
          },
          hide: () => {
            onScreen = false;
            ctx.own.activityPage?.pause();
          }
        });
        undo(page);
        const marked = () => {
          page.update(!onScreen);
        };
        window.addEventListener("je:spoiler-watched-changed", marked);
        undo(() => {
          window.removeEventListener("je:spoiler-watched-changed", marked);
        });
        return (change) => {
          page.update(change.config.size > 0 || change.words);
        };
      }
    })();
  })();
})();
})();
//# sourceMappingURL=activity-custom-tab.js.map
