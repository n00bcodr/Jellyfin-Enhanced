(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared5 = core.core?.featureContext;
    if (typeof shared5 !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared5(feature, core, slots);
  }
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/src/features/seerr/host-core.ts
  var coreContexts = /* @__PURE__ */ new WeakMap();
  function seerrCoreContext(JE) {
    let ctx = coreContexts.get(JE);
    if (!ctx) {
      ctx = featureContext("seerr", JE, {
        internalSlots: ["jellyseerrUi", "seerrAsked"],
        internalsObject: () => JE.internals || (JE.internals = {})
      });
      coreContexts.set(JE, ctx);
    }
    return ctx;
  }
  function seerrCoreHost() {
    const host = window;
    const JE = host.JellyfinEnhanced;
    if (!JE) throw new Error("Jellyfin Enhanced must be initialized before the Seerr core group");
    return { JE, window: host, document, apiClient: () => host.ApiClient, liveBridge: () => host.JellyfinEnhanced };
  }

  // client/generated-shared/stub/client/src/features/seerr/core/decode.ts
  var shared = /* @__PURE__ */ sharedModule("features/seerr/core/decode");
  var export20 = /* @__PURE__ */ sharedExport(shared, "isMediaItem");
  var export23 = /* @__PURE__ */ sharedExport(shared, "isRecord");
  var export24 = /* @__PURE__ */ sharedExport(shared, "isString");

  // client/generated-shared/stub/client/src/features/seerr/core/display.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/seerr/core/display");
  var export0 = /* @__PURE__ */ sharedExport(shared2, "analyzeSeasonStatuses");

  // client/src/features/seerr/core/runtime.ts
  var LOG_UI = "🪼 Jellyfin Enhanced: Seerr UI:";
  function groupInternals(JE) {
    const own = seerrCoreContext(JE).own;
    return own.jellyseerrUi || (own.jellyseerrUi = { state: { jellyseerrHoverPopover: null, jellyseerrHoverLock: false, active4KPopup: null } });
  }
  function firstInstall(JE, name) {
    const internals = groupInternals(JE);
    const installed = internals.installed || (internals.installed = /* @__PURE__ */ new Set());
    if (installed.has(name)) return false;
    installed.add(name);
    return true;
  }

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE, feature) {
    let started = false;
    return JE.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/generated-shared/stub/client/src/features/seerr/core/status.ts
  var shared3 = /* @__PURE__ */ sharedModule("features/seerr/core/status");
  var export1 = /* @__PURE__ */ sharedExport(shared3, "MEDIA");
  var export9 = /* @__PURE__ */ sharedExport(shared3, "isRequestable");

  // client/src/features/seerr/core/ask.ts
  var MEDIA_ASKED = "jellyseerr-media-asked";
  var askedOf = (own, mediaType, tmdbId, is4k) => own.seerrAsked?.find((asked) => asked.mediaType === mediaType && asked.is4k === is4k && asked.tmdbId === String(tmdbId));
  var isAsked = (...title) => !!askedOf(...title);
  var isWaiting = (...title) => askedOf(...title)?.waits === true;

  // client/generated-shared/stub/client/src/features/seerr/core/ui/icon-markup.ts
  var shared4 = /* @__PURE__ */ sharedModule("features/seerr/core/ui/icon-markup");
  var export02 = /* @__PURE__ */ sharedExport(shared4, "ICONS");

  // client/src/features/seerr/core/ui/asked-marks.ts
  var isTmdbId = (value) => /^\d+$/.test(value);
  function draw(element, mark) {
    const { className } = element, { display } = element.style, content = [...element.childNodes];
    const disabled = element instanceof HTMLButtonElement && element.disabled;
    mark();
    const marked = [element.innerHTML, element.className].join();
    return () => {
      if ([element.innerHTML, element.className].join() !== marked) return;
      element.replaceChildren(...content);
      element.className = className;
      element.style.display = display;
      if (element instanceof HTMLButtonElement) element.disabled = disabled;
    };
  }
  function installAskedMarks(host) {
    const { JE, document: document2 } = host;
    const internals = groupInternals(JE);
    const { own } = seerrCoreContext(JE);
    const icons = () => internals.icons ?? export02;
    const marked = /* @__PURE__ */ new Map();
    const keyOf = (mediaType, tmdbId, is4k) => `${mediaType}:${tmdbId}:${is4k}`;
    const keepOnCard = (control) => {
      control.closest(".jellyseerr-card")?.querySelector(".jellyseerr-poster-image")?.focus({ preventScroll: true });
    };
    function markIn(root, mediaType, tmdbId, is4k, before, drawn = false) {
      const mark = (element, change) => {
        if (!element) return;
        const takeBack = draw(element, () => {
          change(element);
        });
        if (before && (drawn && root.contains(element) || !before.has(element))) before.set(element, takeBack);
      };
      const waits = isWaiting(own, mediaType, tmdbId, is4k);
      for (const element of root.querySelectorAll(`[data-tmdb-id="${tmdbId}"]`)) {
        const button = element instanceof HTMLButtonElement && element.classList.contains("jellyseerr-request-button") ? element : null;
        const type = element.dataset.mediaType?.toLowerCase();
        if (type ? type !== mediaType : !button) continue;
        if (is4k) {
          const only = button?.dataset.action === "request4k" ? button : null;
          mark(only ?? button?.parentElement?.querySelector(".jellyseerr-split-arrow"), (control) => {
            const held = control === document2.activeElement;
            if (only) {
              only.innerHTML = `${icons().requested}<span>${JE.t("jellyseerr_btn_requested_4k")}</span>`;
              only.classList.replace("jellyseerr-button-request", "jellyseerr-button-pending");
            }
            control.classList.add("jellyseerr-4k-pending");
            control.disabled = true;
            if (held) keepOnCard(control);
          });
          continue;
        }
        mark(button, () => {
          if (!button) return;
          const held = button === document2.activeElement;
          button.innerHTML = waits ? `<span>${JE.t("jellyseerr_btn_requesting") || "Requesting"}</span><span class="jellyseerr-button-spinner"></span>` : `${icons().requested}<span>${JE.t("jellyseerr_btn_requested") || "Requested"}</span>`;
          button.classList.remove("jellyseerr-button-error");
          button.classList.toggle("jellyseerr-button-request", waits);
          button.classList.toggle("jellyseerr-button-pending", !waits);
          button.disabled = true;
          if (held) keepOnCard(button);
        });
        if (!waits) mark(element.closest(".jellyseerr-card")?.querySelector(".jellyseerr-status-badge"), (badge) => {
          badge.innerHTML = icons().requested;
          badge.className = "jellyseerr-status-badge status-requested";
          badge.style.display = "flex";
        });
      }
    }
    function markCardRequested(tmdbId, mediaType, is4k = false) {
      if (isTmdbId(tmdbId)) markIn(document2, mediaType.toLowerCase(), tmdbId, is4k, marked.get(keyOf(mediaType.toLowerCase(), tmdbId, is4k))?.before);
    }
    function markDrawn(root, { mediaType, id }) {
      if (!own.seerrAsked?.length) return;
      for (const is4k of [false, true]) {
        const marks = isAsked(own, mediaType, id, is4k) && marked.get(keyOf(mediaType, String(id), is4k));
        if (marks) markIn(root, mediaType, String(id), is4k, marks.before, true);
      }
    }
    async function readAgain({ mediaType, tmdbId, is4k, status: asked }) {
      if (!document2.querySelector(`.jellyseerr-card [data-tmdb-id="${tmdbId}"][data-media-type="${mediaType}"]`)) return;
      const api = JE.jellyseerrAPI;
      let details;
      try {
        details = await (mediaType === "tv" ? api?.fetchTvShowDetails : api?.fetchMovieDetails)?.call(api, tmdbId, { skipCache: true });
      } catch {
        return;
      }
      const info = export23(details) ? details.mediaInfo : null;
      if (!export20({ id: 1, mediaType, mediaInfo: info }) || !info) return;
      const { status, status4k, seasons, requests, downloadStatus, downloadStatus4k } = info;
      const now = (own2) => asked && export9(own2) ? asked : own2;
      const regular = export9(status) ? {} : { status };
      internals.titleChanged?.(mediaType, tmdbId, { seasons, requests, ...is4k ? { ...regular, status4k: now(status4k), downloadStatus4k } : { status: now(status), downloadStatus } });
    }
    function onAsked(event) {
      const detail = event.detail;
      const { mediaType, tmdbId, is4k, step, status } = detail, key = keyOf(mediaType, tmdbId, is4k);
      if (!isTmdbId(tmdbId)) return;
      if (step === "asked" || step === "sent") {
        const marks2 = marked.get(key) ?? { before: /* @__PURE__ */ new Map(), made: false };
        marked.set(key, marks2);
        if (step === "sent") {
          marks2.before.forEach((takeBack) => {
            takeBack();
          });
          marks2.before.clear();
        }
        markIn(document2, mediaType, tmdbId, is4k, marks2.before);
        return;
      }
      if (step === "unsure") {
        void readAgain(detail);
        return;
      }
      const marks = marked.get(key);
      if (isAsked(own, mediaType, tmdbId, is4k)) {
        if (marks && step === "made") marks.made = true;
        return;
      }
      marked.delete(key);
      if (step === "undone" && !marks?.made) marks?.before.forEach((takeBack) => {
        takeBack();
      });
      else if (mediaType === "movie") internals.titleChanged?.(mediaType, tmdbId, { [is4k ? "status4k" : "status"]: status ?? export1.PROCESSING });
      else void readAgain(detail);
    }
    function onRequested(event) {
      const detail = event instanceof CustomEvent ? event.detail : null;
      if (!export23(detail)) return;
      const { tmdbId, mediaType } = detail, is4k = detail.is4k === true;
      if (!export24(tmdbId) && typeof tmdbId !== "number" || !tmdbId || !export24(mediaType) || !mediaType) return;
      if (isAsked(own, mediaType, tmdbId, is4k)) return;
      markCardRequested(String(tmdbId), mediaType, is4k);
      if (mediaType === "movie") internals.titleChanged?.(mediaType, String(tmdbId), { [is4k ? "status4k" : "status"]: export1.PROCESSING });
    }
    liveFeature(JE, {
      name: "seerr-asked-marks",
      config: ["JellyseerrEnabled"],
      enabled: () => JE.pluginConfig?.JellyseerrEnabled !== false,
      start(undo) {
        document2.addEventListener(MEDIA_ASKED, onAsked);
        document2.addEventListener("jellyseerr-media-requested", onRequested);
        undo(() => {
          document2.removeEventListener(MEDIA_ASKED, onAsked);
          document2.removeEventListener("jellyseerr-media-requested", onRequested);
          marked.clear();
        });
      }
    })();
    internals.markCardRequested = markCardRequested;
    internals.markDrawn = markDrawn;
  }

  // client/src/features/seerr/core/ui/placeholder-cards.ts
  function buildPlaceholderCards(count, cardClass) {
    const fragment = document.createDocumentFragment();
    const shape = cardClass === "portraitCard" ? "portrait" : "overflowPortrait";
    for (let index = 0; index < count; index++) {
      const card = document.createElement("div");
      card.className = `card ${cardClass} jellyseerr-card-placeholder`;
      card.setAttribute("aria-hidden", "true");
      card.innerHTML = `<div class="cardBox cardBox-bottompadded"><div class="cardScalable"><div class="cardPadder cardPadder-${shape}"></div></div><div class="cardText cardTextCentered cardText-first">&nbsp;</div><div class="cardText cardTextCentered cardText-secondary jellyseerr-meta">&nbsp;</div></div>`;
      fragment.appendChild(card);
    }
    return fragment;
  }

  // client/src/features/seerr/core/ui/search-row.ts
  var PRIMARY_CARD_TYPES = ["movie", "series"];
  var LONE_ROW_AFTER_MS = 1500;
  function createSearchRow({ JE, document: document2, window: window2 }) {
    let row = null;
    let watching = null;
    let alone = true;
    let aloneTimer = null;
    const isPrimarySection = (el) => {
      const typed = el?.classList.contains("verticalSection") ? el.querySelector("[data-type]") : null;
      return PRIMARY_CARD_TYPES.includes(typed?.dataset.type?.toLowerCase() ?? "");
    };
    const isMessageShown = (page, el) => {
      if (el.style.display === "none") return false;
      if (el.classList.contains("jellyseerr-native-message-hidden")) return true;
      const filtered = page.classList.contains("je-search-seerr");
      if (filtered) page.classList.remove("je-search-seerr");
      const shown = window2.getComputedStyle(el).display !== "none";
      if (filtered) page.classList.add("je-search-seerr");
      return shown;
    };
    function restoreMessage(root) {
      root.querySelectorAll(".jellyseerr-no-results-message").forEach((el) => el.remove());
      root.querySelectorAll(".jellyseerr-native-message-hidden").forEach((el) => el.classList.remove("jellyseerr-native-message-hidden"));
    }
    function standInFor(message, page, query) {
      message.classList.add("jellyseerr-native-message-hidden");
      let own = page.querySelector(".jellyseerr-no-results-message");
      if (!own) {
        own = document2.createElement("div");
        own.className = "noItemsMessage centerMessage jellyseerr-no-results-message";
      }
      const text = JE.t("jellyseerr_no_results_jellyfin", { query });
      if (own.textContent !== text) own.textContent = text;
      if (own.previousElementSibling !== message) message.after(own);
      return own;
    }
    function place(page) {
      if (!row) return;
      const { section, query, waiting } = row;
      const put = (move) => {
        section.querySelectorAll(".emby-scrollbuttons").forEach((arrows) => arrows.remove());
        move();
      };
      const show = (shown) => {
        if (section.style.display !== "none" !== shown) section.style.display = shown ? "" : "none";
      };
      const message = [...page.querySelectorAll(".noItemsMessage:not(.jellyseerr-no-results-message)")].find((el) => isMessageShown(page, el));
      if (message) {
        const before = waiting ? message : standInFor(message, page, query);
        if (section.previousElementSibling !== before) put(() => before.after(section));
        show(true);
        return;
      }
      restoreMessage(page);
      const lastPrimary = [...page.querySelectorAll(".verticalSection:not(.jellyseerr-section)")].filter(isPrimarySection).pop();
      const list = page.querySelector('.searchResults, [class*="searchResults"], .padded-top.padded-bottom-page');
      if (lastPrimary) {
        if (!section.isConnected || !isPrimarySection(section.previousElementSibling)) put(() => lastPrimary.after(section));
      } else if (list) {
        if (list.lastElementChild !== section) put(() => list.append(section));
      } else if (section.parentElement !== page) {
        put(() => page.append(section));
      }
      show(!!lastPrimary || !!list || alone && !waiting && !page.querySelector(".searchSuggestions"));
    }
    function stopWatching() {
      watching?.observer.disconnect();
      watching = null;
    }
    function watch(page) {
      if (watching?.page === page) return;
      stopWatching();
      const observer = new MutationObserver((records) => {
        if (!page.isConnected) {
          stopWatching();
          return;
        }
        const section = row?.section;
        if (section?.isConnected && records.every(({ target }) => section.contains(target) || target instanceof Element && target.closest(".card"))) return;
        place(page);
      });
      observer.observe(page, { childList: true, subtree: true });
      watching = { page, observer };
    }
    function waitForList(page) {
      stopWaiting();
      alone = false;
      aloneTimer = window2.setTimeout(() => {
        stopWaiting();
        place(page);
      }, LONE_ROW_AFTER_MS);
    }
    function stopWaiting() {
      if (aloneTimer !== null) window2.clearTimeout(aloneTimer);
      aloneTimer = null;
      alone = true;
    }
    return {
      hold(build) {
        const page = document2.querySelector("#searchPage");
        if (!page) return;
        const last = page.querySelector(".jellyseerr-section");
        const section = last?.querySelector(".card") ? last : build();
        if (section !== last) last?.remove();
        row = { section, query: "", waiting: true };
        section.classList.add("jellyseerr-row-waiting");
        section.setAttribute("aria-busy", "true");
        restoreMessage(page);
        waitForList(page);
        place(page);
        watch(page);
      },
      show(section, query) {
        const page = document2.querySelector("#searchPage");
        if (!page) return;
        const [last, ...others] = page.querySelectorAll(".jellyseerr-section");
        others.forEach((el) => el.remove());
        if (!row?.waiting) waitForList(page);
        row = { section, query, waiting: false };
        if (last instanceof HTMLElement && last.style.display !== "none") last.replaceWith(section);
        else last?.remove();
        place(page);
        watch(page);
      },
      clear() {
        row = null;
        stopWatching();
        stopWaiting();
        document2.querySelectorAll(".jellyseerr-section").forEach((el) => el.remove());
        restoreMessage(document2);
      }
    };
  }

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element = create.call(document, tag, is);
    if (element.getAttribute("is") !== is) element.setAttribute("is", is);
    return element;
  }

  // client/src/features/shared/scroller.ts
  function createScroller() {
    const row = createCustomElement("div", "emby-scroller");
    const insert = row.insertAdjacentHTML;
    const pair = () => row.previousElementSibling?.classList.contains("emby-scrollbuttons") ? row.previousElementSibling : null;
    row.insertAdjacentHTML = (position, html) => {
      const former = position === "beforebegin" ? pair() : null;
      if (former?.childElementCount === 0) return;
      former?.remove();
      insert.call(row, position, html);
      const arrows = position === "beforebegin" ? pair() : null;
      if (!arrows) return;
      arrows.addEventListener("click", stepPastHidden, true);
      let look = Reflect.get(arrows, "scrollHandler");
      Object.defineProperty(arrows, "scrollHandler", { get: () => look ?? (() => {
      }), set: (handler) => {
        look = handler;
      } });
    };
    return row;
  }
  function stepPastHidden(event) {
    const button = event.target instanceof Element ? event.target.closest(".emby-scrollbuttons-button") : null;
    const row = button?.parentElement?.nextElementSibling;
    const widths = Array.from(row?.querySelectorAll(".scrollSlider > *") ?? [], (card) => card.offsetWidth);
    if (!button || !row?.scrollToPosition || !widths.includes(0)) return;
    event.stopImmediatePropagation();
    button.parentElement?.dispatchEvent(new MouseEvent("click", event));
    const width = widths.find(Boolean), direction = document.documentElement.dir === "rtl" ? -1 : 1;
    if (!width) return;
    const at = (row.getScrollPosition?.() ?? 0) * direction, seen = row.offsetWidth;
    const to = button.getAttribute("data-direction") === "left" ? at - Math.floor(seen / width) * width : at + seen;
    row.scrollToPosition(Math.floor(to / width) * width * direction);
  }

  // client/src/features/seerr/core/ui/results.ts
  var PLACEHOLDER_CARDS = 10;
  var MODE_TOOLTIPS = {
    all: "jellyseerr_icon_active_tooltip",
    seerr: "jellyseerr_icon_seerr_only_tooltip",
    library: "jellyseerr_icon_library_only_tooltip"
  };
  function installResults(host) {
    const { JE, document: document2, window: window2 } = host;
    if (!firstInstall(JE, "ui-results")) return;
    const ui = JE.jellyseerrUI || (JE.jellyseerrUI = {});
    const internals = groupInternals(JE);
    const state = internals.state;
    const searchRow = createSearchRow(host);
    installAskedMarks(host);
    const BRANDING_ICON = "icon-transparent.png";
    const jellyfinLogo = () => JE.cdn?.selfhst?.("svg/jellyfin.svg") ?? "";
    let libraryIconSrc = null;
    let libraryIconLoading = false;
    let libraryIconGeneration = 0;
    const releaseLibraryIcon = (src) => {
      if (src?.startsWith("blob:")) URL.revokeObjectURL(src);
    };
    JE.session?.onUserChange("jellyseerr-library-icon", () => {
      libraryIconGeneration++;
      releaseLibraryIcon(libraryIconSrc);
      libraryIconSrc = null;
      libraryIconLoading = false;
    });
    async function loadLibraryIcon() {
      try {
        const status = await JE.core?.api?.plugin("/BrandingStatus", { skipRetry: true });
        const client = host.apiClient();
        if (!export23(status) || status[BRANDING_ICON] !== true || !client) return jellyfinLogo();
        const headers = { Authorization: `MediaBrowser Token="${String(client.accessToken?.() ?? "")}"` };
        const image = await window2.fetch(client.getUrl("/JellyfinEnhanced/BrandingImage", { fileName: BRANDING_ICON }), { headers });
        return image.ok ? URL.createObjectURL(await image.blob()) : jellyfinLogo();
      } catch {
        return jellyfinLogo();
      }
    }
    let iconState = { active: false, userFound: false, onToggle: null };
    function updateJellyseerrIcon(isJellyseerrActive, jellyseerrUserFound, searchMode, onToggleFilter) {
      iconState = { active: isJellyseerrActive, userFound: jellyseerrUserFound, onToggle: onToggleFilter };
      const anchor = document2.querySelector(".searchFields .inputContainer") || document2.querySelector("#searchPage .searchFields") || document2.querySelector("#searchPage");
      if (!anchor) return;
      let icon = document2.getElementById("jellyseerr-search-icon");
      if (!(icon instanceof HTMLImageElement)) {
        const img = document2.createElement("img");
        img.id = "jellyseerr-search-icon";
        img.className = "jellyseerr-icon focusable";
        let tapCount = 0;
        let tapTimer = null;
        const toggle = () => iconState.active && iconState.userFound ? iconState.onToggle : null;
        const handleIconInteraction = () => {
          if (!toggle()) return;
          tapCount++;
          if (tapCount === 1) {
            tapTimer = window2.setTimeout(() => {
              tapCount = 0;
            }, 300);
          } else if (tapCount === 2) {
            if (tapTimer !== null) window2.clearTimeout(tapTimer);
            tapCount = 0;
            toggle()?.();
          }
        };
        img.addEventListener("click", handleIconInteraction);
        JE.core?.ui?.addTouchTapListener?.(img, (event) => {
          event.preventDefault();
          handleIconInteraction();
        });
        img.setAttribute("tabindex", "0");
        img.addEventListener("keydown", (event) => {
          if (event.key !== "Enter" && event.key !== " " && event.key !== "GamepadA") return;
          event.preventDefault();
          toggle()?.();
        });
        anchor.appendChild(img);
        icon = img;
      }
      if (isJellyseerrActive && jellyseerrUserFound && !libraryIconLoading) {
        libraryIconLoading = true;
        const generation = libraryIconGeneration;
        void loadLibraryIcon().then((src) => {
          if (generation !== libraryIconGeneration) {
            releaseLibraryIcon(src);
            return;
          }
          libraryIconSrc = src;
          const current = document2.getElementById("jellyseerr-search-icon");
          if (current?.getAttribute("alt") === "Jellyfin") current.setAttribute("src", src);
        });
      }
      const libraryOnly = searchMode === "library";
      const source = libraryOnly ? libraryIconSrc ?? jellyfinLogo() : JE.cdn?.selfhst?.("svg/seerr.svg") ?? "";
      if (icon.getAttribute("src") !== source) icon.setAttribute("src", source);
      icon.setAttribute("alt", libraryOnly ? "Jellyfin" : "Seerr");
      icon.classList.remove("is-active", "is-disabled", "is-no-user", "is-filter-active");
      if (isJellyseerrActive && jellyseerrUserFound) {
        icon.title = JE.t(MODE_TOOLTIPS[searchMode]);
        icon.classList.add("is-active");
        if (searchMode !== "all") icon.classList.add("is-filter-active");
      } else if (isJellyseerrActive && !jellyseerrUserFound) {
        icon.title = JE.t("jellyseerr_icon_no_user_tooltip");
        icon.classList.add("is-no-user");
      } else {
        icon.title = JE.t("jellyseerr_icon_disabled_tooltip");
        icon.classList.add("is-disabled");
      }
    }
    function clearInjectedSearchResults() {
      searchRow.clear();
      ui.releasePosters?.();
    }
    function createJellyseerrSection(results, isJellyseerrOnlyMode, isJellyseerrActive, jellyseerrUserFound) {
      const section = document2.createElement("div");
      section.className = "verticalSection emby-scroller-container jellyseerr-section";
      section.setAttribute("data-jellyseerr-section", "true");
      const title = document2.createElement("h2");
      title.className = "sectionTitle sectionTitle-cards focuscontainer-x padded-left padded-right";
      title.textContent = isJellyseerrOnlyMode ? JE.t("jellyseerr_results_title") : JE.t("jellyseerr_discover_title");
      const refreshBtn = document2.createElement("button");
      refreshBtn.className = "jellyseerr-refresh-btn";
      refreshBtn.setAttribute("aria-label", JE.t("common_refresh"));
      Object.assign(refreshBtn.style, {
        marginLeft: "0.5em",
        verticalAlign: "middle",
        background: "none",
        border: "none",
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "0"
      });
      const icon = document2.createElement("span");
      icon.className = "material-icons jellyseerr-refresh-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = "refresh";
      icon.style.transition = "transform 0.5s cubic-bezier(.4,2,.6,1)";
      refreshBtn.appendChild(icon);
      refreshBtn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        icon.style.transform = "rotate(360deg)";
        window2.setTimeout(() => {
          icon.style.transform = "";
        }, 500);
        document2.dispatchEvent(new CustomEvent("jellyseerr-manual-refresh"));
      });
      title.appendChild(refreshBtn);
      if (!document2.getElementById("jellyseerr-refresh-style")) {
        const style = document2.createElement("style");
        style.id = "jellyseerr-refresh-style";
        style.textContent = `
            .jellyseerr-refresh-btn:focus:not(:focus-visible) { outline: none; }
            .jellyseerr-refresh-icon { color: rgb(var(--jf-palette-text-primaryChannel, 255 255 255)); filter: opacity(0.6); }
            .jellyseerr-refresh-btn:hover .jellyseerr-refresh-icon { color: rgb(var(--jf-palette-text-primaryChannel, 255 255 255)); filter: opacity(0.9); }
        `;
        document2.head.appendChild(style);
      }
      section.appendChild(title);
      const scroller = createScroller();
      scroller.className = "padded-top-focusscale padded-bottom-focusscale emby-scroller";
      scroller.dataset.horizontal = "true";
      scroller.dataset.centerfocus = "card";
      const items = createCustomElement("div", "emby-itemscontainer");
      items.className = "focuscontainer-x itemsContainer scrollSlider";
      if (document2.querySelector(".alphaPicker-tv") !== null) items.classList.add("itemsContainer-tv", "animatedScrollX");
      for (const item of results) {
        const card = internals.createJellyseerrCard?.(item, isJellyseerrActive, jellyseerrUserFound);
        if (card) items.appendChild(card);
      }
      scroller.appendChild(items);
      section.appendChild(scroller);
      return section;
    }
    function renderJellyseerrResults(results, query, isJellyseerrOnlyMode, isJellyseerrActive, jellyseerrUserFound) {
      console.log(`${LOG_UI} Rendering results for query: "${query}"`);
      if (!document2.querySelector("#searchPage")) {
        console.warn(`${LOG_UI} #searchPage not found. Cannot render results.`);
        return;
      }
      searchRow.show(createJellyseerrSection(results, isJellyseerrOnlyMode, isJellyseerrActive, jellyseerrUserFound), query);
      ui.releasePosters?.();
    }
    function holdSearchRow() {
      searchRow.hold(() => {
        const section = createJellyseerrSection([], false, false, false);
        section.querySelector(".itemsContainer")?.append(buildPlaceholderCards(PLACEHOLDER_CARDS, "overflowPortraitCard"));
        return section;
      });
    }
    function updateJellyseerrResults(newResults, isJellyseerrActive, jellyseerrUserFound, container = document2) {
      const buttons = container.querySelectorAll(".jellyseerr-request-button[data-tmdb-id]");
      for (const button of buttons) {
        const tmdbId = button.dataset.tmdbId;
        const mediaType = button.dataset.mediaType;
        const newItem = newResults.find((item) => String(item.id) === tmdbId && item.mediaType === mediaType);
        if (!newItem || !tmdbId) continue;
        const oldJson = button.dataset.searchResultItem;
        if (!oldJson) continue;
        let oldMediaInfo;
        try {
          const old = JSON.parse(oldJson);
          oldMediaInfo = export23(old) ? old.mediaInfo : void 0;
        } catch {
          continue;
        }
        if (JSON.stringify(oldMediaInfo) === JSON.stringify(newItem.mediaInfo)) continue;
        console.log(`${LOG_UI} Status change detected for TMDB ID ${tmdbId}. Updating button.`);
        const place = button.parentElement;
        internals.configureRequestButton?.(button, newItem, isJellyseerrActive, jellyseerrUserFound);
        if (place) internals.markDrawn?.(place, newItem);
        const popover = state.jellyseerrHoverPopover;
        if (popover?.classList.contains("show") && popover.dataset.tmdbId === tmdbId) {
          console.log(`${LOG_UI} Active popover found for TMDB ID ${tmdbId}. Refreshing content.`);
          const content = internals.fillHoverPopover?.(newItem);
          if (content) internals.positionHoverPopover?.(content, parseFloat(popover.dataset.clientX || ""), parseFloat(popover.dataset.clientY || ""));
          else ui.hideHoverPopover?.();
        }
      }
    }
    ui.updateJellyseerrIcon = updateJellyseerrIcon;
    ui.clearInjectedSearchResults = clearInjectedSearchResults;
    ui.renderJellyseerrResults = renderJellyseerrResults;
    ui.holdSearchRow = holdSearchRow;
    ui.updateJellyseerrResults = updateJellyseerrResults;
    internals.analyzeSeasonStatuses = (seasons) => export0(seasons, JE.t);
    internals.createJellyseerrSection = createJellyseerrSection;
  }

  // client/src/features/seerr/core/ui/results-entry.ts
  installResults(seerrCoreHost());
})();
})();
//# sourceMappingURL=ui-results.js.map
