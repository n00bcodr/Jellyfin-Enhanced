(() => {
"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };

  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }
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

  // client/src/features/media-tags/pipeline/dto.ts
  var dto_exports = {};
  __export(dto_exports, {
    either: () => either,
    errorStatus: () => errorStatus,
    finite: () => finite,
    hasOwn: () => hasOwn,
    idText: () => idText,
    isRecord: () => isRecord,
    memberRecord: () => memberRecord,
    memberText: () => memberText,
    members: () => members,
    normalizeItemId: () => normalizeItemId,
    own: () => own,
    record: () => record,
    records: () => records,
    stringList: () => stringList,
    text: () => text,
    tmdbIdOf: () => tmdbIdOf
  });
  var EMPTY = Object.freeze({});
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function record(value) {
    return isRecord(value) ? value : EMPTY;
  }
  function records(value) {
    return Array.isArray(value) ? value.filter(isRecord) : [];
  }
  function stringList(value) {
    return Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];
  }
  function members(value) {
    if (!value) return [];
    if (!Array.isArray(value)) throw new TypeError("Expected a list");
    return value;
  }
  function memberRecord(value) {
    if (value === null || value === void 0) throw new TypeError("Read a missing list member");
    return record(value);
  }
  function memberText(value) {
    if (typeof value !== "string") throw new TypeError("Read a list member that is not text");
    return value;
  }
  function text(value) {
    return typeof value === "string" && value ? value : null;
  }
  function finite(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  }
  function normalizeItemId(id) {
    return String(id).replace(/-/g, "").toLowerCase();
  }
  function idText(value) {
    return typeof value === "string" && value || typeof value === "number" && Number.isFinite(value) ? String(value) : null;
  }
  function tmdbIdOf(item) {
    const providers = record(item?.ProviderIds);
    return idText(providers.Tmdb) ?? idText(providers.tmdb) ?? idText(item?.TmdbId);
  }
  function either(value, key) {
    return isRecord(value) ? value[key] ?? value[key.charAt(0).toUpperCase() + key.slice(1)] : void 0;
  }
  function errorStatus(error) {
    return isRecord(error) && typeof error.status === "number" ? error.status : 0;
  }
  function hasOwn(value, key) {
    return Object.prototype.hasOwnProperty.call(value, key);
  }
  function own(table, key) {
    return hasOwn(table, key) ? table[key] : void 0;
  }

  // client/src/features/media-tags/host.ts
  var host_exports = {};
  __export(host_exports, {
    apiClient: () => apiClient,
    hasApiClient: () => hasApiClient,
    mediaTagsContext: () => mediaTagsContext,
    settingsUi: () => settingsUi,
    settingsUiLoaded: () => settingsUiLoaded,
    tagRuntimeHost: () => tagRuntimeHost
  });
  function tagRuntimeHost() {
    const host = window;
    const bridge = host.JellyfinEnhanced ?? (host.JellyfinEnhanced = {});
    bridge.core ?? (bridge.core = {});
    return bridge;
  }
  function mediaTagsContext(JE2 = tagRuntimeHost()) {
    return featureContext("media-tags", JE2, {
      internalSlots: ["peopleTags"],
      // Same expression the modules used before (`JE.internals = JE.internals || {}`).
      internalsObject: () => JE2.internals = JE2.internals || {}
    });
  }
  function settingsUi(JE2) {
    return JE2.internals?.enhancedUi;
  }
  var settingsUiLoaded = (JE2) => JE2.loader?.ensure(["settings-media-tags"]);
  function hasApiClient() {
    const host = window;
    return host.ApiClient !== void 0 && host.ApiClient !== null;
  }
  function apiClient() {
    const host = window;
    if (!host.ApiClient) throw new Error("Jellyfin ApiClient unavailable");
    return host.ApiClient;
  }

  // client/generated-shared/publish/js/core/tag-renderer-base.js.ts
  publishSharedModules({ "features/media-tags/pipeline/dto": dto_exports, "features/media-tags/host": host_exports });

  // client/src/features/media-tags/pipeline/tag-hidden.ts
  var HIDDEN_GROUPS = ["quality", "ageRating", "rating", "genre", "status", "language", "awards", "logos", "custom"];
  var GROUP_ALIASES = { agerating: "ageRating" };
  var groupId = (group) => (Object.prototype.hasOwnProperty.call(GROUP_ALIASES, group) ? GROUP_ALIASES[group] : void 0) ?? group;
  function createTagHidden(plugin) {
    let memo = { doc: void 0, ages: void 0, sets: /* @__PURE__ */ new Map(), ratings: /* @__PURE__ */ new Set() };
    function labels(group) {
      const doc = plugin()?.TagHiddenValues;
      const ages = plugin()?.TagHiddenAgeRatings;
      if (memo.doc !== doc || memo.ages !== ages) memo = { doc, ages, sets: /* @__PURE__ */ new Map(), ratings: new Set(Array.isArray(ages) ? ages.map(String) : []) };
      let set = memo.sets.get(group);
      if (!set) {
        const list = either(doc, group);
        set = new Set(Array.isArray(list) ? list.map(String) : []);
        memo.sets.set(group, set);
      }
      return set;
    }
    return {
      GROUPS: HIDDEN_GROUPS,
      hides: (group, label) => label !== null && label !== void 0 && labels(groupId(group)).has(String(label)),
      any(group) {
        const id = groupId(group);
        return labels(id).size > 0 || id === "ageRating" && memo.ratings.size > 0;
      },
      hidesAgeRating(rating) {
        labels("ageRating");
        return rating !== null && rating !== void 0 && memo.ratings.has(String(rating));
      }
    };
  }

  // client/src/features/media-tags/pipeline/tag-images.ts
  var SOURCES = {
    quality: { setting: "QualityTagImages", route: "quality-tag-image" },
    awards: { setting: "AwardsTagImages", route: "awards-tag-image" }
  };
  function awardImageSizes(doc) {
    if (typeof doc !== "string" || !doc) return {};
    let parsed;
    try {
      parsed = JSON.parse(doc);
    } catch {
      return {};
    }
    if (!isRecord(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).flatMap(([id, value]) => typeof value === "number" && value > 0 ? [[id, Math.min(50, Math.max(10, value))]] : []));
  }
  function createTagImages(plugin, url) {
    return {
      any: (group) => isRecord(plugin()?.[SOURCES[group].setting]),
      largeAwards() {
        const config = plugin();
        const sizes = awardImageSizes(config?.AwardsTagImageSizes);
        if (!Object.keys(sizes).length || !isRecord(config?.AwardsTagImages)) return null;
        const chosen = config?.AwardsTagImageArrangement;
        return { sizes, arrangement: chosen === "row" || chosen === "single" ? chosen : "stack" };
      },
      of(group, label) {
        const { setting, route } = SOURCES[group];
        const map = plugin()?.[setting];
        if (!isRecord(map) || label === null || label === void 0) return null;
        const entry = own(map, String(label));
        if (!isRecord(entry) || typeof entry.Slug !== "string" || !/^[a-z0-9-]+$/.test(entry.Slug)) return null;
        const width = Number(entry.Width) || 0;
        const height = Number(entry.Height) || 0;
        if (width <= 0 || height <= 0) return null;
        const path = `JellyfinEnhanced/${route}/${entry.Slug}`;
        const query = { v: typeof entry.Version === "string" ? entry.Version : "" };
        const getUrl = url();
        const src = getUrl ? getUrl(path, query) : `/${path}?v=${encodeURIComponent(query.v)}`;
        return { src, width, height };
      }
    };
  }

  // client/src/features/media-tags/pipeline/lookup-needs.ts
  function neededSeriesId(item, needs) {
    if (item.Type !== "Season" && item.Type !== "Episode") return null;
    const seriesId = idText(item.SeriesId);
    return seriesId && needs.some((renderer) => renderer.needsParentSeries?.(item)) ? seriesId : null;
  }
  function lacksLookup(renderer, item, extras) {
    if (renderer.needsFirstEpisode && isRecord(item.FirstEpisode) && !extras?.firstEpisode) return true;
    return !extras?.parentSeries && neededSeriesId(item, [renderer]) !== null;
  }

  // client/src/features/media-tags/pipeline/scopes.ts
  var SCOPE_IDS = ["movies", "series", "seasons", "episodes", "continueWatching", "nextUp"];
  var SCOPED_GROUPS = ["quality", "genre", "language", "ageRating", "status", "awards", "logos", "custom"];
  var TYPE_SCOPES = { Movie: "movies", Series: "series", Season: "seasons", Episode: "episodes" };
  var ROW_SCOPES = { continuewatching: "continueWatching", nextup: "nextUp" };
  var SCOPE_GROUP_ALIASES = { agerating: "ageRating" };
  var RATING_SCOPE_KEYS = { movies: "Movies", series: "Series", seasons: "Seasons", episodes: "Episodes", continueWatching: "ContinueWatching", nextUp: "NextUp" };
  var groupId2 = (group) => (Object.prototype.hasOwnProperty.call(SCOPE_GROUP_ALIASES, group) ? SCOPE_GROUP_ALIASES[group] : void 0) ?? group;
  var scopedType = (type) => type && Object.prototype.hasOwnProperty.call(TYPE_SCOPES, type) ? TYPE_SCOPES[type] ?? null : null;
  function scopeDefaultOf(group, scope, plugin) {
    if (group === "rating") return plugin?.[`RatingTagsOn${RATING_SCOPE_KEYS[scope]}`] !== false;
    return either(either(plugin?.TagGroupScopes, group), scope) !== false;
  }
  function scopeOwnOf(group, scope, settings) {
    const value = either(either(settings?.tagGroupScopes ?? settings?.TagGroupScopes, group), scope);
    if (typeof value === "boolean") return value;
    if (group === "rating" && settings?.[`ratingTagsOn${RATING_SCOPE_KEYS[scope]}`] === false) return false;
    return null;
  }
  function createTagScopes(host) {
    const scopeDefault = (group, scope, plugin = host.plugin()) => scopeDefaultOf(group, scope, plugin);
    const scopeOwn = (group, scope, settings = host.settings()) => scopeOwnOf(group, scope, settings);
    function allows(groupName, scope, settings = host.settings(), plugin = host.plugin()) {
      const group = groupId2(groupName);
      if (group !== "rating" && !SCOPED_GROUPS.includes(group)) return true;
      return scopeOwn(group, scope, settings) ?? scopeDefault(group, scope, plugin);
    }
    function excludes(groupName, el, type) {
      const group = groupId2(groupName);
      if (group !== "rating" && !SCOPED_GROUPS.includes(group)) return false;
      const itemType = el?.closest?.("[data-type]")?.getAttribute("data-type") || type || null;
      const typeScope = scopedType(itemType);
      if (typeScope && !allows(group, typeScope)) return true;
      const detect = host.detectRow();
      if (el && detect && ["continueWatching", "nextUp"].some((scope) => !allows(group, scope))) {
        const row = detect(el);
        const rowScope = Object.prototype.hasOwnProperty.call(ROW_SCOPES, row) ? ROW_SCOPES[row] : void 0;
        if (rowScope && !allows(group, rowScope)) return true;
      }
      return false;
    }
    function setOwn(groupName, scope, value, settings = host.settings()) {
      if (!settings) throw new TypeError("A settings document is required");
      const group = groupId2(groupName);
      if (group === "rating") settings[`ratingTagsOn${RATING_SCOPE_KEYS[scope]}`] = value !== false;
      const camel = (key) => key.charAt(0).toLowerCase() + key.slice(1);
      const source = isRecord(settings.tagGroupScopes) ? settings.tagGroupScopes : {};
      const scopes = /* @__PURE__ */ new Map();
      for (const [g, values] of Object.entries(source)) {
        if (!isRecord(values)) continue;
        const set2 = /* @__PURE__ */ Object.create(null);
        for (const [s, v] of Object.entries(values)) if (typeof v === "boolean") set2[camel(s)] = v;
        if (Object.keys(set2).length) scopes.set(camel(g), set2);
      }
      const set = Object.assign(/* @__PURE__ */ Object.create(null), scopes.get(group));
      if (value === null) delete set[scope];
      else set[scope] = value;
      if (Object.keys(set).length) scopes.set(group, set);
      else scopes.delete(group);
      settings.tagGroupScopes = scopes.size ? Object.fromEntries([...scopes].map(([key, values]) => [key, { ...values }])) : null;
    }
    function follow(group, settings = host.settings()) {
      for (const scope of SCOPE_IDS) setOwn(group, scope, null, settings);
    }
    return { SCOPE_IDS, SCOPED_GROUPS, TYPE_SCOPES, scopeDefault, scopeOwn, allows, excludes, setOwn, follow };
  }
  var MATRIX_GROUPS = ["quality", "genre", "language", "rating", "ageRating", "status", "awards", "people", "logos", "custom"];
  var reasons = { people: { position: "tag_scope_people_na", limit: "tag_scope_people_na", scopes: "tag_scope_people_na" } };
  var surfaces = { admin: {}, hub: {}, itemEditor: { scopes: "tag_item_editor_scope_note" } };
  var SETTINGS_MATRIX = {
    groups: MATRIX_GROUPS,
    controls: ["enable", "position", "limit", "scopes"],
    // Groups without a control, everywhere, and why.
    except: reasons,
    // Controls a whole surface does not have, and why.
    surfaces
  };
  function createSettingsMatrix(singleChipGroup) {
    function offers(surface, group, control) {
      const groupReasons = group === "people" ? reasons.people : void 0;
      const reason = groupReasons?.[control] || surfaces[surface]?.[control];
      if (reason) return reason;
      if (control === "limit" && singleChipGroup(group)) return "tag_limit_single";
      return true;
    }
    return { ...SETTINGS_MATRIX, offers };
  }

  // client/src/features/media-tags/pipeline/tag-renderer-base.ts
  function isHostList(value) {
    return Array.isArray(value);
  }
  function createTagRenderer(JE2) {
    const STANDARD_IGNORE_SELECTORS = [
      "#itemDetailPage .infoWrapper .cardImageContainer",
      "#itemDetailPage #castCollapsible .cardImageContainer",
      "#indexPage .verticalSection.MyMedia .cardImageContainer",
      ".formDialog .cardImageContainer",
      "#itemDetailPage .chapterCardImageContainer",
      // Admin/dashboard pages
      "#pluginsPage .cardImageContainer",
      "#pluginsPage .card",
      "#pluginCatalogPage .cardImageContainer",
      "#pluginCatalogPage .card",
      "#devicesPage .cardImageContainer",
      "#devicesPage .card",
      "#mediaLibraryPage .cardImageContainer",
      "#mediaLibraryPage .card"
    ];
    const tags = /* @__PURE__ */ new Map();
    const styleSpecs = /* @__PURE__ */ new Map();
    const previewStyles = /* @__PURE__ */ new Map();
    let standardIgnoreSelector = null;
    let standardIgnoreSearch = null;
    function isIgnoredContext(el) {
      if (!el) return true;
      const search = JE2.pluginConfig?.DisableTagsOnSearchPage === true;
      if (standardIgnoreSelector === null || standardIgnoreSearch !== search) {
        standardIgnoreSearch = search;
        standardIgnoreSelector = STANDARD_IGNORE_SELECTORS.concat(search ? ["#searchPage .cardImageContainer"] : []).join(", ");
      }
      const target = el.closest(".cardImageContainer") || el.closest(".cardScalable")?.querySelector(".cardImageContainer") || el;
      try {
        return target.closest(standardIgnoreSelector) !== null;
      } catch {
        return false;
      }
    }
    function layoutFor(name) {
      const layout = JE2.core.tagLayout;
      return layout && layout.normalizeGroup(name) ? layout : null;
    }
    function resolvePosition(userKey, pluginKey, fallback) {
      const configured = JE2.currentSettings?.[userKey] || JE2.pluginConfig?.[pluginKey] || fallback;
      const pos = typeof configured === "string" ? configured : fallback;
      return { pos };
    }
    function toKebab(camel) {
      return camel.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
    }
    const CORNER_STACK_GAP = 4;
    function applyCornerStacking(hostOrHosts) {
      const hosts = isHostList(hostOrHosts) ? hostOrHosts : [hostOrHosts];
      const stacks = [];
      for (const host of hosts) {
        if (!host || host.classList.contains("je-tag-slot")) continue;
        const groups = /* @__PURE__ */ new Map();
        for (const child of host.children) {
          if (!(child instanceof HTMLElement)) continue;
          const corner = child.dataset.jeCorner;
          if (!corner) continue;
          const list = groups.get(corner);
          if (list) list.push(child);
          else groups.set(corner, [child]);
        }
        for (const [corner, items] of groups) {
          if (items.length <= 1) {
            if (items[0]) items[0].style.transform = "";
            continue;
          }
          for (const el of items) el.style.transform = "";
          stacks.push({ isTop: corner.indexOf("top") === 0, items });
        }
      }
      if (stacks.length === 0) return;
      const rects = stacks.map((stack) => stack.items.map((el) => el.getBoundingClientRect()));
      stacks.forEach(({ isTop, items }, s) => {
        let boundary = null;
        items.forEach((el, i) => {
          const rect = rects[s]?.[i];
          if (!rect) return;
          if (boundary === null) {
            boundary = isTop ? rect.bottom : rect.top;
            return;
          }
          const naturalEdge = isTop ? rect.top : rect.bottom;
          const delta = isTop ? boundary + CORNER_STACK_GAP - naturalEdge : naturalEdge - (boundary - CORNER_STACK_GAP);
          if (delta > 0) {
            el.style.transform = `translateY(${isTop ? delta : -delta}px)`;
            boundary = isTop ? naturalEdge + delta + rect.height : naturalEdge - delta - rect.height;
          } else {
            boundary = isTop ? rect.bottom : rect.top;
          }
        });
      });
    }
    const pendingStackHosts = /* @__PURE__ */ new Set();
    let stackFrame = 0;
    function scheduleCornerStacking(host) {
      if (!host) return;
      pendingStackHosts.add(host);
      if (stackFrame) return;
      stackFrame = requestAnimationFrame(() => {
        stackFrame = 0;
        const hosts = Array.from(pendingStackHosts).filter((h) => h.isConnected);
        pendingStackHosts.clear();
        applyCornerStacking(hosts);
      });
    }
    const cardOf = (el) => el.closest(".card");
    function createTag(name, spec) {
      const logPrefix = spec.logPrefix;
      const containerClass = spec.containerClass;
      const TAGGED_ATTR = spec.taggedAttr;
      const state = {
        // Persistent (localStorage-backed) cache.
        cache: {},
        // Shared hot cache bucket.
        hot: null,
        localStorageEnabled: false,
        cacheTtl: 30 * 24 * 60 * 60 * 1e3,
        ignoreSelectors: [],
        // ignoreSelectors joined into one selector list.
        ignoreSelector: "",
        // The DisableTagsOnSearchPage both were made for.
        ignoreSearch: null,
        saveRegistered: false,
        unloadRegistered: false
      };
      let writeRevision = null;
      const ENVELOPE_VERSION = 1;
      function revision() {
        try {
          return text(JE2.tagPipeline?.tagStripRevision?.());
        } catch {
          return null;
        }
      }
      function dirty() {
        JE2._cacheManager?.markDirty();
      }
      function discard(itemId) {
        delete state.cache[itemId];
        state.hot?.delete(itemId);
        dirty();
      }
      function valid(entry, stamp) {
        if (!isRecord(entry) || entry.v !== ENVELOPE_VERSION || entry.stripRevision !== stamp || !Object.prototype.hasOwnProperty.call(entry, "payload")) return false;
        const timestamp = finite(entry.timestamp);
        return timestamp !== null && Date.now() - timestamp < state.cacheTtl;
      }
      function readFallback(itemId, persistent) {
        const stamp = revision();
        if (stamp === null) return void 0;
        const entry = persistent ? state.cache[itemId] : state.hot?.get(itemId);
        if (entry === void 0) return void 0;
        if (!valid(entry, stamp) || persistent && stamp !== "none") {
          discard(itemId);
          return void 0;
        }
        return entry.payload;
      }
      function writeFallback(itemId, payload, persistent) {
        if (writeRevision === null || !spec.cache) return;
        const entry = {
          v: ENVELOPE_VERSION,
          stripRevision: writeRevision,
          payload,
          timestamp: (isRecord(payload) ? finite(payload.timestamp) : null) ?? Date.now()
        };
        if (state.hot) state.hot.set(itemId, entry);
        if (writeRevision === "none" && persistent) state.cache[itemId] = entry;
        else if (writeRevision !== "none") delete state.cache[itemId];
        dirty();
      }
      const hot = {
        get: (itemId) => readFallback(itemId, false),
        set(itemId, payload) {
          writeFallback(itemId, payload, false);
          return hot;
        },
        delete(itemId) {
          discard(itemId);
          return true;
        },
        clear() {
          state.hot?.clear();
        },
        get size() {
          return state.hot?.size || 0;
        }
      };
      function invalidateFallback(updatedIds) {
        if (!updatedIds) {
          state.cache = {};
          state.hot?.clear();
          dirty();
        } else for (const id of updatedIds) discard(String(id));
      }
      function readIgnoreSelectors() {
        const search = JE2.pluginConfig?.DisableTagsOnSearchPage === true;
        if (state.ignoreSearch === search) return;
        state.ignoreSearch = search;
        state.ignoreSelectors = [...spec.ignoreSelectors || STANDARD_IGNORE_SELECTORS];
        if (search) state.ignoreSelectors.push(spec.searchPageIgnoreSelector || "#searchPage .cardImageContainer");
        state.ignoreSelector = state.ignoreSelectors.join(", ");
      }
      function defaultShouldIgnore(el) {
        readIgnoreSelectors();
        const target = el.closest(".cardImageContainer") || el.closest(".cardScalable")?.querySelector(".cardImageContainer") || el;
        try {
          return target.closest(state.ignoreSelector) !== null;
        } catch {
          return state.ignoreSelectors.some((selector) => {
            try {
              if (target.matches(selector)) return true;
              return target.closest(selector) !== null;
            } catch {
              return false;
            }
          });
        }
      }
      function shouldIgnore(el) {
        return spec.shouldIgnore ? !!spec.shouldIgnore(el, defaultShouldIgnore) : defaultShouldIgnore(el);
      }
      function isTagged(el) {
        const card = cardOf(el);
        if (!card) return false;
        if (card.dataset?.[TAGGED_ATTR] !== "1") return false;
        const layout = layoutFor(name);
        if (layout) return layout.hasGroup(el, name);
        for (const child of el.children) {
          if (child.classList.contains(containerClass)) return true;
        }
        return !!card.querySelector(`.${containerClass}`);
      }
      function markTagged(el) {
        const card = cardOf(el);
        if (card) card.dataset[TAGGED_ATTR] = "1";
      }
      function enforceCacheOwnership() {
        if (!spec.cache || !state.localStorageEnabled) return;
        try {
          const ownerKey = `${spec.cache.key}:identity-owner`;
          const userId = JE2.session?.getUserId() || (hasApiClient() ? apiClient().getCurrentUserId?.() : null) || "";
          const expected = `${JE2.session?.getServerId() || ""}:${userId}`;
          if (localStorage.getItem(ownerKey) !== expected) {
            localStorage.removeItem(spec.cache.key);
            localStorage.setItem(ownerKey, expected);
          }
        } catch (e) {
          console.warn(`${logPrefix} cache ownership check failed`, e);
        }
      }
      function loadCacheSettings() {
        state.localStorageEnabled = JE2.pluginConfig?.TagCacheServerMode === false || JE2.pluginConfig?.EnableTagsLocalStorageFallback === true;
        state.cacheTtl = Number(JE2.pluginConfig?.TagsCacheTtlDays || 30) * 24 * 60 * 60 * 1e3;
        if (!spec.cache) return;
        enforceCacheOwnership();
        state.cache = {};
        if (state.localStorageEnabled) {
          try {
            const cached = JSON.parse(localStorage.getItem(spec.cache.key) || "{}");
            if (isRecord(cached)) state.cache = { ...cached };
          } catch (e) {
            console.warn(`${logPrefix} Ignoring unreadable tag cache`, e);
          }
        }
        if (spec.cache.hotBucket) {
          const Hot = JE2._hotCache = JE2._hotCache || { ttl: state.cacheTtl };
          const bucket = Hot[spec.cache.hotBucket];
          const shared = typeof bucket === "object" ? bucket : /* @__PURE__ */ new Map();
          Hot[spec.cache.hotBucket] = shared;
          state.hot = shared;
        }
      }
      function saveCache() {
        if (!spec.cache || !state.localStorageEnabled) return;
        try {
          {
            for (const [key, entry] of Object.entries(state.cache)) {
              if (!valid(entry, "none")) {
                delete state.cache[key];
              }
            }
          }
          localStorage.setItem(spec.cache.key, JSON.stringify(state.cache));
        } catch (e) {
          console.warn(`${logPrefix} Failed to save cache`, e);
        }
      }
      function cleanupOldCaches() {
        if (!spec.cache || !state.localStorageEnabled) return;
        const CACHE_KEY = spec.cache.key;
        const TIMESTAMP_KEY = `${CACHE_KEY}Timestamp`;
        const currentKeys = [CACHE_KEY, TIMESTAMP_KEY, `${CACHE_KEY}:identity-owner`];
        const legacyStems = typeof spec.cache.legacyPrefix === "string" ? [spec.cache.legacyPrefix] : spec.cache.legacyPrefix;
        const stale = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && legacyStems.some((legacy) => key.startsWith(`${legacy}-`) || key === legacy || key === `${legacy}Timestamp`) && !currentKeys.includes(key)) {
            stale.push(key);
          }
        }
        for (const key of stale) {
          console.log(`${logPrefix} Removing old cache: ${key}`);
          localStorage.removeItem(key);
        }
        const serverClearTimestamp = Number(JE2.pluginConfig?.ClearLocalStorageTimestamp || 0);
        const localCacheTimestamp = parseInt(localStorage.getItem(TIMESTAMP_KEY) || "0", 10);
        if (serverClearTimestamp > localCacheTimestamp) {
          console.log(`${logPrefix} Server triggered cache clear (${new Date(serverClearTimestamp).toISOString()})`);
          state.cache = {};
          if (state.hot) state.hot.clear();
          localStorage.removeItem(CACHE_KEY);
          localStorage.setItem(TIMESTAMP_KEY, serverClearTimestamp.toString());
        }
      }
      function injectCss() {
        if (!spec.styleId || typeof spec.buildCss !== "function") return;
        const css = spec.buildCss(ctx);
        const text2 = JE2.core.tagLayout?.preserveLegacySizing?.(css) || css;
        const existing = document.getElementById(spec.styleId);
        if (existing && previewStyles.delete(existing)) {
          delete existing.dataset.jeTagPreviewOwned;
          existing.textContent = text2;
        } else {
          JE2.core.ui.injectCss(spec.styleId, text2);
        }
      }
      const ctx = {
        name,
        logPrefix,
        containerClass,
        taggedAttr: TAGGED_ATTR,
        /** @returns shared hot cache bucket */
        get hot() {
          return state.hot ? hot : null;
        },
        /** @returns cache TTL in ms */
        get cacheTtl() {
          return state.cacheTtl;
        },
        /** @returns whether localStorage fallback is active */
        get localStorageEnabled() {
          return state.localStorageEnabled;
        },
        /**
         * @returns the validated, module-defined payload
         */
        getPersistent(itemId) {
          return readFallback(itemId, true);
        },
        /** Only called within an authoritative batch render (see writeRevision). */
        setPersistent(itemId, value) {
          writeFallback(itemId, value, true);
        },
        deletePersistent: discard,
        clearPersistent() {
          state.cache = {};
          dirty();
        },
        isTagged,
        markTagged,
        shouldIgnore,
        injectCss,
        /**
         * Remove an existing overlay container from el, if present.
         */
        removeExistingOverlay(el) {
          layoutFor(name)?.removeGroup(el, name);
          const existing = el.querySelector(`.${containerClass}`);
          if (!existing) return;
          existing.remove();
          if (!layoutFor(name)) scheduleCornerStacking(el);
        },
        /**
         * Hand the overlay to the layout controller (or, for a renderer it
         * does not manage, append it) if it has content, and mark the card
         * tagged. An overlay it does not manage is corner-stacked in the next frame.
         * @returns true if the overlay was attached
         */
        commitOverlay(el, overlay) {
          const layout = layoutFor(name);
          if (name !== "rating" && JE2.core.tagScopes?.excludes(name, el)) {
            if (layout) layout.removeGroup(el, name);
            return false;
          }
          if (layout) {
            if (!layout.commitGroup(el, name, overlay)) return false;
            markTagged(el);
            return true;
          }
          if (spec.position) {
            const p = resolvePosition(spec.position.userKey, spec.position.pluginKey, spec.position.fallback);
            overlay.dataset.jeCorner = p.pos;
          }
          if (overlay.children.length === 0) return false;
          el.appendChild(overlay);
          scheduleCornerStacking(el);
          markTagged(el);
          return true;
        }
      };
      JE2.session?.onUserChange(`tag-cache-${name}`, (change) => {
        state.cache = {};
        if (state.hot) state.hot.clear();
        if (!spec.cache) return;
        try {
          localStorage.removeItem(spec.cache.key);
          localStorage.setItem(
            `${spec.cache.key}:identity-owner`,
            `${change.serverId || ""}:${change.userId || ""}`
          );
        } catch (e) {
          console.warn(`${logPrefix} cache clear on user switch failed`, e);
        }
      });
      function initialize() {
        loadCacheSettings();
        try {
          cleanupOldCaches();
        } catch (e) {
          console.warn(`${logPrefix} cache cleanup failed`, e);
        }
        if (spec.cache && state.localStorageEnabled) {
          if (JE2._cacheManager && !state.saveRegistered) {
            JE2._cacheManager.register(saveCache);
            state.saveRegistered = true;
          }
          if (spec.cache.saveOnUnload !== false && !state.unloadRegistered) {
            window.addEventListener("beforeunload", saveCache);
            state.unloadRegistered = true;
          }
        }
        const p = spec.pipeline;
        if (!p) return;
        if (!JE2.tagPipeline) {
          console.warn(`${logPrefix} Tag pipeline not available, tags will not render.`);
          return;
        }
        const { renderFromCache: fromCache, renderFromServerCache: fromServer, returned, cleanup } = p;
        const config = {
          render: (el, item, extras) => {
            writeRevision = lacksLookup(p, item, extras) ? null : text(extras?.stripRevision);
            try {
              return p.render(ctx, el, item, extras);
            } finally {
              writeRevision = null;
            }
          },
          renderFromCache: fromCache ? (el, itemId) => fromCache.call(p, ctx, el, itemId) : void 0,
          renderFromServerCache: fromServer ? (el, entry, itemId) => fromServer.call(p, ctx, el, entry, itemId) : void 0,
          returned: returned ? (el, entry, itemId) => returned.call(p, ctx, el, entry, itemId) : void 0,
          onServerCacheRefresh: (updatedIds, info) => {
            invalidateFallback(updatedIds);
            p.onServerCacheRefresh?.(ctx, updatedIds, info);
          },
          undraw: (el, changed) => {
            if (!changed && !shouldIgnore(el) && !JE2.core.tagScopes?.excludes(name, el)) return;
            ctx.removeExistingOverlay(el);
            const card = cardOf(el);
            if (card) delete card.dataset[TAGGED_ATTR];
          },
          cleanup: cleanup ? () => cleanup.call(p, ctx) : void 0,
          isEnabled: () => !!JE2.currentSettings?.[spec.settingKey],
          needsFirstEpisode: !!p.needsFirstEpisode,
          needsParentSeries: p.needsParentSeries,
          needsLatestEpisode: !!p.needsLatestEpisode,
          injectCss
        };
        JE2.tagPipeline.registerRenderer(name, config);
        console.log(`${logPrefix} Registered with unified tag pipeline.`);
      }
      function reinitialize2() {
        console.log(`${logPrefix} Re-initializing...`);
        spec.pipeline?.cleanup?.(ctx);
        const pipeline = JE2.tagPipeline;
        if (JE2.currentSettings?.[spec.settingKey] && typeof pipeline?.redraw === "function" && pipeline.getRenderer(name)) {
          injectCss();
          pipeline.redraw([name]);
          return;
        }
        const layout = layoutFor(name);
        if (layout) {
          layout.invalidateSettings();
          layout.removeGroupEverywhere(name);
        }
        document.querySelectorAll(`.${containerClass}`).forEach((el) => el.remove());
        document.querySelectorAll(`[data-${toKebab(TAGGED_ATTR)}]`).forEach((el) => {
          delete el.dataset[TAGGED_ATTR];
        });
        injectCss();
        if (!JE2.currentSettings?.[spec.settingKey]) {
          console.log(`${logPrefix} Feature is disabled after reinit.`);
          return;
        }
        JE2.tagPipeline?.clearProcessed();
        JE2.tagPipeline?.scheduleScan();
      }
      return { ctx, initialize, reinitialize: reinitialize2 };
    }
    function getOrCreate(name, spec) {
      let tag = tags.get(name);
      if (!tag) {
        if (!spec) throw new TypeError(`Tag renderer ${name} needs a spec`);
        tag = createTag(name, spec);
        tags.set(name, tag);
      }
      return tag;
    }
    function register(name, spec) {
      const tag = getOrCreate(name, spec);
      tag.initialize();
      return tag.ctx;
    }
    function reinitialize(name, spec) {
      if (!spec && !tags.has(name)) return;
      getOrCreate(name, spec).reinitialize();
    }
    function registerStyles(spec) {
      styleSpecs.set(spec.settingKey, spec);
    }
    function ensureStyles(settings, owner) {
      for (const [key, spec] of styleSpecs) {
        if (!isRecord(settings) || !settings[key] || !spec.styleId) continue;
        const existing = document.getElementById(spec.styleId);
        if (existing) {
          previewStyles.get(existing)?.add(owner);
          continue;
        }
        if (typeof spec.buildCss !== "function") continue;
        const css = spec.buildCss();
        JE2.core.ui.injectCss(spec.styleId, JE2.core.tagLayout?.preserveLegacySizing?.(css) || css);
        const sheet = document.getElementById(spec.styleId);
        if (sheet) {
          sheet.dataset.jeTagPreviewOwned = "";
          previewStyles.set(sheet, /* @__PURE__ */ new Set([owner]));
        }
      }
    }
    function releaseStyles(owner) {
      for (const [sheet, owners] of previewStyles) {
        if (!owners.delete(owner) || owners.size) continue;
        sheet.remove();
        previewStyles.delete(sheet);
      }
    }
    function chipBaseCss(selector, code = false) {
      const css = `
                ${selector} {
                    font-weight: bold;
                    border-radius: 5px;
                    padding: calc(2px * var(--je-tag-scale, 1)) calc(${code ? 4 : 10}px * var(--je-tag-scale, 1));
                    font-size: calc(clamp(0.65rem, 2vw, 0.85rem) * var(--je-tag-scale, 1));
                    user-select: none;
                    pointer-events: none;
                    font-variant-caps: small-caps;
                    box-shadow: 0 1px 4px rgba(0,0,0,0.4);
                    border: 1px solid rgba(255,255,255,0.15);
                    /* backdrop-filter removed — blur causes jank during hover animations */
                    /* No transform: an identity one made every chip a layer of its own (paint, composite, hit-test). */
                    opacity: 1;
                    white-space: nowrap;
                    flex-shrink: 0;
                    line-height: 1.2;
                }
                .layout-mobile ${selector} {
                    padding: calc(0px * var(--je-tag-scale, 1)) calc(${code ? 3 : 6}px * var(--je-tag-scale, 1));
                    font-size: calc(0.65rem * var(--je-tag-scale, 1));
                    border-radius: 3px;
                }
                @media (min-width: 1440px) {
                ${selector} {
                        padding: calc(3px * var(--je-tag-scale, 1)) calc(${code ? 4 : 12}px * var(--je-tag-scale, 1));
                        font-size: calc(0.9rem * var(--je-tag-scale, 1));
                        border-radius: 6px;
                    }
                }
                @media (max-width: 768px) {
                ${selector} {
                        padding: calc(0px * var(--je-tag-scale, 1)) calc(${code ? 3 : 6}px * var(--je-tag-scale, 1));
                        font-size: calc(0.65rem * var(--je-tag-scale, 1));
                        border-radius: 3px;
                    }
                }
                @media (max-width: 480px) {
                ${selector} {
                        padding: calc(0px * var(--je-tag-scale, 1)) calc(${code ? 2 : 5}px * var(--je-tag-scale, 1));
                        font-size: calc(0.6rem * var(--je-tag-scale, 1));
                        border-radius: 2px;
                        box-shadow: 0 1px 3px rgba(0,0,0,0.4);
                    }
                }

                @supports (container-type: inline-size) {
                    html:not(.layout-mobile) .je-tag-host ${selector} {
                        font-size: calc(clamp(9px, 6.6cqw, 13.6px) * var(--je-tag-scale, 1));
                        padding: calc(clamp(0px, 0.6cqw, 2px) * var(--je-tag-scale, 1)) calc(clamp(${code ? 2 : 4}px, ${code ? 1.5 : 4.2}cqw, ${code ? 4 : 10}px) * var(--je-tag-scale, 1));
                        border-radius: calc(clamp(2px, 2.4cqw, 5px) * var(--je-tag-scale, 1));
                    }
                }
        `;
      return code ? css.replace(/([^{}]+)\{([^{}]*)\}/g, (_, rule, body) => {
        const padding = body.split(";").filter((declaration) => /^\s*padding\s*:/.test(declaration)).join(";");
        return `${rule}{${padding};}`;
      }) : css;
    }
    JE2.core.tagSettingsMatrix = createSettingsMatrix((name) => {
      const layout = JE2.core.tagLayout;
      const group = layout?.normalizeGroup(name);
      return group ? layout?.singleChipGroup?.(group) ?? false : false;
    });
    JE2.core.tagScopes = createTagScopes({
      settings: () => JE2.currentSettings,
      plugin: () => JE2.pluginConfig,
      detectRow: () => typeof JE2.detectCardRowSurface === "function" ? JE2.detectCardRowSurface : null
    });
    const tagRenderer = {
      chipBaseCss,
      registerStyles,
      ensureStyles,
      releaseStyles,
      register,
      reinitialize,
      resolvePosition,
      isIgnoredContext,
      applyCornerStacking,
      scheduleCornerStacking
    };
    JE2.core.tagRenderer = tagRenderer;
    console.log("🪼 Jellyfin Enhanced: Tag renderer core initialized");
  }

  // client/src/features/media-tags/pipeline/tag-text.ts
  function createTagText(plugin) {
    let memo = { doc: void 0, map: {} };
    return {
      of(group, label) {
        const doc = plugin()?.TagTextOverrides;
        if (memo.doc !== doc) {
          let map = {};
          try {
            map = typeof doc === "string" && doc ? JSON.parse(doc) : {};
          } catch {
          }
          memo = { doc, map: isRecord(map) ? map : {} };
        }
        if (label === null || label === void 0) return null;
        const labels = own(memo.map, group);
        const text2 = isRecord(labels) ? own(labels, String(label)) : null;
        return typeof text2 === "string" && text2 ? text2 : null;
      }
    };
  }

  // client/src/features/media-tags/pipeline/tag-renderer-base-entry.ts
  var JE = tagRuntimeHost();
  createTagRenderer(JE);
  JE.core.tagHidden = createTagHidden(() => JE.pluginConfig);
  JE.core.tagText = createTagText(() => JE.pluginConfig);
  JE.core.tagImages = createTagImages(() => JE.pluginConfig, () => hasApiClient() ? (path, query) => apiClient().getUrl(path, query) : null);
})();
})();
//# sourceMappingURL=tag-renderer-base.js.map
