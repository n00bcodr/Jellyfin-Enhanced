(() => {
"use strict";
(() => {
  // client/src/features/seerr/host-discovery.ts
  function discoveryHost() {
    const host = window;
    const JE = host.JellyfinEnhanced ?? (host.JellyfinEnhanced = {});
    return { JE, api: () => host.ApiClient };
  }

  // client/src/features/shared/section-address.ts
  function hashParams(hash) {
    try {
      return new URLSearchParams((hash.split("?")[1] || "").split("#")[0]);
    } catch {
      return null;
    }
  }
  function parseDetailId(hash) {
    if (!hash.includes("/details") || !hash.includes("id=")) return null;
    return hashParams(hash)?.get("id") ?? null;
  }
  function parseListParam(hash, param) {
    if (!hash.includes("/list") || !hash.includes(`${param}=`)) return null;
    return hashParams(hash)?.get(param) ?? null;
  }

  // client/src/features/seerr/discovery/filters.ts
  var FILTER_SWITCHES = Object.freeze({
    role: "JellyseerrFilterRole",
    year: "JellyseerrFilterYear",
    score: "JellyseerrFilterScore",
    votes: "JellyseerrFilterVotes",
    runtime: "JellyseerrFilterRuntime",
    genres: "JellyseerrFilterGenres",
    language: "JellyseerrFilterLanguage",
    rating: "JellyseerrFilterContentRating",
    services: "JellyseerrFilterStreaming",
    keywords: "JellyseerrFilterKeywords",
    without: "JellyseerrFilterKeywords",
    withoutGenres: "JellyseerrFilterGenres",
    withoutLanguage: "JellyseerrFilterLanguage"
  });
  var MATCH_DEFAULTS = Object.freeze({ genres: "all", keywords: "all", services: "any" });
  var RANGE_PARAMS = Object.freeze({ score: "voteAverage", votes: "voteCount", runtime: "withRuntime" });

  // client/src/features/seerr/discovery/address.ts
  var TYPE_PARAM = "jeType";
  var SORT_PARAM = "jeSort";
  var CATEGORY_PARAM = "jeCategory";
  var RANGE_PARAMS2 = [["year", "jeReleased"], ["score", "jeScore"], ["votes", "jeVotes"], ["runtime", "jeRuntime"]];
  var LIST_PARAMS = [
    ["role", "jeRole", /^(?:cast|[A-Z][A-Za-z]{0,20}(?:[ &-]{1,3}[A-Za-z]{1,20}){0,3})$/, false],
    ["genres", "jeGenres", /^(?:\d{1,9}\/\d{0,9}|\/\d{1,9})$/, true],
    ["withoutGenres", "jeWithoutGenres", /^(?:\d{1,9}\/\d{0,9}|\/\d{1,9})$/, true],
    ["language", "jeLanguage", /^[a-z]{2}$/, false],
    ["withoutLanguage", "jeWithoutLanguage", /^[a-z]{2}$/, false],
    ["rating", "jeRating", /^(?:movie|tv):[A-Z]{2}:[^|:,<>\p{C}]{1,40}$/u, false],
    ["services", "jeServices", /^\d{1,9}$/, true],
    ["keywords", "jeKeywords", /^\d{1,9}$/, true],
    ["without", "jeWithout", /^\d{1,9}$/, true]
  ];
  var ANY_PARAM = "jeAny";
  var ALL_PARAM = "jeAll";
  var MATCHED = ["genres", "keywords", "services"];
  var MAX_LIST = 50;
  var MAX_NAME = 80;
  var MAX_BOUND = 10;
  var OWN_PARAMS = /* @__PURE__ */ new Set([
    TYPE_PARAM,
    SORT_PARAM,
    CATEGORY_PARAM,
    ANY_PARAM,
    ALL_PARAM,
    ...RANGE_PARAMS2.map((entry) => entry[1]),
    ...LIST_PARAMS.map((entry) => entry[1])
  ]);
  var HOME_HASH = /^(?:#\/home(?:\.html)?(?:\?[^#]*)?(?:#.*)?)?$/;
  var PAGE_HASH = /^#\/recommendations(?:\?[^#]*)?(?:#.*)?$/;
  var CATEGORY_KEY = /^(?:[a-z]+(?:-[a-z]+)?|(?:studio|network)-\d{1,9}|genre-(?:movie|tv)-\d{1,9})$/;
  function split(hash) {
    const text = String(hash || "");
    const mark = text.indexOf("#", 1);
    const head = mark < 0 ? text : text.slice(0, mark);
    const at = head.indexOf("?");
    return {
      head,
      route: at < 0 ? head : head.slice(0, at),
      pairs: at < 0 ? [] : head.slice(at + 1).split("&").filter(Boolean),
      fragment: mark < 0 ? null : text.slice(mark + 1).split("&").filter(Boolean)
    };
  }
  var nameOf = (pair) => pair.split("=")[0] || "";
  function ownPairs(hash) {
    const { pairs, fragment } = split(hash);
    return (fragment ?? pairs).filter((pair) => OWN_PARAMS.has(nameOf(pair)));
  }
  var decode = (raw) => {
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  };
  var rawOf = (pairs, name) => {
    const pair = pairs.find((entry) => nameOf(entry) === name);
    return pair === void 0 ? null : pair.slice(name.length + 1);
  };
  var valueOf = (pairs, name) => {
    const raw = rawOf(pairs, name);
    return raw === null ? null : decode(raw);
  };
  var readable = (text) => encodeURIComponent(text).replace(/%2F/gi, "/").replace(/%3A/gi, ":");
  var isHomeHash = (hash) => HOME_HASH.test(String(hash ?? ""));
  var isRecommendationsHash = (hash) => isHomeHash(hash) || PAGE_HASH.test(String(hash ?? ""));
  function createDiscoveryAddress(JE) {
    const label = (key, fallback) => {
      const text = typeof JE.t === "function" ? JE.t(key) : "";
      return text && text !== key ? text : fallback;
    };
    const matchDefault = (id) => JE.discoveryFilters?.MATCH_DEFAULTS?.[id] ?? MATCH_DEFAULTS[id];
    const isBound = (id, text, upper) => typeof JE.discoveryFilters?.isBound === "function" ? JE.discoveryFilters.isBound(id, text, upper) : String(text ?? "").trim() === "";
    const sortValues = () => (JE.discoveryFilter?.SORT_OPTIONS ?? []).map((option) => option.value);
    const roleName = (id) => id === "cast" ? label("discovery_role_acting", "Acting") : label(`discovery_role_${id.toLowerCase().replace(/[^a-z]+/g, "_")}`, id);
    function filtersOfHash(hash, locale) {
      const pairs = ownPairs(hash);
      const type = valueOf(pairs, TYPE_PARAM);
      const mode = type === "movies" ? "movies" : type === "series" ? "tv" : "mixed";
      const selection = {};
      for (const [id, param] of RANGE_PARAMS2) {
        const value = valueOf(pairs, param);
        const at = value ? value.indexOf("..") : -1;
        if (!value || at < 0) continue;
        const bounds = [value.slice(0, at).trim(), value.slice(at + 2).trim()].map((bound, index) => bound.length <= MAX_BOUND && isBound(id, bound, index === 1) ? bound : "");
        const range = [bounds[0] ?? "", bounds[1] ?? ""];
        if (range[0] || range[1]) selection[id] = range;
      }
      let names = null;
      try {
        names = new Intl.DisplayNames([locale || document.documentElement.lang || "en"], { type: "language" });
      } catch {
        names = null;
      }
      for (const [id, param, shape, named] of LIST_PARAMS) {
        const raw = rawOf(pairs, param);
        if (!raw) continue;
        const items = [];
        for (const entry of raw.split(",").slice(0, MAX_LIST)) {
          const at = named ? entry.indexOf(":") : -1;
          const itemId = decode(at < 0 ? entry : entry.slice(0, at)).trim();
          if (!shape.test(itemId) || items.some((item) => item.id === itemId)) continue;
          let name = at < 0 ? "" : decode(entry.slice(at + 1)).trim().slice(0, MAX_NAME);
          if (id === "role") name = roleName(itemId);
          if (id === "rating") name = itemId.split(":")[2] || itemId;
          if (id === "language" || id === "withoutLanguage") {
            try {
              name = names?.of(itemId) || "";
            } catch {
              name = "";
            }
          }
          items.push({ id: itemId, name: name || itemId });
        }
        if (items.length > 0) selection[id] = items;
      }
      const match = {};
      for (const [param, value] of [[ANY_PARAM, "any"], [ALL_PARAM, "all"]]) {
        for (const id of (valueOf(pairs, param) || "").split(",")) {
          const matched = MATCHED.find((entry) => entry === id);
          if (matched && selection[matched] && value !== matchDefault(matched)) match[matched] = value;
        }
      }
      if (Object.keys(match).length > 0) selection.match = match;
      const sort = valueOf(pairs, SORT_PARAM) || "";
      return { mode, selection, sort: sort && sortValues().includes(sort) ? sort : "" };
    }
    function filterPairs(filters, withSort) {
      const pairs = [];
      const selection = filters.selection || {};
      if (filters.mode === "movies" || filters.mode === "tv") pairs.push(`${TYPE_PARAM}=${filters.mode === "tv" ? "series" : "movies"}`);
      for (const [id, param] of RANGE_PARAMS2) {
        const range = selection[id];
        const [from = "", to = ""] = [String(range?.[0] ?? "").trim(), String(range?.[1] ?? "").trim()].map((bound, index) => isBound(id, bound, index === 1) ? bound : "");
        if (from || to) pairs.push(`${param}=${readable(from)}..${readable(to)}`);
      }
      for (const [id, param, , named] of LIST_PARAMS) {
        const items = selection[id] ?? [];
        if (items.length === 0) continue;
        pairs.push(`${param}=${items.map((item) => named ? `${readable(String(item.id))}:${encodeURIComponent(String(item.name ?? ""))}` : readable(String(item.id))).join(",")}`);
      }
      const matched = (value) => MATCHED.filter((id) => (selection[id] ?? []).length > 0 && value !== matchDefault(id) && (selection.match?.[id] ?? matchDefault(id)) === value);
      for (const [param, value] of [[ANY_PARAM, "any"], [ALL_PARAM, "all"]]) {
        const ids = matched(value);
        if (ids.length > 0) pairs.push(`${param}=${ids.join(",")}`);
      }
      if (withSort && filters.sort) pairs.push(`${SORT_PARAM}=${encodeURIComponent(filters.sort)}`);
      return pairs;
    }
    function categoryOfHash(hash) {
      if (!isRecommendationsHash(hash)) return null;
      const key = valueOf(ownPairs(hash), CATEGORY_PARAM);
      return key && CATEGORY_KEY.test(key) ? key : null;
    }
    function addressWith(hash, category, filters, withSort) {
      const { head, pairs, fragment } = split(hash);
      const own = category ? [`${CATEGORY_PARAM}=${encodeURIComponent(category)}`] : [];
      own.push(...filterPairs(filters, withSort));
      const inQuery = pairs.filter((pair) => OWN_PARAMS.has(nameOf(pair)));
      if (fragment === null && own.join("&") === inQuery.join("&")) return hash;
      if (own.length === 0 && inQuery.length === 0) return head;
      return `${head || "#/home"}#${own.join("&")}`;
    }
    function withoutOwn(hash) {
      const { route, pairs } = split(hash);
      const kept = pairs.filter((pair) => !OWN_PARAMS.has(nameOf(pair)));
      return kept.length > 0 ? `${route}?${kept.join("&")}` : route;
    }
    function current(filterModule, sortModule) {
      const filter = JE.discoveryFilter;
      return {
        mode: filter?.getFilterMode?.(filterModule) || "mixed",
        selection: JE.discoveryFilters?.selectionOf?.(filterModule) || {},
        sort: sortModule ? filter?.getSortMode?.(sortModule) || "" : ""
      };
    }
    function filtersOf(text, scope = "feed") {
      const source = String(text ?? "");
      const said = filtersOfHash(source.startsWith("#") || source.includes("?") ? source : `#?${source}`);
      const offered = JE.discoveryFilters?.offeredFilters?.(scope, JE.pluginConfig) ?? [];
      const selection = {};
      for (const [id, range] of RANGE_PARAMS2.map(([id2]) => [id2, said.selection[id2]])) {
        if (range && offered.includes(id)) selection[id] = range;
      }
      for (const [id] of LIST_PARAMS) {
        const list = said.selection[id];
        if (list && offered.includes(id)) selection[id] = list;
      }
      const match = {};
      for (const id of MATCHED) {
        const value = said.selection.match?.[id];
        if (value && offered.includes(id)) match[id] = value;
      }
      if (Object.keys(match).length > 0) selection.match = match;
      return { mode: said.mode, selection, sort: said.sort };
    }
    function adopt(filterModule, sortModule, options = {}) {
      const withType = options.withType !== false;
      const withSort = options.withSort ?? !!sortModule;
      const now = current(filterModule, withSort ? sortModule : null);
      const said = filtersOf(window.location.hash, options.scope || "feed");
      const wanted = { mode: withType ? said.mode : now.mode, selection: said.selection, sort: withSort ? said.sort : "" };
      if (filterPairs(wanted, withSort).join("&") === filterPairs(now, withSort).join("&")) return false;
      JE.discoveryFilter?.setFilterMode?.(filterModule, wanted.mode);
      JE.discoveryFilters?.setSelection?.(filterModule, wanted.selection);
      if (withSort && sortModule) {
        if (wanted.sort) JE.discoveryFilter?.setSortMode?.(sortModule, wanted.sort);
        else JE.discoveryFilter?.resetSortMode?.(sortModule);
      }
      return true;
    }
    function go(hash, options = {}) {
      const url = `${window.location.pathname}${window.location.search}${hash}`;
      const push = options.push === true;
      const state = "state" in options ? options.state : push ? null : history.state;
      const navigation = JE.core?.navigation;
      if (typeof navigation?.setAddressQuietly === "function") navigation.setAddressQuietly(state, url, push);
      else if (push) history.pushState(state, "", url);
      else history.replaceState(state, "", url);
    }
    function write(filterModule, sortModule, withSort = !!sortModule) {
      const hash = window.location.hash;
      const next = addressWith(hash, categoryOfHash(hash), current(filterModule, withSort ? sortModule : null), withSort);
      if (next !== hash) go(next);
    }
    return {
      OWN_PARAMS,
      isHomeHash,
      isRecommendationsHash,
      filtersOfHash,
      filtersOf,
      filterPairs,
      categoryOfHash,
      addressWith,
      withoutOwn,
      current,
      adopt,
      write,
      go
    };
  }

  // client/src/core/api/outside.ts
  var OUTSIDE = /\/JellyfinEnhanced\/(?:(jellyseerr|arr\/(?:requests|issues)(?![^/?]))|(arr|tmdb|watch-providers|mdblist-ratings|ddd|anilist|translate|maintainerr|reclaimerr|studio|genre|boxset|person|people)\/)/;
  function serviceOf(url) {
    const [, seerr, other] = OUTSIDE.exec(url) ?? [];
    return seerr ? "seerr" : other;
  }

  // client/src/features/seerr/cache-keys.ts
  var managedKey = (prefix, path) => `${prefix}:${path}`;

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
  function outlasts(kept, error, at) {
    return at > 0 && isAway(error) && !(kept && at < kept.since);
  }

  // client/src/features/seerr/discovery/domain.ts
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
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
  function isGenreEntry(value) {
    return isRecord(value) && typeof value.id === "number" && typeof value.name === "string";
  }
  function decodeGenreList(value) {
    if (!Array.isArray(value)) throw decodeError("genre list");
    return value.filter(isGenreEntry);
  }
  function hasItemType(item, type) {
    return isRecord(item) && item.Type === type;
  }

  // client/src/features/seerr/discovery/managed-fetch.ts
  var userChanged = () => abortError("User changed during request");
  function currentCheck(JE) {
    const session = JE.session;
    if (!session) return () => true;
    const epoch = session.getEpoch();
    return () => session.isCurrent(epoch);
  }
  function createManagedFetch(JE, client) {
    return async function fetchWithManagedRequest(path, cachePrefix, options = {}) {
      const api = client();
      if (!api) throw new Error("Jellyfin ApiClient is unavailable");
      const url = api.getUrl(path);
      const { signal, onFresh, check, onRefused, onAway } = options;
      const manager = JE.requestManager;
      const stillCurrent = currentCheck(JE);
      if (!manager) {
        if (!api.ajax) throw new Error("Jellyfin ApiClient cannot issue requests");
        const data = await api.ajax({
          type: "GET",
          url,
          headers: { "X-Jellyfin-User-Id": api.getCurrentUserId() },
          dataType: "json"
        });
        if (!stillCurrent()) throw userChanged();
        throwIfAborted(signal);
        return data;
      }
      const cacheKey = managedKey(cachePrefix, path);
      const cached = manager.getCached(cacheKey);
      if (cached) return cached;
      const known = options.kept && onFresh ? JE.live?.kept.known : void 0, question = `seerr ${path}`, started = Date.now();
      const fetchPage = async (acceptPast) => {
        const keep = known?.asks(question), withRequests = JE.jellyseerrAPI?.answerFromNow?.();
        const requestedAt = manager.cacheStamp?.();
        const token = api.accessToken();
        const response = await manager.fetchWithRetry(url, {
          method: "GET",
          headers: {
            "X-Jellyfin-User-Id": api.getCurrentUserId(),
            Authorization: `MediaBrowser Token="${token}"`,
            Accept: "application/json",
            ...acceptPast ? { "X-JE-Accept-Past": "1" } : {}
          },
          ...signal ? { signal } : {}
        });
        const data = await response.json();
        if (!stillCurrent()) throw userChanged();
        check?.(data);
        if (acceptPast && response.status === 203) void correct(data);
        else {
          manager.setCache(cacheKey, data, requestedAt);
          keep?.(data);
        }
        return withRequests ? withRequests(data) : data;
      };
      const correct = async (shown, at, again = false) => {
        try {
          const data = await manager.deduplicatedFetch(
            cacheKey,
            () => manager.withConcurrencyLimit(() => fetchPage(false), { priority: "low", outside: serviceOf(path) }),
            signal
          );
          throwIfAborted(signal);
          if (manager.getCached(cacheKey) !== data) {
            if (!again) await correct(shown, at, true);
            return;
          }
          if (JSON.stringify(data) !== JSON.stringify(shown)) onFresh?.(data);
        } catch (error) {
          if (signal?.aborted || !stillCurrent()) return;
          if (!outlasts(JE.live?.kept, error, at ?? started)) {
            known?.forget(question);
            onRefused?.(error);
            return;
          }
          onAway?.();
          console.debug("🪼 Jellyfin Enhanced: Seerr did not confirm what is shown from before", error);
        }
      };
      const reading = known?.ready;
      if (reading) {
        await reading;
        if (!stillCurrent()) throw userChanged();
        throwIfAborted(signal);
      }
      const last = known?.last(question);
      if (last) {
        try {
          check?.(last.value);
          void correct(last.value, last.at);
          return last.value;
        } catch {
          known?.forget(question);
        }
      }
      return manager.deduplicatedFetch(onFresh ? `${cacheKey}|past` : cacheKey, () => manager.withConcurrencyLimit(() => {
        if (!stillCurrent()) return Promise.reject(userChanged());
        const hit = manager.getCached(cacheKey);
        return hit ? Promise.resolve(hit) : fetchPage(!!onFresh);
      }, { outside: serviceOf(path) }), signal);
    };
  }
  var GENRE_LIST_PREFIX = "je-tmdb-genres:";
  var GENRE_LIST_TTL_MS = 30 * 60 * 1e3;
  function readStoredGenreList(deps, key) {
    try {
      const raw = deps.storage().getItem(key);
      if (!raw) return null;
      const entry = JSON.parse(raw);
      if (!isRecord(entry) || typeof entry.storedAt !== "number") return null;
      const age = deps.now() - entry.storedAt;
      if (!(age >= 0 && age < GENRE_LIST_TTL_MS)) return null;
      const { genres } = entry;
      if (!Array.isArray(genres) || genres.length === 0 || !genres.every(isGenreEntry)) return null;
      return genres;
    } catch {
      return null;
    }
  }
  function createGenreListFetch(JE, deps) {
    return async function fetchTmdbGenreList(mediaType, options = {}) {
      const serverId = JE.session?.getServerId?.();
      const userId = JE.session?.getUserId?.();
      const key = serverId && userId ? `${GENRE_LIST_PREFIX}${serverId}:${userId}:${mediaType}` : null;
      const stored = key ? readStoredGenreList(deps, key) : null;
      if (stored) return stored;
      const stillCurrent = currentCheck(JE);
      const keep = (data) => {
        const list = decodeGenreList(data);
        if (key && list.length > 0 && stillCurrent()) {
          try {
            deps.storage().setItem(key, JSON.stringify({ storedAt: deps.now(), genres: list }));
          } catch {
          }
        }
        return list;
      };
      const genres = keep(await deps.fetchWithManagedRequest(`/JellyfinEnhanced/tmdb/genres/${mediaType}`, "genre", { onFresh: keep, check: decodeGenreList }));
      throwIfAborted(options.signal);
      return genres;
    };
  }

  // client/src/features/seerr/discovery/navigation-record.ts
  var NAVIGATION_EVENTS = ["je:navigate", "hashchange", "popstate"];
  function listSignature(page) {
    const container = page?.querySelector(".itemsContainer");
    if (!container) return "";
    const first = container.firstElementChild;
    const label = first?.getAttribute("data-id") || first?.getAttribute("data-index") || first?.textContent?.trim().slice(0, 40) || "";
    return `${container.childElementCount}|${label}`;
  }
  function createNavigationRecord(pageHash, from) {
    const seen = from ? { ...from } : {
      visibleAtNavigation: null,
      visibleContentAtNavigation: "",
      snapshotHash: null,
      shownView: null,
      shownViewHash: null
    };
    function snapshotVisiblePage() {
      if (pageHash() === seen.snapshotHash) return;
      seen.snapshotHash = pageHash();
      seen.visibleAtNavigation = document.querySelector(".page:not(.hide)");
      seen.visibleContentAtNavigation = listSignature(seen.visibleAtNavigation);
    }
    function showed(element) {
      if (!(element instanceof HTMLElement)) return;
      seen.shownView = element;
      seen.shownViewHash = pageHash();
    }
    const onViewShow = (event) => showed(event.target);
    return {
      showed,
      state: () => ({ ...seen }),
      /** The view the router showed for the address as it is now, while it is still showing. */
      shownNow: () => seen.shownView?.isConnected && !seen.shownView.classList.contains("hide") && seen.shownViewHash === pageHash() ? seen.shownView : null,
      /** Whether a page is still the one the navigation started from, holding what it held then. */
      isStale: (page) => !!page && page === seen.visibleAtNavigation && listSignature(page) === seen.visibleContentAtNavigation,
      /** Starts recording; returns what stops it. */
      listen() {
        for (const type of NAVIGATION_EVENTS) window.addEventListener(type, snapshotVisiblePage, true);
        document.addEventListener("viewshow", onViewShow, true);
        return () => {
          for (const type of NAVIGATION_EVENTS) window.removeEventListener(type, snapshotVisiblePage, true);
          document.removeEventListener("viewshow", onViewShow, true);
        };
      }
    };
  }

  // client/src/features/seerr/discovery/section-loader.ts
  var SECTIONS_GROUP = "seerr-discovery";
  function sectionEnabled(config, key, byDefault = true) {
    if (config?.JellyseerrEnabled === false) return false;
    const value = config?.[key];
    return byDefault ? value !== false : !!value;
  }
  function createSectionLoader(JE, client) {
    let latestCheck = 0, askedAgain = 0;
    let againTimer;
    let sectionPageId = null;
    const shownId = () => parseDetailId(window.location.hash);
    async function lookUp(id) {
      if (JE.helpers?.getItemCached) return JE.helpers.getItemCached(id);
      const api = client();
      return api?.getItem?.(api.getCurrentUserId(), id);
    }
    async function loadForDetailsPage(byItself = false) {
      clearTimeout(againTimer);
      askedAgain = byItself ? askedAgain + 1 : 0;
      const check = ++latestCheck;
      const loader = JE.loader;
      if (!loader || JE.discoveryBase || loader.state()[SECTIONS_GROUP]) return;
      const person = sectionEnabled(JE.pluginConfig, "JellyseerrShowPersonDiscovery");
      const collection = sectionEnabled(JE.pluginConfig, "JellyseerrShowCollectionDiscovery");
      const id = person || collection ? shownId() : null;
      if (!id) return;
      let item;
      try {
        item = await lookUp(id);
      } catch (error) {
        console.debug("🪼 Jellyfin Enhanced: Seerr Discovery: could not look up the item of this page", error);
        if (askedAgain < ASK_AGAIN.length && check === latestCheck && isAway(error)) {
          againTimer = window.setTimeout(() => {
            void loadForDetailsPage(true);
          }, ASK_AGAIN[askedAgain]);
        }
        return;
      }
      if (check !== latestCheck || shownId() !== id) return;
      if (!(person && hasItemType(item, "Person")) && !(collection && hasItemType(item, "BoxSet"))) return;
      sectionPageId = id;
      await loader.ensure([SECTIONS_GROUP], { pace: "background" });
    }
    return {
      /**
       * Whether the address is that page. The loader's rule for the sections reads it, so a load of which nothing
       * arrived is asked for again after the pause, as on a list page.
       */
      isSectionPage: () => sectionPageId !== null && shownId() === sectionPageId,
      loadForDetailsPage: () => loadForDetailsPage()
    };
  }

  // client/src/features/seerr/discovery/discovery-entry.ts
  var OWNER = "jellyseerr-discovery-entry";
  (function() {
    "use strict";
    const { JE, api } = discoveryHost();
    const address = JE.discoveryAddress = createDiscoveryAddress(JE);
    const record = createNavigationRecord(() => address.withoutOwn(window.location.hash));
    const sections = createSectionLoader(JE, api);
    const fetchWithManagedRequest = createManagedFetch(JE, api);
    JE.discoveryEntry = {
      idFromDetailUrl: () => parseDetailId(window.location.hash),
      idFromListParam: (param) => () => parseListParam(window.location.hash, param),
      listSignature,
      navigationState: record.state,
      isSectionPage: sections.isSectionPage,
      fetchWithManagedRequest,
      fetchTmdbGenreList: createGenreListFetch(JE, {
        storage: () => window.sessionStorage,
        now: () => Date.now(),
        fetchWithManagedRequest
      })
    };
    const releaseDetachedPosters = () => JE.jellyseerrUI?.releasePosters?.();
    const load = () => {
      void sections.loadForDetailsPage();
    };
    const navigation = JE.core?.navigation;
    const lifecycle = JE.core?.lifecycle?.register(OWNER);
    record.listen();
    lifecycle?.onTeardown(releaseDetachedPosters);
    lifecycle?.teardownOn("navigate");
    JE.session?.onUserChange(OWNER, releaseDetachedPosters);
    JE.live?.feature({ name: "seerr-discovery-entry", config: ["JellyseerrEnabled", "JellyseerrShowPersonDiscovery", "JellyseerrShowCollectionDiscovery"], apply: load });
    navigation?.onNavigate(load);
    navigation?.onViewPage((_view, element) => {
      record.showed(element);
      load();
    });
    load();
  })();
})();
})();
//# sourceMappingURL=discovery-entry.js.map
