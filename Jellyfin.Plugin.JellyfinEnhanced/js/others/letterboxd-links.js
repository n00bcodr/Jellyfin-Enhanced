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

  // client/generated-shared/stub/client/src/features/details-providers/page.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/details-providers/page");
  var export12 = /* @__PURE__ */ sharedExport(shared2, "hashItemId");
  var export3 = /* @__PURE__ */ sharedExport(shared2, "lookupItem");
  var export5 = /* @__PURE__ */ sharedExport(shared2, "sessionLease");
  var export6 = /* @__PURE__ */ sharedExport(shared2, "visibleDetailPage");

  // client/generated-shared/stub/client/src/features/shared/details-drawn.ts
  var shared3 = /* @__PURE__ */ sharedModule("features/shared/details-drawn");
  var export32 = /* @__PURE__ */ sharedExport(shared3, "onDetailsDrawn");
  var export4 = /* @__PURE__ */ sharedExport(shared3, "onDetailsRedrawn");

  // client/src/features/shared/external-link-size.ts
  function externalLinkIconSize(fallback = 18) {
    const native = document.querySelector("#itemDetailPage:not(.hide) .itemExternalLinks")?.querySelector("a:not(.letterboxd-link):not(.seerr-link):not(.arr-link):not(.arr-tag-link)");
    if (!native) return fallback;
    const { paddingTop, paddingBottom, borderTopWidth, borderBottomWidth } = getComputedStyle(native);
    const around = [paddingTop, paddingBottom, borderTopWidth, borderBottomWidth].reduce((sum, width) => sum + parseFloat(width), 0);
    const height = native.getBoundingClientRect().height - (Number.isFinite(around) ? around : 0);
    return Number.isFinite(height) && height > 0 ? height : fallback;
  }

  // client/src/features/shared/flat-link.ts
  var flatLink = (link) => `[data-je-metadata-icons] .itemExternalLinks > ${link} { background: none !important; padding: 0 !important; border-radius: 0 !important; }`;

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE2, feature) {
    let started = false;
    return JE2.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/generated-shared/stub/client/src/features/details-providers/links.ts
  var shared4 = /* @__PURE__ */ sharedModule("features/details-providers/links");
  var export0 = /* @__PURE__ */ sharedExport(shared4, "externalLink");
  var export2 = /* @__PURE__ */ sharedExport(shared4, "pathSegment");
  var export42 = /* @__PURE__ */ sharedExport(shared4, "removeLinks");

  // client/generated-shared/stub/client/src/features/details-providers/wire.ts
  var shared5 = /* @__PURE__ */ sharedModule("features/details-providers/wire");
  var export13 = /* @__PURE__ */ sharedExport(shared5, "decodeDetailsItem");

  // client/src/features/details-providers/letterboxd-links.ts
  var JE = export1("Letterboxd links");
  function personSlug(name) {
    if (!name) return null;
    const slug = name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    return slug || null;
  }
  function startLetterboxdLinks(undo) {
    const logPrefix = "🪼 Jellyfin Enhanced: Letterboxd Links:";
    let stopped = false;
    let isAddingLinks = false;
    let rescan = false;
    const processedItemIds = /* @__PURE__ */ new Set();
    let lastVisibleItemId = null;
    undo(JE.session?.onUserChange("letterboxd-links", () => {
      processedItemIds.clear();
      lastVisibleItemId = null;
    }));
    const LETTERBOXD_ICON_URL = JE.cdn.selfhst("svg/letterboxd.svg");
    const styleId = "letterboxd-links-styles";
    if (!document.getElementById(styleId)) {
      const style = document.createElement("style");
      style.id = styleId;
      style.textContent = `
                .letterboxd-link-icon::before {
                    content: "";
                    display: inline-block;
                    width: var(--je-icon-size, 25px);
                    height: var(--je-icon-size, 25px);
                    background-image: url(${LETTERBOXD_ICON_URL});
                    background-size: contain;
                    background-repeat: no-repeat;
                    vertical-align: middle;
                    margin-right: 5px;
                }
                ${flatLink(".letterboxd-link-icon")}
                [data-je-metadata-icons] .itemExternalLinks > .letterboxd-link-icon::before { margin-right: 0; }
            `;
      document.head.appendChild(style);
      undo(() => {
        style.remove();
      });
    }
    function createLinkButton(label, url) {
      const button = export0(JE.helpers, url, { title: label });
      if (JE.pluginConfig?.ShowLetterboxdLinkAsText) {
        button.textContent = label;
        button.classList.add("button-link", "emby-button", "letterboxd-link");
      } else {
        button.classList.add("button-link", "emby-button", "letterboxd-link", "letterboxd-link-icon");
        button.style.setProperty("--je-icon-size", `${externalLinkIconSize()}px`);
      }
      return button;
    }
    async function addLetterboxdLinks() {
      if (isAddingLinks) {
        rescan = true;
        return;
      }
      const visiblePage = export6();
      if (!visiblePage) return;
      const itemId = export12();
      if (!itemId) return;
      if (processedItemIds.has(itemId)) return;
      if (lastVisibleItemId && lastVisibleItemId !== itemId) processedItemIds.clear();
      lastVisibleItemId = itemId;
      const anchorElement = visiblePage.querySelector(".itemExternalLinks");
      export42("#itemDetailPage.hide .letterboxd-link");
      if (!anchorElement || anchorElement.querySelector(".letterboxd-link")) return;
      isAddingLinks = true;
      const session = export5(JE.session);
      try {
        const item = export13(await export3(JE.helpers, itemId, false));
        if (stopped || export12() !== itemId || !anchorElement.isConnected || export6() !== visiblePage || !session()) return;
        if (!item?.Type) return;
        if (item.Type !== "Movie" && item.Type !== "Person") {
          console.log(`${logPrefix} Skipping ${item.Type} - Letterboxd links not supported.`);
          processedItemIds.add(itemId);
          return;
        }
        let letterboxdUrl;
        if (item.Type === "Person") {
          const slug = personSlug(item.Name);
          if (!slug) {
            console.log(`${logPrefix} Could not derive a Letterboxd slug for ${item.Name}.`);
            processedItemIds.add(itemId);
            return;
          }
          letterboxdUrl = `https://letterboxd.com/actor/${slug}`;
        } else {
          const imdbId = item.ProviderIds.Imdb;
          if (!imdbId) {
            console.log(`${logPrefix} No IMDb ID found for ${item.Type}.`);
            processedItemIds.add(itemId);
            return;
          }
          letterboxdUrl = `https://letterboxd.com/imdb/${export2(imdbId)}`;
        }
        anchorElement.appendChild(document.createTextNode(" "));
        anchorElement.appendChild(createLinkButton("Letterboxd", letterboxdUrl));
      } catch (err) {
        console.error(`${logPrefix} Error adding Letterboxd link:`, err);
      } finally {
        isAddingLinks = false;
        if (rescan) {
          rescan = false;
          scheduleLetterboxdLinks();
        }
      }
    }
    let processingLetterboxd = false;
    function scheduleLetterboxdLinks() {
      if (processingLetterboxd || stopped) return;
      processingLetterboxd = true;
      const run = () => {
        processingLetterboxd = false;
        if (!stopped) void addLetterboxdLinks();
      };
      if (typeof requestIdleCallback !== "undefined") requestIdleCallback(run, { timeout: 500 });
      else setTimeout(run, 100);
    }
    undo(export4(JE.helpers, "letterboxd-links", scheduleLetterboxdLinks));
    undo(export32(JE.helpers, () => {
      void addLetterboxdLinks();
    }));
    undo(() => {
      stopped = true;
      export42(".letterboxd-link");
    });
  }
  JE.initializeLetterboxdLinksScript = liveFeature(JE, {
    name: "letterboxd-links",
    config: ["LetterboxdEnabled", "ShowLetterboxdLinkAsText"],
    enabled: () => !!JE.pluginConfig?.LetterboxdEnabled,
    start: startLetterboxdLinks
  });
})();
})();
//# sourceMappingURL=letterboxd-links.js.map
