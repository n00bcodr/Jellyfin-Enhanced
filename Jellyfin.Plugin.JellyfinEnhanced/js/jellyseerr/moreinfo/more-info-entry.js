(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }

  // client/src/features/seerr/host-details.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Seerr details loaded before Jellyfin Enhanced");
    return host.JellyfinEnhanced;
  }
  var detailsContexts = /* @__PURE__ */ new WeakMap();
  function seerrDetailsContext(JE) {
    let ctx = detailsContexts.get(JE);
    if (!ctx) {
      ctx = featureContext("seerr", JE, {
        internalSlots: ["moreInfoModal", "seerrAsked"],
        internalsObject: () => JE.internals ?? (JE.internals = {})
      });
      detailsContexts.set(JE, ctx);
    }
    return ctx;
  }
  function moreInfoRegistry(JE) {
    const own = seerrDetailsContext(JE).own;
    return own.moreInfoModal ?? (own.moreInfoModal = { state: { currentModal: null } });
  }

  // client/src/features/seerr/details/moreinfo/more-info-entry.ts
  var GROUP = "seerr-more-info";
  var IDLE_TIMEOUT_MS = 2e3;
  (function() {
    "use strict";
    const JE = bridge();
    JE.jellyseerrMoreInfo ?? (JE.jellyseerrMoreInfo = {});
    const moreInfo = JE.jellyseerrMoreInfo;
    const { checkForUnrequestedSeasons } = moreInfoRegistry(JE);
    if (checkForUnrequestedSeasons) moreInfo.checkForUnrequestedSeasons = checkForUnrequestedSeasons;
    let latest = 0;
    const realOpen = () => moreInfo.open === open || moreInfo.open?.jeLazyGroup ? void 0 : moreInfo.open;
    async function open(...title) {
      const own = ++latest;
      await JE.loader?.ensure([GROUP]);
      if (own !== latest) return;
      const real = realOpen();
      if (real) return real.call(moreInfo, ...title);
      console.error(`🪼 Jellyfin Enhanced: 'jellyseerrMoreInfo.open' is not available (component group '${GROUP}' did not load).`);
      JE.toast?.(JE.t?.("page_load_failed") ?? "", void 0, { failed: true });
    }
    if (!realOpen()) moreInfo.open = open;
    const drop = () => {
      latest++;
    };
    const waiting = new AbortController();
    document.addEventListener("viewshow", drop, { signal: waiting.signal });
    JE.session?.onUserChange?.("jellyseerr-more-info-pending", drop);
    async function prefetchWhenIdle() {
      const { loader } = JE;
      if (!loader) return;
      await loader.settled();
      await new Promise((resolve) => {
        if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: IDLE_TIMEOUT_MS });
        else setTimeout(resolve, 0);
      });
      await loader.ensure([GROUP], { pace: "boot", prefetch: true });
      if (realOpen()) waiting.abort();
    }
    void prefetchWhenIdle();
  })();
})();
})();
//# sourceMappingURL=more-info-entry.js.map
