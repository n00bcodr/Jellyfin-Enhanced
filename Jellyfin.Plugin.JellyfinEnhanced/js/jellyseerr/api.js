(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared3 = core.core?.featureContext;
    if (typeof shared3 !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared3(feature, core, slots);
  }
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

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

  // client/src/features/seerr/core/account-rights.ts
  var ASK_AGAIN_MS = 5 * 60 * 1e3;
  function forKind(answers, mediaType, is4k) {
    const tv = mediaType === "tv";
    return is4k ? tv ? answers?.tv4k : answers?.movie4k : tv ? answers?.tv : answers?.movie;
  }
  var refused = (status) => Object.entries(status?.canRequest ?? {}).filter(([, may]) => may === false).map(([kind]) => kind).sort().join();
  function createAccountRights() {
    let last = null, askedAt = 0;
    let untold = false;
    return {
      /** Whether something is refused by now that was not, or the other way round: buttons that are on the page say something else then. */
      learn(status) {
        if (status.reason === "unreachable" || status.reason === "disabled") return false;
        askedAt = Date.now();
        untold = status.active && status.userFound && !status.canRequest;
        if (untold && last?.canRequest) return false;
        const before = refused(last);
        last = status;
        return refused(last) !== before;
      },
      forget() {
        last = null;
      },
      mayChooseOptions: () => last?.canRequestAdvanced === true,
      /** False only when that is known. */
      mayRequest: (mediaType, is4k) => forKind(last?.canRequest, mediaType, is4k) !== false,
      /** From time to time, while something is refused, or not known: a right that is given in Seerr then brings its button to an app that stays open. */
      toAskAgain() {
        if (Date.now() - askedAt < ASK_AGAIN_MS || !(untold || refused(last))) return false;
        askedAt = Date.now();
        return true;
      }
    };
  }

  // client/generated-shared/stub/client/src/features/seerr/core/decode.ts
  var shared = /* @__PURE__ */ sharedModule("features/seerr/core/decode");
  var export0 = /* @__PURE__ */ sharedExport(shared, "SeerrDecodeError");
  var export1 = /* @__PURE__ */ sharedExport(shared, "decodeAdvancedData");
  var export2 = /* @__PURE__ */ sharedExport(shared, "decodeBelongsToCollection");
  var export4 = /* @__PURE__ */ sharedExport(shared, "decodeDetailedDefaults");
  var export5 = /* @__PURE__ */ sharedExport(shared, "decodeFolders");
  var export6 = /* @__PURE__ */ sharedExport(shared, "decodeIssuePage");
  var export7 = /* @__PURE__ */ sharedExport(shared, "decodeListing");
  var export8 = /* @__PURE__ */ sharedExport(shared, "decodeOverrideRules");
  var export9 = /* @__PURE__ */ sharedExport(shared, "decodeProfiles");
  var export10 = /* @__PURE__ */ sharedExport(shared, "decodeRelatedPage");
  var export11 = /* @__PURE__ */ sharedExport(shared, "decodeRequestSettings");
  var export12 = /* @__PURE__ */ sharedExport(shared, "decodeRequestableUsers");
  var export13 = /* @__PURE__ */ sharedExport(shared, "decodeSearchPage");
  var export14 = /* @__PURE__ */ sharedExport(shared, "decodeServer");
  var export15 = /* @__PURE__ */ sharedExport(shared, "decodeServiceTags");
  var export16 = /* @__PURE__ */ sharedExport(shared, "decodeSonarrCandidates");
  var export18 = /* @__PURE__ */ sharedExport(shared, "isCollectionRef");
  var export21 = /* @__PURE__ */ sharedExport(shared, "isMovieCollection");
  var export22 = /* @__PURE__ */ sharedExport(shared, "isNumber");
  var export23 = /* @__PURE__ */ sharedExport(shared, "isRecord");
  var export24 = /* @__PURE__ */ sharedExport(shared, "isString");
  var export25 = /* @__PURE__ */ sharedExport(shared, "isUserQuota");
  var export26 = /* @__PURE__ */ sharedExport(shared, "isUserStatus");

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/features/shared/seerr-failure.ts
  function property(value, key) {
    if (typeof value !== "object" || value === null) return void 0;
    const found = Reflect.get(value, key);
    return found;
  }
  var text2 = (value) => typeof value === "string" && value ? value : null;
  function errorStatus(error) {
    const status = property(error, "status");
    return typeof status === "number" ? status : null;
  }
  function errorBody(error) {
    const body = property(error, "responseJSON");
    const outcome = property(body, "requestOutcome");
    return {
      message: text2(property(body, "message")),
      code: text2(property(body, "code")),
      requestOutcome: outcome === "unknown" || outcome === "rejected" || outcome === "not_sent" ? outcome : null
    };
  }
  function mayHaveGoneThrough(error) {
    const { requestOutcome } = errorBody(error);
    if (requestOutcome !== null) return requestOutcome === "unknown";
    const status = errorStatus(error);
    return status === null || status >= 500;
  }
  var seerrHasChanged = (error) => errorBody(error).code === "seerr_changed";
  var fromDatabase = (mark) => typeof mark === "string" && mark ? { headers: { "X-JE-Seerr": mark } } : {};
  function readFailureText(error, translate, isAdmin) {
    const status = errorStatus(error);
    const { message, code } = errorBody(error);
    if (status === 401 && !message && !code) return translate("error_signed_out");
    if (message && status !== null && status >= 400 && status < 500 && status !== 401 && status !== 429) return message;
    return translate("discovery_load_failed") + (isAdmin ? ` ${translate("seerr_reason_in_log")}` : "");
  }

  // client/src/features/seerr/core/runtime.ts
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
  function thrownProperty(error, key) {
    if (typeof error !== "object" || error === null) return void 0;
    const value = Reflect.get(error, key);
    return value;
  }
  function isAbortError(error) {
    return thrownProperty(error, "name") === "AbortError";
  }
  var RequestNotSentError = class extends Error {
    /** `unread`: what had to be known first could not be read; `status`: the answer to that. */
    constructor(reason, detail, status = null) {
      super(detail);
      this.reason = reason;
      this.status = status;
      this.name = "SeerrRequestNotSent";
    }
  };
  function classifyFailure(error, quotaEnabled) {
    if (error instanceof RequestNotSentError || error instanceof Error && error.name === "SeerrRequestNotSent") return "not-sent";
    const status = errorStatus(error);
    const { message, requestOutcome } = errorBody(error);
    if (requestOutcome === "not_sent") return "not-sent";
    if (mayHaveGoneThrough(error)) return "uncertain";
    if (status === 403 && quotaEnabled && /quota\s+exceeded/i.test(message || "")) return "quota";
    if (status === 404) return "user-not-found";
    if (status === 403) return "permission";
    return "rejected";
  }
  var OUTCOME_LIMIT = 50;
  function recordOutcome(JE, outcome) {
    const internals = groupInternals(JE);
    const outcomes = internals.outcomes || (internals.outcomes = []);
    outcomes.push(outcome);
    if (outcomes.length > OUTCOME_LIMIT) outcomes.splice(0, outcomes.length - OUTCOME_LIMIT);
  }

  // client/generated-shared/stub/client/src/features/seerr/core/status.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/seerr/core/status");
  var export17 = /* @__PURE__ */ sharedExport(shared2, "MEDIA");
  var export27 = /* @__PURE__ */ sharedExport(shared2, "REQUEST");
  var export42 = /* @__PURE__ */ sharedExport(shared2, "effectiveMediaStatus");
  var export92 = /* @__PURE__ */ sharedExport(shared2, "isRequestable");

  // client/src/features/seerr/core/ask.ts
  function statusAfter(answer, is4k) {
    const { status, media } = answer ?? {};
    if (status === export27.PENDING) return export17.PENDING;
    if (status === export27.APPROVED) return export17.PROCESSING;
    return Number(is4k ? media?.status4k : media?.status) || export17.PROCESSING;
  }

  // client/src/features/seerr/core/movie-requests.ts
  var REQUESTS_KEPT = 20;
  function createMovieRequests(current = () => () => true) {
    const taken = [];
    let count = 0, session = 0;
    function fromNow(keeps) {
      const before = count, mine = session;
      return (titles) => {
        const since = count > before && mine === session && keeps() ? taken.slice(before - count) : [];
        return since.length === 0 ? titles : titles.map((title) => {
          const info = title.mediaInfo ?? {}, now = {};
          for (const { id, copy, status } of since) if ((title.mediaType ?? "movie") === "movie" && id === String(title.id) && export92(export42(info[copy], info[copy === "status4k" ? "jellyfinMediaId4k" : "jellyfinMediaId"]))) now[copy] = status;
          return Object.keys(now).length ? { ...title, mediaInfo: { ...info, ...now } } : title;
        });
      };
    }
    const requestsFromNow = () => fromNow(current());
    return {
      /** Another user or another Seerr: nothing taken before belongs to what comes now. */
      drop() {
        taken.length = 0;
        count = 0;
        session++;
      },
      /** `answer`: what Seerr said to the request. */
      took(tmdbId, is4k, answer) {
        count++;
        taken.push({ id: String(tmdbId), copy: is4k ? "status4k" : "status", status: statusAfter(answer, is4k) });
        if (taken.length > REQUESTS_KEPT) taken.shift();
      },
      requestsFromNow,
      /** The same for a whole answer: its `results`, `cast` and `crew`, where they are titles, or the `parts` of a collection. */
      answerFromNow() {
        const before = count, mine = session, keeps = current(), withRequests = fromNow(() => true);
        return (answer) => {
          if (count <= before || mine !== session || !keeps() || !export23(answer)) return answer;
          const { results, cast, crew, parts } = answer;
          const now = (title) => export23(title) ? withRequests([title])[0] : title;
          const typed = (list) => list.map((entry) => export23(entry) && export24(entry.mediaType) ? now(entry) : entry);
          return {
            ...answer,
            ...Array.isArray(results) && { results: typed(results) },
            ...Array.isArray(cast) && { cast: typed(cast) },
            ...Array.isArray(crew) && { crew: typed(crew) },
            ...Array.isArray(parts) && { parts: parts.map(now) }
          };
        };
      }
    };
  }

  // client/src/features/seerr/core/override-rules.ts
  var ANIME_KEYWORD_ID = 210024;
  function ruleKeywordIds(value) {
    if (!export23(value)) return null;
    const keywords = value.jeRuleKeywords || value.keywords;
    return Array.isArray(keywords) ? keywords.map((keyword) => Number(export23(keyword) ? keyword.id : NaN)) : null;
  }
  function ruleMedia(value) {
    if (!export23(value)) return { originalLanguage: null, genreIds: null, keywordIds: null };
    const genreIds = Array.isArray(value.genreIds) ? value.genreIds.map(Number) : Array.isArray(value.genres) ? value.genres.map((genre) => Number(export23(genre) ? genre.id : NaN)) : null;
    return {
      originalLanguage: export24(value.originalLanguage) && value.originalLanguage ? value.originalLanguage : null,
      genreIds,
      keywordIds: ruleKeywordIds(value)
    };
  }
  var ids = (text3) => String(text3).split(",").map((part) => Number(part.trim())).filter(Number.isFinite);
  function ruleTags(tags) {
    if (Array.isArray(tags)) return tags.map((tag) => export22(tag) ? tag : parseInt(tag, 10)).filter((tag) => !Number.isNaN(tag));
    return tags ? ids(tags) : void 0;
  }
  var specificity = (rule) => [rule.genre, rule.language, rule.keywords].filter((value) => String(value ?? "").trim() !== "").length;
  async function matchOverrideRule(rules, media, mediaType, defaultServerId, currentUser) {
    const serviceIdKey = mediaType === "movie" ? "radarrServiceId" : "sonarrServiceId";
    const candidates = rules.filter((rule2) => rule2[serviceIdKey] === defaultServerId);
    if (candidates.length === 0) return null;
    const { genreIds, keywordIds } = media;
    if (keywordIds === null && (mediaType === "tv" || candidates.some((rule2) => rule2.keywords))) return null;
    const userId = candidates.some((rule2) => rule2.users) ? await currentUser() : null;
    const language = (media.originalLanguage || "").toLowerCase();
    const matching = candidates.filter((rule2) => {
      if (mediaType === "tv" && keywordIds?.includes(ANIME_KEYWORD_ID) && !(rule2.keywords && ids(rule2.keywords).includes(ANIME_KEYWORD_ID))) return false;
      if (rule2.users && !(userId && ids(rule2.users).includes(Number(userId)))) return false;
      if (rule2.genre && !(genreIds && ids(rule2.genre).some((id) => genreIds.includes(id)))) return false;
      if (rule2.language && (!language || !rule2.language.split("|").some((code) => code.trim().toLowerCase() === language))) return false;
      if (rule2.keywords && !(keywordIds && ids(rule2.keywords).some((id) => keywordIds.includes(id)))) return false;
      return true;
    });
    if (matching.length === 0) return null;
    const rule = matching.reduce((best, next) => specificity(next) > specificity(best) ? next : best);
    const settings = { serverId: defaultServerId };
    if (rule.profileId !== null && rule.profileId !== void 0) settings.profileId = rule.profileId;
    if (rule.rootFolder) settings.rootFolder = rule.rootFolder;
    const tags = ruleTags(rule.tags);
    if (tags) settings.tags = tags;
    return { rule, settings };
  }

  // client/src/features/seerr/core/requestable-users.ts
  var LOG = "🪼 Jellyfin Enhanced: Seerr API:";
  function userListOrNull(answer) {
    if (!export23(answer) || !Array.isArray(answer.results)) return null;
    const total = export23(answer.pageInfo) ? answer.pageInfo.results : null;
    return { users: answer.results, moreUsers: export22(total) && total > answer.results.length };
  }
  function createRequestableUsers(JE, read) {
    return {
      /** The first thousand: the servers of a request window wait for them, and not for the others. */
      async first() {
        if (!JE.helpers?.isAdmin?.()) return { users: [] };
        try {
          return await read("/user?take=1000", userListOrNull) ?? { users: [] };
        } catch (error) {
          if (isAbortError(error)) throw error;
          console.debug(`${LOG} Could not list Seerr users for "Request as":`, error);
          return { users: [] };
        }
      },
      all: async () => {
        let users = [], whole = false;
        try {
          await read("/user?take=100000", (answer) => {
            const listed = userListOrNull(answer);
            users = listed?.users ?? [];
            whole = listed?.moreUsers === false;
            return whole || null;
          });
        } catch (error) {
          if (isAbortError(error)) throw error;
          console.warn(`${LOG} Could not list all Seerr users for "Request as":`, error);
        }
        return { users: export12(users), whole };
      }
    };
  }

  // client/src/features/seerr/core/streaming-region.ts
  var REGION_UNREAD_MS = 60 * 1e3;
  function createStreamingRegion(JE, api, coreApi, url) {
    let streamingRegionPromise = null, regionAskAgainAt = Infinity;
    return {
      getStreamingRegion() {
        if (streamingRegionPromise && Date.now() < regionAskAgainAt) return streamingRegionPromise;
        regionAskAgainAt = Infinity;
        const epoch = JE.session?.getEpoch();
        const current = () => epoch === void 0 || !JE.session || JE.session.isCurrent(epoch);
        const read = (region) => {
          if (streamingRegionPromise === pending) {
            api.streamingRegion = region;
            if (!region) regionAskAgainAt = Date.now() + REGION_UNREAD_MS;
          }
          return region;
        };
        const pending = Promise.resolve().then(() => coreApi().fetch(url("/JellyfinEnhanced/jellyseerr/streaming-region"), { givesWay: true })).then((data) => current() ? read(export23(data) && export24(data.region) && /^[A-Z]{2}$/.test(data.region) ? data.region : null) : null, () => read(null));
        streamingRegionPromise = pending;
        return pending;
      },
      drop() {
        streamingRegionPromise = null;
        api.streamingRegion = null;
      }
    };
  }

  // client/src/features/seerr/cache-keys.ts
  var SEERR_ROUTE = "/JellyfinEnhanced/jellyseerr";
  var seerrKey = (path) => `jellyseerr:${path}`;
  var tmdbKey = (path) => `tmdb:${path}`;
  var managedKey = (prefix, path) => `${prefix}:${path}`;
  var TITLE_LISTS = ["/search?", "/discover/", "/collection/", "/person/"];
  function requestStatePatterns(mediaType, id) {
    return [
      seerrKey(`/${mediaType}/${id}`),
      ...TITLE_LISTS.flatMap((path) => [seerrKey(path), managedKey("", SEERR_ROUTE + path)]),
      "/similar",
      "/recommendations",
      seerrKey("/request?"),
      seerrKey("/watchlist?"),
      seerrKey("/quota"),
      // Movie requests can affect collection rendering.
      ...mediaType === "movie" ? [tmdbKey(`/movie/${id}`)] : []
    ];
  }

  // client/src/core/http-url.ts
  function parseHttpUrl(value, base) {
    try {
      const url = new URL(value, base);
      return url.protocol === "http:" || url.protocol === "https:" ? url : null;
    } catch {
      return null;
    }
  }

  // client/src/core/live.ts
  var KEEP_MS = 36 * 36e5;
  var PAGES = "JE_pages";
  function forgetKept(live, beginning) {
    if (live?.kept.known) {
      live.kept.known.forget(beginning);
      return;
    }
    try {
      const note = localStorage.getItem(PAGES);
      if (note && !note.split("\n").includes(beginning, 2)) localStorage.setItem(PAGES, `${note}
${beginning}`);
    } catch {
    }
  }

  // client/src/features/seerr/core/api.ts
  var LOG2 = "🪼 Jellyfin Enhanced: Seerr API:";
  var NEGATIVE_USER_STATUS_TTL_MS = 60 * 1e3;
  var OVERRIDE_RULES_TTL_MS = 5 * 60 * 1e3;
  var ISSUE_WRITE_SETTLES_MS = 2 * 60 * 1e3;
  var serverListing = (mediaType) => mediaType === "movie" ? "/radarr" : "/sonarr";
  var MOVIE_COLLECTIONS_TTL_MS = 30 * 60 * 1e3;
  var MOVIE_COLLECTIONS_MAX_ENTRIES = 1e3;
  var MOVIE_COLLECTIONS_IDS_PER_REQUEST = 40;
  var BANNER_REASONS = ["blocked", "unlinked", "no_user"];
  var SETTING_KEYS = ["serverId", "profileId", "rootFolder", "languageProfileId", "tags", "is4k", "userId", "requestedFor", "seerr"];
  var segment = (value) => encodeURIComponent(String(value));
  function readOptions(options) {
    const out = {};
    if (!options) return out;
    if (options.signal) out.signal = options.signal;
    if (options.skipCache) out.skipCache = true;
    if (options.skipRetry) out.skipRetry = true;
    if (options.headers) out.headers = options.headers;
    return out;
  }
  function forwardedSettings(value) {
    const out = {};
    for (const key of SETTING_KEYS) {
      const entry = Reflect.get(value, key);
      if (key === "rootFolder" || key === "seerr") {
        if (export24(entry)) out[key] = entry;
      } else if (key === "is4k") {
        if (typeof entry === "boolean") out.is4k = entry;
      } else if (key === "tags") {
        if (Array.isArray(entry)) out.tags = entry.filter(export22);
      } else if (key === "requestedFor") {
        if (export23(entry)) out.requestedFor = { jellyfinUserId: export24(entry.jellyfinUserId) ? entry.jellyfinUserId : null, name: export24(entry.name) ? entry.name : "" };
      } else if (export22(entry)) out[key] = entry;
    }
    return out;
  }
  function positiveInteger(value) {
    const number = export22(value) ? value : export24(value) ? parseInt(value, 10) : NaN;
    return Number.isInteger(number) && number > 0 ? number : null;
  }
  function installApi(host) {
    const { JE } = host;
    if (!firstInstall(JE, "api")) return;
    let cachedUserStatus = null;
    let cachedUserStatusAt = 0;
    const rights = createAccountRights();
    let userStatusLookup = null;
    let cachedOverrideRules = null;
    let overrideRulesCachedAt = 0;
    const requestDefaultsReadAt = /* @__PURE__ */ new Map();
    let lastRequestSettings = null;
    const movieCollections = /* @__PURE__ */ new Map();
    let dropped = 0;
    const mayKeep = () => {
      const origin = captureOrigin(host), before = dropped;
      return () => before === dropped && origin.current();
    };
    const coreApi = () => {
      const api2 = JE.core?.api;
      if (!api2) throw new Error("Seerr API used before the core API client");
      return api2;
    };
    const url = (path) => {
      const client = host.apiClient();
      if (!client) throw new Error("Jellyfin ApiClient is unavailable");
      return client.getUrl(path);
    };
    function get(path, options = {}) {
      const fetchOptions = { ...options };
      if (!options.skipCache) fetchOptions.cacheKey = seerrKey(path);
      return coreApi().fetch(url(`/JellyfinEnhanced/jellyseerr${path}`), fetchOptions);
    }
    function tmdbGet(path, options = {}) {
      const fetchOptions = { ...options };
      if (!options.skipCache) fetchOptions.cacheKey = tmdbKey(path);
      return coreApi().fetch(url(`/JellyfinEnhanced/tmdb${path}`), fetchOptions);
    }
    async function read(path, decode, options) {
      const withRequests = answerFromNow(), answer = withRequests(await get(path, options));
      let readable = false;
      try {
        const value = decode(answer);
        readable = value !== null;
        return value;
      } finally {
        if (!readable) JE.requestManager?.clearCacheMatching?.(seerrKey(path));
      }
    }
    async function readUserStatus(behind = false) {
      const mayBeKept = mayKeep();
      const kept = (status) => {
        if (!mayBeKept() || behind && !status.canRequest) return status;
        cachedUserStatus = status;
        cachedUserStatusAt = Date.now();
        if (rights.learn(status)) groupInternals(JE).rightsChanged?.();
        api.surfaceUserStatusBanner(status);
        return status;
      };
      try {
        const prefetched = JE.takePrefetched?.("SeerrUserStatus");
        const raw = export26(prefetched) ? prefetched : await get("/user-status", { skipCache: true });
        if (!export26(raw)) throw new export0("user status");
        return kept(raw);
      } catch (error) {
        console.warn(`${LOG2} Status check failed:`, error);
        const body = errorBody(error);
        const refused2 = errorStatus(error) === 401, signedOut = refused2 && !body.code && !body.message;
        const reason = body.code || (signedOut ? "signed_out" : refused2 ? "no_user" : "unreachable");
        const fallback = { active: false, userFound: false, reason };
        const message = signedOut ? JE.t("error_signed_out") : body.message;
        if (message) fallback.message = message;
        return kept(fallback);
      }
    }
    function post(path, body, database) {
      return coreApi().plugin(`/jellyseerr${path}`, { method: "POST", body, skipRetry: true, ...fromDatabase(database) });
    }
    const forgetIssues = () => JE.requestManager?.clearCacheMatching?.(seerrKey("/issue"));
    let issuesSettleAt = 0;
    const readIssue = (path, decode) => read(`/issue${path}`, decode, { skipCache: Date.now() < issuesSettleAt });
    async function postIssue(path, body, database) {
      try {
        return await post(`/issue${path}`, body, database);
      } catch (error) {
        if (seerrHasChanged(error)) JE.requestManager?.clearCacheMatching?.(seerrKey(""));
        if (mayHaveGoneThrough(error)) issuesSettleAt = Date.now() + ISSUE_WRITE_SETTLES_MS;
        throw error;
      } finally {
        forgetIssues();
      }
    }
    const detailsOrNull = (value) => export23(value) && export22(value.id) ? value : null;
    function recallMovieCollection(tmdbId) {
      const entry = movieCollections.get(tmdbId);
      if (!entry) return void 0;
      if (Date.now() - entry.at >= MOVIE_COLLECTIONS_TTL_MS) {
        movieCollections.delete(tmdbId);
        return void 0;
      }
      return entry.collection;
    }
    function rememberMovieCollection(tmdbId, collection) {
      movieCollections.delete(tmdbId);
      if (movieCollections.size >= MOVIE_COLLECTIONS_MAX_ENTRIES) {
        const oldest = movieCollections.keys().next();
        if (!oldest.done) movieCollections.delete(oldest.value);
      }
      movieCollections.set(tmdbId, { collection, at: Date.now() });
    }
    function invalidateRequestCaches(tmdbId, mediaType) {
      const manager = JE.requestManager;
      forgetKept(JE.live, "seerr ");
      if (!manager?.clearCacheMatching) return;
      try {
        for (const pattern of requestStatePatterns(mediaType, String(tmdbId))) manager.clearCacheMatching(pattern);
      } catch (error) {
        console.warn(`${LOG2} Cache invalidation failed:`, error);
      }
    }
    function emitMediaRequested(tmdbId, mediaType, is4k) {
      const type = mediaType.toLowerCase();
      host.document.dispatchEvent(new CustomEvent("jellyseerr-media-requested", { detail: { tmdbId: String(tmdbId), mediaType: type, is4k } }));
      if (type === "tv") host.document.dispatchEvent(new CustomEvent("jellyseerr-tv-requested", { detail: { tmdbId: String(tmdbId), mediaType: "tv", is4k } }));
    }
    const { took, drop: dropMovieRequests, requestsFromNow, answerFromNow } = createMovieRequests(mayKeep);
    const requestableUsers = createRequestableUsers(JE, read);
    async function submitRequest(tmdbIdValue, mediaType, advancedSettings, is4k, mediaData, extraBody, tvdbId) {
      const origin = captureOrigin(host);
      const tmdbId = positiveInteger(tmdbIdValue);
      const outcomeBase = { mediaType, tmdbId: tmdbId ?? 0, is4k };
      if (tmdbId === null || mediaType !== "movie" && mediaType !== "tv") {
        recordOutcome(JE, { ...outcomeBase, kind: "not-sent", stale: false });
        throw new RequestNotSentError("invalid-input", `Invalid Seerr request target: ${mediaType} ${String(tmdbIdValue)}`);
      }
      const supplied = export23(advancedSettings) ? advancedSettings : {}, person = supplied.requestedFor;
      let settings = forwardedSettings(supplied);
      if (Object.keys(settings).every((key) => key === "userId" || key === "requestedFor") && mediaData) {
        const override = await api.evaluateOverrideRules(mediaData, mediaType, is4k, settings.userId, export23(person) && export24(person.seerr) ? person.seerr : void 0);
        if (override) {
          console.debug(`${LOG2} Applying override rule settings:`, override);
          settings = { ...settings, ...forwardedSettings(override) };
        }
      }
      if (!origin.current()) {
        recordOutcome(JE, { ...outcomeBase, kind: "not-sent", stale: true });
        throw new RequestNotSentError("identity-changed", "The signed-in account changed before the request was sent");
      }
      const body = { mediaType, mediaId: tmdbId };
      if (extraBody && Array.isArray(extraBody.seasons)) Object.assign(body, extraBody, settings);
      else Object.assign(body, settings, extraBody ?? {});
      if (mediaType === "tv" && tvdbId) body.tvdbId = tvdbId;
      if (is4k) body.is4k = true;
      let result;
      try {
        result = await post("/request", body);
      } catch (error) {
        const status = errorStatus(error);
        const failure = classifyFailure(error, true);
        recordOutcome(JE, {
          ...outcomeBase,
          kind: failure === "uncertain" ? "uncertain" : failure === "not-sent" ? "not-sent" : "rejected",
          stale: !origin.current(),
          ...status === null ? {} : { status }
        });
        if (failure === "uncertain") invalidateRequestCaches(tmdbId, mediaType);
        throw error;
      }
      const stale = !origin.current();
      recordOutcome(JE, { ...outcomeBase, kind: "acknowledged", stale });
      if (result) {
        invalidateRequestCaches(tmdbId, mediaType);
        if (!stale) {
          if (mediaType === "movie") took(tmdbId, is4k, result);
          try {
            emitMediaRequested(tmdbId, mediaType, is4k);
          } catch (error) {
            console.warn(`${LOG2} Request event failed:`, error);
          }
          try {
            JE.helpers?.trackUsage?.("seerr.request_submitted");
          } catch (error) {
            console.debug(`${LOG2} Usage tracking failed:`, error);
          }
          if (settings.userId === void 0) void api.addToWatchlist(tmdbId, mediaType);
        }
      }
      return result;
    }
    async function fetchRelated(mediaType, tmdbId, relation, pageOrOptions = 1) {
      const page = typeof pageOrOptions === "number" ? pageOrOptions : pageOrOptions.page || 1;
      const options = typeof pageOrOptions === "object" ? readOptions(pageOrOptions) : {};
      try {
        return await read(`/${mediaType}/${segment(tmdbId)}/${relation}?page=${page}`, export10, options);
      } catch (error) {
        if (isAbortError(error) || typeof pageOrOptions === "object" && pageOrOptions.throwOnError) throw error;
        console.error(`${LOG2} Failed to fetch ${relation} ${mediaType} for TMDB ID ${tmdbId}:`, error);
        return { results: [], page: 1, totalPages: 0, totalResults: 0 };
      }
    }
    const api = {
      followUpOptions(details) {
        if (!export23(details) || !details.jeSpoilerGuard) return void 0;
        const items = Array.isArray(details.jeSpoilerGuardItems) ? details.jeSpoilerGuardItems.filter(export24) : [];
        return { skipCache: true, headers: { "X-JE-Spoiler-Guarded": items.length ? items.join(",") : "1" } };
      },
      async checkUserStatus(options) {
        if (!host.apiClient()?.getCurrentUserId?.()) return { active: false, userFound: false };
        if (options?.again && cachedUserStatus?.reason === "unreachable") cachedUserStatus = null;
        if (cachedUserStatus !== null) {
          if (cachedUserStatus.active && cachedUserStatus.userFound) {
            if (rights.toAskAgain()) void readUserStatus(true);
            return cachedUserStatus;
          }
          if (Date.now() - cachedUserStatusAt < NEGATIVE_USER_STATUS_TTL_MS) return cachedUserStatus;
        }
        if (userStatusLookup?.origin.current()) return userStatusLookup.answer;
        const lookup = { origin: captureOrigin(host), answer: readUserStatus() };
        userStatusLookup = lookup;
        try {
          return await lookup.answer;
        } finally {
          if (userStatusLookup === lookup) userStatusLookup = null;
        }
      },
      surfaceUserStatusBanner(status) {
        try {
          if (!export23(status) || status.active && status.userFound) return;
          const reason = export24(status.reason) ? status.reason : void 0;
          if (reason === "disabled") return;
          if (host.window.__JE_userStatusBannerShown === reason) return;
          host.window.__JE_userStatusBannerShown = reason ?? null;
          const raw = export24(status.message) && status.message || (reason && BANNER_REASONS.includes(reason) ? JE.t(`seerr_status_${reason}`) : readFailureText(null, JE.t, JE.helpers?.isAdmin?.() === true));
          if (typeof JE.toast === "function") JE.toast(escapeHtml(raw), 6e3, { failed: true });
          else console.warn(`${LOG2} ${raw}`);
        } catch (error) {
          console.debug(`${LOG2} surfaceUserStatusBanner threw:`, error);
        }
      },
      shouldShowAdvanced() {
        return !!JE.pluginConfig?.JellyseerrShowAdvanced && rights.mayChooseOptions();
      },
      canSetRequestUser: () => !!JE.helpers?.isAdmin?.() && cachedUserStatus?.canSetRequestUser !== false,
      willAutoApprove: (mediaType, is4k) => forKind(cachedUserStatus?.autoApprove, mediaType, is4k) === true,
      // (A request for somebody else goes by that person's rights.)
      mayRequest: (mediaType, is4k) => rights.mayRequest(mediaType, is4k) || api.shouldShowAdvanced() && !!api.canSetRequestUser?.(),
      clearUserStatusCache() {
        cachedUserStatus = null;
        cachedUserStatusAt = 0;
        userStatusLookup = null;
      },
      async search(query, page = 1, options = {}) {
        const { skipCache = false, signal, throwOnError = false } = options;
        try {
          const browserLanguage = navigator.language || "";
          const language = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(browserLanguage) ? browserLanguage : "en";
          const fetchOptions = { skipCache };
          if (signal) fetchOptions.signal = signal;
          return await read(`/search?query=${encodeURIComponent(query)}&page=${page}&language=${language}`, export13, fetchOptions);
        } catch (error) {
          if (isAbortError(error) || throwOnError) throw error;
          console.error('%s Search failed for query "%s":', LOG2, query, error);
          return { results: [], totalResults: 0 };
        }
      },
      async fetchMovieCollection(tmdbId, options = {}) {
        const signal = options.signal || void 0;
        const fetchOptions = signal ? { signal } : {};
        try {
          const seerr = await read(`/movie/${segment(tmdbId)}`, detailsOrNull, fetchOptions);
          const c = export23(seerr) && export18(seerr.collection) ? seerr.collection : null;
          if (c?.id) return { id: c.id, name: c.name ?? null, posterPath: c.posterPath ?? null, backdropPath: c.backdropPath ?? null };
          if (JE.pluginConfig?.TmdbEnabled) return export2(await tmdbGet(`/movie/${segment(tmdbId)}`, fetchOptions));
          return null;
        } catch (error) {
          if (isAbortError(error)) throw error;
          console.debug(`${LOG2} No collection found for movie ${tmdbId}:`, error);
          return null;
        }
      },
      async addCollections(results, options = {}) {
        if (!results || results.length === 0) return results;
        const signal = options.signal || void 0;
        const out = results.slice();
        const unknownIds = /* @__PURE__ */ new Set();
        for (const item of results) {
          const id = Number(item.id);
          if (item.mediaType === "movie" && Number.isInteger(id) && id > 0 && recallMovieCollection(id) === void 0) unknownIds.add(id);
        }
        const ids2 = Array.from(unknownIds);
        const keeps = mayKeep();
        const answered = /* @__PURE__ */ new Map();
        try {
          for (let c = 0; c < ids2.length; c += MOVIE_COLLECTIONS_IDS_PER_REQUEST) {
            const chunk = ids2.slice(c, c + MOVIE_COLLECTIONS_IDS_PER_REQUEST);
            const fetchOptions = { skipCache: true };
            if (signal) fetchOptions.signal = signal;
            const data = await get(`/movie-collections?ids=${chunk.join(",")}`, fetchOptions);
            const answers = export23(data) && export23(data.results) ? data.results : {};
            for (const [key, collection] of Object.entries(answers)) {
              const id = Number(key);
              if (!Number.isInteger(id)) continue;
              if (!collection) answered.set(id, null);
              else if (export21(collection)) answered.set(id, collection);
            }
          }
        } catch (error) {
          if (!isAbortError(error)) console.debug(`${LOG2} Collection lookup failed:`, error);
        }
        if (keeps()) answered.forEach((collection, id) => rememberMovieCollection(id, collection));
        results.forEach((item, i) => {
          if (item.mediaType !== "movie") return;
          const id = Number(item.id);
          const collection = answered.has(id) ? answered.get(id) : recallMovieCollection(id);
          if (collection) out[i] = { ...item, collection };
        });
        return out;
      },
      async fetchTvShowDetails(tmdbId, options) {
        try {
          return await read(`/tv/${segment(tmdbId)}`, detailsOrNull, readOptions(options));
        } catch (error) {
          if (options?.throwOnError) throw error;
          console.error(`${LOG2} Failed to fetch TV show details for TMDB ID ${tmdbId}:`, error);
          return null;
        }
      },
      async fetchSonarrLookup(tmdbId) {
        return read(`/sonarr/lookup/${segment(tmdbId)}`, export16);
      },
      async fetchTvSeasonDetails(tmdbId, seasonNumber, options) {
        try {
          return await read(`/tv/${segment(tmdbId)}/season/${segment(seasonNumber)}`, detailsOrNull, readOptions(options));
        } catch (error) {
          console.debug(`${LOG2} Failed to fetch season ${seasonNumber} for TMDB ID ${tmdbId}:`, error);
          return null;
        }
      },
      async fetchTmdbTvDetails(tmdbId, options) {
        try {
          return detailsOrNull(await tmdbGet(`/tv/${segment(tmdbId)}`, readOptions(options)));
        } catch (error) {
          console.debug(`${LOG2} Failed to fetch TMDB TV details for ID ${tmdbId}:`, error);
          return null;
        }
      },
      async fetchOverrideRules() {
        if (cachedOverrideRules !== null && Date.now() - overrideRulesCachedAt < OVERRIDE_RULES_TTL_MS) return cachedOverrideRules;
        const keeps = mayKeep();
        try {
          const rules = await read("/overrideRule", export8);
          if (!rules) return cachedOverrideRules || [];
          if (keeps()) {
            cachedOverrideRules = rules;
            overrideRulesCachedAt = Date.now();
          }
          return rules;
        } catch (error) {
          console.error(`${LOG2} Failed to fetch override rules:`, error);
          return cachedOverrideRules || [];
        }
      },
      async getCurrentJellyseerrUserId() {
        try {
          const status = await api.checkUserStatus({ again: true });
          const id = status?.jellyseerrUserId;
          return id || id === 0 ? String(id) : null;
        } catch (error) {
          console.warn(`${LOG2} Failed to get current Seerr user ID:`, error);
          return null;
        }
      },
      readRequestDefaults(mediaType) {
        if (Date.now() - (requestDefaultsReadAt.get(mediaType) ?? -Infinity) < OVERRIDE_RULES_TTL_MS || api.shouldShowAdvanced()) return;
        requestDefaultsReadAt.set(mediaType, Date.now());
        void api.fetchOverrideRules().then((rules) => rules.length ? read(serverListing(mediaType), export7) : null).catch(() => void 0);
      },
      async evaluateOverrideRules(mediaData, mediaType, is4k = false, userId, seerr) {
        if (is4k || !mediaData) return null;
        try {
          const rules = await api.fetchOverrideRules();
          if (!rules || rules.length === 0) {
            console.debug(`${LOG2} No override rules configured`);
            return null;
          }
          const servers = await read(serverListing(mediaType), export7).catch(() => null);
          const defaultServer = servers?.find((server) => server.isDefault && !server.is4k);
          if (!defaultServer) return null;
          const serviceIdKey = mediaType === "movie" ? "radarrServiceId" : "sonarrServiceId";
          if (!rules.some((rule2) => rule2[serviceIdKey] === defaultServer.id)) return null;
          const media = ruleMedia(mediaData);
          const id = export23(mediaData) ? mediaData.id : void 0;
          if (mediaType === "tv" && media.keywordIds === null && (export22(id) || export24(id)) && id) {
            media.keywordIds = ruleKeywordIds(await api.fetchTvShowDetails(id));
          }
          const match = await matchOverrideRule(rules, media, mediaType, defaultServer.id, async () => {
            if (userId === void 0) return api.getCurrentJellyseerrUserId();
            return !seerr || (await api.checkUserStatus({ again: true })).seerr === seerr ? String(userId) : null;
          });
          if (!match) {
            console.debug(`${LOG2} No matching override rules found`);
            return null;
          }
          const { rule, settings } = match;
          console.debug(`${LOG2} Matched override rule ${String(rule.id)}:`, {
            language: rule.language,
            genre: rule.genre,
            profileId: rule.profileId,
            rootFolder: rule.rootFolder
          });
          return settings;
        } catch (error) {
          console.error(`${LOG2} Error evaluating override rules:`, error);
          return null;
        }
      },
      requestMedia(tmdbId, mediaType, advancedSettings = {}, is4k = false, mediaData = null, tvdbId = null) {
        return submitRequest(
          tmdbId,
          mediaType,
          advancedSettings,
          !!is4k,
          mediaData,
          mediaType === "tv" ? { seasons: "all" } : null,
          positiveInteger(tvdbId)
        );
      },
      requestsFromNow,
      answerFromNow,
      requestTvSeasons(tmdbId, seasonNumbers, advancedSettings = {}, mediaData = null, is4k = false, tvdbId = null) {
        const seasons = Array.isArray(seasonNumbers) ? seasonNumbers.filter((n) => Number.isInteger(n) && n >= 0) : [];
        if (seasons.length === 0 || seasons.length !== seasonNumbers.length) {
          const id = positiveInteger(tmdbId) ?? 0;
          recordOutcome(JE, { kind: "not-sent", mediaType: "tv", tmdbId: id, is4k: !!is4k, stale: false });
          return Promise.reject(new RequestNotSentError("invalid-input", "Season numbers must be non-negative integers"));
        }
        return submitRequest(tmdbId, "tv", advancedSettings, !!is4k, mediaData, { seasons }, positiveInteger(tvdbId));
      },
      async fetchIssuesForMedia(tmdbId, mediaType, options = {}) {
        const { take = 20, skip = 0, filter = "open", sort = "added" } = options;
        const query = new URLSearchParams({ take: String(take), skip: String(skip), filter, sort });
        const page = await readIssue(`?${query.toString()}`, (answer) => export6(answer, take, skip));
        const results = page.results.filter((issue) => {
          const media = issue.media || {};
          const tmdbMatch = !!media.tmdbId && Number(media.tmdbId) === Number(tmdbId);
          const typeMatch = (media.mediaType || "").toLowerCase() === (mediaType || "").toLowerCase();
          return tmdbMatch && typeMatch;
        });
        return { ...page, results };
      },
      async fetchIssueById(issueId) {
        try {
          return await readIssue(`/${segment(issueId)}`, detailsOrNull);
        } catch (error) {
          console.warn(`${LOG2} Failed to fetch issue ${issueId}:`, error);
          return null;
        }
      },
      // Upstream 5421beaa: comment on, close or reopen an issue.
      async replyToIssue(issueId, message, database) {
        await postIssue(`/${segment(issueId)}/comment`, { message }, database);
      },
      async setIssueStatus(issueId, status, database) {
        await postIssue(`/${segment(issueId)}/status`, { status }, database);
      },
      async fetchAdvancedRequestData(mediaType) {
        const serverType = mediaType === "movie" ? "radarr" : "sonarr";
        const { seerr } = dropped ? await api.checkUserStatus() : cachedUserStatus ?? {};
        const listed = await read(`/${serverType}`, export7);
        const servers = await Promise.all(listed.map(async (server) => {
          try {
            const record = await read(`/${serverType}/${server.id}`, export14);
            return {
              ...server,
              ...export4(record.server),
              qualityProfiles: export9(record.profiles),
              rootFolders: export5(record.rootFolders),
              tags: export15(record.tags)
            };
          } catch (error) {
            console.error(`${LOG2} Could not fetch details for ${serverType} server ID ${server.id}:`, error);
            return { ...server, unread: true, qualityProfiles: [], rootFolders: [], tags: [] };
          }
        }));
        const currentUserId = positiveInteger(cachedUserStatus?.jellyseerrUserId);
        return export1({ servers, ...await requestableUsers.first(), currentUserId, seerr });
      },
      fetchRequestableUsers: () => requestableUsers.all(),
      async fetchUserQuota(options = {}) {
        if (host.liveBridge()?.pluginConfig?.JellyseerrShowQuotaInfo === false) return null;
        try {
          const quota = await read("/quota", (answer) => export25(answer) && ("movie" in answer || "tv" in answer) ? answer : null, readOptions(options));
          if (quota) return quota;
          console.warn(`${LOG2} Quota response was not a quota document`);
          return null;
        } catch (error) {
          const status = errorStatus(error);
          if (status === 404 || status === 503) console.debug(`${LOG2} Quota fetch failed:`, error);
          else console.warn(`${LOG2} Quota fetch failed:`, error);
          return null;
        }
      },
      async fetchRequestSettings() {
        const keeps = mayKeep();
        try {
          const settings = export11(await get("/settings/partial-requests", { skipCache: true }));
          if (keeps()) lastRequestSettings = settings;
          return settings;
        } catch (error) {
          console.warn(`${LOG2} Failed to fetch request settings:`, error);
          return lastRequestSettings || { partialRequestsEnabled: false, enableSpecialEpisodes: false };
        }
      },
      knownRequestSettings: () => lastRequestSettings,
      async addToWatchlist(tmdbId, mediaType) {
        try {
          const config = host.liveBridge()?.pluginConfig;
          if (!config) {
            console.debug(`${LOG2} Plugin config not loaded yet`);
            return false;
          }
          if (!config.AddRequestedMediaToWatchlist || !config.JellyseerrEnabled) {
            console.debug(`${LOG2} Watchlist auto-add is disabled (AddRequestedMediaToWatchlist: ${String(config.AddRequestedMediaToWatchlist)}, JellyseerrEnabled: ${String(config.JellyseerrEnabled)})`);
            return false;
          }
          const id = parseInt(String(tmdbId), 10);
          if (!(id > 0) || mediaType !== "movie" && mediaType !== "tv") return false;
          try {
            await post("/watchlist", { tmdbId: id, mediaType });
          } catch (error) {
            if (errorStatus(error) === 409) return true;
            throw error;
          }
          return true;
        } catch (error) {
          console.error(`${LOG2} Error adding the request to the Seerr watchlist:`, error);
          return false;
        }
      },
      async reportIssue(mediaId, mediaType, problemType, message = "", problemSeason = 0, problemEpisode = 0) {
        const origin = captureOrigin(host);
        try {
          const issueType = parseInt(String(problemType), 10) || 4;
          let details = null;
          try {
            if (mediaType === "movie" || mediaType === "tv") details = await read(`/${mediaType}/${segment(mediaId)}`, detailsOrNull, { skipCache: true, ...fromDatabase("?") });
          } catch (error) {
            throw new RequestNotSentError("unread", error instanceof Error ? error.message : String(error), errorStatus(error));
          }
          const mediaInfo = export23(details) && export23(details.mediaInfo) ? details.mediaInfo : null;
          const internalId = mediaInfo ? positiveInteger(mediaInfo.id) : null;
          if (!internalId) throw new RequestNotSentError("unread", `Could not find Jellyseerr media id (mediaInfo.id) for TMDB id ${mediaId} (${mediaType})`);
          if (!origin.current()) throw new RequestNotSentError("identity-changed", "The signed-in account changed before the issue was sent");
          console.debug(`${LOG2} Retrieved internal media id for issue report:`, internalId);
          const body = {
            mediaId: internalId,
            issueType,
            problemSeason: parseInt(String(problemSeason), 10) || 0,
            problemEpisode: parseInt(String(problemEpisode), 10) || 0,
            message: message || ""
          };
          console.debug(`${LOG2} Sending issue report with body:`, body);
          const result = await postIssue("", body, mediaInfo?.seerrDatabase);
          console.debug(`${LOG2} Issue reported for Seerr media ID ${internalId} (TMDB ${mediaId}, ${mediaType}): ${String(problemType)}`);
          return result;
        } catch (error) {
          console.error(`${LOG2} Failed to report issue for TMDB ID ${mediaId}:`, error);
          throw error;
        }
      },
      fetchSimilarMovies: (tmdbId, pageOrOptions) => fetchRelated("movie", tmdbId, "similar", pageOrOptions),
      fetchRecommendedMovies: (tmdbId, pageOrOptions) => fetchRelated("movie", tmdbId, "recommendations", pageOrOptions),
      fetchSimilarTvShows: (tmdbId, pageOrOptions) => fetchRelated("tv", tmdbId, "similar", pageOrOptions),
      fetchRecommendedTvShows: (tmdbId, pageOrOptions) => fetchRelated("tv", tmdbId, "recommendations", pageOrOptions),
      async fetchMovieDetails(tmdbId, options) {
        try {
          return await read(`/movie/${segment(tmdbId)}`, detailsOrNull, readOptions(options));
        } catch (error) {
          if (options?.throwOnError) throw error;
          console.error(`${LOG2} Failed to fetch movie details for TMDB ID ${tmdbId}:`, error);
          return null;
        }
      },
      async fetchCollectionDetails(collectionId, options) {
        try {
          return await read(`/collection/${segment(collectionId)}`, detailsOrNull);
        } catch (error) {
          if (options?.throwOnError) throw error;
          console.error(`${LOG2} Failed to fetch collection details for ID ${collectionId}:`, error);
          return null;
        }
      },
      async fetchGenreSlider(mediaType, onFresh) {
        const type = mediaType === "movie" ? "movie" : "tv";
        const path = `/discover/genreslider/${type}`, managed = JE.discoveryFilter?.fetchWithManagedRequest;
        const check = (slider) => {
          if (!Array.isArray(slider)) throw new export0("genre slider");
        };
        try {
          const slider = onFresh && managed ? await managed(`/JellyfinEnhanced/jellyseerr${path}`, "recommendations", { onFresh, check, kept: true }) : await get(path);
          return Array.isArray(slider) ? slider : null;
        } catch (error) {
          console.error(`${LOG2} Failed to fetch genre slider for ${type}:`, error);
          return null;
        }
      },
      streamingRegion: null,
      getStreamingRegion: () => region.getStreamingRegion(),
      resolveJellyseerrBaseUrl() {
        const config = JE.pluginConfig;
        let baseUrl = "";
        if (config?.JellyseerrUrlMappings) {
          const client = host.apiClient();
          const address2 = client?.serverAddress ? client.serverAddress() : host.window.location.origin;
          const currentUrl = String(address2).replace(/\/+$/, "").toLowerCase();
          const mappings = String(config.JellyseerrUrlMappings).split("\n").map((line) => line.trim()).filter(Boolean);
          for (const mapping of mappings) {
            const [jellyfinUrl, seerrUrl] = mapping.split("|").map((part) => part.trim());
            if (!jellyfinUrl || !seerrUrl) continue;
            if (currentUrl === jellyfinUrl.replace(/\/+$/, "").toLowerCase()) {
              baseUrl = seerrUrl.replace(/\/$/, "");
              break;
            }
          }
        }
        if (!baseUrl && config?.JellyseerrBaseUrl) baseUrl = String(config.JellyseerrBaseUrl).trim().replace(/\/$/, "");
        const address = baseUrl.startsWith("/") ? parseHttpUrl(baseUrl, host.window.location.href) : parseHttpUrl(baseUrl);
        return address ? baseUrl : "";
      }
    };
    const region = createStreamingRegion(JE, api, coreApi, url);
    function drop() {
      dropped++;
      api.clearUserStatusCache();
      cachedOverrideRules = null;
      requestDefaultsReadAt.clear();
      lastRequestSettings = null;
      issuesSettleAt = 0;
      region.drop();
      movieCollections.clear();
      dropMovieRequests();
    }
    JE.session?.onUserChange("jellyseerr-api", () => {
      drop();
      rights.forget();
      host.window.__JE_userStatusBannerShown = null;
    });
    JE.live?.feature({ name: "seerr-api", first: true, answers: true, config: ["JellyseerrEnabled", "JellyseerrAutoImportUsers", "ElsewhereUseSeerrRegion"], apply: drop });
    JE.jellyseerrAPI = api;
    if (JE.pluginConfig?.ElsewhereUseSeerrRegion && JE.pluginConfig.JellyseerrEnabled) void api.getStreamingRegion();
  }

  // client/src/features/seerr/core/api-entry.ts
  installApi(seerrCoreHost());
})();
})();
//# sourceMappingURL=api.js.map
