(() => {
"use strict";
(() => {
  // client/src/core/live.ts
  var KEEP_MS = 36 * 36e5;
  var PAGES = "JE_pages";

  // client/src/core/kept-pages.ts
  var MOST_OF_ONE = 3e5;
  var MOST_OF_ALL = 12e5;
  var MOST = 40;
  var WRITE_MS = 3e4;
  var PATIENCE_MS = 1e3;
  var INTERNAL = /^(?:path|\w*folder|\w*token|apiKey|profileName|settings|executionError|requestsError)$/i;
  var ADDRESS = /:\/\/|\S@\S+\.\S/;
  var PICTURE = /^(?:poster|backdrop)Url$/;
  var writable = (key, value) => INTERNAL.test(key) || typeof value === "string" && (PICTURE.test(key) ? !value.startsWith("https://") : ADDRESS.test(value)) ? void 0 : value;
  var isEntry = (value) => typeof value === "object" && value !== null && typeof value.question === "string" && typeof value.owner === "string" && typeof value.at === "number" && typeof value.text === "string";
  function noted() {
    try {
      const [whose = "", , ...forgotten] = localStorage.getItem(PAGES)?.split("\n") ?? [];
      return { whose, forgotten };
    } catch {
      return { whose: "", forgotten: [] };
    }
  }
  function createKnown(live, { owner }) {
    const entries = /* @__PURE__ */ new Map();
    const unwritten = /* @__PURE__ */ new Set();
    const written = /* @__PURE__ */ new Set();
    let turn = 0;
    const stale = [];
    let over = !owner || !window.indexedDB;
    let opened = false;
    let timer, database, ready;
    const counts = () => !over && live.kept.known === known;
    const use = (mode, work) => (database ?? (database = new Promise((resolve, reject) => {
      const request = window.indexedDB.open(PAGES, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("answers", { keyPath: "question" });
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          database = void 0;
          request.result.close();
        };
        resolve(request.result);
      };
      request.onerror = () => {
        reject(request.error);
      };
    }))).then((db) => new Promise((resolve, reject) => {
      const transaction = db.transaction("answers", mode);
      work(transaction.objectStore("answers"));
      transaction.oncomplete = () => {
        resolve();
      };
      transaction.onabort = () => {
        reject(transaction.error);
      };
    })).catch((error) => {
      database = void 0;
      console.debug("🪼 Jellyfin Enhanced: This browser does not keep what pages showed:", error);
    });
    function note(forgotten = []) {
      try {
        localStorage.setItem(PAGES, [owner, Date.now(), ...forgotten].join("\n"));
      } catch {
        over = true;
      }
    }
    const startingWith = (beginning) => window.IDBKeyRange.bound(beginning, `${beginning}￿`);
    function heed(forgotten) {
      for (const beginning of forgotten) for (const question of [...entries.keys()]) if (question.startsWith(beginning)) {
        entries.delete(question);
        unwritten.add(question);
      }
    }
    function write() {
      clearTimeout(timer);
      timer = void 0;
      if (!unwritten.size || !counts()) return;
      const { whose, forgotten } = noted();
      if (whose !== owner) over = true;
      else {
        heed(forgotten);
        note();
      }
      if (over) {
        entries.clear();
        return;
      }
      const questions = [...unwritten], held = questions.map((question) => entries.get(question));
      unwritten.clear();
      void use("readwrite", (store) => {
        questions.forEach((question, index) => {
          const entry = held[index];
          if (entry) store.put(entry);
          else store.delete(question);
        });
      });
      questions.forEach((question, index) => {
        if (held[index]) written.add(question);
        else written.delete(question);
      });
    }
    function plan() {
      const soon = [...unwritten].some((question) => !written.has(question));
      if (timer !== void 0 && !soon) return;
      clearTimeout(timer);
      timer = setTimeout(write, soon ? 500 : WRITE_MS);
    }
    function keep(question, value) {
      const text2 = JSON.stringify(value, writable), before = entries.get(question);
      entries.delete(question);
      if (text2.length <= MOST_OF_ONE) entries.set(question, { question, owner, at: Date.now(), text: text2 });
      let size = [...entries.values()].reduce((sum, entry) => sum + entry.text.length, 0);
      for (const [oldest, entry] of entries) {
        if (entries.size <= MOST && size <= MOST_OF_ALL) break;
        entries.delete(oldest);
        unwritten.add(oldest);
        size -= entry.text.length;
      }
      unwritten.add(question);
      if (before?.text !== text2) plan();
    }
    function join(found) {
      const isKept = (entry) => isEntry(entry) && entry.owner === owner && entry.at <= Date.now() && Date.now() - entry.at < KEEP_MS;
      const newer = [...entries.values()];
      entries.clear();
      for (const entry of found.filter(isKept).sort((a, b) => a.at - b.at)) entries.set(entry.question, entry);
      heed(stale);
      for (const entry of newer) {
        entries.delete(entry.question);
        entries.set(entry.question, entry);
      }
      for (const value of found) if (isEntry(value)) {
        written.add(value.question);
        if (!entries.has(value.question)) unwritten.add(value.question);
      }
      if (unwritten.size) plan();
    }
    function open() {
      if (opened || !counts()) return;
      opened = true;
      document.addEventListener("visibilitychange", left);
      const { whose, forgotten } = noted();
      note(whose === owner ? forgotten : []);
      if (over) return;
      if (whose !== owner) {
        window.indexedDB.deleteDatabase(PAGES);
        return;
      }
      const reading = use(forgotten.length ? "readwrite" : "readonly", (store) => {
        for (const beginning of forgotten) store.delete(startingWith(beginning));
        const all = store.getAll();
        all.onsuccess = () => {
          if (counts()) join(all.result);
        };
      }).then(() => {
        const now = noted();
        if (forgotten.length && counts() && now.whose === owner) note(now.forgotten.filter((beginning) => !forgotten.includes(beginning)));
      });
      ready = Promise.race([reading, new Promise((resolve) => {
        setTimeout(resolve, PATIENCE_MS);
      })]).then(() => {
        ready = void 0;
      });
    }
    function left() {
      if (live.kept.known !== known) document.removeEventListener("visibilitychange", left);
      if (document.visibilityState !== "hidden") return;
      write();
      void database?.then((db) => {
        db.close();
      }).catch(() => {
      });
      database = void 0;
    }
    const known = {
      get ready() {
        open();
        return ready;
      },
      last(question, within = KEEP_MS) {
        open();
        const entry = counts() ? entries.get(question) : void 0;
        if (!entry || Date.now() - entry.at >= Math.min(within, KEEP_MS)) return void 0;
        return { value: JSON.parse(entry.text), at: entry.at };
      },
      asks(question) {
        open();
        const asked = turn;
        return (value) => {
          if (asked === turn && counts()) keep(question, value);
        };
      },
      forget(beginning) {
        turn++;
        stale.push(beginning);
        for (const question of [...entries.keys(), ...written]) if (question.startsWith(beginning)) {
          entries.delete(question);
          written.delete(question);
        }
        if (!counts() || noted().whose !== owner) return;
        void use("readwrite", (store) => {
          store.delete(startingWith(beginning));
        });
      }
    };
    if (noted().whose === owner) (window.requestIdleCallback ?? setTimeout)(open);
    return known;
  }
  function keptPages(live) {
    var _a;
    return live && ((_a = live.kept).known ?? (_a.known = createKnown(live, live.kept)));
  }

  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }

  // client/src/features/seerr/host-discovery.ts
  function discoveryHost() {
    const host = window;
    const JE = host.JellyfinEnhanced ?? (host.JellyfinEnhanced = {});
    return { JE, api: () => host.ApiClient };
  }
  var discoveryContexts = /* @__PURE__ */ new WeakMap();
  function discoveryContext(JE) {
    let ctx = discoveryContexts.get(JE);
    if (!ctx) {
      ctx = featureContext("seerr", JE, {
        internalSlots: ["recommendationsPage"],
        internalsObject: () => JE.internals ?? (JE.internals = {})
      });
      discoveryContexts.set(JE, ctx);
    }
    return ctx;
  }
  function filterOf(JE) {
    if (!JE.discoveryFilter) throw new Error("Discovery filter utilities are not loaded");
    return JE.discoveryFilter;
  }
  function identityKey(JE) {
    const session = JE.session;
    if (!session) return "";
    return `${session.getServerId?.() ?? ""}:${session.getUserId?.() ?? ""}:${session.getEpoch()}`;
  }

  // client/src/features/shared/seerr-failure.ts
  function property(value, key) {
    if (typeof value !== "object" || value === null) return void 0;
    const found = Reflect.get(value, key);
    return found;
  }
  var text = (value) => typeof value === "string" && value ? value : null;
  function errorBody(error) {
    const body = property(error, "responseJSON");
    const outcome = property(body, "requestOutcome");
    return {
      message: text(property(body, "message")),
      code: text(property(body, "code")),
      requestOutcome: outcome === "unknown" || outcome === "rejected" || outcome === "not_sent" ? outcome : null
    };
  }

  // client/src/features/seerr/discovery/domain.ts
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function isSeerrResult(value) {
    return isRecord(value);
  }
  function decodeError(what) {
    const error = new Error(`Unexpected ${what} response`);
    error.name = "DecodeError";
    return error;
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
  function decodeGenreSlider(value) {
    if (!Array.isArray(value)) return null;
    const entries = [];
    for (const row of value) {
      if (!isRecord(row) || typeof row.id !== "number" || typeof row.name !== "string") continue;
      const backdrops = Array.isArray(row.backdrops) ? row.backdrops.filter((b) => typeof b === "string") : [];
      entries.push({ id: row.id, name: row.name, backdrops });
    }
    return entries;
  }

  // client/src/features/seerr/recommendations/stage.ts
  var LOG_PREFIX = "🪼 Jellyfin Enhanced: Recommendations:";
  var SORT_MODULE = "recommendationsCategory";
  var FILTER_MODULE = "recommendations";
  function recommendationsHost() {
    const { JE } = discoveryHost();
    const own = discoveryContext(JE).own;
    return { JE, P: own.recommendationsPage ?? (own.recommendationsPage = {}) };
  }
  function part(P, key) {
    const value = P[key];
    if (value === void 0 || value === null) throw new Error(`Recommendations module "${key}" is not loaded`);
    return value;
  }

  // client/src/features/seerr/recommendations/recommendations-data.ts
  var EMPTY_SLIDER_RETRY_MS = 60 * 1e3;
  var TRENDING_FILTERED_PAGES = 3;
  var TRENDING_FILTERED_ENOUGH = 12;
  function localDay(now = /* @__PURE__ */ new Date()) {
    const two = (value) => String(value).padStart(2, "0");
    return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  }
  function shownForType(kind, mode) {
    return !kind || mode === "mixed" || (mode === "movies" ? kind === "movie" : kind === "tv");
  }
  var isTrendingPath = (path) => /\/discover\/trending$/.test(path);
  function feedRequest(path, page, filterQuery, today) {
    if (!filterQuery || isTrendingPath(path)) return `${path}?page=${page}`;
    const upcoming = /\/discover\/(movies|tv)\/upcoming$/.exec(path);
    if (!upcoming) return `${path}?page=${page}${filterQuery}`;
    const name = upcoming[1] === "movies" ? "primaryReleaseDateGte" : "firstAirDateGte";
    const own = new RegExp(`&${name}=([^&]*)`).exec(filterQuery)?.[1];
    let given = "";
    try {
      given = own ? decodeURIComponent(own) : "";
    } catch {
      given = "";
    }
    const from = given > today ? given : today;
    const rest = filterQuery.replace(new RegExp(`&${name}=[^&]*`, "g"), "");
    return `${path.replace(/\/upcoming$/, "")}?page=${page}&${name}=${encodeURIComponent(from)}${rest}`;
  }
  var idleCategory = () => ({
    activeScrollObserver: null,
    isLoading: false,
    filtered: false,
    sort: "",
    feeds: [],
    controller: null,
    yieldStats: { fetched: 0, rendered: 0 },
    shown: /* @__PURE__ */ new Map()
  });
  (function() {
    "use strict";
    const { JE, P } = recommendationsHost();
    keptPages(JE.live);
    const state = {
      pageVisible: false,
      previousPage: null,
      currentAbortController: null,
      categoryPageVisible: false,
      categoryPreviousPage: null,
      categoryReturnsToPage: false,
      categoryState: idleCategory(),
      renders: /* @__PURE__ */ new Map()
    };
    const fetchWithManagedRequest = (path, options) => filterOf(JE).fetchWithManagedRequest(path, "recommendations", options);
    const filters = () => filterOf(JE);
    function routedFilters(path, kind) {
      const query = kind ? filters().feedQuery?.(FILTER_MODULE, kind) ?? "" : "";
      return kind && JE.discoveryFilters?.routeFeed ? JE.discoveryFilters.routeFeed(path, kind, filters().getFilters?.(FILTER_MODULE) ?? {}, query) : { query, keep: null };
    }
    function sortQuery(path, kind, sort) {
      if (!sort || !kind || /\/upcoming$/.test(path) && !routedFilters(path, kind).query) return "";
      const value = sort.replace("release_date", kind === "tv" ? "first_air_date" : "primary_release_date");
      return `&sortBy=${encodeURIComponent(value)}`;
    }
    async function feedPage(path, kind, page, { signal, onFresh, kept, onRefused, onAway } = {}, sort = "") {
      if (kept) keptPages(JE.live);
      const routed = routedFilters(path, kind);
      const query = sortQuery(path, kind, sort) + routed.query;
      const keep = routed.keep;
      const read = (data) => {
        const answer = decodeFeedPage(data);
        return keep ? { ...answer, results: answer.results.filter(keep) } : answer;
      };
      return read(await fetchWithManagedRequest(
        feedRequest(path, page, query, localDay()),
        { signal, check: decodeFeedPage, kept, onRefused, onAway, onFresh: onFresh && ((fresh) => onFresh(read(fresh))) }
      ));
    }
    function keepLoaded(results) {
      const selection = filters().getFilters(FILTER_MODULE);
      if (JE.discoveryFilters?.checkableOnLoaded && !JE.discoveryFilters.checkableOnLoaded(selection)) return null;
      return filters().filterByMediaType(filters().keepByFilters(FILTER_MODULE, results), filters().getFilterMode(FILTER_MODULE));
    }
    const isNarrowed = () => (filters().getFilterMode?.(FILTER_MODULE) ?? "mixed") !== "mixed" || !!filters().hasMoreFilters?.(FILTER_MODULE);
    const filterSignature = () => JSON.stringify([filters().getFilterMode(FILTER_MODULE), filters().getFilters(FILTER_MODULE)]);
    function clearFilters() {
      filters().clearFilters(FILTER_MODULE);
      filters().setFilterMode(FILTER_MODULE, filters().MODES.MIXED);
    }
    const addressHoldsFilters = () => !!JE.discoveryAddress?.isRecommendationsHash(window.location.hash);
    async function fetchRowResults(row, signal, { onFresh, onRefused, onAway } = {}) {
      if (!isTrendingPath(row.path) || !isNarrowed()) {
        return (await feedPage(row.path, row.kind, 1, { signal, onFresh: onFresh && ((fresh) => onFresh(fresh.results)), kept: true, onRefused, onAway })).results;
      }
      const withRequests = JE.jellyseerrAPI?.answerFromNow?.();
      const kept = [];
      for (let page = 1; page <= TRENDING_FILTERED_PAGES && kept.length < TRENDING_FILTERED_ENOUGH; page++) {
        const answer = decodeFeedPage(await fetchWithManagedRequest(`${row.path}?page=${page}`, { signal, check: decodeFeedPage }));
        const fit = keepLoaded(answer.results);
        if (fit === null) break;
        kept.push(...fit);
        if (page >= (Number(answer.totalPages) || 1)) break;
      }
      return withRequests ? withRequests({ results: kept }).results : kept;
    }
    function fetchAllRows(signal, onRow, onAway) {
      const mode = filters().getFilterMode?.(FILTER_MODULE) ?? "mixed";
      const load = async (row) => {
        const at = Date.now();
        const onFresh = onRow && ((results) => onRow({ row, results, failed: false, at }));
        const failure = (error) => ({ row, results: [], failed: true, noAccount: errorBody(error).code === "unlinked", at });
        try {
          return { row, results: await fetchRowResults(row, signal, { onFresh, onRefused: (error) => onRow?.(failure(error)), onAway }), failed: false, at };
        } catch (error) {
          return { ...failure(error), error };
        }
      };
      return Promise.all(part(P, "ROWS").filter((row) => shownForType(row.kind, mode)).map(async (row) => {
        const result = await load(row);
        onRow?.(result);
        return result;
      }));
    }
    const genreSliders = /* @__PURE__ */ new Map();
    function fetchGenreSlider(mediaType, again = false) {
      const key = `${identityKey(JE)}|${mediaType}`;
      const cached = genreSliders.get(key);
      if (cached && Date.now() < cached.retryAt && !(again && cached.failed)) return cached.promise;
      const entry = { promise: Promise.resolve(null), retryAt: Date.now() + EMPTY_SLIDER_RETRY_MS, failed: false };
      entry.promise = Promise.resolve().then(() => JE.jellyseerrAPI?.fetchGenreSlider?.(mediaType, (fresh) => {
        const list = decodeGenreSlider(fresh);
        if (list?.length) entry.promise = Promise.resolve(list);
      })).then(decodeGenreSlider).catch(() => null).then((list) => {
        entry.failed = list === null;
        if (list?.length) entry.retryAt = Infinity;
        return list;
      });
      genreSliders.set(key, entry);
      return entry.promise;
    }
    function disposeRender(container) {
      const owner = state.renders.get(container);
      if (!owner) return;
      state.renders.delete(container);
      owner.controller.abort();
      if (state.currentAbortController === owner.controller) state.currentAbortController = null;
      owner.disposers.splice(0).forEach((stop) => stop());
      JE.jellyseerrUI?.releasePosters?.(container);
      container.replaceChildren();
    }
    function sweepRenders() {
      for (const container of [...state.renders.keys()]) if (!container.isConnected) disposeRender(container);
    }
    function resetIdentity() {
      P.hideCategoryPage?.();
      P.hidePage?.();
      for (const container of [...state.renders.keys()]) disposeRender(container);
      genreSliders.clear();
      P.MOVIE_GENRES = [];
      P.TV_GENRES = [];
      JE.discoveryFilter?.resetFilterMode(FILTER_MODULE);
      JE.discoveryFilter?.resetSortMode(SORT_MODULE);
    }
    JE.session?.onUserChange("recommendations-page", resetIdentity);
    P.logPrefix = LOG_PREFIX;
    P.state = state;
    P.fetchWithManagedRequest = fetchWithManagedRequest;
    P.localDay = localDay;
    P.shownForType = shownForType;
    P.isTrendingPath = isTrendingPath;
    P.feedRequest = feedRequest;
    P.feedPage = feedPage;
    P.sortQuery = sortQuery;
    P.keepLoaded = keepLoaded;
    P.isNarrowed = isNarrowed;
    P.filterSignature = filterSignature;
    P.clearFilters = clearFilters;
    P.addressHoldsFilters = addressHoldsFilters;
    P.fetchAllRows = fetchAllRows;
    P.fetchRowResults = fetchRowResults;
    P.fetchGenreSlider = fetchGenreSlider;
    P.forgetGenres = () => {
      genreSliders.clear();
    };
    P.disposeRender = disposeRender;
    P.sweepRenders = sweepRenders;
  })();
})();
})();
//# sourceMappingURL=recommendations-data.js.map
