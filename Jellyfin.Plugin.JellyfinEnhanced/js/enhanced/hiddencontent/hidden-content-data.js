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
    const JE = window.JellyfinEnhanced;
    if (!JE) return;
    const core = JE.core ?? (JE.core = {});
    let registry2 = core.sharedModules;
    if (!registry2) {
      registry2 = /* @__PURE__ */ Object.create(null);
      Object.defineProperty(core, "sharedModules", { value: registry2, configurable: true, writable: true, enumerable: false });
    }
    for (const [id, namespace] of Object.entries(modules)) registry2[id] ?? (registry2[id] = namespace);
  }

  // client/src/features/hidden-content/model.ts
  var model_exports = {};
  __export(model_exports, {
    aliasMetadata: () => aliasMetadata,
    decodeDocument: () => decodeDocument,
    decodeItem: () => decodeItem,
    decodeLibraryItem: () => decodeLibraryItem,
    decodeSeerrItem: () => decodeSeerrItem,
    decodeSeerrSearch: () => decodeSeerrSearch,
    decodeUsers: () => decodeUsers,
    earliestHiddenAt: () => earliestHiddenAt,
    isGlobalHide: () => isGlobalHide,
    isNamedByGuard: () => isNamedByGuard,
    isSameItem: () => isSameItem,
    isSameTmdbTitle: () => isSameTmdbTitle,
    kindText: () => kindText,
    mergeHomeScope: () => mergeHomeScope,
    newestFirst: () => newestFirst,
    normalizeId: () => normalizeId,
    onlyHidesMore: () => onlyHidesMore,
    record: () => record,
    sameValue: () => sameValue,
    settingsFor: () => settingsFor,
    tmdbKey: () => tmdbKey,
    tmdbKinds: () => tmdbKinds,
    widestScope: () => widestScope,
    withChanges: () => withChanges,
    withPlainNames: () => withPlainNames
  });
  var defaults = {
    enabled: true,
    filterLibrary: true,
    filterDiscovery: true,
    filterUpcoming: true,
    filterCalendar: true,
    filterSearch: false,
    filterRecommendations: true,
    filterRequests: true,
    filterNextUp: true,
    filterContinueWatching: true,
    showHideConfirmation: true,
    showHideButtons: true,
    showButtonJellyseerr: true,
    showButtonLibrary: false,
    showButtonDetails: true,
    showButtonCast: false,
    experimentalHideCollections: false
  };
  function record(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid hidden-content object");
    return value;
  }
  function normalizeId(id) {
    if (typeof id === "number" || typeof id === "bigint") return String(id).replace(/-/g, "");
    return typeof id === "string" ? (id.includes("-") ? id.replace(/-/g, "") : id).toLowerCase() : "";
  }
  function tmdbKinds(type) {
    switch (typeof type === "string" ? type.toLowerCase() : "") {
      case "movie":
      case "collection":
        return ["movie"];
      case "series":
      case "tv":
        return ["tv"];
      case "episode":
      case "season":
      case "person":
        return [];
      default:
        return ["movie", "tv"];
    }
  }
  function kindText(t, type) {
    switch (type?.toLowerCase()) {
      case "movie":
        return t("jellyseerr_card_badge_movie");
      case "series":
      case "tv":
        return t("jellyseerr_card_badge_series");
      case "season":
        return t("requests_season");
      case "episode":
        return t("calendar_episode");
      case "person":
        return t("hidden_content_group_cast");
      case "collection":
      case "boxset":
        return t("jellyseerr_card_badge_collection");
      default:
        return type || "";
    }
  }
  function tmdbKey(items, tmdbId, type) {
    const plain = `tmdb-${tmdbId}`, kinds = tmdbKinds(type), held = items[plain];
    if (kinds.length !== 1) return plain;
    const typed = `tmdb-${kinds[0]}-${tmdbId}`;
    return items[typed] || held && !tmdbKinds(held.type).some((kind) => kinds.includes(kind)) ? typed : plain;
  }
  var isNamedByGuard = ({ type, itemId, posterPath }) => /^(?:episode|season|video)$/i.test(type ?? "") || tmdbKinds(type).includes("movie") && (!!posterPath || !itemId);
  var isGlobalHide = (item) => (item.hideScope || "global").toLowerCase() === "global";
  function isSameItem(item, itemId) {
    const wanted = normalizeId(itemId);
    return wanted !== "" && normalizeId(item.itemId) === wanted;
  }
  function isSameTmdbTitle(item, tmdbId, type) {
    const kinds = tmdbKinds(type);
    return !!tmdbId && String(item.tmdbId ?? "") === String(tmdbId) && tmdbKinds(item.type).some((kind) => kinds.includes(kind));
  }
  var itemStrings = ["itemId", "name", "type", "posterPath", "seriesId", "seriesName", "hiddenAt", "hideScope"];
  var ESCAPED = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#039;": "'", "&#39;": "'" };
  var unescapeName = (name) => name.replace(/&(?:amp|lt|gt|quot|#0?39);/g, (e) => ESCAPED[e] ?? e);
  function withPlainNames(doc) {
    let items = null;
    for (const [key, item] of Object.entries(doc.items)) {
      if (typeof item.name !== "string" || !item.name.includes("&")) continue;
      const name = unescapeName(item.name);
      if (name === item.name) continue;
      (items ?? (items = { ...doc.items }))[key] = { ...item, name };
    }
    return items ? { ...doc, items } : doc;
  }
  var owns = (source, key) => Object.prototype.hasOwnProperty.call(source, key);
  function field(source, name) {
    return owns(source, name) ? source[name] : source[name[0]?.toUpperCase() + name.slice(1)];
  }
  var STORED_AS = {
    itemId: "ItemId",
    name: "Name",
    type: "Type",
    posterPath: "PosterPath",
    seriesId: "SeriesId",
    seriesName: "SeriesName",
    hiddenAt: "HiddenAt",
    hideScope: "HideScope",
    tmdbId: "TmdbId",
    seasonNumber: "SeasonNumber",
    episodeNumber: "EpisodeNumber",
    ItemId: "ItemId",
    Name: "Name",
    Type: "Type",
    PosterPath: "PosterPath",
    SeriesId: "SeriesId",
    SeriesName: "SeriesName",
    HiddenAt: "HiddenAt",
    HideScope: "HideScope",
    TmdbId: "TmdbId",
    SeasonNumber: "SeasonNumber",
    EpisodeNumber: "EpisodeNumber"
  };
  function decodeItem(value) {
    const raw = record(value);
    const read = (key) => raw[key] !== void 0 || owns(raw, key) ? raw[key] : raw[STORED_AS[key]];
    const item = Object.keys(raw).every((key) => owns(STORED_AS, key)) ? {} : Object.fromEntries(Object.entries(raw).filter(([key]) => !owns(STORED_AS, key)));
    for (const key of itemStrings) {
      const v = read(key);
      if (v !== void 0 && v !== null) {
        if (typeof v !== "string") throw new Error(`Invalid ${key}`);
        item[key] = v;
      }
    }
    const tmdb = read("tmdbId");
    if (tmdb !== void 0 && tmdb !== null) {
      if (typeof tmdb !== "string" && (typeof tmdb !== "number" || !Number.isFinite(tmdb))) throw new Error("Invalid tmdbId");
      item.tmdbId = tmdb;
    }
    for (const key of ["seasonNumber", "episodeNumber"]) {
      const v = read(key);
      if (v !== void 0) {
        if (v !== null && (typeof v !== "number" || !Number.isFinite(v))) throw new Error(`Invalid ${key}`);
        item[key] = v;
      }
    }
    return item;
  }
  function decodeDocument(value) {
    const raw = record(value);
    const rawItems = record(field(raw, "items"));
    const rawSettings = field(raw, "settings");
    const settings = rawSettings == null ? {} : { ...record(rawSettings) };
    for (const key of Object.keys(defaults)) {
      const v = field(settings, key);
      if (v !== void 0 && typeof v !== "boolean") throw new Error(`Invalid setting ${key}`);
      if (v !== void 0) settings[key] = v;
      delete settings[key[0]?.toUpperCase() + key.slice(1)];
    }
    const items = Object.fromEntries(Object.entries(rawItems).map(([key, item]) => [key, decodeItem(item)]));
    const document2 = { ...raw, items, settings };
    delete document2.Items;
    delete document2.Settings;
    return document2;
  }
  function settingsFor(data) {
    const settings = { ...defaults };
    for (const key of Object.keys(defaults)) {
      const v = data.settings[key];
      if (typeof v === "boolean") settings[key] = v;
    }
    return settings;
  }
  function decodeUsers(value) {
    const users = record(value).users;
    if (!Array.isArray(users)) throw new Error("Invalid admin user list");
    return users.map((value2) => {
      const u = record(value2);
      if (typeof u.userId !== "string" || typeof u.userName !== "string" || typeof u.count !== "number" || !Number.isInteger(u.count) || u.count < 0) throw new Error("Invalid admin user");
      return { userId: u.userId, userName: u.userName, count: u.count, unreadable: u.unreadable === true };
    });
  }
  function widestScope(a, b) {
    if (!a) return b || "";
    if (!b) return a;
    const left = a.toLowerCase(), right = b.toLowerCase();
    const ranks = { global: 4, homesections: 3, continuewatching: 2, nextup: 2 };
    const ra = ranks[left] ?? 1, rb = ranks[right] ?? 1;
    return ra === 2 && rb === 2 && left !== right ? "homesections" : ra >= rb ? left : right;
  }
  function mergeHomeScope(existing, incoming = "continuewatching") {
    const ex = existing.toLowerCase(), inc = incoming.toLowerCase();
    return !ex ? inc : ex === "global" || ex === "homesections" || ex === inc ? ex : "homesections";
  }
  function decodeLibraryItem(value) {
    const r = record(value);
    const result = {};
    for (const k of ["Id", "Name", "Type", "SeriesId", "SeriesName"]) {
      const v = r[k];
      if (v != null) {
        if (typeof v !== "string") throw new Error(`Invalid item ${k}`);
        result[k] = v;
      }
    }
    for (const k of ["ParentIndexNumber", "IndexNumber", "ProductionYear"]) {
      const v = r[k];
      if (v != null) {
        if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`Invalid item ${k}`);
        result[k] = v;
      }
    }
    if (r.ProviderIds != null) {
      const ids = record(r.ProviderIds);
      result.ProviderIds = {};
      for (const k of ["Tmdb", "tmdb"]) {
        const v = ids[k];
        if (v != null) {
          if (typeof v !== "string") throw new Error("Invalid provider ID");
          result.ProviderIds[k] = v;
        }
      }
    }
    return result;
  }
  function decodeSeerrItem(value) {
    const r = record(value), result = {};
    for (const k of ["mediaType", "posterPath", "poster_path", "title", "name", "releaseDate", "firstAirDate"]) {
      const v = r[k];
      if (v != null) {
        if (typeof v !== "string") throw new Error(`Invalid Seerr ${k}`);
        result[k] = v;
      }
    }
    if (r.id != null) {
      if (typeof r.id !== "number" || !Number.isFinite(r.id)) throw new Error("Invalid Seerr ID");
      result.id = r.id;
    }
    const info = r.mediaInfo && typeof r.mediaInfo === "object" && !Array.isArray(r.mediaInfo) ? record(r.mediaInfo) : {};
    const linked = [info.jellyfinMediaId, info.jellyfinMediaId4k].find((id) => typeof id === "string" && id !== "");
    if (linked) result.jellyfinMediaId = linked;
    return result;
  }
  function decodeSeerrSearch(value) {
    const results = record(value).results;
    if (!Array.isArray(results)) throw new Error("Invalid Seerr results");
    return { results: results.map(decodeSeerrItem) };
  }
  function sameValue(left, right) {
    if (Object.is(left, right)) return true;
    if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false;
    if (Array.isArray(left) || Array.isArray(right)) return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((v, i) => sameValue(v, right[i]));
    const a = record(left), b = record(right), keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => owns(b, k) && sameValue(a[k], b[k]));
  }
  function withChanges(base, edited, onto) {
    if (base === edited) return onto;
    const apply = (from, to, target, respell = false) => {
      const out = { ...target };
      const changed = [.../* @__PURE__ */ new Set([...Object.keys(from), ...Object.keys(to)])].filter((key) => !sameValue(from[key], to[key]));
      if (respell) {
        const replaced = new Set(changed.filter((key) => from[key] !== void 0).map(normalizeId)), keys = new Set(changed);
        for (const key of Object.keys(out)) if (replaced.has(normalizeId(key)) && from[key] === void 0 && !keys.has(key)) delete out[key];
      }
      for (const key of changed) {
        const value = to[key];
        if (value === void 0) delete out[key];
        else out[key] = value;
      }
      return out;
    };
    return { ...apply(base, edited, onto), items: apply(base.items, edited.items, onto.items, true), settings: apply(base.settings, edited.settings, onto.settings) };
  }
  function onlyHidesMore(before, after) {
    return sameValue(before.settings, after.settings) && Object.entries(before.items).every(([key, item]) => {
      const now = after.items[key];
      return now === item || !!now && (isGlobalHide(now) || now.hideScope === item.hideScope) && ["itemId", "tmdbId", "type"].every((name) => now[name] === item[name]);
    });
  }
  function parsedFraction(stamp, time) {
    const seconds = Math.floor(time / 1e3) * 1e3, millis = time - seconds;
    const probe = millis === 123 ? 456 : 123;
    const decimals = /\.(\d+)/g;
    for (let match = decimals.exec(stamp); match; match = decimals.exec(stamp)) {
      const digits = match[1];
      if (!digits) continue;
      const start = match.index + 1, end = start + digits.length;
      const replace = (value) => stamp.slice(0, start) + value + digits.slice(3) + stamp.slice(end);
      const changed = Date.parse(replace(String(probe).padStart(3, "0")));
      if (changed === seconds + probe) return digits;
      if (seconds + probe > 864e13 && !Number.isFinite(changed) && Date.parse(replace("000")) === seconds) return digits;
    }
    return String(millis).padStart(3, "0");
  }
  function compareHiddenTimes(left, right) {
    const a = Date.parse(left), b = Date.parse(right);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    const seconds = Math.floor(a / 1e3) - Math.floor(b / 1e3);
    if (seconds !== 0) return seconds;
    const x = parsedFraction(left, a), y = parsedFraction(right, b), width = Math.max(x.length, y.length);
    const ax = x.padEnd(width, "0"), by = y.padEnd(width, "0");
    return ax < by ? -1 : ax > by ? 1 : 0;
  }
  function earliestHiddenAt(items, now = (/* @__PURE__ */ new Date()).toISOString()) {
    let selected = "";
    for (const item of items) {
      const stamp = item.hiddenAt;
      if (!stamp) continue;
      if (!selected || compareHiddenTimes(stamp, selected) < 0) selected = stamp;
    }
    return selected || now;
  }
  function aliasMetadata(items) {
    const merged = Object.assign({}, ...items.slice().reverse());
    for (const key of ["name", "type", "posterPath", "seriesId", "seriesName"]) {
      const value = items.find((item) => !!item[key])?.[key];
      if (value !== void 0) merged[key] = value;
    }
    const tmdb = items.find((item) => item.tmdbId !== void 0 && item.tmdbId !== "")?.tmdbId;
    if (tmdb !== void 0) merged.tmdbId = tmdb;
    for (const key of ["seasonNumber", "episodeNumber"]) {
      const value = items.find((item) => item[key] != null)?.[key];
      if (value !== void 0) merged[key] = value;
    }
    return merged;
  }
  function newestFirst(items) {
    const at = new Map(items.map((item) => [item, item.hiddenAt ? new Date(item.hiddenAt).getTime() : 0]));
    return items.sort((a, b) => (at.get(b) ?? 0) - (at.get(a) ?? 0));
  }

  // client/generated-shared/publish/js/enhanced/hiddencontent/hidden-content-data.js.ts
  publishSharedModules({ "features/hidden-content/model": model_exports });

  // client/src/features/shared/tab-container.ts
  var KEEP_MS = 30 * 6e4;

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
  function invalidatePolicy(JE) {
    runtime(JE).policy++;
  }
  var REQUEST_TIMEOUT_MS = 3e4;
  async function withTimeout(request) {
    let timer;
    const timedOut = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("hidden-content request timed out")), REQUEST_TIMEOUT_MS);
    });
    try {
      return await Promise.race([request, timedOut]);
    } finally {
      clearTimeout(timer);
    }
  }
  function enqueueWrite(JE, operation) {
    const token = lease(JE), queues = runtime(JE).queues;
    const previous = queues.get(token.destination) ?? Promise.resolve();
    const next = previous.catch(() => void 0).then(() => {
      if (!token.current()) throw new Error("Stale hidden-content write");
      return operation(token.api);
    });
    queues.set(token.destination, next);
    const release = () => {
      if (queues.get(token.destination) === next) queues.delete(token.destination);
    };
    void next.then(release, release);
    return next;
  }

  // client/src/features/shared/damaged-list.ts
  var saysDamaged = (body) => typeof body === "object" && body !== null && "damaged" in body && body.damaged === true;
  async function refusalBody(error) {
    const refusal = Object(error);
    if (typeof refusal.json !== "function") return refusal.responseJSON;
    try {
      return await (refusal.clone?.() ?? refusal).json();
    } catch {
      return void 0;
    }
  }

  // client/src/features/hidden-content/hidden-content-data.ts
  (function(JE) {
    if (!installOnce(JE, "hidden-content-data")) return;
    "use strict";
    const internal = registry(JE, "hiddenContent");
    const debouncedSave = (...args) => internal.debouncedSave(...args);
    const showUndoToast = (...args) => internal.showUndoToast(...args);
    const refreshNativeCardVisibility = (...args) => internal.refreshNativeCardVisibility(...args);
    const restoreNativeCardsForIds = (...args) => internal.restoreNativeCardsForIds(...args);
    const hiddenIdSet = /* @__PURE__ */ new Set();
    const hiddenTmdbIdSet = /* @__PURE__ */ new Set();
    const hiddenIdsByScope = /* @__PURE__ */ new Map();
    let keysOf = null;
    let hiddenData = null;
    let storedCopy = { items: {}, settings: {} };
    let asStored = null;
    let loadValid = true;
    let damaged = false;
    let refused = null;
    let dataOwner = null;
    let editSequence = 0;
    let policyRevision = 0;
    let asking = null;
    const itemEdits = /* @__PURE__ */ new Map();
    const itemIntents = /* @__PURE__ */ new Map();
    let intentReset = 0;
    function noteItemChanges(before, after, forced = [], scopedMirror = false, among = [...Object.keys(before), ...Object.keys(after)]) {
      for (const key of /* @__PURE__ */ new Set([...among, ...forced])) {
        if (!forced.includes(key) && sameValue(before[key], after[key])) continue;
        const version = ++editSequence;
        itemEdits.set(key, version);
        if (!scopedMirror) for (const id of [before[key]?.itemId, after[key]?.itemId, key]) {
          if (id) itemIntents.set(normalizeId(id), version);
        }
      }
    }
    function captureItemIntent(itemId) {
      getHiddenData();
      const id = normalizeId(itemId), version = itemIntents.get(id), reset = intentReset;
      return { current: () => reset === intentReset && version === itemIntents.get(id) };
    }
    function getHiddenData() {
      if (!hiddenData) {
        resetFromUserConfig();
      }
      return hiddenData ?? { items: {}, settings: {} };
    }
    function assertWritable() {
      getHiddenData();
      if (!loadValid || !dataOwner?.current()) throw new Error("Hidden Content policy unavailable");
    }
    function refuseEditIfNotLoaded() {
      getHiddenData();
      if (loadValid && dataOwner?.current()) return false;
      console.warn("🪼 Jellyfin Enhanced: Hidden Content list did not load; change not made so the stored list is kept");
      try {
        JE.toast?.(JE.t(damaged ? "hidden_content_damaged" : "hidden_content_not_loaded_retry"), 5e3, { failed: true });
      } catch {
      }
      void refresh();
      return true;
    }
    function assertEditable() {
      refuseEditIfNotLoaded();
      assertWritable();
    }
    function getSettings() {
      const settings = settingsFor(getHiddenData());
      return JE.pluginConfig?.HiddenContentEnabled === false ? { ...settings, enabled: false } : settings;
    }
    const tmdbMarks = (item) => item.tmdbId && isGlobalHide(item) ? tmdbKinds(item.type).map((kind) => `${kind}:${item.tmdbId}`) : [];
    function clearSets() {
      for (const known of [hiddenIdSet, hiddenTmdbIdSet, hiddenIdsByScope]) known.clear();
      keysOf = null;
    }
    function markHidden(id, item) {
      if (isGlobalHide(item)) {
        hiddenIdSet.add(id);
        return;
      }
      const scope = (item.hideScope ?? "").toLowerCase(), ids = hiddenIdsByScope.get(scope);
      if (ids) ids.add(id);
      else hiddenIdsByScope.set(scope, /* @__PURE__ */ new Set([id]));
    }
    function addKey(keys, key, item) {
      for (const mark of [normalizeId(item.itemId), ...tmdbMarks(item)]) {
        const known = keys.get(mark);
        if (known) known.push(key);
        else if (mark) keys.set(mark, [key]);
      }
    }
    function entryKeys() {
      if (keysOf) return keysOf;
      keysOf = /* @__PURE__ */ new Map();
      const { items } = getHiddenData();
      for (const key of Object.keys(items)) {
        const item = items[key];
        if (item) addKey(keysOf, key, item);
      }
      return keysOf;
    }
    function enlist(key, item) {
      const id = normalizeId(item.itemId);
      if (id) markHidden(id, item);
      for (const mark of tmdbMarks(item)) hiddenTmdbIdSet.add(mark);
      if (keysOf) addKey(keysOf, key, item);
    }
    function delist(key) {
      const { items } = getHiddenData(), keys = entryKeys(), item = items[key];
      if (!item) return;
      const id = normalizeId(item.itemId);
      for (const mark of [id, ...tmdbMarks(item)]) {
        const others = keys.get(mark)?.filter((other) => other !== key) ?? [];
        if (others.length) keys.set(mark, others);
        else {
          keys.delete(mark);
          hiddenTmdbIdSet.delete(mark);
        }
      }
      if (!id) return;
      hiddenIdSet.delete(id);
      for (const ids of hiddenIdsByScope.values()) ids.delete(id);
      for (const other of keys.get(id) ?? []) if (items[other]) markHidden(id, items[other]);
    }
    function rebuildSets() {
      clearSets();
      const { items } = getHiddenData();
      for (const key of Object.keys(items)) {
        const item = items[key];
        if (item) enlist(key, item);
      }
    }
    function applyItems(items, keys) {
      const data = getHiddenData();
      for (const key of keys) if (data.items[key]) delist(key);
      hiddenData = { ...data, items };
      JE.userConfig = JE.userConfig || {};
      JE.userConfig.hiddenContent = hiddenData;
      for (const key of keys) {
        const item = items[key];
        if (item) enlist(key, item);
      }
    }
    function hidesTmdbTitle(tmdbId, type) {
      return !!tmdbId && tmdbKinds(type).some((kind) => hiddenTmdbIdSet.has(`${kind}:${String(tmdbId)}`));
    }
    function shouldFilterSurface(surface) {
      const settings = getSettings();
      if (!settings.enabled) return false;
      switch (surface) {
        case "details":
          return settings.filterLibrary;
        case "library":
          return settings.filterLibrary;
        case "discovery":
          return settings.filterDiscovery;
        case "search":
          return settings.filterSearch;
        case "upcoming":
          return settings.filterUpcoming;
        case "calendar":
          return settings.filterCalendar;
        case "recommendations":
          return settings.filterRecommendations;
        case "requests":
          return settings.filterRequests;
        case "nextup":
          return settings.filterNextUp;
        case "continuewatching":
          return settings.filterContinueWatching;
        default:
          return true;
      }
    }
    function entriesAt(items, keys) {
      return [...new Set(keys)].flatMap((key) => {
        const item = items[key];
        return item ? [[key, item]] : [];
      });
    }
    function emitChange() {
      policyRevision++;
      invalidatePolicy(JE);
      try {
        window.dispatchEvent(new CustomEvent("je-hidden-content-changed"));
      } catch (e) {
        console.warn("🪼 Jellyfin Enhanced: Failed to emit hidden-content-changed event", e);
      }
    }
    function refresh() {
      const read = () => enqueueWrite(JE, readAgain).catch(() => false);
      if (loadValid) return read();
      const mine = asking ?? (asking = read().finally(() => {
        if (asking === mine) asking = null;
      }));
      return mine;
    }
    function askIfMissing() {
      if (!loadValid && JE.pluginConfig?.HiddenContentEnabled !== false) void refresh();
    }
    async function noteDamage(refusal, asked) {
      const body = await refusalBody(refusal);
      if (!saysDamaged(body)) return false;
      if (damaged || !asked.current()) return true;
      damaged = true;
      if (!loadValid && body.readable) {
        hiddenData = withPlainNames(decodeDocument(body.readable));
        (JE.userConfig || (JE.userConfig = {})).hiddenContent = hiddenData;
        rebuildSets();
      }
      refused = JE.userConfig?.hiddenContent;
      loadValid = false;
      try {
        JE.toast?.(JE.t("hidden_content_damaged"), 8e3, { failed: true });
      } catch {
      }
      emitChange();
      refreshNativeCardVisibility();
      return true;
    }
    async function startAnew() {
      try {
        await enqueueWrite(JE, (api) => withTimeout(api.ajax({
          type: "POST",
          url: api.getUrl(`/JellyfinEnhanced/user-settings/${api.getCurrentUserId()}/hidden-content.json`),
          data: JSON.stringify({ StartAnew: true }),
          contentType: "application/json"
        })));
      } catch (e) {
        console.warn("🪼 Jellyfin Enhanced: Could not start the hidden-content list anew", e);
        return false;
      }
      return JE.pluginConfig?.HiddenContentEnabled === false || refresh();
    }
    function takeStored(document2, owner = lease(JE)) {
      asStored = null;
      const text = decodeDocument(document2), read = withPlainNames(text);
      const next = loadValid && dataOwner?.current() ? withChanges(storedCopy, getHiddenData(), read) : read;
      const changed = !loadValid || !sameValue(hiddenData, next);
      if (!changed && hiddenData) {
        storedCopy = read;
        asStored = text;
        dataOwner = owner;
        return;
      }
      loadValid = true;
      damaged = false;
      JE.userConfig = JE.userConfig || {};
      JE.userConfig.hiddenContent = next;
      noteItemChanges(hiddenData?.items ?? {}, next.items);
      hiddenData = next;
      storedCopy = read;
      asStored = text;
      dataOwner = owner;
      rebuildSets();
      emitChange();
      refreshNativeCardVisibility();
    }
    async function readAgain() {
      const before = hiddenData, held = storedCopy;
      const revision = policyRevision;
      const requestToken = lease(JE), api = requestToken.api;
      const requestEpoch = JE.session ? JE.session.getEpoch() : 0;
      try {
        const userId = api.getCurrentUserId();
        if (!userId) return false;
        const fresh = await withTimeout(api.ajax({
          type: "GET",
          url: api.getUrl(`/JellyfinEnhanced/user-settings/${userId}/hidden-content.json?_=${Date.now()}`),
          dataType: "json"
        }));
        if (!requestToken.current() || JE.session && !JE.session.isCurrent(requestEpoch)) return false;
        if (revision !== policyRevision || held !== storedCopy || before !== hiddenData) return false;
        takeStored(fresh, requestToken);
        return true;
      } catch (e) {
        console.warn("🪼 Jellyfin Enhanced: Failed to refresh hidden-content", e);
        await noteDamage(e, requestToken);
        return false;
      }
    }
    function markScopedHidden(itemId, scope, storedOnly = false, written) {
      if (!itemId) return;
      const now = (/* @__PURE__ */ new Date()).toISOString();
      recordScopedHidden(itemId, scope, true, now, written);
      if (!storedOnly) recordScopedHidden(itemId, scope, false, now, written);
    }
    function recordScopedHidden(itemId, scope, storedOnly, now, written) {
      const _scope = (scope || "continuewatching").toLowerCase();
      const local = getHiddenData(), data = storedOnly ? storedCopy : local;
      const items = data.items || {};
      const noHyphen = itemId.replace(/-/g, "");
      const hyphenated = noHyphen.length === 32 ? `${noHyphen.slice(0, 8)}-${noHyphen.slice(8, 12)}-${noHyphen.slice(12, 16)}-${noHyphen.slice(16, 20)}-${noHyphen.slice(20)}` : itemId;
      const variants = [items[itemId], items[hyphenated], items[noHyphen]].filter((item) => item !== void 0);
      const widestExisting = variants.reduce((acc, e) => widestScope(acc, e.hideScope || "global"), "");
      const finalScope = mergeHomeScope(widestExisting, _scope);
      const known = written ? [...variants, written] : variants;
      const existing = aliasMetadata(known);
      const altPresent = hyphenated !== itemId && items[hyphenated] || noHyphen !== itemId && items[noHyphen];
      if (items[itemId] && items[itemId]?.hideScope === finalScope && !altPresent) return;
      const merged = {
        ...existing,
        itemId,
        name: existing?.name || "",
        type: existing?.type || "",
        tmdbId: existing?.tmdbId || "",
        hiddenAt: earliestHiddenAt(known, now),
        posterPath: existing?.posterPath || "",
        seriesId: existing?.seriesId || "",
        seriesName: existing?.seriesName || "",
        seasonNumber: existing?.seasonNumber ?? null,
        episodeNumber: existing?.episodeNumber ?? null,
        hideScope: finalScope
      };
      const nextItems = { ...items, [itemId]: merged };
      if (hyphenated !== itemId) delete nextItems[hyphenated];
      if (noHyphen !== itemId) delete nextItems[noHyphen];
      if (storedOnly) {
        storedCopy = { ...data, items: nextItems };
        asStored = null;
        return;
      }
      const changed = [itemId, hyphenated, noHyphen];
      noteItemChanges(data.items, nextItems, [], true, changed);
      applyItems(nextItems, new Set(changed));
      emitChange();
      if (getSettings().enabled) refreshNativeCardVisibility();
    }
    function isHidden(jellyfinItemId) {
      if (!jellyfinItemId) return false;
      const settings = getSettings();
      if (!settings.enabled) return false;
      return hiddenIdSet.has(normalizeId(jellyfinItemId));
    }
    function isHiddenByTmdbId(tmdbId, mediaType) {
      return getSettings().enabled && hidesTmdbTitle(tmdbId, mediaType);
    }
    function hideItem({ itemId, name, type, tmdbId, posterPath, seriesId, seriesName, seasonNumber, episodeNumber, hideScope }) {
      assertEditable();
      const data = getHiddenData();
      if (!itemId && !tmdbId) throw new Error("Hidden item needs a Jellyfin or TMDB identity");
      const requestedKey = itemId || tmdbKey(data.items, tmdbId ?? "", type);
      const id = normalizeId(itemId), known = hiddenIdSet.has(id) || [...hiddenIdsByScope.values()].some((ids) => ids.has(id));
      const aliases = entriesAt(data.items, [requestedKey, ...known ? entryKeys().get(id) ?? [] : []]);
      const key = aliases[0]?.[0] ?? requestedKey;
      const variants = aliases.map(([, value]) => value);
      const previous = data.items[key];
      const metadata = aliasMetadata(previous ? [previous, ...variants.filter((item) => item !== previous)] : variants);
      const newItem = {
        ...metadata,
        itemId: previous?.itemId || itemId || "",
        name: name ?? metadata.name ?? "",
        type: type ?? metadata.type ?? "",
        tmdbId: tmdbId != null ? String(tmdbId) : metadata.tmdbId ?? "",
        hiddenAt: earliestHiddenAt(variants),
        posterPath: posterPath ?? metadata.posterPath ?? "",
        seriesId: seriesId ?? metadata.seriesId ?? "",
        seriesName: seriesName ?? metadata.seriesName ?? "",
        seasonNumber: seasonNumber !== void 0 ? seasonNumber : metadata.seasonNumber ?? null,
        episodeNumber: episodeNumber !== void 0 ? episodeNumber : metadata.episodeNumber ?? null,
        hideScope: variants.reduce((scope, item) => widestScope(scope, item.hideScope || "global"), hideScope || "global")
      };
      const items = { ...data.items };
      for (const [alias] of aliases) delete items[alias];
      items[key] = newItem;
      const affected = [.../* @__PURE__ */ new Set([...aliases.map(([alias]) => alias), key])];
      noteItemChanges(data.items, items, affected, false, affected);
      const appliedVersions = new Map(affected.map((key2) => [key2, itemEdits.get(key2)]));
      applyItems(items, affected);
      debouncedSave();
      emitChange();
      showUndoToast(name || JE.t("hidden_content_item"), key, () => {
        assertEditable();
        const current = getHiddenData();
        if (affected.some((key2) => itemEdits.get(key2) !== appliedVersions.get(key2) || !sameValue(current.items[key2], items[key2]))) return;
        const restored = { ...current.items };
        for (const key2 of affected) {
          if (data.items[key2]) restored[key2] = data.items[key2];
          else delete restored[key2];
        }
        noteItemChanges(current.items, restored, affected, false, affected);
        applyItems(restored, affected);
        debouncedSave();
        emitChange();
        refreshNativeCardVisibility();
      });
      refreshNativeCardVisibility();
    }
    function unhideItem(itemId) {
      assertEditable();
      const { items } = getHiddenData();
      return removeEntries(items[itemId] ? [itemId] : [...entryKeys().get(normalizeId(itemId)) ?? []], itemId);
    }
    function unhideTitle({ itemId, tmdbId, mediaType }) {
      assertEditable();
      const marks = [normalizeId(itemId), ...tmdbId ? tmdbKinds(mediaType).map((kind) => `${kind}:${tmdbId}`) : []], known = entryKeys();
      const keys = entriesAt(getHiddenData().items, marks.flatMap((mark) => known.get(mark) ?? [])).filter(([, item]) => isGlobalHide(item)).map(([key]) => key);
      return removeEntries(keys, itemId || "");
    }
    function removeEntries(keys, asked) {
      const data = getHiddenData();
      const newItems = { ...data.items };
      const idsToRestore = /* @__PURE__ */ new Set();
      for (const key of keys) {
        const restored = newItems[key]?.itemId;
        if (restored) idsToRestore.add(restored);
        delete newItems[key];
      }
      noteItemChanges(data.items, newItems, asked ? [asked] : [], false, keys);
      applyItems(newItems, keys);
      debouncedSave();
      emitChange();
      if (idsToRestore.size === 0 && asked && !asked.startsWith("tmdb-")) idsToRestore.add(asked);
      restoreNativeCardsForIds(idsToRestore);
      refreshNativeCardVisibility();
      return keys.length > 0;
    }
    function updateSettings(partial) {
      assertEditable();
      const data = getHiddenData();
      hiddenData = {
        ...data,
        settings: { ...data.settings, ...partial }
      };
      JE.userConfig.hiddenContent = hiddenData;
      debouncedSave();
      emitChange();
      refreshNativeCardVisibility();
    }
    function getAllHiddenItems() {
      const data = getHiddenData();
      const items = data.items || {};
      return Object.entries(items).map(([key, item]) => ({ ...item, _key: key }));
    }
    function getHiddenCount() {
      const data = getHiddenData();
      return Object.keys(data.items || {}).length;
    }
    function filterJellyseerrResults(results, surface) {
      if (!shouldFilterSurface(surface)) return results;
      if (!Array.isArray(results)) return results;
      return results.filter((item) => !hidesTmdbTitle(item.id || item.tmdbId, item.mediaType));
    }
    function filterCalendarEvents(events) {
      if (!shouldFilterSurface("calendar")) return events;
      if (!Array.isArray(events)) return events;
      const hiddenNames = /* @__PURE__ */ new Set();
      const items = getHiddenData().items || {};
      for (const key of Object.keys(items)) {
        if ((items[key]?.hideScope || "global") !== "global") continue;
        const name = items[key]?.name;
        if (name) {
          const lower = name.toLowerCase();
          hiddenNames.add(lower);
          const stripped = lower.replace(/\s*\([^)]*\)\s*$/, "");
          if (stripped !== lower) hiddenNames.add(stripped);
        }
      }
      return events.filter((event) => {
        if (hidesTmdbTitle(event.tmdbId, event.type)) return false;
        if (event.itemId && hiddenIdSet.has(normalizeId(event.itemId))) return false;
        if (event.title && hiddenNames.has(event.title.toLowerCase())) return false;
        return true;
      });
    }
    function filterRequestItems(items) {
      if (!shouldFilterSurface("requests")) return items;
      if (!Array.isArray(items)) return items;
      return items.filter((item) => {
        if (hidesTmdbTitle(item.tmdbId, item.type)) return false;
        if (item.jellyfinMediaId && hiddenIdSet.has(normalizeId(item.jellyfinMediaId))) return false;
        return true;
      });
    }
    function unhideAll() {
      assertEditable();
      const oldHiddenIds = new Set(hiddenIdSet);
      const data = getHiddenData();
      intentReset++;
      noteItemChanges(data.items, {});
      hiddenData = { ...data, items: {} };
      JE.userConfig.hiddenContent = hiddenData;
      rebuildSets();
      debouncedSave();
      emitChange();
      restoreNativeCardsForIds(oldHiddenIds);
      refreshNativeCardVisibility();
    }
    function resetFromUserConfig() {
      policyRevision++;
      intentReset++;
      itemIntents.clear();
      if (damaged && (JE.userConfig?.hiddenContent ?? refused) === refused) return;
      damaged = false;
      try {
        const text = JE.userConfig?.hiddenContent == null ? { items: {}, settings: {} } : decodeDocument(JE.userConfig.hiddenContent), next = withPlainNames(text);
        hiddenData = next;
        storedCopy = next;
        asStored = text;
        dataOwner = lease(JE);
        itemEdits.clear();
        loadValid = JE.userConfig?.hiddenContent != null;
        rebuildSets();
      } catch (error) {
        hiddenData ?? (hiddenData = { items: {}, settings: {} });
        loadValid = false;
        console.warn("Invalid hidden-content policy", error);
      }
    }
    function rebaseOnto(stored) {
      assertWritable();
      const owner = dataOwner, sent = getHiddenData(), merged = withChanges(storedCopy, sent, stored);
      return { merged, saved() {
        const written = withPlainNames(merged);
        if (dataOwner !== owner) return written;
        const local = getHiddenData(), next = withChanges(sent, local, written), changed = !sameValue(local, next);
        if (changed) noteItemChanges(local.items, next.items);
        storedCopy = !changed && next === written ? local : written;
        asStored = merged;
        hiddenData = changed ? next : local;
        JE.userConfig.hiddenContent = hiddenData;
        if (changed) {
          rebuildSets();
          emitChange();
          refreshNativeCardVisibility();
        }
        return storedCopy;
      } };
    }
    JE.session?.onUserChange("hidden-content-data", () => {
      policyRevision++;
      intentReset++;
      itemIntents.clear();
      hiddenData = { items: {}, settings: {} };
      storedCopy = hiddenData;
      asStored = null;
      loadValid = false;
      damaged = false;
      asking = null;
      dataOwner = null;
      itemEdits.clear();
      clearSets();
    });
    document.addEventListener("je:user-data-loaded", () => {
      resetFromUserConfig();
      emitChange();
      refreshNativeCardVisibility();
      askIfMissing();
    });
    Object.assign(internal, {
      assertWritable,
      refuseEditIfNotLoaded,
      captureItemIntent,
      isLoadOk: () => loadValid,
      isDamaged: () => damaged,
      guardChangedAt: 0,
      noteDamage,
      startAnew,
      askIfMissing,
      hiddenIdSet,
      hiddenIdsByScope,
      normalizeId,
      getHiddenData,
      getSettings,
      rebuildSets,
      shouldFilterSurface,
      emitChange,
      refresh,
      takeStored,
      markScopedHidden,
      isHidden,
      isHiddenByTmdbId,
      hideItem,
      unhideItem,
      unhideTitle,
      updateSettings,
      getAllHiddenItems,
      getHiddenCount,
      filterJellyseerrResults,
      filterCalendarEvents,
      filterRequestItems,
      unhideAll,
      resetFromUserConfig,
      rebaseOnto,
      storedList: () => storedCopy,
      storedText: () => asStored
    });
  })(host.JellyfinEnhanced);
})();
})();
//# sourceMappingURL=hidden-content-data.js.map
