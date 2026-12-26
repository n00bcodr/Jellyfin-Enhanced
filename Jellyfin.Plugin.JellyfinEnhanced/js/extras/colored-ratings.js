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

  // client/generated-shared/stub/client/src/features/details-providers/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/details-providers/host");
  var export1 = /* @__PURE__ */ sharedExport(shared, "bridge");

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE2, feature) {
    let started = false;
    return JE2.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/src/features/details-providers/rating-domain.ts
  var RATING_MAPPINGS = {
    "NOT RATED": "NR",
    "NOT-RATED": "NR",
    "UNRATED": "NR",
    "NO RATING": "NR",
    "DE-0": "FSK-0",
    "DE-6": "FSK-6",
    "DE-12": "FSK-12",
    "DE-16": "FSK-16",
    "DE-18": "FSK-18",
    "FSK0": "FSK-0",
    "FSK6": "FSK-6",
    "FSK12": "FSK-12",
    "FSK16": "FSK-16",
    "FSK18": "FSK-18",
    "FSK 0": "FSK-0",
    "FSK 6": "FSK-6",
    "FSK 12": "FSK-12",
    "FSK 16": "FSK-16",
    "FSK 18": "FSK-18",
    "APPROVED": "APPROVED",
    "PASSED": "PASSED"
  };
  function normalizeRating(rating) {
    if (!rating) return "";
    const normalized = rating.replace(/\s+/g, " ").trim().toUpperCase();
    const mapped = Object.prototype.hasOwnProperty.call(RATING_MAPPINGS, normalized) ? RATING_MAPPINGS[normalized] : void 0;
    return mapped || rating.trim();
  }

  // client/src/features/details-providers/colored-ratings.ts
  var JE = export1("Colored ratings");
  var CONFIG = {
    targetSelector: ".mediaInfoOfficialRating",
    attributeName: "rating",
    debounceDelay: 100,
    cssUrl: JE.cdn.url("je-css", "ratings.css"),
    cssId: "jellyfin-ratings-style"
  };
  var before = /* @__PURE__ */ new WeakMap();
  var debounceTimer = null;
  var running = false;
  function injectCSS() {
    if (document.getElementById(CONFIG.cssId)) return;
    try {
      const linkElement = document.createElement("link");
      linkElement.id = CONFIG.cssId;
      linkElement.rel = "stylesheet";
      linkElement.type = "text/css";
      linkElement.href = CONFIG.cssUrl;
      document.head.appendChild(linkElement);
    } catch (error) {
      console.error("🪼 Jellyfin Enhanced: Failed to inject ratings CSS", error);
    }
  }
  function processRatingElements() {
    if (!running) return;
    try {
      document.querySelectorAll(CONFIG.targetSelector).forEach((element) => {
        const ratingText = element.textContent?.trim();
        if (!ratingText) return;
        const normalizedRating = normalizeRating(ratingText);
        if (element.getAttribute(CONFIG.attributeName) === normalizedRating) return;
        const was = before.get(element);
        const label = was?.label ?? !!element.getAttribute("aria-label"), title = was?.title ?? !!element.getAttribute("title");
        before.set(element, { text: ratingText, label, title });
        element.setAttribute(CONFIG.attributeName, normalizedRating);
        if (normalizedRating.startsWith("FSK-")) element.textContent = normalizedRating;
        if (!label) element.setAttribute("aria-label", JE.t("age_rating_label", { rating: normalizedRating }));
        if (!title) element.setAttribute("title", JE.t("age_rating_tooltip", { rating: normalizedRating }));
      });
    } catch (error) {
      console.error("🪼 Jellyfin Enhanced: Error processing rating elements", error);
    }
  }
  function restoreRatingElements() {
    document.querySelectorAll(`${CONFIG.targetSelector}[${CONFIG.attributeName}]`).forEach((element) => {
      const was = before.get(element);
      if (was && element.textContent?.trim() === element.getAttribute(CONFIG.attributeName)) element.textContent = was.text;
      if (!was?.label) element.removeAttribute("aria-label");
      if (!was?.title) element.removeAttribute("title");
      element.removeAttribute(CONFIG.attributeName);
      before.delete(element);
    });
  }
  function debouncedProcess() {
    if (!running) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(processRatingElements, CONFIG.debounceDelay);
  }
  function setupMutationObserver(undo) {
    if (!window.MutationObserver) return;
    const callback = (mutations) => {
      for (const mutation of mutations) {
        if (mutation.type !== "childList") continue;
        for (const added of mutation.addedNodes) {
          if (added.nodeType === Node.ELEMENT_NODE) {
            debouncedProcess();
            return;
          }
        }
        const target = mutation.target;
        if (target instanceof Element && (target.matches(CONFIG.targetSelector) || target.closest(CONFIG.targetSelector))) {
          debouncedProcess();
          return;
        }
      }
    };
    const helpers = JE.helpers;
    if (helpers?.onBodyMutation) {
      const watching = helpers.onBodyMutation("colored-ratings", callback, { outsideCards: true });
      undo(() => {
        watching?.unsubscribe();
      });
    } else {
      const native = new MutationObserver(callback);
      native.observe(document.body, { childList: true, subtree: true });
      undo(native);
    }
  }
  function watchNavigation(undo) {
    const helpers = JE.helpers;
    if (!helpers?.onNavigate) return;
    undo(helpers.onNavigate(() => {
      setTimeout(processRatingElements, 500);
    }));
    undo(helpers.onViewPage?.(debouncedProcess));
    const shown = () => {
      if (document.visibilityState === "visible") setTimeout(processRatingElements, 100);
    };
    document.addEventListener("visibilitychange", shown);
    undo(() => {
      document.removeEventListener("visibilitychange", shown);
    });
  }
  JE.initializeColoredRatings = liveFeature(JE, {
    name: "colored-ratings",
    config: ["ColoredRatingsEnabled"],
    words: true,
    enabled: () => Boolean(JE.pluginConfig?.ColoredRatingsEnabled),
    start(undo) {
      running = true;
      injectCSS();
      undo(() => {
        running = false;
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = null;
        restoreRatingElements();
        document.getElementById(CONFIG.cssId)?.remove();
      });
      processRatingElements();
      setupMutationObserver(undo);
      watchNavigation(undo);
    }
  });
  JE.normalizeOfficialRating = normalizeRating;
  JE.pauseRatingsPolling = () => {
  };
  JE.resumeRatingsPolling = debouncedProcess;
})();
})();
//# sourceMappingURL=colored-ratings.js.map
