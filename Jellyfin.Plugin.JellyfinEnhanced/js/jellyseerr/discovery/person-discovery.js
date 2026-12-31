(() => {
"use strict";
(() => {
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
  function baseOf(JE) {
    if (!JE.discoveryBase) throw new Error("Discovery base is not loaded");
    return JE.discoveryBase;
  }
  function translate(JE, key, params) {
    return JE.t?.(key, params) ?? key;
  }

  // client/src/features/seerr/discovery/domain.ts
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
  function decodeError(what) {
    const error = new Error(`Unexpected ${what} response`);
    error.name = "DecodeError";
    return error;
  }
  var resultKey = (item) => `${String(item.mediaType)}-${String(item.id)}`;
  function rowsOf(value) {
    return isRecord(value) && Array.isArray(value.results) ? value.results : [];
  }
  function decodeFeedPage(value) {
    if (value === null || value === void 0) return { results: [] };
    if (!isRecord(value)) throw decodeError("feed page");
    const rows = value.results;
    if (rows !== null && !Array.isArray(rows)) throw decodeError("feed page");
    const results = rows?.filter(isSeerrResult) ?? [];
    const total = Number(value.totalPages);
    return total > 0 ? { results, totalPages: total } : { results };
  }
  function isNamedTmdbInfo(value) {
    return isRecord(value) && typeof value.name === "string" && (value.tmdbId === null || value.tmdbId === void 0 || typeof value.tmdbId === "string");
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
  function isPositiveInt(value) {
    return typeof value === "number" && Number.isInteger(value) && value > 0;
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
  function decodeCredits(value) {
    if (value === null || value === void 0) return [];
    if (!isRecord(value) || !(Array.isArray(value.cast) || Array.isArray(value.crew))) throw decodeError("credits");
    const said = (words) => typeof words === "string" ? words.trim() : "";
    const merged = /* @__PURE__ */ new Map();
    for (const [list, cast] of [[value.cast, true], [value.crew, false]]) {
      for (const row of Array.isArray(list) ? list : []) {
        if (!isRecord(row) || !row.id || !row.mediaType) continue;
        const key = resultKey(row);
        let entry = merged.get(key);
        if (!entry) {
          entry = { row, acted: false, characters: [], jobs: [], departments: [], crew: [] };
          merged.set(key, entry);
        }
        if (cast) entry.acted = true;
        const role = said(cast ? row.character : row.job);
        const roles = cast ? entry.characters : entry.jobs;
        const department = cast ? "" : said(row.department);
        if (role && !cast && !roles.includes(role)) entry.crew.push([role, department]);
        if (role && !roles.includes(role)) roles.push(role);
        if (department && !entry.departments.includes(department)) entry.departments.push(department);
      }
    }
    return Array.from(merged.values(), ({ row, acted, characters, jobs, departments, crew }) => ({ ...row, jeCredit: { acted, characters, jobs, departments, crew } }));
  }
  function namedRows(value) {
    return rowsOf(value).filter((row) => isRecord(row) && typeof row.id === "number" && typeof row.name === "string");
  }
  function bestOf(rows, score) {
    return [...rows].sort((a, b) => score(b) - score(a))[0]?.id;
  }
  var sameName = (row, name) => row.name.toLowerCase() === name.toLowerCase();
  function pickPerson(response, name) {
    const people = namedRows(response).filter((row) => row.mediaType === "person");
    const exact = people.filter((row) => sameName(row, name));
    return bestOf(exact.length > 0 ? exact : people, (row) => (row.profilePath ? 2 : 0) + Math.min(Array.isArray(row.knownFor) ? row.knownFor.length : 0, 3));
  }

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

  // client/src/features/seerr/discovery/person-discovery.ts
  var logPrefix = "🪼 Jellyfin Enhanced: Person Discovery:";
  function start(JE) {
    const filter = filterOf(JE);
    const base = baseOf(JE);
    const fetchManaged = managedFetch(JE, "person");
    const isOfType = createTypeQuestion(JE, "Person", () => {
      void discovery.render();
    });
    const personIdCache = filter.createSessionCache("person-id", isPositiveInt);
    const personInfoCache = filter.createSessionCache("person-info", isNamedTmdbInfo);
    function getPersonInfo(personId, signal) {
      const cache = personInfoCache.scope();
      const cached = cache.get(personId);
      if (cached) return Promise.resolve(cached);
      return lookUp(signal, async () => {
        const info = decodeNamedInfo(await fetchManaged(`/JellyfinEnhanced/person/${personId}`, { signal }));
        if (info && !signal.aborted) cache.set(personId, info);
        return info;
      });
    }
    function searchTmdbPerson(name, signal) {
      const cacheKey = name.toLowerCase().trim();
      const cache = personIdCache.scope();
      const cached = cache.get(cacheKey);
      if (cached) return Promise.resolve(cached);
      return lookUp(signal, async () => {
        const response = await fetchManaged(`/JellyfinEnhanced/tmdb/search/person?query=${encodeURIComponent(name)}`, { signal, check: decodeFeedPage });
        const personId = pickPerson(response, name);
        if (personId === void 0) return null;
        if (!signal.aborted) cache.set(cacheKey, personId);
        return personId;
      });
    }
    async function fetchPersonCredits(personId, signal) {
      try {
        throwIfAborted(signal);
        const credits = decodeCredits(await fetchManaged(`/JellyfinEnhanced/jellyseerr/person/${personId}/combined_credits`, { signal, check: decodeCredits }));
        throwIfAborted(signal);
        return credits;
      } catch (error) {
        if (!isAbortError(error)) console.error(`${logPrefix} Error fetching credits:`, error);
        throw error;
      }
    }
    async function resolveItems({ id: itemId, signal }) {
      const isPerson = await isOfType(itemId, signal);
      if (signal.aborted || !isPerson) return null;
      const [personInfo, status] = await Promise.all([getPersonInfo(itemId, signal), JE.jellyseerrAPI?.checkUserStatus?.()]);
      if (signal.aborted) return null;
      if (!personInfo?.name || !isUserActive(status)) return null;
      const tmdbPersonId = positiveInt(personInfo.tmdbId) ?? await searchTmdbPerson(personInfo.name, signal);
      if (signal.aborted || !tmdbPersonId) return null;
      const items = await fetchPersonCredits(tmdbPersonId, signal);
      if (signal.aborted) return null;
      console.debug(`${logPrefix} Fetched ${items.length} credits for ${personInfo.name}`);
      return { items, title: translate(JE, "discovery_more_from_person", { person: personInfo.name }), name: personInfo.name };
    }
    const discovery = base.createDiscovery({
      key: "person",
      mode: "client-paged",
      logLabel: "Person Discovery",
      configKey: "JellyseerrShowPersonDiscovery",
      getIdFromUrl: base.idFromDetailUrl,
      pageSize: 40,
      resolveItems
    });
    discovery.start();
  }
  (function() {
    "use strict";
    start(discoveryHost().JE);
  })();
})();
})();
//# sourceMappingURL=person-discovery.js.map
