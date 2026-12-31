(() => {
"use strict";
(() => {
  // client/src/features/shared/tab-container.ts
  var KEEP_MS = 30 * 6e4;

  // client/src/host/context.ts
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/src/features/hidden-content/host.ts
  var browser = window;
  if (!browser.JellyfinEnhanced || !browser.ApiClient) throw new Error("Hidden Content host unavailable");
  var host = { JellyfinEnhanced: browser.JellyfinEnhanced, Dashboard: browser.Dashboard };
  function getApi() {
    const api = browser.ApiClient;
    if (!api) throw new Error("Hidden Content API unavailable");
    return api;
  }
  function registry(JE, name) {
    const internals = JE.internals ?? (JE.internals = {});
    if (name === "features") return internals.features ?? (internals.features = {});
    if (name === "hiddenContentPage") return internals.hiddenContentPage ?? (internals.hiddenContentPage = {});
    const surface = internals.hiddenContent ?? (internals.hiddenContent = {});
    return new Proxy(surface, { get(target, key) {
      if (typeof key !== "string") return Reflect.get(target, key);
      const value = Reflect.get(target, key);
      if (value === void 0) throw new Error(`Missing hidden-content loader dependency: ${key}`);
      return value;
    } });
  }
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
  function lease(JE, view = false) {
    JE.session?.checkNow?.("hidden-content-operation");
    const state = runtime(JE), version = state.view, api = getApi();
    const epoch = JE.session?.getEpoch(), userId = api.getCurrentUserId(), root = api.getUrl("/"), token = api.accessToken?.(), route = location.hash;
    return { api, destination: JSON.stringify([root, userId]), current: () => {
      try {
        return !!browser.document && browser.ApiClient === api && (epoch === void 0 || JE.session?.isCurrent(epoch) === true) && api.getCurrentUserId() === userId && api.getUrl("/") === root && api.accessToken?.() === token && (!view || state.view === version && browser.location.hash === route);
      } catch {
        return false;
      }
    } };
  }
  function policyLease(JE) {
    const token = lease(JE, true), state = runtime(JE), policy = state.policy;
    return { current: () => token.current() && state.policy === policy };
  }

  // client/generated-shared/stub/client/src/features/hidden-content/model.ts
  var shared = /* @__PURE__ */ sharedModule("features/hidden-content/model");
  var export3 = /* @__PURE__ */ sharedExport(shared, "decodeLibraryItem");
  var export15 = /* @__PURE__ */ sharedExport(shared, "normalizeId");
  var export17 = /* @__PURE__ */ sharedExport(shared, "record");

  // client/src/features/hidden-content/home-model.ts
  var removalKey = (surface, itemId) => `home-row:${surface}:${export15(itemId)}`;
  var hidingKey = (surface, itemId) => `home-hide:${surface}:${export15(itemId)}`;
  var REMOVED_FROM = "data-je-removed-from";

  // client/src/features/shared/scroller.ts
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
  function measureAgain(inside) {
    const row = inside?.closest(".emby-scroller");
    if (row?.getScrollEventName?.() !== "scrollanimate" || document.documentElement.classList.contains("layout-tv")) return;
    if (row.clientWidth > 0) row.scroller?.reload();
  }
  function keepMeasured(inside) {
    const row = inside.closest(".emby-scroller");
    if (!row || row.jeKept || typeof ResizeObserver !== "function") return;
    row.jeKept = true;
    const sizes = new ResizeObserver(() => {
      const cards = row.querySelector(".scrollSlider");
      if (cards && row.getScrollSize?.() !== Math.max(cards.offsetWidth, cards.scrollWidth)) measureAgain(row);
      if (row.isConnected) return;
      sizes.disconnect();
      changes.disconnect();
      row.jeKept = false;
    });
    const look = () => {
      sizes.unobserve(row);
      sizes.observe(row);
    };
    const changes = new MutationObserver(look);
    changes.observe(row, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
    look();
  }

  // client/src/features/hidden-content/hide-card.ts
  var ROWS_STYLE_ID = "je-hidden-rows-style";
  var ROWS = [".verticalSection", ".section", ".homeSection"];
  var EMPTY_ROW = "je-hidden-row";
  var hasHas = () => typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("selector(:has(*))");
  var LEFT_PAGE = ".mainAnimatedPage.hide";
  var unwatch;
  var watched = /* @__PURE__ */ new WeakSet();
  function followRows(card) {
    for (let row = card.closest(ROWS.join()); row; row = row.parentElement?.closest(ROWS.join()) ?? null) {
      if (watched.has(row)) continue;
      watched.add(row);
      const followed = row;
      const mark = () => {
        const hidden = followed.querySelector(".card.je-hidden");
        const empty = !!hidden && !followed.querySelector(".card:not(.je-hidden)");
        if (followed.classList.contains(EMPTY_ROW) !== empty) followed.classList.toggle(EMPTY_ROW);
        if (hidden) return;
        watcher.disconnect();
        watched.delete(followed);
      };
      const watcher = new MutationObserver(mark);
      watcher.observe(row, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
      mark();
    }
  }
  function putStyle(id, css) {
    if (!document.getElementById(id)) document.head.append(Object.assign(document.createElement("style"), { id, textContent: css }));
  }
  function passFocusOn(card) {
    if (!host.JellyfinEnhanced.core?.ui?.isTvLayout?.()) return;
    card.focus = (options) => {
      [ROWS.join(), ".page"].flatMap((area) => {
        const cards = [...card.closest(area)?.querySelectorAll(".card") ?? []], at = cards.indexOf(card);
        return [...cards.slice(at), ...cards.slice(0, at).reverse()];
      }).some((other) => {
        if (!other.getClientRects().length) return false;
        HTMLElement.prototype.focus.call(other, options);
        return other === document.activeElement;
      });
    };
    if (card.contains(document.activeElement)) card.focus();
  }
  function hideCard(card) {
    card.classList.add("je-hidden");
    if (!card.classList.contains("card")) return;
    document.addEventListener("click", stepPastHidden, true);
    keepMeasured(card);
    passFocusOn(card);
    if (!hasHas()) followRows(card);
    if (document.getElementById(ROWS_STYLE_ID)) return;
    unwatch ?? (unwatch = host.JellyfinEnhanced.helpers?.onViewPage?.(cardsShown));
    cardsShown();
  }
  function cardsShown() {
    const hidden = Array.from(document.querySelectorAll(".card.je-hidden"));
    if (hidden.every((card) => card.closest(LEFT_PAGE))) document.getElementById(ROWS_STYLE_ID)?.remove();
    else putStyle(ROWS_STYLE_ID, (hasHas() ? ROWS.map((row) => `${row}:has(.card.je-hidden):not(:has(.card:not(.je-hidden)))`).join() : `.${EMPTY_ROW}`) + "{display:none!important}");
    if (hidden.length) return;
    document.removeEventListener("click", stepPastHidden, true);
    unwatch?.();
    unwatch = void 0;
  }

  // client/src/features/hidden-content/hidden-content-filter.ts
  (function(JE) {
    if (!installOnce(JE, "hidden-content-filter")) return;
    "use strict";
    const internal = registry(JE, "hiddenContent");
    const { hiddenIdSet, hiddenIdsByScope, normalizeId, getSettings, shouldFilterSurface, getHiddenData, getHiddenCount, refresh } = internal;
    const addLibraryHideButtonsSoon = () => internal.addLibraryHideButtonsSoon();
    const parentSeriesCache = /* @__PURE__ */ new Map();
    const parentSeriesRequestMap = /* @__PURE__ */ new Map();
    let showsLearnt = () => {
    };
    host.JellyfinEnhanced.session?.onUserChange("hidden-content-filter", () => {
      parentSeriesCache.clear();
      parentSeriesRequestMap.clear();
      ofUnknownShow.clear();
      asking.clear();
      try {
        document.querySelectorAll(".je-hidden").forEach((el) => el.classList.remove("je-hidden"));
        cardsShown();
        document.querySelectorAll(`[${PROCESSED_ATTR}]`).forEach((el) => {
          el.removeAttribute(PROCESSED_ATTR);
          el.removeAttribute(HIDDEN_PARENT_ATTR);
          el.removeAttribute(HIDDEN_DIRECT_ATTR);
        });
      } catch (e) {
        console.warn("🪼 Jellyfin Enhanced: hidden-content DOM reset on user switch failed", e);
      }
    });
    const sectionSurfaceCache = /* @__PURE__ */ new WeakMap();
    const DETAIL_RESCAN_DELAY_MS = 500;
    const DETAIL_FINAL_RESCAN_DELAY_MS = 1200;
    const SHOW_LOOKUP_DEBOUNCE_MS = 50;
    const PROCESSED_ATTR = "data-je-hidden-checked";
    const HIDDEN_PARENT_ATTR = "data-je-hidden-parent-series-id";
    const HIDDEN_DIRECT_ATTR = "data-je-hidden-direct";
    const CARD_SEL = ".card[data-id], .card[data-itemid], .listItem[data-id]";
    const CARD_SEL_HIDDEN = CARD_SEL.split(", ").flatMap((sel) => [`${sel}.je-hidden`, `${sel}[${HIDDEN_PARENT_ATTR}]`]).join(", ");
    const CARD_SEL_NEW = ".card[data-id]:not([data-je-hidden-checked]), .card[data-itemid]:not([data-je-hidden-checked]), .listItem[data-id]:not([data-je-hidden-checked])";
    async function getParentSeriesId(itemId) {
      if (parentSeriesCache.has(itemId)) {
        return parentSeriesCache.get(itemId);
      }
      if (parentSeriesRequestMap.has(itemId)) {
        return parentSeriesRequestMap.get(itemId);
      }
      const requestToken = lease(JE, true), api = requestToken.api;
      const requestEpoch = JE.session ? JE.session.getEpoch() : 0;
      const request = (async () => {
        try {
          const userId = api.getCurrentUserId();
          const item = await api.ajax({
            type: "GET",
            url: api.getUrl(`/Items/${itemId}`, { userId, Fields: "SeriesId" }),
            dataType: "json"
          });
          if (!requestToken.current() || JE.session && !JE.session.isCurrent(requestEpoch)) return null;
          const seriesId = normalizeId(export3(item).SeriesId) || null;
          parentSeriesCache.set(itemId, seriesId);
          return seriesId;
        } catch (e) {
          if (!requestToken.current() || JE.session && !JE.session.isCurrent(requestEpoch)) return null;
          console.warn("🪼 Jellyfin Enhanced: Failed to fetch parent series for", itemId, e);
          return null;
        } finally {
          if (!JE.session || JE.session.isCurrent(requestEpoch)) parentSeriesRequestMap.delete(itemId);
        }
      })();
      parentSeriesRequestMap.set(itemId, request);
      return request;
    }
    function getCardSurface(card) {
      if (typeof JE.detectCardRowSurface === "function") return JE.detectCardRowSurface(card) ?? card.getAttribute(REMOVED_FROM);
      const section = card.closest(".section, .verticalSection, .homeSection");
      if (!section) return null;
      if (sectionSurfaceCache.has(section)) return sectionSurfaceCache.get(section) ?? null;
      const titleEl = section.querySelector(".sectionTitle, h2, .headerText, .sectionTitle-sectionTitle");
      const title = (titleEl?.textContent || "").toLowerCase();
      let surface = null;
      if (title.includes("next up")) surface = "nextup";
      else if (title.includes("continue watching")) surface = "continuewatching";
      sectionSurfaceCache.set(section, surface);
      return surface;
    }
    function isHiddenOnSurface(itemId, surface) {
      if (!itemId) return false;
      const settings = getSettings();
      if (!settings.enabled) return false;
      const id = normalizeId(itemId);
      return hiddenIdSet.has(id) || !!hiddenIdsByScope.get(surface)?.has(id) || (surface === "nextup" || surface === "continuewatching") && !!hiddenIdsByScope.get("homesections")?.has(id);
    }
    function getCardItemId(el) {
      if (el.dataset && el.dataset.id) return normalizeId(el.dataset.id);
      if (el.dataset && el.dataset.itemid) return normalizeId(el.dataset.itemid);
      return null;
    }
    function getCurrentNativeSurface() {
      const hash = (window.location.hash || "").toLowerCase();
      if (hash.indexOf("/details") !== -1) return "details";
      if (hash.indexOf("/search") !== -1) return "search";
      if (hash.indexOf("/upcoming") !== -1) return "upcoming";
      return "library";
    }
    function getPageSurface(card) {
      const page = card.closest(".page"), shown = getCurrentNativeSurface();
      if (!page) return shown;
      if (page.id === "itemDetailPage") return "details";
      return shown === "details" || page.classList.contains("hide") ? "library" : shown;
    }
    function filtersCard(card) {
      return !card.hasAttribute("data-imagetype") && !card.classList.contains("chapterCard") && shouldFilterSurface(getCardSurface(card) ?? getPageSurface(card));
    }
    function goesWithShow(card) {
      return (card.dataset.type === "Episode" || card.dataset.type === "Season") && getPageSurface(card) !== "details";
    }
    function filtersAnyCard() {
      return [getCurrentNativeSurface(), "library", "nextup", "continuewatching"].some(shouldFilterSurface);
    }
    function hidesNothing() {
      return getHiddenCount() === 0 && JE.core?.answerFirst?.busy() !== true;
    }
    function isHiddenCard(card, itemId) {
      const row = getCardSurface(card);
      return hiddenIdSet.has(itemId) || row !== null && isHiddenOnSurface(itemId, row) || [removalKey, hidingKey].some((key) => JE.core?.answerFirst?.unconfirmed(key(row ?? "library", itemId)) !== void 0);
    }
    function checkAndHideByParentSeries(card, itemId) {
      if (!card || !itemId || !filtersCard(card)) return;
      if (hiddenIdSet.size === 0) return;
      const requestToken = lease(JE, true);
      const requestEpoch = JE.session ? JE.session.getEpoch() : 0;
      getParentSeriesId(itemId).then((seriesId) => {
        if (!requestToken.current() || JE.session && !JE.session.isCurrent(requestEpoch)) return;
        if (!seriesId) return;
        if (!card.isConnected || getCardItemId(card) !== normalizeId(itemId)) return;
        if (!filtersCard(card)) return;
        if (hiddenIdSet.has(seriesId)) {
          markHiddenByShow(card, seriesId);
        } else if (card.getAttribute(HIDDEN_PARENT_ATTR) === seriesId && card.classList.contains("je-hidden")) {
          card.classList.remove("je-hidden");
          card.removeAttribute(HIDDEN_PARENT_ATTR);
          cardsShown();
        }
      }).catch((e) => {
        console.warn("🪼 Jellyfin Enhanced: Parent series check failed for", itemId, e);
      });
    }
    const ofUnknownShow = /* @__PURE__ */ new Map();
    const asking = /* @__PURE__ */ new Set();
    const askForShows = () => {
      const asked = [...ofUnknownShow.values()];
      ofUnknownShow.clear();
      for (const { itemId } of asked) asking.add(itemId);
      void batchCheckParentSeries(asked).finally(() => {
        for (const { itemId } of asked) asking.delete(itemId);
      });
    };
    const askForShowsSoon = JE.helpers?.debounce ? JE.helpers.debounce(askForShows, SHOW_LOOKUP_DEBOUNCE_MS) : askForShows;
    function hideByShow(cards) {
      if (hiddenIdSet.size === 0) return;
      for (const entry of cards) {
        const seriesId = getCardShow(entry.card, entry.itemId);
        if (seriesId === void 0) ofUnknownShow.set(entry.card, entry);
        else if (seriesId && hiddenIdSet.has(seriesId)) markHiddenByShow(entry.card, seriesId);
      }
      if (ofUnknownShow.size > 0) askForShowsSoon();
    }
    function getCardShow(card, itemId) {
      if (card.dataset.type !== "Episode" && card.dataset.type !== "Season") return null;
      if (!parentSeriesCache.get(itemId)) {
        const link = 'a[data-type="Series"][data-id]';
        const named = card.querySelector(link) ?? card.closest("#itemDetailPage")?.querySelector(`.nameContainer ${link}, .btnPlaystate[data-type="Series"][data-id]`);
        if (named?.dataset.id) rememberShow(itemId, named.dataset.id);
      }
      return parentSeriesCache.get(itemId);
    }
    function askForCardShow(card, itemId) {
      if (hiddenIdSet.size === 0 || asking.has(itemId)) return;
      ofUnknownShow.set(card, { card, itemId });
      askForShowsSoon();
    }
    function rememberShow(itemId, seriesId) {
      parentSeriesCache.set(normalizeId(itemId), normalizeId(seriesId));
    }
    function markHiddenByShow(card, seriesId) {
      hideCard(card);
      card.setAttribute(HIDDEN_PARENT_ATTR, seriesId);
      card.removeAttribute(HIDDEN_DIRECT_ATTR);
    }
    async function batchCheckParentSeries(uncached) {
      if (hiddenIdSet.size === 0) return;
      const requestToken = lease(JE), api = requestToken.api;
      const requestEpoch = JE.session ? JE.session.getEpoch() : 0;
      const canApply = () => requestToken.current() && (!JE.session || JE.session.isCurrent(requestEpoch));
      const mayHide = (card) => filtersCard(card) && goesWithShow(card);
      const BATCH_SIZE = 50;
      const userId = api.getCurrentUserId();
      for (let start = 0; start < uncached.length; start += BATCH_SIZE) {
        if (!canApply()) return;
        const chunk = uncached.slice(start, start + BATCH_SIZE);
        const ids = chunk.map((e) => e.itemId).join(",");
        try {
          const result = await api.ajax({
            type: "GET",
            url: api.getUrl("/Items", { userId, Ids: ids, Fields: "SeriesId" }),
            dataType: "json"
          });
          if (!canApply()) return;
          const itemsById = /* @__PURE__ */ new Map();
          const responseItems = export17(result).Items;
          if (!Array.isArray(responseItems)) throw new Error("Invalid item list");
          for (let i = 0; i < responseItems.length; i++) {
            const item = export3(responseItems[i]);
            if (!item.Id) throw new Error("Missing parent lookup item ID");
            const itemId = normalizeId(item.Id);
            const seriesId = normalizeId(item.SeriesId) || null;
            itemsById.set(itemId, seriesId);
            parentSeriesCache.set(itemId, seriesId);
          }
          for (const entry of chunk) {
            if (!itemsById.has(entry.itemId)) {
              parentSeriesCache.set(entry.itemId, null);
            }
          }
          requestAnimationFrame(() => {
            if (!canApply()) return;
            for (const { card, itemId } of chunk) {
              if (!card.isConnected || getCardItemId(card) !== normalizeId(itemId) || !mayHide(card)) continue;
              const seriesId = parentSeriesCache.get(itemId);
              if (seriesId && hiddenIdSet.has(seriesId)) markHiddenByShow(card, seriesId);
            }
            showsLearnt();
          });
        } catch (e) {
          if (!canApply()) return;
          console.warn("🪼 Jellyfin Enhanced: Batch parent series check failed", e);
          for (const entry of chunk) {
            if (mayHide(entry.card)) checkAndHideByParentSeries(entry.card, entry.itemId);
          }
        }
      }
    }
    function restoreNativeCardsForIds(idsToRestore) {
      if (!idsToRestore || idsToRestore.size === 0) return;
      const wanted = /* @__PURE__ */ new Set();
      idsToRestore.forEach((id) => {
        const norm = normalizeId(id);
        if (norm) wanted.add(norm);
      });
      if (wanted.size === 0) return;
      document.querySelectorAll(CARD_SEL).forEach((card) => {
        card.removeAttribute(PROCESSED_ATTR);
        const cardId = getCardItemId(card);
        const hiddenBySeriesId = normalizeId(card.getAttribute(HIDDEN_PARENT_ATTR));
        if (hiddenBySeriesId && wanted.has(hiddenBySeriesId) && card.classList.contains("je-hidden")) {
          card.classList.remove("je-hidden");
          card.removeAttribute(HIDDEN_PARENT_ATTR);
          card.removeAttribute(HIDDEN_DIRECT_ATTR);
        } else if (cardId && wanted.has(cardId)) {
          card.classList.remove("je-hidden");
          card.removeAttribute(HIDDEN_DIRECT_ATTR);
        }
      });
      cardsShown();
    }
    function refreshNativeCardVisibility() {
      const frameToken = policyLease(JE);
      if (!getSettings().enabled) {
        document.querySelectorAll(CARD_SEL).forEach((card) => {
          card.classList.remove("je-hidden");
          card.removeAttribute(HIDDEN_DIRECT_ATTR);
          card.removeAttribute(HIDDEN_PARENT_ATTR);
          card.removeAttribute(PROCESSED_ATTR);
        });
        cardsShown();
        return;
      }
      requestAnimationFrame(() => {
        if (!frameToken.current()) return;
        filterAllNativeCards();
      });
    }
    function filterNativeCards() {
      if (!filtersAnyCard() || hidesNothing()) return;
      const toHide = [];
      const toShow = [];
      const pendingParentChecks = [];
      const cards = document.querySelectorAll(CARD_SEL_NEW);
      for (const card of cards) {
        if (!filtersCard(card)) continue;
        const itemId = getCardItemId(card);
        card.setAttribute(PROCESSED_ATTR, "1");
        card.removeAttribute(HIDDEN_PARENT_ATTR);
        if (!itemId) continue;
        if (isHiddenCard(card, itemId)) {
          toHide.push(card);
          card.setAttribute(HIDDEN_DIRECT_ATTR, "1");
        } else {
          if (card.getAttribute(HIDDEN_DIRECT_ATTR) === "1" && card.classList.contains("je-hidden")) {
            toShow.push(card);
            card.removeAttribute(HIDDEN_DIRECT_ATTR);
          }
          if (goesWithShow(card)) pendingParentChecks.push({ card, itemId });
        }
      }
      for (const card of toHide) hideCard(card);
      for (const card of toShow) card.classList.remove("je-hidden");
      cardsShown();
      hideByShow(pendingParentChecks);
    }
    function filterAllNativeCards() {
      if (!getSettings().enabled) return;
      const toHide = [];
      const toShow = [];
      const pendingParentChecks = [];
      const cards = document.querySelectorAll(hidesNothing() ? CARD_SEL_HIDDEN : CARD_SEL);
      for (const card of cards) {
        const itemId = getCardItemId(card), filtered = filtersCard(card);
        card.toggleAttribute(PROCESSED_ATTR, filtered);
        card.removeAttribute(HIDDEN_PARENT_ATTR);
        if (!itemId) continue;
        if (filtered && isHiddenCard(card, itemId)) {
          toHide.push(card);
          card.setAttribute(HIDDEN_DIRECT_ATTR, "1");
          continue;
        }
        if (card.classList.contains("je-hidden")) {
          toShow.push(card);
          card.removeAttribute(HIDDEN_DIRECT_ATTR);
        }
        if (filtered && goesWithShow(card)) pendingParentChecks.push({ card, itemId });
      }
      for (const card of toHide) hideCard(card);
      for (const card of toShow) card.classList.remove("je-hidden");
      cardsShown();
      hideByShow(pendingParentChecks);
    }
    const isHomePage = () => /^!?\/?(home(\.html)?)?(\?.*)?$/i.test(window.location.hash.replace(/^#/, ""));
    async function rereadContinueWatchingHides() {
      const held = Object.values(getHiddenData().items).some((item) => ["continuewatching", "homesections"].includes((item.hideScope || "").toLowerCase()));
      if (!held) return;
      const token = lease(JE);
      if (!await refresh() && token.current()) await refresh();
    }
    let observerInstalled = false;
    function setupNativeObserver() {
      if (observerInstalled) return;
      observerInstalled = true;
      if (JE.helpers?.onViewPage) {
        JE.helpers.onViewPage(() => {
          if (getCurrentNativeSurface() === "details") {
            const rescan = () => {
              refreshNativeCardVisibility();
              addLibraryHideButtonsSoon();
            };
            setTimeout(rescan, DETAIL_RESCAN_DELAY_MS);
            setTimeout(rescan, DETAIL_FINAL_RESCAN_DELAY_MS);
          }
          if (isHomePage()) void rereadContinueWatchingHides();
        });
      }
      if (typeof JE?.helpers?.onBodyMutation === "function") {
        JE.helpers.onBodyMutation("hidden-content", (mutations) => {
          const settings = getSettings();
          if (!settings.enabled) return;
          const shouldFilter = !hidesNothing();
          const shouldAddButtons = settings.showHideButtons && (settings.showButtonLibrary || settings.showButtonCast);
          if (!shouldFilter && !shouldAddButtons) return;
          let hasNewItems = false;
          for (let i = 0; i < mutations.length; i++) {
            const added = mutations[i]?.addedNodes;
            if (!added) continue;
            for (let j = 0; j < added.length; j++) {
              const node = added[j];
              if (node instanceof Element && (node.classList?.contains("card") || node.classList?.contains("listItem") || node.querySelector?.(".card[data-id], .listItem[data-id]"))) {
                hasNewItems = true;
                break;
              }
            }
            if (hasNewItems) break;
          }
          if (hasNewItems) {
            if (shouldFilter) filterNativeCards();
            if (shouldAddButtons) addLibraryHideButtonsSoon();
          }
        }, { priority: 10 });
      }
    }
    Object.assign(internal, {
      getCardSurface,
      getCardItemId,
      isHiddenOnSurface,
      rememberShow,
      getCardShow,
      askForCardShow,
      onShowsLearnt: (told) => {
        showsLearnt = told;
      },
      restoreNativeCardsForIds,
      refreshNativeCardVisibility,
      filterNativeCards,
      filterAllNativeCards,
      setupNativeObserver
    });
  })(host.JellyfinEnhanced);
})();
})();
//# sourceMappingURL=hidden-content-filter.js.map
