(() => {
"use strict";
(() => {
  // client/src/features/seerr/origin.ts
  function text(read) {
    try {
      const value = read();
      return typeof value === "string" && value ? value : null;
    } catch {
      return null;
    }
  }
  function captureOrigin(host) {
    const session = host.JE.session;
    const epoch = session?.getEpoch?.() ?? null;
    const user = () => text(() => host.apiClient()?.getCurrentUserId?.());
    const server = () => text(() => {
      const client = host.apiClient();
      const id = client?.serverId;
      return typeof id === "function" ? Reflect.apply(id, client, []) : id;
    });
    const startClient = host.apiClient();
    const root = () => text(() => host.apiClient()?.getUrl("/"));
    const token = () => text(() => host.apiClient()?.accessToken?.());
    const startRoot = root();
    const startToken = token();
    const startUser = user();
    const startServer = server();
    return {
      epoch,
      current: () => host.apiClient() === startClient && root() === startRoot && token() === startToken && (epoch === null || session?.isCurrent?.(epoch) !== false) && user() === startUser && server() === startServer
    };
  }

  // client/src/features/seerr/host-details.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Seerr details loaded before Jellyfin Enhanced");
    return host.JellyfinEnhanced;
  }
  function apiClient() {
    const host = window;
    if (!host.ApiClient) throw new Error("Jellyfin ApiClient unavailable");
    return host.ApiClient;
  }
  function translator(JE2) {
    return (key, fallback = "", params) => {
      const text2 = params ? JE2.t?.(key, params) : JE2.t?.(key);
      return text2 || fallback;
    };
  }
  function identityLease(JE2) {
    const host = window;
    return captureOrigin({ JE: JE2, apiClient: () => host.ApiClient }).current;
  }
  var SEERR_LOG = "🪼 Jellyfin Enhanced:";

  // client/src/features/seerr/details/domain/json.ts
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function record(value) {
    return isRecord(value) ? value : null;
  }

  // client/src/features/seerr/details/domain/links.ts
  function seerrPage(base, mediaType, tmdbId) {
    return `${base}/${mediaType}/${tmdbId}`;
  }

  // client/src/features/shared/host.ts
  function bridge2() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize first");
    return host.JellyfinEnhanced;
  }

  // client/src/features/shared/details-drawn.ts
  function visibleDetailPage() {
    return document.querySelector("#itemDetailPage:not(.hide)");
  }
  function isDrawn(page) {
    const title = page.querySelector(".nameContainer");
    return !title || title.childElementCount > 0;
  }
  function whenDrawn(page) {
    const title = page.querySelector(".nameContainer");
    if (!title || isDrawn(page)) return Promise.resolve();
    return new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        if (!isDrawn(page)) return;
        observer.disconnect();
        resolve();
      });
      observer.observe(title, { childList: true });
    });
  }
  function onDetailsDrawn(helpers, place, enabled = () => true, ended = () => {
  }) {
    let unregister;
    const stop = () => unregister?.();
    const shown = async (opening = true) => {
      if (!enabled()) {
        stop();
        ended();
        return;
      }
      const page = visibleDetailPage();
      if (!page) return;
      await whenDrawn(page);
      if (visibleDetailPage() === page) place(page, opening);
    };
    let late = bridge2().initialized === true;
    unregister = helpers.onViewPage(() => {
      void shown(!late);
    }, { pages: null, fetchItem: false, immediate: true });
    late = false;
    return stop;
  }
  function onDetailsRedrawn(helpers, name, redrawn) {
    let listening = null;
    const follow = () => {
      if (/^#!?\/?details(?:[/?]|$)/i.test(window.location.hash) === !!listening) return;
      if (listening) {
        listening();
        listening = null;
        return;
      }
      const subscription = helpers.onBodyMutation?.(name, redrawn, { outsideCards: true });
      listening = () => {
        subscription?.unsubscribe();
      };
    };
    const unfollow = helpers.onNavigate?.(follow);
    follow();
    return () => {
      unfollow?.();
      listening?.();
      listening = null;
    };
  }

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element = create.call(document, tag, is);
    if (element.getAttribute("is") !== is) element.setAttribute("is", is);
    return element;
  }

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

  // client/src/features/seerr/details/seerr-detail-link-entry.ts
  var JE = bridge();
  var t = translator(JE);
  var logPrefix = `${SEERR_LOG} Seerr Detail Link:`;
  var STYLE_ID = "seerr-detail-link-styles";
  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
                .seerr-link-img {
                    width: 25px;
                    height: 25px;
                    display: block;
                    object-fit: contain;
                }
                ${flatLink(".seerr-link")}
            `;
    document.head.appendChild(style);
  }
  function tmdbIdFromLinks(context) {
    for (const link of context.querySelectorAll(".itemExternalLinks a, .externalIdLinks a")) {
      const { href } = link;
      if (href.includes("themoviedb.org/movie/")) return /\/movie\/(\d+)/.exec(href)?.[1] ?? null;
      if (href.includes("themoviedb.org/tv/")) return /\/tv\/(\d+)/.exec(href)?.[1] ?? null;
    }
    return null;
  }
  var linkAsText = () => !!JE.pluginConfig?.JellyseerrShowDetailPageLinkAsText && !JE.pluginConfig.MetadataIconsEnabled;
  function linkTarget() {
    const useMoreInfoModal = !!JE.pluginConfig?.JellyseerrUseMoreInfoModal || !!JE.core?.ui?.isTvLayout?.();
    const base = JE.jellyseerrAPI?.resolveJellyseerrBaseUrl?.() ?? "";
    return useMoreInfoModal || base ? { useMoreInfoModal, base } : null;
  }
  function createSeerrLink(tmdbId, mediaType, iconUrl) {
    const target = linkTarget();
    if (!target) return null;
    const { useMoreInfoModal, base } = target;
    const button = createCustomElement("a", "emby-linkbutton");
    button.classList.add("button-link", "emby-button", "seerr-link");
    if (linkAsText()) {
      button.textContent = "Seerr";
    } else {
      const image = document.createElement("img");
      image.src = iconUrl;
      image.alt = "Seerr";
      image.className = "seerr-link-img";
      const size = externalLinkIconSize();
      image.style.width = `${size}px`;
      image.style.height = `${size}px`;
      button.appendChild(image);
    }
    const title = t("jellyseerr_card_view_on_jellyseerr", "View on Seerr");
    if (useMoreInfoModal) {
      button.href = "#";
      button.title = title;
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (typeof JE.jellyseerrMoreInfo?.open === "function") void JE.jellyseerrMoreInfo.open(tmdbId, mediaType);
        else console.warn(`${logPrefix} more-info modal not available`);
      });
      return button;
    }
    button.href = seerrPage(base, mediaType, tmdbId);
    button.target = "_blank";
    button.rel = "noopener noreferrer";
    button.title = title;
    return button;
  }
  function removeLink(link) {
    if (link.previousSibling?.nodeType === Node.TEXT_NODE) link.previousSibling.remove();
    link.remove();
  }
  var removeLinks = (within) => {
    document.querySelectorAll(`${within}.seerr-link`).forEach(removeLink);
  };
  function startDetailLink(undo) {
    console.log(`${logPrefix} Initializing...`);
    const iconUrl = JE.cdn?.selfhst("svg/seerr.svg") ?? "";
    const titles = /* @__PURE__ */ new WeakMap();
    let stopped = false;
    let adding = false;
    let wanted = false;
    let debounceTimer;
    let noTitle = null;
    injectStyles();
    async function addSeerrLink() {
      if (adding) {
        wanted = true;
        return;
      }
      const visiblePage = visibleDetailPage();
      if (!visiblePage) return;
      const anchor = visiblePage.querySelector(".itemExternalLinks");
      removeLinks("#itemDetailPage.hide ");
      if (!anchor || anchor.querySelector(".seerr-link")) return;
      const hashAtStart = window.location.hash;
      const sameAccount = identityLease(JE);
      const stillValid = () => !stopped && document.contains(anchor) && !anchor.closest("#itemDetailPage.hide") && window.location.hash === hashAtStart && sameAccount();
      adding = true;
      try {
        const itemId = new URLSearchParams(window.location.hash.split("?")[1]).get("id");
        if (!itemId || itemId === noTitle || !tmdbIdFromLinks(visiblePage) || !linkTarget()) return;
        const client = apiClient();
        const item = record(JE.helpers?.getItemCached ? await JE.helpers.getItemCached(itemId) : await client.getItem(client.getCurrentUserId() ?? "", itemId));
        if (!stillValid() || anchor.querySelector(".seerr-link")) return;
        if (item?.Type !== "Movie" && item?.Type !== "Series") {
          if (item) noTitle = itemId;
          return;
        }
        const tmdbId = tmdbIdFromLinks(visiblePage);
        if (!tmdbId) return;
        const mediaType = item.Type === "Movie" ? "movie" : "tv";
        const link = createSeerrLink(tmdbId, mediaType, iconUrl);
        if (!link) return;
        titles.set(link, { tmdbId, mediaType });
        anchor.appendChild(document.createTextNode(linkAsText() ? ", " : " "));
        anchor.appendChild(link);
      } finally {
        adding = false;
        if (wanted) {
          wanted = false;
          if (!stopped) place();
        }
      }
    }
    const place = () => {
      addSeerrLink().catch((error) => console.warn(`${logPrefix} Could not add the link:`, error));
    };
    if (JE.helpers) undo(onDetailsRedrawn(JE.helpers, "seerr-detail-link", () => {
      clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(place, 100);
    }));
    if (JE.core?.navigation) undo(onDetailsDrawn(JE.core.navigation, place));
    undo(() => {
      stopped = true;
      clearTimeout(debounceTimer);
      removeLinks("");
      document.getElementById(STYLE_ID)?.remove();
    });
    console.log(`${logPrefix} Initialized successfully`);
    return () => {
      for (const link of document.querySelectorAll(".seerr-link")) {
        const title = titles.get(link);
        if (!title) continue;
        const now = createSeerrLink(title.tmdbId, title.mediaType, iconUrl);
        if (!now) {
          removeLink(link);
          continue;
        }
        titles.set(now, title);
        if (link.previousSibling?.nodeType === Node.TEXT_NODE) link.previousSibling.nodeValue = linkAsText() ? ", " : " ";
        const focused = document.activeElement === link;
        link.replaceWith(now);
        if (focused) now.focus();
      }
      place();
    };
  }
  JE.initializeSeerrDetailLinkScript = liveFeature(JE, {
    name: "seerr-detail-link",
    answers: true,
    words: true,
    config: ["JellyseerrEnabled", "JellyseerrShowDetailPageLink", "JellyseerrShowDetailPageLinkAsText", "JellyseerrUseMoreInfoModal", "JellyseerrUrlMappings", "MetadataIconsEnabled"],
    enabled: () => !!JE.pluginConfig?.JellyseerrEnabled && !!JE.pluginConfig.JellyseerrShowDetailPageLink,
    start: startDetailLink
  });
})();
})();
//# sourceMappingURL=seerr-detail-link.js.map
