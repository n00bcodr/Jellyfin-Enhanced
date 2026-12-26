(() => {
"use strict";
(() => {
  // client/src/features/shared/seerr-failure.ts
  function property(value, key) {
    if (typeof value !== "object" || value === null) return void 0;
    const found = Reflect.get(value, key);
    return found;
  }
  function errorStatus(error) {
    const status = property(error, "status");
    return typeof status === "number" ? status : null;
  }

  // client/src/features/seerr/host-discovery.ts
  function discoveryHost() {
    const host = window;
    const JE = host.JellyfinEnhanced ?? (host.JellyfinEnhanced = {});
    return { JE, api: () => host.ApiClient };
  }
  function filterOf(JE) {
    if (!JE.discoveryFilter) throw new Error("Discovery filter utilities are not loaded");
    return JE.discoveryFilter;
  }
  function sectionOf(JE) {
    if (!JE.discoverySection) throw new Error("Discovery section parts are not loaded");
    return JE.discoverySection;
  }
  function baseOf(JE) {
    if (!JE.discoveryBase) throw new Error("Discovery base is not loaded");
    return JE.discoveryBase;
  }

  // client/src/features/seerr/discovery/domain.ts
  var MEDIA_AVAILABLE = 5;
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function isSeerrResult(value) {
    return isRecord(value);
  }
  function isAbortError(error) {
    return isRecord(error) && error.name === "AbortError";
  }
  function abortError(message = "Aborted") {
    const error = new Error(message);
    error.name = "AbortError";
    return error;
  }
  function throwIfAborted(signal) {
    if (signal?.aborted) throw abortError();
  }
  var text = (value) => typeof value === "string" ? value : "";
  function mediaInfoOf(item) {
    return isRecord(item.mediaInfo) ? item.mediaInfo : null;
  }
  function decodeNamedInfo(value) {
    if (!isRecord(value) || typeof value.name !== "string") return null;
    const id = value.tmdbId;
    return { name: value.name, tmdbId: typeof id === "string" ? id : typeof id === "number" ? String(id) : null };
  }
  function positiveInt(value) {
    const parsed = typeof value === "number" ? value : typeof value === "string" ? parseInt(value, 10) : NaN;
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }
  function isStatusUnknown(status) {
    return isRecord(status) && !status.active && status.reason === "unreachable";
  }
  function isUserActive(status) {
    if (isStatusUnknown(status)) throw new Error("Seerr did not say whether this is one of its accounts");
    return isRecord(status) && !!status.active && status.userFound !== false;
  }
  function hasItemType(item, type) {
    return isRecord(item) && item.Type === type;
  }
  function decodeCollection(value) {
    if (!isRecord(value) || !Array.isArray(value.parts)) return null;
    const parts = value.parts.filter(isSeerrResult);
    const missing = parts.map((movie) => ({ ...movie, mediaType: movie.mediaType || "movie" })).filter((movie) => (mediaInfoOf(movie)?.status || 1) !== MEDIA_AVAILABLE).sort((a, b) => text(a.releaseDate).localeCompare(text(b.releaseDate)));
    return { parts, missing };
  }

  // client/src/features/shared/last-shown.ts
  function isAway(error) {
    const status = errorStatus(error);
    return status === null || status === 408 || status === 429 || status >= 500;
  }
  var ASK_AGAIN = [5e3, 3e4, 12e4];

  // client/src/features/seerr/discovery/lookups.ts
  function managedFetch(JE, prefix) {
    return (path, options) => filterOf(JE).fetchWithManagedRequest(path, prefix, options);
  }
  function createTypeQuestion(JE, type, render) {
    let times = 0;
    return async (itemId, signal) => {
      try {
        throwIfAborted(signal);
        const client = discoveryHost().api();
        const item = JE.helpers?.getItemCached ? await JE.helpers.getItemCached(itemId) : await client?.getItem?.(client.getCurrentUserId(), itemId);
        throwIfAborted(signal);
        times = 0;
        return hasItemType(item, type);
      } catch (error) {
        if (signal.aborted) times = 0;
        if (isAbortError(error)) throw error;
        const wait = isAway(error) && !signal.aborted ? ASK_AGAIN[times] : void 0;
        let asking = false;
        const timer = wait === void 0 ? void 0 : window.setTimeout(() => {
          asking = true;
          times++;
          render();
        }, wait);
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          if (!asking) times = 0;
        }, { once: true });
        return false;
      }
    };
  }
  async function lookUp(signal, fetch) {
    try {
      throwIfAborted(signal);
      const value = await fetch();
      throwIfAborted(signal);
      return value;
    } catch (error) {
      if (isAbortError(error) || isAway(error)) throw error;
      return null;
    }
  }

  // client/src/features/seerr/discovery/say.ts
  function createSay(JE) {
    return (key, fallback, values) => {
      const text2 = typeof JE.t === "function" ? JE.t(key, values) : "";
      let said = text2 && text2 !== key ? text2 : fallback;
      for (const [name, value] of Object.entries(values ?? {})) said = said.replace(`{${name}}`, () => String(value));
      return said;
    };
  }

  // client/src/features/seerr/discovery/collection-discovery.ts
  var logPrefix = "🪼 Jellyfin Enhanced: Collection Discovery:";
  var SECTION_CLASS = "jellyseerr-collection-discovery-section";
  function createSectionContainer(JE, title, goTo) {
    const header = document.createElement("div");
    header.className = "jellyseerr-discovery-header";
    header.setAttribute("data-jump-label", goTo);
    const heading = document.createElement("h2");
    heading.className = "sectionTitle sectionTitle-cards";
    heading.textContent = title;
    header.appendChild(heading);
    return sectionOf(JE).buildSection({ key: "collection", page: "detail", header });
  }
  function start(JE) {
    const base = baseOf(JE);
    const fetchManaged = managedFetch(JE, "collection");
    const isOfType = createTypeQuestion(JE, "BoxSet", () => {
      void discovery.render();
    });
    const label = createSay(JE);
    const boxsetCache = /* @__PURE__ */ new Map();
    function getBoxSetInfo(boxsetId, signal) {
      const cached = boxsetCache.get(boxsetId);
      if (cached) return Promise.resolve(cached);
      return lookUp(signal, async () => {
        const info = decodeNamedInfo(await fetchManaged(`/JellyfinEnhanced/boxset/${boxsetId}`, { signal }));
        if (info && !signal.aborted) boxsetCache.set(boxsetId, info);
        return info;
      });
    }
    async function renderMissing({ id: itemId, signal, waitForPageReady }, pageWait) {
      const isBoxSet = await isOfType(itemId, signal);
      if (signal.aborted || !isBoxSet) return void 0;
      const boxsetPromise = getBoxSetInfo(itemId, signal);
      const statusPromise = JE.jellyseerrAPI?.checkUserStatus?.();
      const pageReadyPromise = waitForPageReady(pageWait);
      const [boxset, status] = await Promise.all([boxsetPromise, statusPromise]);
      if (signal.aborted) return void 0;
      const collectionId = positiveInt(boxset?.tmdbId);
      if (!boxset || !collectionId) {
        console.debug(`${logPrefix} No TMDB collection ID for BoxSet ${itemId}`);
        return void 0;
      }
      if (!isUserActive(status)) return void 0;
      const collection = decodeCollection(await lookUp(signal, async () => await JE.jellyseerrAPI?.fetchCollectionDetails?.(collectionId, { throwOnError: true }).catch((error) => {
        if (errorStatus(error) === 500) return null;
        throw error;
      })));
      if (signal.aborted) return void 0;
      if (!collection || collection.parts.length === 0) {
        console.debug(`${logPrefix} No parts found in collection ${collectionId}`);
        return void 0;
      }
      const { parts, missing } = collection;
      if (missing.length === 0) {
        console.debug(`${logPrefix} All movies in collection ${boxset.name} are available`);
        return void 0;
      }
      const detailSection = await pageReadyPromise;
      if (signal.aborted) return void 0;
      if (!detailSection) {
        console.debug(`${logPrefix} Could not find detail section to insert into`);
        return void 0;
      }
      document.querySelector(`.${SECTION_CLASS}`)?.remove();
      const available = parts.length - missing.length;
      const title = label(
        "discovery_missing_from_collection",
        "Missing from {collection} ({available}/{total})",
        { collection: boxset.name, available, total: parts.length }
      );
      const section = createSectionContainer(JE, title, label("discovery_go_to", "Go to {title}", { title }));
      const fragment = filterOf(JE).createCardsFragment(missing, { cardClass: "overflowPortraitCard" });
      const itemsContainer = section.querySelector(".itemsContainer");
      if (!itemsContainer || fragment.childNodes.length === 0) {
        console.debug(`${logPrefix} No cards created from missing movies`);
        return void 0;
      }
      itemsContainer.appendChild(fragment);
      sectionOf(JE).placeSection(detailSection, section, "detail");
      console.debug(`${logPrefix} Section added with ${missing.length} missing movies from ${boxset.name}`);
      return true;
    }
    async function renderCollectionDiscovery(context) {
      const pageWait = new AbortController();
      context.signal.addEventListener("abort", () => pageWait.abort(), { once: true, signal: pageWait.signal });
      try {
        return await renderMissing(context, pageWait.signal);
      } finally {
        pageWait.abort();
      }
    }
    const discovery = base.createDiscovery({
      key: "collection",
      mode: "one-shot",
      logLabel: "Collection Discovery",
      configKey: "JellyseerrShowCollectionDiscovery",
      getIdFromUrl: base.idFromDetailUrl,
      renderOneShot: renderCollectionDiscovery,
      onCleanup: () => boxsetCache.clear()
    });
    discovery.start();
  }
  (function() {
    "use strict";
    start(discoveryHost().JE);
  })();
})();
})();
//# sourceMappingURL=collection-discovery.js.map
