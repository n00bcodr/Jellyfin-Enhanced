(() => {
"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };

  // client/src/host/context.ts
  function publishSharedModules(modules) {
    const JE2 = window.JellyfinEnhanced;
    if (!JE2) return;
    const core = JE2.core ?? (JE2.core = {});
    let registry = core.sharedModules;
    if (!registry) {
      registry = /* @__PURE__ */ Object.create(null);
      Object.defineProperty(core, "sharedModules", { value: registry, configurable: true, writable: true, enumerable: false });
    }
    for (const [id, namespace] of Object.entries(modules)) registry[id] ?? (registry[id] = namespace);
  }
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/src/features/spoiler-guard/ownership.ts
  var ownership_exports = {};
  __export(ownership_exports, {
    own: () => own,
    whenListReady: () => whenListReady
  });
  function own(JE2, name, navigation = true) {
    let controller = new AbortController();
    let disposed = false;
    const resources = /* @__PURE__ */ new Set();
    function reset() {
      controller.abort();
      controller = new AbortController();
      for (const dispose of resources) dispose();
      resources.clear();
    }
    const unregister = JE2.session?.onUserChange(`spoilerguard-${name}-ownership`, reset);
    const life = JE2.core?.lifecycle?.register(`spoiler-guard-${name}`);
    if (navigation) life?.teardownOn("navigate");
    life?.onTeardown(reset);
    function lease() {
      const signal = controller.signal;
      const epoch = JE2.session?.getEpoch();
      const sessionLease = JE2.session?.createLease?.();
      const current = () => !disposed && !signal.aborted && (sessionLease ? sessionLease.isCurrent() : epoch === void 0 || JE2.session?.isCurrent(epoch) === true);
      return { signal, current, check() {
        if (!current()) throw new DOMException("Stale Spoiler Guard operation", "AbortError");
      } };
    }
    function track(dispose) {
      resources.add(dispose);
      return () => {
        resources.delete(dispose);
        dispose();
      };
    }
    function later(callback, ms) {
      const token = lease();
      const timer = window.setTimeout(() => {
        resources.delete(cancel);
        if (token.current()) callback();
      }, ms);
      const cancel = () => window.clearTimeout(timer);
      resources.add(cancel);
      return () => {
        resources.delete(cancel);
        cancel();
      };
    }
    function listen(target, event, callback, capture = false) {
      target.addEventListener(event, callback, capture);
      return track(() => target.removeEventListener(event, callback, capture));
    }
    return { lease, reset, track, later, listen, dispose() {
      disposed = true;
      reset();
      unregister?.();
    } };
  }
  function whenListReady(JE2, internal2, owner2, alive, ready, settled) {
    const token = owner2.lease();
    let stopped = false, unlisten = null;
    const stop = () => {
      stopped = true;
      unlisten?.();
      unlisten = null;
    };
    const active = () => !stopped && token.current() && JE2.pluginConfig?.SpoilerBlurEnabled === true && alive();
    const wait = () => {
      if (!active()) {
        stop();
        return;
      }
      settled?.();
      unlisten ?? (unlisten = owner2.listen(window, "je:spoiler-state-changed", () => {
        if (!active()) {
          stop();
          return;
        }
        if (internal2.isLoadOk()) {
          stop();
          ready();
        }
      }));
    };
    void internal2.whenLoaded().then(() => {
      if (!active()) {
        stop();
        return;
      }
      if (internal2.isLoadOk()) {
        stop();
        ready();
      } else wait();
    }, wait);
    return stop;
  }

  // client/generated-shared/publish/js/enhanced/spoilerguard/state.js.ts
  publishSharedModules({ "features/spoiler-guard/ownership": ownership_exports });

  // client/src/features/spoiler-guard/ids-logic.ts
  function normalizeId(id) {
    if (!id) return "";
    if (typeof id !== "string" && typeof id !== "number" && typeof id !== "bigint") return "";
    return String(id).replace(/-/g, "").toLowerCase();
  }
  function pendingKey(mediaType, tmdbId) {
    const type = typeof mediaType === "string" ? mediaType.toLowerCase() : "";
    const id = typeof tmdbId === "string" || typeof tmdbId === "number" ? String(tmdbId).trim() : "";
    if (!id || type !== "tv" && type !== "movie") return "";
    return `${type}:${id}`;
  }

  // client/src/features/spoiler-guard/wire.ts
  function record(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Invalid Spoiler Guard object");
    return Object.fromEntries(Object.entries(value));
  }
  function decodePrefs(value) {
    const input = record(value);
    const result = {};
    for (const [key, field] of Object.entries(input)) {
      if (typeof field !== "boolean" && field !== null) throw new Error("Invalid Spoiler Guard preference");
      if (key === "SkipDisableConfirm" && field === null) throw new Error("Invalid confirmation preference");
      Object.defineProperty(result, key, { value: field, enumerable: true, writable: true });
    }
    return result;
  }
  function decodeState(value) {
    const input = record(value);
    function ids(key) {
      const entries = record(input[key]);
      for (const item of Object.values(entries)) record(item);
      return entries;
    }
    return { Series: ids("Series"), Movies: ids("Movies"), Collections: ids("Collections"), PendingTmdb: ids("PendingTmdb"), Prefs: decodePrefs(input.Prefs) };
  }
  function decodeMutation(value) {
    const input = record(value);
    const result = {};
    for (const key of ["promoted", "removedFrom", "jellyfinId"]) {
      const field = input[key];
      if (key === "jellyfinId" && field === null) continue;
      if (field !== void 0) {
        if (typeof field !== "string") throw new Error("Invalid Spoiler Guard mutation");
        result[key] = field;
      }
    }
    if (result.promoted !== void 0 && !["pending", "series", "movie"].includes(result.promoted)) throw new Error("Invalid promotion");
    if (result.removedFrom !== void 0 && !["none", "pending", "series", "movie"].includes(result.removedFrom)) throw new Error("Invalid removal kind");
    if ((result.promoted === "series" || result.promoted === "movie" || result.removedFrom === "series" || result.removedFrom === "movie") && !result.jellyfinId) throw new Error("Missing promoted Jellyfin ID");
    if (input.removed !== void 0) {
      if (typeof input.removed !== "boolean") throw new Error("Invalid removed verdict");
      result.removed = input.removed;
    }
    if (input.movieIds !== void 0) {
      if (!Array.isArray(input.movieIds)) throw new Error("Invalid removed versions");
      result.movieIds = input.movieIds.map((id) => {
        if (typeof id !== "string") throw new Error("Invalid removed version");
        return id;
      });
    }
    if (input.prefs !== void 0) result.prefs = decodePrefs(input.prefs);
    return result;
  }

  // client/src/core/live.ts
  var KEEP_MS = 36 * 36e5;
  function doubtKept(live) {
    if (live) live.kept = { owner: "", since: Infinity };
  }

  // client/src/features/shared/damaged-list.ts
  var saysDamaged = (body) => typeof body === "object" && body !== null && "damaged" in body && body.damaged === true;

  // client/src/features/shared/saved-answer.ts
  var isWhole = (answer) => !!answer && typeof answer === "object" && "headers" in answer && "json" in answer && typeof answer.json === "function";
  async function readSaved(answer) {
    return isWhole(answer) ? { body: await answer.json(), stamp: answer.headers.get("X-JE-Live") } : { body: answer, stamp: null };
  }
  var CONFLICT_LIMIT = 4;
  async function saveOnStored(save) {
    for (let refused = 0; ; refused++) {
      try {
        return await save(refused);
      } catch (error) {
        if (Object(error).status !== 409 || refused === CONFLICT_LIMIT) throw error;
      }
    }
  }

  // client/generated-shared/stub/client/src/features/spoiler-guard/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/spoiler-guard/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "spoilerHost");

  // client/src/features/spoiler-guard/state.ts
  var { JE, internal, ctx, ApiClient } = export0();
  var owner = own(JE, "state", false);
  var logPrefix = "🪼 Jellyfin Enhanced [SpoilerGuard]:";
  var nameOfList = null;
  var Listed = class extends Set {
    add(id) {
      nameOfList = null;
      return super.add(id);
    }
    delete(id) {
      nameOfList = null;
      return super.delete(id);
    }
    clear() {
      nameOfList = null;
      super.clear();
    }
  };
  var enabledSeries = new Listed();
  var enabledMovies = new Listed();
  var movieVersions = /* @__PURE__ */ new Map();
  var versionsOf = (id) => movieVersions.get(normalizeId(id)) ?? [normalizeId(id)];
  var forgetMovie = (id, removed = []) => [...versionsOf(id), ...removed.map(normalizeId)].forEach((version) => enabledMovies.delete(version));
  var enabledCollections = new Listed();
  var enabledPendingTmdb = /* @__PURE__ */ new Set();
  var tmdbToJellyfin = /* @__PURE__ */ new Map();
  var userPrefs = {};
  var loaded = false;
  var loadOk = false;
  var damaged = false;
  var statePromise = null;
  var reading = false;
  var reads = 0;
  var retryDelay = 0;
  function invalidateGuardedResponses() {
    const manager = JE.core.api.manager;
    ["jellyseerr", "tmdb", "anilist", "mdblist-ratings", "/arr/"].forEach((pattern) => manager?.clearCacheMatching?.(pattern));
    window.dispatchEvent(new CustomEvent("je:spoiler-state-changed"));
  }
  var NO_TAG_STRIP = "none";
  function tagStrip() {
    const config = JE.pluginConfig;
    const guarded2 = [...enabledSeries].map((id) => `s:${id}`).concat([...enabledMovies].map((id) => `m:${id}`), [...enabledCollections].map((id) => `c:${id}`)).sort();
    const genres = config?.SpoilerStripTags !== false && userPrefs.HideTags !== false;
    const ratings = config?.SpoilerStripRatings !== false && userPrefs.HideRatings !== false;
    const titles2 = config?.SpoilerReplaceTitle !== false && userPrefs.ReplaceEpisodeTitles !== false || config?.SpoilerStripOverview !== false && userPrefs.HideEpisodeDescriptions !== false;
    if (config?.SpoilerBlurEnabled !== true || !guarded2.length || !(genres || ratings || titles2)) return NO_TAG_STRIP;
    return `${genres}|${ratings}|${titles2}|${guarded2.join(",")}`;
  }
  var readUnder = null;
  var unanswered = /* @__PURE__ */ new Set();
  var changes = 0;
  function reloadStrippedTags() {
    if (unanswered.size > 0 || tagStrip() === (readUnder ?? NO_TAG_STRIP)) return;
    readUnder = tagStrip();
    readTagsAgain();
  }
  function readTagsAgain() {
    try {
      void ctx.peer("tagPipeline")?.invalidateServerCache?.();
    } catch (e) {
      console.warn(`${logPrefix} tag cache invalidation failed:`, e);
    }
  }
  function request(path, options) {
    const token = owner.lease();
    token.check();
    const response = JE.core.api.plugin(path, { ...options, signal: token.signal });
    if (!options?.method || options.method === "GET") return response;
    changes++;
    const change = response.then(function(result) {
      if (token.current()) {
        doubtKept(JE.live);
        invalidateGuardedResponses();
      }
      return result;
    }, (error) => {
      if (token.current() && !damaged && saysDamaged(Object(error).responseJSON)) void readAgain();
      throw error;
    }).finally(() => {
      unanswered.delete(change);
      owner.later(() => {
        reloadStrippedTags();
        followOnPage();
      }, 0);
    });
    unanswered.add(change);
    return JE.live?.wrote(change) ?? change;
  }
  var known = () => JSON.stringify([
    ...[enabledSeries, enabledMovies, enabledCollections, enabledPendingTmdb].map((ids) => [...ids].sort()),
    Object.entries(userPrefs).map(String).sort()
  ]);
  var titles = () => new Set([...enabledSeries].map((id) => `s:${id}`).concat([...enabledMovies].map((id) => `m:${id}`), [...enabledCollections].map((id) => `c:${id}`)));
  var unknownList = `new-${Date.now().toString(36)}`;
  internal.listName = function() {
    if (!loadOk) return unknownList;
    if (nameOfList !== null) return nameOfList;
    const listed = titles();
    let name = 0;
    for (const title of listed) {
      let hash = 2166136261;
      for (let at = 0; at < title.length; at++) hash = Math.imul(hash ^ title.charCodeAt(at), 16777619);
      name = name + hash >>> 0;
    }
    return nameOfList = listed.size ? name.toString(36) : "";
  };
  var wishes = () => JSON.stringify(Object.entries(userPrefs).filter(([key]) => key !== "SkipDisableConfirm").map(String).sort());
  var onPage = null;
  var rulesDue = false;
  function followOnPage(rules = false) {
    rulesDue || (rulesDue = rules);
    if (unanswered.size > 0) return;
    const before = onPage, now = onPage = { wishes: wishes(), titles: titles() }, all = rulesDue || before?.wishes !== now.wishes;
    rulesDue = false;
    if (!before) return;
    const changed = new Set([...before.titles].filter((id) => !now.titles.has(id)).concat([...now.titles].filter((id) => !before.titles.has(id))));
    if (changed.size || all) internal.followOnPage(changed, all);
  }
  var guarded = false;
  internal.everGuarded = () => guarded || (guarded = internal.hasAnyState());
  function put(data) {
    const value = decodeState(data), had = known();
    internal.everGuarded();
    enabledSeries.clear();
    enabledMovies.clear();
    enabledCollections.clear();
    enabledPendingTmdb.clear();
    userPrefs = value.Prefs || {};
    if (userPrefs.Enabled !== false) {
      Object.keys(value.Series || {}).forEach((key) => enabledSeries.add(normalizeId(key)));
      Object.keys(value.Movies || {}).forEach((key) => enabledMovies.add(normalizeId(key)));
      Object.keys(value.Collections || {}).forEach((key) => enabledCollections.add(normalizeId(key)));
      Object.keys(value.PendingTmdb || {}).forEach((key) => enabledPendingTmdb.add(String(key).toLowerCase()));
    }
    reading = false;
    loaded = true;
    loadOk = true;
    damaged = false;
    retryDelay = 0;
    if (known() === had) return false;
    ctx.own.spoilerGuard?.paintPrefs?.();
    return true;
  }
  internal.takeState = function(stored) {
    const again = loaded && loadOk;
    if (!stored) {
      void readAgain();
      return;
    }
    reads++;
    statePromise = Promise.resolve();
    if (!put(stored) && again) return;
    reloadStrippedTags();
    invalidateGuardedResponses();
    followOnPage();
    rescanTags("list change");
  };
  internal.rulesChanged = function() {
    reloadStrippedTags();
    if (!internal.hasAnyState()) return;
    invalidateGuardedResponses();
    followOnPage(true);
  };
  internal.startState = function(open) {
    resetState();
    if (open) {
      readUnder = NO_TAG_STRIP;
      invalidateGuardedResponses();
    }
    return internal.loadState();
  };
  internal.endState = function() {
    const guarded2 = titles(), stripped = (readUnder ?? NO_TAG_STRIP) !== NO_TAG_STRIP;
    owner.reset();
    resetState();
    loaded = loadOk = true;
    invalidateGuardedResponses();
    if (stripped) readTagsAgain();
    internal.followOnPage(guarded2, false);
  };
  function rescanTags(when) {
    try {
      ctx.peer("tagPipeline")?.clearProcessed?.();
      ctx.peer("tagPipeline")?.scheduleScan?.();
    } catch (e) {
      console.warn(`${logPrefix} ${when} tag rescan failed:`, e);
    }
  }
  internal.loadState = function() {
    if (statePromise) return statePromise;
    const requestToken = owner.lease();
    const prefetchedState = JE.takePrefetched?.("SpoilerBlurSeries");
    const wasLoaded = loaded;
    const again = loaded && loadOk;
    const before = changes;
    const read = ++reads;
    reading = true;
    statePromise = (prefetchedState ? Promise.resolve(prefetchedState) : request("/spoiler-blur/series")).then(function(data) {
      if (!requestToken.current()) return;
      if (read !== reads) return statePromise ?? void 0;
      if (changes !== before || unanswered.size > 0) {
        return Promise.allSettled(unanswered).then(() => requestToken.current() ? readAgain() : void 0);
      }
      const different = put(data);
      if (again && !different) return;
      readUnder ?? (readUnder = tagStrip());
      reloadStrippedTags();
      if (wasLoaded) invalidateGuardedResponses();
      followOnPage();
      rescanTags("post-load");
    }).catch(function(err) {
      if (!requestToken.current()) return;
      if (read !== reads) return statePromise ?? void 0;
      console.error(`${logPrefix} state load failed; downstream consumers will fail closed:`, err);
      reading = false;
      loaded = true;
      loadOk = false;
      if (!damaged && saysDamaged(Object(err).responseJSON)) {
        damaged = true;
        JE.toast?.(JE.t("spoiler_guard_damaged"), 8e3, { failed: true });
      }
      statePromise = null;
      retryDelay = Math.min(retryDelay * 2 || 5e3, 3e5);
      owner.later(() => {
        if (!statePromise) void internal.loadState();
      }, retryDelay);
      rescanTags("post-failure");
    });
    return statePromise;
  };
  function readAgain() {
    statePromise = null;
    return internal.loadState();
  }
  internal.whenLoaded = function() {
    if (JE.pluginConfig?.SpoilerBlurEnabled !== true) return Promise.resolve();
    if (loaded && (!loadOk || enabledPendingTmdb.size === 0)) return Promise.resolve();
    return loaded && !reading ? readAgain() : internal.loadState();
  };
  internal.isStateLoaded = function() {
    return loaded;
  };
  internal.isLoadOk = function() {
    return loadOk;
  };
  internal.isDamaged = function() {
    return damaged;
  };
  internal.startAnew = async function() {
    try {
      await request(`/user-settings/${encodeURIComponent(ApiClient.getCurrentUserId() ?? "")}/spoilerblur.json`, { method: "POST", body: { StartAnew: true }, skipRetry: true });
      await readAgain();
      return loadOk;
    } catch (e) {
      console.warn(`${logPrefix} the damaged list could not be started anew:`, e);
      return false;
    }
  };
  internal.isLoaded = function() {
    return loaded;
  };
  internal.guardKey = function(kind, id) {
    return `guard:${kind}:${kind === "movie" ? [...versionsOf(id)].sort()[0] : kind === "tmdb" ? String(id) : normalizeId(id)}`;
  };
  var goesOn = (kind, id) => JE.core?.answerFirst?.unconfirmed(internal.guardKey(kind, id)) === true;
  internal.isEnabledFor = function(id) {
    return enabledSeries.has(normalizeId(id)) || goesOn("series", id);
  };
  internal.isMovieEnabledFor = function(id) {
    return versionsOf(id).some((version) => enabledMovies.has(version)) || goesOn("movie", id);
  };
  internal.noteMovieVersions = function(ids) {
    const versions = ids.map(normalizeId);
    versions.forEach((version) => movieVersions.set(version, versions));
  };
  internal.isCollectionEnabledFor = function(id) {
    return enabledCollections.has(normalizeId(id)) || goesOn("collection", id);
  };
  var askScope = (id) => request(`/spoiler-blur/movies/${encodeURIComponent(normalizeId(id))}/in-scope`);
  internal.isMovieWatched = async (id) => record(await askScope(id)).watched === true;
  internal.isMovieInScope = async function(id) {
    const scopeToken = owner.lease();
    await internal.whenLoaded();
    scopeToken.check();
    if (!internal.isLoadOk()) throw new Error("Spoiler Guard state unavailable");
    if (internal.isMovieEnabledFor(id)) return true;
    if (enabledCollections.size === 0 && (enabledMovies.size === 0 || movieVersions.has(normalizeId(id)))) return false;
    const token = owner.lease();
    const result = await askScope(id);
    token.check();
    const value = record(result);
    if (typeof value.inScope !== "boolean") throw new Error("Invalid scope verdict");
    return value.inScope;
  };
  internal.hasAnyState = function() {
    return enabledSeries.size > 0 || enabledMovies.size > 0 || enabledCollections.size > 0 || enabledPendingTmdb.size > 0;
  };
  internal.isEnabledForKind = function(kind, id) {
    if (kind === "movie") return internal.isMovieEnabledFor(id);
    if (kind === "collection") return internal.isCollectionEnabledFor(id);
    return internal.isEnabledFor(id);
  };
  internal.enableForSeries = function(id) {
    const requestToken = owner.lease();
    const normalized = normalizeId(id);
    return request(`/spoiler-blur/series/${encodeURIComponent(normalized)}`, { method: "POST", skipRetry: true }).then(function() {
      if (!requestToken.current()) return;
      enabledSeries.add(normalized);
    });
  };
  internal.disableForSeries = function(id) {
    const requestToken = owner.lease();
    const normalized = normalizeId(id);
    return request(`/spoiler-blur/series/${encodeURIComponent(normalized)}`, { method: "DELETE", skipRetry: true }).then(function() {
      if (!requestToken.current()) return;
      enabledSeries.delete(normalized);
    });
  };
  internal.enableForMovie = function(id, name) {
    const requestToken = owner.lease();
    const normalized = normalizeId(id);
    return request(`/spoiler-blur/movies/${encodeURIComponent(normalized)}`, {
      method: "POST",
      body: { MovieName: name || "" },
      skipRetry: true
    }).then(function() {
      if (!requestToken.current()) return;
      enabledMovies.add(normalized);
    });
  };
  internal.disableForMovie = function(id) {
    const requestToken = owner.lease();
    const normalized = normalizeId(id);
    return request(`/spoiler-blur/movies/${encodeURIComponent(normalized)}`, { method: "DELETE", skipRetry: true }).then(function(raw) {
      if (!requestToken.current()) return;
      const { movieIds, removed } = decodeMutation(raw);
      forgetMovie(normalized, movieIds);
      if (removed && !movieIds) void readAgain();
    });
  };
  internal.enableForCollection = function(id, name) {
    const requestToken = owner.lease();
    const normalized = normalizeId(id);
    return request(`/spoiler-blur/collections/${encodeURIComponent(normalized)}`, {
      method: "POST",
      body: { CollectionName: name || "" },
      skipRetry: true
    }).then(function() {
      if (!requestToken.current()) return;
      enabledCollections.add(normalized);
    });
  };
  internal.disableForCollection = function(id) {
    const requestToken = owner.lease();
    const normalized = normalizeId(id);
    return request(`/spoiler-blur/collections/${encodeURIComponent(normalized)}`, { method: "DELETE", skipRetry: true }).then(function() {
      if (!requestToken.current()) return;
      enabledCollections.delete(normalized);
    });
  };
  internal.isTmdbPending = function(mediaType, tmdbId) {
    const key = pendingKey(mediaType, tmdbId);
    return !!key && enabledPendingTmdb.has(key);
  };
  internal.isTmdbEnabled = function(mediaType, tmdbId, jellyfinMediaId) {
    const key = pendingKey(mediaType, tmdbId);
    if (key && (enabledPendingTmdb.has(key) || goesOn("tmdb", key))) return true;
    const jellyfinId = jellyfinMediaId || (key ? tmdbToJellyfin.get(key) : null);
    if (!jellyfinId) return false;
    if (mediaType === "movie") return internal.isMovieEnabledFor(jellyfinId);
    if (mediaType === "tv") return internal.isEnabledFor(jellyfinId);
    return false;
  };
  internal.enableForTmdb = function(mediaType, tmdbId, displayName) {
    const requestToken = owner.lease();
    const type = String(mediaType || "").toLowerCase();
    const id = String(tmdbId || "").trim();
    if (!id || type !== "tv" && type !== "movie") return Promise.reject(new Error("invalid mediaType/tmdbId"));
    const query = displayName ? `?displayName=${encodeURIComponent(displayName)}` : "";
    return request(`/spoiler-blur/pending/${type}/${encodeURIComponent(id)}${query}`, { method: "POST", skipRetry: true }).then(function(raw) {
      const response = decodeMutation(raw);
      if (!requestToken.current()) return response;
      const key = pendingKey(type, id);
      if (response?.promoted === "pending") {
        if (key) enabledPendingTmdb.add(key);
      } else if (response?.promoted === "series" && response.jellyfinId) {
        const jellyfinId = normalizeId(response.jellyfinId);
        enabledSeries.add(jellyfinId);
        if (key) {
          enabledPendingTmdb.delete(key);
          tmdbToJellyfin.set(key, jellyfinId);
        }
      } else if (response?.promoted === "movie" && response.jellyfinId) {
        const jellyfinId = normalizeId(response.jellyfinId);
        enabledMovies.add(jellyfinId);
        if (key) {
          enabledPendingTmdb.delete(key);
          tmdbToJellyfin.set(key, jellyfinId);
        }
      }
      return response;
    });
  };
  internal.disableForTmdb = function(mediaType, tmdbId) {
    const requestToken = owner.lease();
    const type = String(mediaType || "").toLowerCase();
    const id = String(tmdbId || "").trim();
    if (!id || type !== "tv" && type !== "movie") return Promise.reject(new Error("invalid mediaType/tmdbId"));
    return request(`/spoiler-blur/pending/${type}/${encodeURIComponent(id)}`, { method: "DELETE", skipRetry: true }).then(function(raw) {
      const response = decodeMutation(raw);
      if (!requestToken.current()) return response;
      const key = pendingKey(type, id);
      if (key) {
        enabledPendingTmdb.delete(key);
        tmdbToJellyfin.delete(key);
      }
      if (response?.removedFrom === "series" && response.jellyfinId) {
        enabledSeries.delete(normalizeId(response.jellyfinId));
      } else if (response?.removedFrom === "movie" && response.jellyfinId) {
        forgetMovie(response.jellyfinId, response.movieIds);
        if (!response.movieIds) void readAgain();
      }
      return response;
    });
  };
  internal.getUserPrefs = function() {
    return Object.assign({}, userPrefs);
  };
  internal.setUserPrefs = function(next) {
    const requestToken = owner.lease();
    const payload = decodePrefs(next || {}), before = userPrefs;
    return saveOnStored(async (refused) => {
      let prefs = payload, madeFrom = JE.live?.stamp();
      if (refused) {
        const { body, stamp } = await readSaved(await ApiClient.read("/JellyfinEnhanced/spoiler-blur/user-prefs"));
        requestToken.check();
        prefs = { ...decodePrefs(body), ...Object.fromEntries(Object.entries(payload).filter(([key, value]) => value !== before[key])) };
        madeFrom = stamp;
      }
      const response = decodeMutation(await request("/spoiler-blur/user-prefs", { method: "POST", body: prefs, skipRetry: true, ...madeFrom && { headers: { "X-JE-Live": madeFrom } } }));
      if (!requestToken.current()) return {};
      userPrefs = Object.assign({}, response.prefs || prefs);
      if (before.Enabled === false !== (userPrefs.Enabled === false)) {
        await readAgain();
        internal.syncPause?.();
      }
      return response.prefs || userPrefs;
    }).catch(function(err) {
      if (requestToken.current()) console.error(`${logPrefix} setUserPrefs failed:`, err);
      throw err;
    });
  };
  function resetState() {
    statePromise = null;
    reading = false;
    unanswered.clear();
    retryDelay = 0;
    loaded = false;
    loadOk = false;
    damaged = false;
    enabledSeries.clear();
    enabledMovies.clear();
    movieVersions.clear();
    enabledCollections.clear();
    enabledPendingTmdb.clear();
    tmdbToJellyfin.clear();
    userPrefs = {};
    guarded = false;
    readUnder = null;
    onPage = null;
    rulesDue = false;
  }
  JE.session?.onUserChange("spoilerguard-state", resetState);
  JE.core?.lifecycle?.register("spoiler-guard-state").onTeardown(resetState);
})();
})();
//# sourceMappingURL=state.js.map
