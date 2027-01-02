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

  // client/src/features/media-tags/layout/layout-rules.ts
  var layout_rules_exports = {};
  __export(layout_rules_exports, {
    DEFAULT_CAPS: () => DEFAULT_CAPS,
    DEFAULT_ORDER: () => DEFAULT_ORDER,
    DEFAULT_PROFILES: () => DEFAULT_PROFILES,
    EDGE_SPACINGS: () => EDGE_SPACINGS,
    ENABLED_SETTING: () => ENABLED_SETTING,
    GROUPS: () => GROUPS,
    LAYOUTS: () => LAYOUTS,
    LAYOUT_SLOTS: () => LAYOUT_SLOTS,
    MAX_CAP: () => MAX_CAP,
    POSITION_SETTINGS: () => POSITION_SETTINGS,
    POSITION_TO_SLOT: () => POSITION_TO_SLOT,
    RECOMMENDED_SHAPES: () => RECOMMENDED_SHAPES,
    SHAPES: () => SHAPES,
    SLOT_TO_POSITION: () => SLOT_TO_POSITION,
    TAG_GAPS: () => TAG_GAPS,
    TAG_SCALES: () => TAG_SCALES,
    hasOwn: () => hasOwn,
    isLayout: () => isLayout,
    isLegacySettings: () => isLegacySettings,
    lookKeyOf: () => lookKeyOf,
    lookSettings: () => lookSettings,
    normalizeGroup: () => normalizeGroup,
    normalizeGroupCaps: () => normalizeGroupCaps,
    normalizeLayout: () => normalizeLayout,
    normalizeSettings: () => normalizeSettings,
    pick: () => pick,
    positionSlot: () => positionSlot,
    promoteLegacySettings: () => promoteLegacySettings,
    readCap: () => readCap,
    readEdge: () => readEdge,
    readGap: () => readGap,
    readOrder: () => readOrder,
    readProfile: () => readProfile,
    readScale: () => readScale,
    readShapeLook: () => readShapeLook,
    readShapeOverrides: () => readShapeOverrides,
    shapesToWire: () => shapesToWire,
    singleChipGroup: () => singleChipGroup,
    validSlots: () => validSlots,
    withShape: () => withShape
  });
  var hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  function isLayout(value) {
    return LAYOUTS.some((layout2) => layout2 === value);
  }
  var DEFAULT_ORDER = ["status", "quality", "rating", "ageRating", "language", "genre", "awards", "logos", "custom"];
  var GROUPS = new Set(DEFAULT_ORDER);
  var LAYOUT_SLOTS = withoutPrototype({
    corners: ["tl", "tc", "tr", "ml", "c", "mr", "bl", "bc", "br", "off"],
    bands: ["top", "bottom", "off"],
    caption: ["poster", "caption", "off"],
    summary: ["pill", "hover", "off"],
    minimal: ["top", "dots", "corner", "hover", "off"]
  });
  var LAYOUTS = ["corners", "bands", "caption", "summary", "minimal"];
  var DEFAULT_PROFILES = {
    bands: { quality: "bottom", genre: "off", language: "bottom", rating: "bottom", ageRating: "top", status: "top", awards: "bottom", logos: "top", custom: "bottom" },
    caption: { quality: "caption", genre: "off", language: "caption", rating: "caption", ageRating: "caption", status: "poster", awards: "caption", logos: "caption", custom: "caption" },
    summary: { quality: "pill", genre: "hover", language: "hover", rating: "pill", ageRating: "hover", status: "pill", awards: "hover", logos: "hover", custom: "hover" },
    minimal: { quality: "dots", genre: "hover", language: "hover", rating: "corner", ageRating: "hover", status: "top", awards: "hover", logos: "hover", custom: "hover" }
  };
  var SHAPES = ["landscape", "list"];
  var RECOMMENDED_SHAPES = {
    landscape: {
      layout: "bands",
      density: "compact",
      caps: null,
      slots: { status: "top", ageRating: "top", quality: "bottom", rating: "bottom", language: "off", genre: "off", custom: "off" }
    },
    list: {
      layout: "corners",
      density: "compact",
      caps: { quality: 2, status: 2, rating: 2 },
      slots: { quality: "tl", status: "tr", rating: "br", ageRating: "off", language: "off", genre: "off", custom: "off" }
    }
  };
  var EDGE_SPACINGS = withoutPrototype({ default: 6, tight: 3, flush: 0 });
  var DEFAULT_CAPS = { quality: 0, genre: 3, language: 3, rating: 0, ageRating: 1, status: 1, awards: 2, logos: 0, custom: 3 };
  var MAX_CAP = 10;
  var TAG_SCALES = { smaller: 0.85, default: 1, larger: 1.15, largest: 1.3 };
  var TAG_GAPS = { tight: 0.75, default: 1, roomy: 1.5 };
  function readScale(value) {
    const key = typeof value === "string" ? value.trim().toLowerCase() : "";
    return hasOwn(TAG_SCALES, key) ? key : null;
  }
  function readGap(value) {
    const key = typeof value === "string" ? value.trim().toLowerCase() : "";
    return hasOwn(TAG_GAPS, key) ? key : null;
  }
  var POSITION_SETTINGS = {
    quality: { userKey: "qualityTagsPosition", pluginKey: "QualityTagsPosition", fallback: "top-left" },
    genre: { userKey: "genreTagsPosition", pluginKey: "GenreTagsPosition", fallback: "top-right" },
    language: { userKey: "languageTagsPosition", pluginKey: "LanguageTagsPosition", fallback: "bottom-left" },
    rating: { userKey: "ratingTagsPosition", pluginKey: "RatingTagsPosition", fallback: "bottom-right" },
    ageRating: { userKey: "ageRatingTagsPosition", pluginKey: "AgeRatingTagsPosition", fallback: "bottom-right" },
    awards: { userKey: "awardsTagsPosition", pluginKey: "AwardsTagsPosition", fallback: "top-left" },
    status: { userKey: "statusTagsPosition", pluginKey: "StatusTagsPosition", fallback: "top-right" },
    logos: { userKey: "logoTagsPosition", pluginKey: "LogoTagsPosition", fallback: "bottom-left" },
    custom: { userKey: "customTagsPosition", pluginKey: "CustomTagsPosition", fallback: "top-left" }
  };
  var POSITION_TO_SLOT = withoutPrototype({ "top-left": "tl", "top-right": "tr", "bottom-left": "bl", "bottom-right": "br", "top-center": "tc", "bottom-center": "bc", "center-left": "ml", "center-right": "mr", "center": "c" });
  var ENABLED_SETTING = {
    quality: "qualityTagsEnabled",
    genre: "genreTagsEnabled",
    language: "languageTagsEnabled",
    rating: "ratingTagsEnabled",
    ageRating: "ageRatingTagsEnabled",
    status: "statusTagsEnabled",
    awards: "awardsTagsEnabled",
    logos: "logoTagsEnabled",
    custom: "customTagsEnabled"
  };
  var SLOT_TO_POSITION = withoutPrototype({ tl: "top-left", tr: "top-right", bl: "bottom-left", br: "bottom-right", tc: "top-center", bc: "bottom-center", ml: "center-left", mr: "center-right", c: "center" });
  var ownValue = (object, key) => Object.prototype.propertyIsEnumerable.call(object, key) ? Reflect.get(object, key) : void 0;
  function pick(obj, key) {
    if (!obj || typeof obj !== "object")
      return void 0;
    const pascal = key.charAt(0).toUpperCase() + key.slice(1);
    return ownValue(obj, key) ?? ownValue(obj, pascal) ?? void 0;
  }
  function normalizeGroup(name) {
    if (typeof name !== "string")
      return null;
    const lowered = name.trim().toLowerCase();
    for (const group of DEFAULT_ORDER) {
      if (group.toLowerCase() === lowered)
        return group;
    }
    return null;
  }
  function normalizeLayout(value) {
    const lowered = typeof value === "string" ? value.trim().toLowerCase() : "";
    return isLayout(lowered) ? lowered : "corners";
  }
  function readProfile(profiles, layout2) {
    const out = {};
    const groups = pick(pick(profiles, layout2), "groups");
    if (!Array.isArray(groups))
      return out;
    for (const entry of groups) {
      const group = normalizeGroup(pick(entry, "group"));
      const raw = pick(entry, "slot");
      const slot = typeof raw === "string" ? raw.trim().toLowerCase() : "";
      if (!group || out[group] || !LAYOUT_SLOTS[layout2].includes(slot))
        continue;
      if (slot === "dots" && group !== "quality")
        continue;
      out[normalizeGroup(group) || "quality"] = slot;
    }
    return out;
  }
  function readOrder(order) {
    if (!Array.isArray(order))
      return null;
    const out = [];
    for (const entry of order) {
      const group = normalizeGroup(entry);
      if (group && !out.includes(group))
        out.push(group);
    }
    return out.length ? out : null;
  }
  function readEdge(value) {
    if (value === null || value === void 0 || value === "")
      return null;
    const lowered = String(value).trim().toLowerCase();
    return hasOwn(EDGE_SPACINGS, lowered) ? lowered : "default";
  }
  function readCap(value) {
    const n = Number(value);
    if (value === null || value === void 0 || value === "" || !Number.isFinite(n))
      return void 0;
    return Math.max(0, Math.min(MAX_CAP, Math.round(n)));
  }
  function singleChipGroup(group, config = {}) {
    return group === "status" || group === "ageRating" || group === "logos" && Number(pick(config, "logoTagsMaxLogos") ?? 1) < 2;
  }
  function normalizeGroupCaps(caps, config = {}) {
    return { ...caps, ...Object.fromEntries(DEFAULT_ORDER.map((group) => [group, singleChipGroup(group, config) ? 1 : caps[group]])) };
  }
  function readShapeLook(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      return null;
    const layoutRaw = pick(raw, "layout");
    const candidate = typeof layoutRaw === "string" ? layoutRaw.trim().toLowerCase() : "";
    const layout2 = isLayout(candidate) ? candidate : null;
    const densityRaw = String(pick(raw, "density") ?? "").trim().toLowerCase();
    const slotsRaw = pick(raw, "slots");
    const slots = {};
    const pairs = Array.isArray(slotsRaw) ? slotsRaw.map((entry) => [pick(entry, "group"), pick(entry, "slot")]) : slotsRaw && typeof slotsRaw === "object" ? Object.entries(slotsRaw) : [];
    const valid = layout2 ? LAYOUT_SLOTS[layout2] : LAYOUTS.flatMap((name) => LAYOUT_SLOTS[name]);
    for (const [rawGroup, rawSlot] of pairs) {
      const group = normalizeGroup(rawGroup);
      const slot = typeof rawSlot === "string" ? rawSlot.trim().toLowerCase() : "";
      if (!group || slots[group] || !valid.includes(slot) || slot === "dots" && group !== "quality")
        continue;
      slots[group] = slot;
    }
    const caps = {};
    const capsRaw = pick(raw, "caps");
    for (const group of DEFAULT_ORDER) {
      const cap = readCap(pick(capsRaw, group));
      if (cap !== void 0)
        caps[group] = cap;
    }
    return {
      layout: layout2,
      density: densityRaw === "compact" || densityRaw === "full" ? densityRaw : null,
      ...readScale(pick(raw, "tagScale")) ? { tagScale: readScale(pick(raw, "tagScale")) } : {},
      ...readGap(pick(raw, "tagGap")) ? { tagGap: readGap(pick(raw, "tagGap")) } : {},
      slots: Object.keys(slots).length ? slots : null,
      caps: Object.keys(caps).length ? caps : null
    };
  }
  function readShapeOverrides(raw) {
    const out = { landscape: null, list: null };
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      return out;
    for (const shape of SHAPES)
      out[shape] = readShapeLook(pick(raw, shape));
    return out;
  }
  function shapesToWire(shapes) {
    if (!shapes || !SHAPES.some((shape) => shapes[shape]))
      return null;
    const out = {};
    for (const shape of SHAPES) {
      const look = shapes[shape];
      out[shape] = look ? {
        layout: look.layout || null,
        density: look.density || null,
        ...look.tagScale ? { tagScale: look.tagScale } : {},
        ...look.tagGap ? { tagGap: look.tagGap } : {},
        slots: look.slots ? Object.entries(look.slots).map(([group, slot]) => ({ group, slot })) : null,
        caps: look.caps ? { ...look.caps } : null
      } : null;
    }
    return out;
  }
  function positionSlot(settings, plugin, group) {
    const p = POSITION_SETTINGS[group];
    const pos = String(settings?.[p.userKey] || plugin?.[p.pluginKey] || p.fallback);
    if (hasOwn(POSITION_TO_SLOT, pos))
      return POSITION_TO_SLOT[pos] || "br";
    const isTop = pos.includes("top");
    const isLeft = pos.includes("left");
    return isTop ? isLeft ? "tl" : "tr" : isLeft ? "bl" : "br";
  }
  function isLegacySettings(settings = {}) {
    return !(Number(settings.tagLayoutSettingsVersion) >= 1);
  }
  function normalizeSettings(s = {}, p = {}, kindLooksOf2 = () => ({})) {
    const legacy = isLegacySettings(s);
    const layout2 = legacy ? "corners" : normalizeLayout(s.tagLayout);
    const densityRaw = legacy ? "full" : String(s.tagLabelDensity || "").toLowerCase();
    const density = densityRaw === "compact" ? "compact" : "full";
    const profiles = { corners: {}, bands: {}, caption: {}, summary: {}, minimal: {} };
    const indicatorGap = /* @__PURE__ */ new Set();
    const ownCorners = readProfile(s.tagLayouts, "corners");
    for (const group of DEFAULT_ORDER) {
      const pos = POSITION_SETTINGS[group];
      const raw = s[pos.userKey] || p[pos.pluginKey] || pos.fallback;
      if (ownCorners[group] ? ownCorners[group] === "tr" : raw === "top-right")
        indicatorGap.add(group);
    }
    for (const name of LAYOUTS) {
      const own = readProfile(s.tagLayouts, name);
      const admin = name === "corners" ? {} : readProfile(pick(p, "tagLayouts"), name);
      const profile = {};
      for (const group of DEFAULT_ORDER) {
        profile[group] = own[group] || admin[group] || (name === "corners" ? positionSlot(s, p, group) : DEFAULT_PROFILES[name][group] || "off");
      }
      profiles[name] = profile;
    }
    let order = null;
    let orderChosen = false;
    if (!legacy) {
      const own = readOrder(s.tagGroupOrder);
      orderChosen = !!own;
      const chosen = own || (layout2 === "corners" ? null : DEFAULT_ORDER);
      if (chosen)
        order = chosen.concat(DEFAULT_ORDER.filter((g) => !chosen.includes(g)));
    }
    const caps = {};
    for (const group of DEFAULT_ORDER) {
      const own = legacy ? void 0 : readCap(pick(s.tagGroupCaps, group));
      const admin = legacy ? void 0 : readCap(pick(pick(p, "tagGroupCaps"), group));
      caps[group] = singleChipGroup(group, p) ? 1 : own ?? admin ?? DEFAULT_CAPS[group];
    }
    const reserveCaption = layout2 === "caption" && DEFAULT_ORDER.some((g) => profiles.caption[g] === "caption" && !!s[ENABLED_SETTING[g]] && (g !== "awards" || p.AwardsTagsEnabled !== false));
    const ownShapes = s.tagShapeOverrides;
    const shapes = readShapeOverrides(ownShapes && typeof ownShapes === "object" ? ownShapes : legacy ? null : pick(p, "tagShapeOverrides"));
    const tagScale = legacy ? "default" : readScale(s.tagScale) || (s.tagScale != null ? "default" : readScale(pick(p, "tagScale"))) || "default";
    const tagGap = legacy ? "default" : readGap(s.tagGap) || (s.tagGap != null ? "default" : readGap(pick(p, "tagGap"))) || "default";
    const edge = legacy ? "default" : readEdge(s.tagEdgeSpacing) || readEdge(pick(p, "tagEdgeSpacing")) || "default";
    const conf = { layout: layout2, legacy, density, tagScale, tagGap, order, orderChosen, caps: { ...DEFAULT_CAPS, ...caps }, profiles, slots: profiles[layout2], indicatorGap, reserveCaption, locked: false, shapes, edge, kindLooks: kindLooksOf2(s, p, legacy), lookKey: "" };
    conf.lookKey = lookKeyOf(conf);
    return conf;
  }
  function promoteLegacySettings(s) {
    if (!s || !isLegacySettings(s))
      return false;
    s.tagLayout = "corners";
    s.tagLabelDensity = "full";
    s.tagScale = "default";
    s.tagGap = "default";
    s.tagGroupCaps = { ...DEFAULT_CAPS };
    s.tagGroupOrder = null;
    if (!Array.isArray(s.tagLookRules))
      s.tagLookRules = [];
    if (!s.tagShapeOverrides || typeof s.tagShapeOverrides !== "object" || Array.isArray(s.tagShapeOverrides)) {
      s.tagShapeOverrides = { landscape: null, list: null };
    }
    if (!readEdge(s.tagEdgeSpacing))
      s.tagEdgeSpacing = "default";
    s.tagLayoutSettingsVersion = 1;
    return true;
  }
  function lookKeyOf(conf) {
    const kinds = Object.entries(conf.kindLooks || {}).map(([kind, look]) => `${kind}:${look.opacity}:${look.scale}`).join(",");
    return [
      conf.layout,
      conf.density,
      conf.tagScale,
      conf.tagGap,
      conf.locked ? "L" : "",
      DEFAULT_ORDER.map((g) => conf.slots[g] || "").join(","),
      DEFAULT_ORDER.map((g) => conf.caps[g]).join(","),
      conf.edge === "default" ? "" : conf.edge,
      ...kinds ? [kinds] : []
    ].join("|");
  }
  function validSlots(layout2, slots) {
    const out = {};
    for (const [group, slot] of Object.entries(slots || {})) {
      if (normalizeGroup(group) !== null && LAYOUT_SLOTS[layout2].includes(slot) && (slot !== "dots" || group === "quality"))
        out[normalizeGroup(group) || "quality"] = slot;
    }
    return out;
  }
  function withShape(look, shapeLook) {
    if (!shapeLook)
      return { ...look, caps: look.caps || null };
    const switches = !!shapeLook.layout && shapeLook.layout !== look.layout;
    const slots = switches ? shapeLook.slots : look.slots || shapeLook.slots ? { ...look.slots || {}, ...shapeLook.slots || {} } : null;
    const caps = look.caps || shapeLook.caps ? { ...look.caps || {}, ...shapeLook.caps || {} } : null;
    return {
      layout: shapeLook.layout || look.layout,
      density: shapeLook.density || look.density,
      tagScale: shapeLook.tagScale || look.tagScale,
      tagGap: shapeLook.tagGap || look.tagGap,
      edge: look.edge || null,
      slots,
      caps
    };
  }
  function lookSettings(base, look, locked, settings = {}, plugin = {}) {
    const layout2 = look.layout ? normalizeLayout(look.layout) : base.layout;
    const own = validSlots(layout2, look.slots);
    const slots = { ...base.profiles[layout2], ...own };
    const conf = {
      ...base,
      layout: layout2,
      density: look.density ? look.density === "compact" ? "compact" : "full" : base.density,
      tagScale: readScale(look.tagScale) || base.tagScale,
      tagGap: readGap(look.tagGap) || base.tagGap,
      // A lock or item look may set its own edge spacing (an unknown one inherits).
      edge: (look.edge && hasOwn(EDGE_SPACINGS, look.edge) ? look.edge : null) || base.edge,
      caps: look.caps ? normalizeGroupCaps({ ...base.caps, ...look.caps }, plugin) : base.caps,
      // A chosen order applies everywhere; otherwise corners keeps
      // arrival order and the other layouts the built-in order.
      order: base.orderChosen ? base.order : layout2 === "corners" ? null : DEFAULT_ORDER,
      profiles: { ...base.profiles, [layout2]: slots },
      slots,
      indicatorGap: Object.keys(own).length && layout2 === "corners" ? new Set(DEFAULT_ORDER.filter((g) => slots[g] === "tr")) : base.indicatorGap,
      reserveCaption: layout2 === "caption" && DEFAULT_ORDER.some((g) => slots[g] === "caption" && !!settings[ENABLED_SETTING[g]] && (g !== "awards" || plugin.AwardsTagsEnabled !== false)),
      locked,
      lookKey: ""
    };
    conf.lookKey = lookKeyOf(conf);
    return conf;
  }
  function withoutPrototype(value) {
    Object.setPrototypeOf(value, null);
    return value;
  }

  // client/generated-shared/publish/js/core/tag-layout.js.ts
  publishSharedModules({ "features/media-tags/layout/layout-rules": layout_rules_exports });

  // client/generated-shared/stub/client/src/features/media-tags/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/media-tags/host");
  var export3 = /* @__PURE__ */ sharedExport(shared, "settingsUi");

  // client/src/features/media-tags/rules-host.ts
  function tagRulesHost() {
    const host = window;
    if (!host.JellyfinEnhanced)
      throw new Error("Jellyfin Enhanced must load before tag rules");
    return host.JellyfinEnhanced;
  }

  // client/src/features/media-tags/layout/returning-cards.ts
  function createReturningCards(isWaiting) {
    const refs = typeof WeakRef === "function" ? /* @__PURE__ */ new Set() : null;
    const noted = /* @__PURE__ */ new WeakSet();
    function note(host) {
      if (!refs || noted.has(host)) return;
      refs.add(new WeakRef(host));
      noted.add(host);
    }
    function anyBack() {
      if (!refs) return null;
      for (const ref of refs) {
        const host = ref.deref();
        if (!host || !isWaiting(host)) {
          refs.delete(ref);
          if (host) noted.delete(host);
          continue;
        }
        if (host.isConnected) return true;
      }
      return false;
    }
    return { note, anyBack };
  }

  // client/src/features/media-tags/layout/state.ts
  function contextElement(context) {
    return context instanceof HTMLElement ? context : context && "host" in context ? context.host : null;
  }
  function childrenOf(element) {
    const children = [];
    for (let child = element.firstElementChild; child; child = child.nextElementSibling) {
      if (child instanceof HTMLElement) children.push(child);
    }
    return children;
  }
  function cloneElement(element) {
    const clone = element.cloneNode(true);
    if (!(clone instanceof HTMLElement))
      throw new Error("Expected an HTML tag");
    return clone;
  }
  var SNAP_SAME_PX = 2e-3;
  var REST_AFTER_MS = 200;
  var STACK_INSET = 6;
  var STACK_LIFT = "--je-stack-lift";
  var INDICATOR_BEFORE = "--je-indicator-before";
  function createLayoutState() {
    return {
      SLOT_ORDER: [...new Set(Object.values(LAYOUT_SLOTS).flat().filter((slot) => slot !== "off"))],
      PORTRAIT_CARD: /^(?:overflow)?(?:portrait|square)card$/i,
      LANDSCAPE_CARD: /^(?:overflow)?(?:backdrop|smallbackdrop|banner|thumb)card$/i,
      CONTAINER_CLASS: {
        quality: "quality-overlay-container",
        genre: "genre-overlay-container",
        language: "language-overlay-container",
        rating: "rating-overlay-container",
        ageRating: "age-rating-overlay-container",
        status: "status-overlay-container",
        awards: "awards-overlay-container",
        logos: "logo-overlay-container",
        custom: "custom-overlay-container"
      },
      SUMMARY_SLOTS: /* @__PURE__ */ new Set(["pill", "dots", "corner"]),
      FIT_LAYOUTS: /* @__PURE__ */ new Set(["bands", "caption", "summary", "minimal"]),
      CENTRE_SLOTS: /* @__PURE__ */ new Set(["tc", "bc", "ml", "mr", "c"]),
      STACK_SLOTS: { minimal: ["top", "corner"], caption: ["poster"] },
      DYNAMIC_RANGE: ["Dolby Vision", "HDR10+", "HDR10", "HLG", "HDR"],
      DOT_KIND: [
        ["resolution", "resolution"],
        ["video-codec", "range"],
        ["audio-codec", "audio"],
        ["video-format", "codec"],
        ["other-quality", "codec"]
      ],
      cachedSettings: null,
      cachedSource: null,
      cachedLooks: null,
      controllers: /* @__PURE__ */ new WeakMap(),
      cardData: /* @__PURE__ */ new WeakMap(),
      awaitingData: /* @__PURE__ */ new WeakMap(),
      waitGeneration: 0,
      outletSeq: 0,
      stylesInjected: false,
      resizeQueued: false,
      pendingFit: /* @__PURE__ */ new Set(),
      fitScheduled: false,
      fitting: false,
      sizeObserver: null,
      genreAfterFit: /* @__PURE__ */ new Set(),
      revealedCard: null,
      arriving: null,
      moreTipSeq: 0,
      reinitPending: null,
      fittedWidths: /* @__PURE__ */ new WeakMap(),
      flowAlike: /* @__PURE__ */ new Map(),
      flowVerdicts: /* @__PURE__ */ new Map(),
      flowEpoch: 1,
      pendingAlike: /* @__PURE__ */ new Set(),
      pendingFreed: /* @__PURE__ */ new Set(),
      pendingSnap: /* @__PURE__ */ new Set(),
      unmeasured: /* @__PURE__ */ new WeakSet(),
      restTimers: /* @__PURE__ */ new WeakMap(),
      lingering: null,
      lastLeft: { host: null, at: 0 },
      uninspected: /* @__PURE__ */ new WeakSet(),
      layoutScale: 0,
      settingsRevision: 0,
      flowCounters: { probes: 0, inspections: 0 },
      snapCounters: { passes: 0, cards: 0, moved: 0, deferred: 0, passMs: 0, held: 0 }
    };
  }

  // client/src/features/media-tags/layout/card-context.ts
  var AWAIT_CONTEXT_MS = 8e3;
  function createCardContext(s, JE, deps) {
    const returning = createReturningCards((host) => !!s.controllers.get(host)?.pendingPresentation);
    function identityOf(el) {
      const holder = el.closest("[data-id]") || el.closest("[data-itemid]");
      const raw = holder?.getAttribute("data-id") || holder?.getAttribute("data-itemid") || "";
      return raw.replace(/-/g, "").toLowerCase();
    }
    function shapeOfCard(el) {
      if (!el || typeof el.closest !== "function")
        return null;
      if (el.closest(".listItemImage-large"))
        return "list";
      const origin = el.classList.contains("je-tag-host") ? el.parentElement : el;
      const explicit = origin?.closest("[data-je-shape]:not(.je-tag-host)")?.getAttribute("data-je-shape");
      if (explicit === "portrait" || explicit === "list" || explicit === "landscape")
        return explicit;
      const card = el.closest(".card");
      if (!card)
        return null;
      for (const cls of card.classList) {
        if (s.PORTRAIT_CARD.test(cls))
          return "portrait";
        if (s.LANDSCAPE_CARD.test(cls))
          return "landscape";
      }
      return null;
    }
    function shapeOf(cardContext) {
      if (cardContext && "host" in cardContext)
        return cardContext.shape || "portrait";
      if (cardContext instanceof HTMLElement) {
        const ctrl = s.controllers.get(findHost(cardContext) || cardContext);
        return ctrl?.shape || shapeOfCard(cardContext) || "portrait";
      }
      return cardContext?.shape === "list" || cardContext?.shape === "landscape" ? cardContext.shape : "portrait";
    }
    function shapesInUse() {
      const base = deps.currentSettings();
      if (SHAPES.some((shape) => shape === "list" || shape === "landscape" ? base.shapes[shape] : null))
        return true;
      const looks = deps.currentLooks();
      return looks.rules.some((rule) => !!rule.shapes) || Array.from(looks.locks.values()).some((lock) => !!lock.shapes) || Array.from(looks.overrides.values()).some((look) => !!look.shapes);
    }
    function findHost(target) {
      if (!target)
        return null;
      if (target.classList?.contains("je-tag-host"))
        return target;
      for (const child of childrenOf(target)) {
        if (child.classList.contains("je-tag-host"))
          return child;
      }
      return null;
    }
    function ensureHost(target) {
      const existing = findHost(target);
      if (existing || !target)
        return existing;
      const host = document.createElement("div");
      host.className = "je-tag-host";
      const overlay = target.classList.contains("cardScalable") ? childrenOf(target).find((c) => c.classList.contains("cardOverlayContainer")) || null : null;
      target.insertBefore(host, overlay);
      return host;
    }
    function captionAnchor(host) {
      const scalable = host.closest(".cardScalable");
      const box = scalable?.parentElement;
      if (!scalable || !box || !box.classList.contains("cardBox"))
        return null;
      for (let next = scalable.nextElementSibling; next; next = next.nextElementSibling) {
        if (next.classList.contains("je-tag-caption"))
          continue;
        if (next.classList.contains("cardText") || next.querySelector(".cardText")) {
          return { parent: box, before: next };
        }
      }
      return null;
    }
    function isIgnoredContext(host) {
      const check = JE.core.tagRenderer?.isIgnoredContext;
      return typeof check === "function" ? check(host) : false;
    }
    function controllerFor(target, create) {
      const host = create ? ensureHost(target) : findHost(target);
      if (!host)
        return null;
      let ctrl = s.controllers.get(host) || null;
      const itemId = identityOf(host);
      if (ctrl && ctrl.itemId !== itemId) {
        deps.forget(ctrl);
        ctrl = null;
      }
      if (!ctrl && create) {
        deps.injectStyles();
        ctrl = { host, itemId, groups: /* @__PURE__ */ new Map(), nodes: /* @__PURE__ */ new Map(), outlet: null, pill: null, layout: null, seq: 0, moreTip: null, described: null, lookKey: "", shape: shapeOfCard(host), layered: /* @__PURE__ */ new Set(), kinds: "", flowKinds: "" };
        s.controllers.set(host, ctrl);
      }
      return ctrl;
    }
    function cardFacts(cardContext) {
      const look = deps.requireLook();
      const el = contextElement(cardContext);
      if (!el)
        return look.factsFrom(cardContext, { itemId: cardContext && "itemId" in cardContext ? cardContext.itemId || "" : "", cardType: cardContext && "cardType" in cardContext ? cardContext.cardType || null : null });
      const cardId = cardContext && "host" in cardContext ? cardContext.itemId : identityOf(el);
      const data = contextOf(s.cardData, el);
      const usable = data && (!data.cardId || data.cardId === cardId);
      const cardType = el.closest("[data-type]")?.getAttribute("data-type") || null;
      return look.factsFrom(usable ? data.entry : null, { itemId: usable ? data.itemId : "", cardId, cardType });
    }
    function contextOf(map, el) {
      return map.get(el) || (el.parentElement ? map.get(el.parentElement) : void 0);
    }
    function hasLooks(looks) {
      return looks.rules.length > 0 || looks.locks.size > 0 || looks.overrides.size > 0;
    }
    function needsCardData(cardType) {
      const looks = deps.currentLooks();
      if (!hasLooks(looks))
        return false;
      if (!cardType)
        return true;
      if (looks.rules.some((rule) => rule.enabled && rule.when.some((cond) => cond.field !== "type")))
        return true;
      return looks.locks.size + looks.overrides.size > 0 && (cardType === "Season" || cardType === "Episode");
    }
    function isAwaiting(host) {
      const rec = contextOf(s.awaitingData, host);
      return !!rec && rec.cardId === identityOf(host);
    }
    function resolveLayout(cardContext) {
      const base = deps.currentSettings();
      const source = lookSource(cardContext);
      const shape = source.shape;
      if (source.lock)
        return deps.lookSettings(base, withShape(source.lock, shape === "list" || shape === "landscape" ? source.lock.shapes?.[shape] : null), source.source === "lock" || "locked" in source.lock && !!source.lock.locked);
      if (source.rule)
        return deps.lookSettings(base, withShape(source.rule, shape === "list" || shape === "landscape" ? source.rule.shapes?.[shape] : null), false);
      if (source.source === "shape") {
        return deps.lookSettings(base, withShape({ layout: base.layout, density: base.density, slots: null, caps: null }, shape === "list" || shape === "landscape" ? base.shapes[shape] : null), false);
      }
      return base;
    }
    function lookSource(cardContext) {
      const looks = deps.currentLooks();
      const shape = shapeOf(cardContext);
      const el = contextElement(cardContext);
      const preview = el ? contextOf(previewLooks, el) : void 0;
      if (preview)
        return { source: "preview", lock: preview, rule: null, index: -1, shape };
      const shaped = (shape === "list" || shape === "landscape") && !!deps.currentSettings().shapes[shape];
      const none = { source: shaped ? "shape" : "default", lock: null, rule: null, index: -1, shape };
      if (!hasLooks(looks))
        return none;
      const facts = cardFacts(cardContext);
      const lock = deps.requireLook().findLock(looks.locks, facts);
      if (lock)
        return { source: "lock", lock, rule: null, index: -1, shape };
      const override = deps.requireLook().findLock(looks.overrides, facts);
      if (override)
        return { source: "override", lock: override, rule: null, index: -1, shape };
      const rule = deps.requireLook().firstMatch(looks.rules, facts);
      return rule ? { source: "rule", lock: null, rule, index: looks.rules.indexOf(rule), shape } : none;
    }
    const previewLooks = /* @__PURE__ */ new WeakMap();
    function setPreviewLook(target, look) {
      if (!target)
        return;
      if (look)
        previewLooks.set(target, look);
      else
        previewLooks.delete(target);
      deps.refreshPresentation(target);
    }
    function cardIdentity(target) {
      return target ? identityOf(findHost(target) || target) : "";
    }
    function setCardContext(target, entry, itemId, cardId) {
      if (!target || !entry)
        return false;
      const host = findHost(target) || target;
      const current = identityOf(host);
      if (cardId !== void 0 && cardId !== null && cardId !== current)
        return false;
      s.cardData.set(host, { entry, itemId, cardId: current });
      const waited = endAwait(host);
      const ctrl = s.controllers.get(host);
      if (!ctrl || !ctrl.host.isConnected || !ctrl.groups.size)
        return true;
      if (waited || hasLooks(deps.currentLooks()) && resolveLayout(ctrl).lookKey !== ctrl.lookKey)
        deps.presentAll(ctrl);
      return true;
    }
    function awaitCardContext(target, cardId, cardType) {
      if (!target || !needsCardData(cardType))
        return false;
      const host = findHost(target) || target;
      endAwait(host);
      const token = { cardId, generation: ++s.waitGeneration };
      const timer = setTimeout(() => releaseCardContext(target, token), AWAIT_CONTEXT_MS);
      s.awaitingData.set(host, { cardId, timer, token });
      return token;
    }
    function endAwait(el) {
      let waited = false;
      for (const key of [el, el.parentElement]) {
        const rec = key ? s.awaitingData.get(key) : void 0;
        if (!rec)
          continue;
        clearTimeout(rec.timer);
        if (key)
          s.awaitingData.delete(key);
        waited = true;
      }
      return waited;
    }
    function releaseCardContext(target, token) {
      if (!target)
        return;
      const host = findHost(target) || target;
      const rec = contextOf(s.awaitingData, host);
      if (!rec || rec.token !== token || token.cardId !== identityOf(host))
        return;
      if (!endAwait(host))
        return;
      const ctrl = s.controllers.get(host);
      if (!ctrl || !ctrl.groups.size)
        return;
      if (ctrl.host.isConnected)
        deps.presentAll(ctrl);
      else
        presentWhenBack(ctrl);
    }
    function presentWhenBack(ctrl) {
      ctrl.pendingPresentation = true;
      returning.note(ctrl.host);
    }
    function resumePresentation(target) {
      const ctrl = target ? controllerFor(target, false) : null;
      if (ctrl?.pendingPresentation && ctrl.host.isConnected)
        deps.presentAll(ctrl);
      if (ctrl?.host.isConnected) JE.statusTagBackdrop?.resume?.(ctrl.host);
    }
    function resumeDue() {
      if (returning.anyBack() !== false) return true;
      const painter = JE.statusTagBackdrop;
      return !!painter && painter.releasedBack?.() !== false;
    }
    return { shapeOfCard, shapeOf, shapesInUse, findHost, ensureHost, captionAnchor, isIgnoredContext, controllerFor, contextOf, isAwaiting, resolveLayout, lookSource, setPreviewLook, cardIdentity, setCardContext, awaitCardContext, endAwait, releaseCardContext, presentWhenBack, resumePresentation, resumeDue };
  }

  // client/src/features/media-tags/layout/fit-apply.ts
  var GENRE_NAME_GAP = 4;
  var GENRE_NAME_MIN = 24;
  var GENRE_NAME_SHARE = 0.6;
  var REVEAL_AFTER_MS = 100;
  var REVEAL_AT_LATEST_MS = 600;
  var REVEAL_LEFT_PAGE_MS = 1500;
  var FOCUSABLE = 'a[href], button, [tabindex]:not([tabindex="-1"])';
  function createFitApply(s, JE, deps) {
    function applyFit(ctrl, plan) {
      for (const row of plan.rows) {
        if (row.width !== void 0)
          row.slot.style.setProperty("--je-anchor-width", `${row.width}px`);
        if (row.firstWidth !== void 0 && row.chips[0]) {
          deps.prepareFitText(row.chips[0]);
          row.chips[0].setAttribute("data-je-fit-width", "");
          row.chips[0].style.setProperty("--je-chip-fit-width", `${row.firstWidth}px`);
        }
      }
      for (const { chip, width } of plan.stacks) {
        deps.prepareFitText(chip);
        chip.setAttribute("data-je-fit-width", "");
        chip.style.setProperty("--je-chip-fit-width", `${width}px`);
      }
      if (plan.lift?.lift)
        plan.lift.slot.style.setProperty(STACK_LIFT, `${Math.round(plan.lift.lift * 100) / 100}px`);
      if (plan.lift?.hidden.length) {
        for (const chip of plan.lift.hidden)
          chip.setAttribute("data-je-overflow", "");
        for (const group of childrenOf(plan.lift.slot)) {
          if (childrenOf(group).every((chip) => chip.hasAttribute("data-je-overflow")))
            group.setAttribute("data-je-overflow", "");
        }
      }
      if (ctrl.layout === "corners" && deps.resolveLayout(ctrl).edge === "flush") {
        for (const row of plan.rows) {
          const slot = row.slot.dataset.jeSlot;
          if (!["tc", "bc"].includes(slot || ""))
            continue;
          const last = Math.max(0, ...row.chips.map((_chip, i) => row.shown[i] ? row.fittedRows?.[i] || 0 : 0), row.shown.includes(false) && row.more ? row.fittedMoreRow || 0 : 0);
          row.chips.forEach((chip, i) => {
            chip.toggleAttribute("data-je-flush-top", slot === "tc" && !row.slot.hasAttribute("data-je-flush-detached") && row.shown[i] && row.fittedRows?.[i] === 1);
            chip.toggleAttribute("data-je-flush-bottom", slot === "bc" && row.shown[i] && row.fittedRows?.[i] === last);
          });
          const more = deps.moreChipOf(row.slot);
          const visible = row.more && row.shown.includes(false);
          more?.toggleAttribute("data-je-flush-top", visible && slot === "tc" && !row.slot.hasAttribute("data-je-flush-detached") && row.fittedMoreRow === 1);
          more?.toggleAttribute("data-je-flush-bottom", visible && slot === "bc" && row.fittedMoreRow === last);
        }
      }
      if (plan.pillFacts >= 0 && ctrl.pill) {
        Array.from(ctrl.pill.querySelectorAll(".je-tag-pill-fact")).slice(plan.pillFacts).forEach((fact) => {
          fact.setAttribute("data-je-overflow", "");
          fact.previousElementSibling?.setAttribute("data-je-overflow", "");
        });
      }
      const names = applyChipRows(plan.rows);
      ctrl.host.toggleAttribute("data-je-reveal-full", !!ctrl.host.querySelector(':scope > .je-tag-slot[data-je-slot="hover"][data-je-overflow]'));
      describeHidden(ctrl, names);
      for (const slot of deps.posterStack(ctrl)) {
        for (const group of childrenOf(slot)) {
          const chips = childrenOf(group);
          if (group.dataset.jeGroup && chips.length && chips.every((chip) => chip.hasAttribute("data-je-overflow")))
            group.setAttribute("data-je-overflow", "");
        }
      }
      for (const { el, before } of plan.indicator) {
        const value = before === null ? "" : `${Math.round(before * 100) / 100}px`;
        if (el.style.getPropertyValue(INDICATOR_BEFORE) === value)
          continue;
        if (value)
          el.style.setProperty(INDICATOR_BEFORE, value);
        else
          el.style.removeProperty(INDICATOR_BEFORE);
      }
    }
    function applyChipRows(rows) {
      const names = [];
      for (const { slot, chips, shown, more: room } of rows) {
        const more = deps.moreChipOf(slot);
        if (!more)
          continue;
        const hidden = chips.filter((_chip, i) => !shown[i]);
        for (const chip of hidden)
          chip.setAttribute("data-je-overflow", "");
        names.push(...hidden.map(deps.chipLabel).filter(Boolean));
        if (!room && !shown.some(Boolean))
          slot.setAttribute("data-je-overflow", "");
        if (hidden.length === 0 || !room) {
          more.setAttribute("data-je-overflow", "");
          more.removeAttribute("title");
          continue;
        }
        more.textContent = `+${hidden.length}`;
        more.title = hidden.map(deps.chipLabel).filter(Boolean).join(", ");
      }
      return names;
    }
    function isRevealed(host) {
      const card = host.closest(".card, .je-mtp-card, .je-tie-card");
      if (!card)
        return false;
      try {
        return card.classList.contains("je-tag-reveal") || card.matches(":hover, :focus-within");
      } catch {
        return false;
      }
    }
    function fitReveal(host) {
      if (!host)
        return;
      const ctrl = s.controllers.get(host);
      if (ctrl && s.fitScheduled && s.pendingFit.has(ctrl)) {
        s.genreAfterFit.add(host);
        return;
      }
      const resting = host.dataset.jeFlow === "1" && !host.dataset.jeLive;
      const names = resting ? [] : Array.from(host.querySelectorAll(':scope > .je-tag-slot:not([data-je-slot="hover"]) .genre-tag > .genre-text'));
      const tip = host.querySelector(":scope > .je-tag-more-tip");
      if (names.length === 0 && !tip)
        return;
      if (tip) {
        delete tip.dataset.jeTipFit;
        tip.style.removeProperty("top");
      }
      for (const name of names) {
        delete name.dataset.jeGenreFit;
        for (const prop of ["max-width", "left", "right", "top", "transform"])
          name.style.removeProperty(prop);
      }
      const card = host.getBoundingClientRect();
      if (!(card.width > 0) || !(card.height > 0))
        return;
      const left = card.left + STACK_INSET;
      const right = card.right - STACK_INSET;
      const obstacles = Array.from(host.querySelectorAll(':scope > .je-tag-slot:not([data-je-slot="hover"]) > [data-je-group] > *')).map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.width > 0 && r.height > 0);
      const items = names.map((name) => {
        const tag = name.parentElement || name;
        const icon = tag.getBoundingClientRect();
        const box = name.getBoundingClientRect();
        const floating = getComputedStyle(name).position === "absolute";
        return { tag, name, icon, floating, height: box.height, natural: box.width, floatsLeft: box.right <= icon.left + 0.5, borderLeft: tag.clientLeft, borderTop: tag.clientTop };
      }).filter((m) => m.icon.width > 0 && m.floating);
      const groups = /* @__PURE__ */ new Map();
      for (const item of items) {
        const group = item.tag.parentElement;
        if (!groups.has(group))
          groups.set(group, []);
        groups.get(group)?.push(item);
      }
      const writes = [];
      for (const members of groups.values()) {
        const row = members.length > 1 && members.every((m) => Math.abs(m.icon.top - (members[0]?.icon.top || 0)) < 1);
        if (!row) {
          for (const m of members) {
            const top = m.icon.top + (m.icon.height - m.height) / 2;
            const bottom = top + m.height;
            let blocked = top < card.top - 0.5 || bottom > card.bottom + 0.5;
            const near = m.floatsLeft ? m.icon.left - GENRE_NAME_GAP : m.icon.right + GENRE_NAME_GAP;
            let limit = m.floatsLeft ? left : right;
            for (const { el, r } of obstacles) {
              if (el === m.tag || r.bottom <= top + 0.5 || r.top >= bottom - 0.5)
                continue;
              if (m.floatsLeft && r.left < m.icon.left - 0.5) {
                if (r.right <= near + 0.5)
                  limit = Math.max(limit, r.right + GENRE_NAME_GAP);
                else
                  blocked = true;
              }
              if (!m.floatsLeft && r.right > m.icon.right + 0.5) {
                if (r.left >= near - 0.5)
                  limit = Math.min(limit, r.left - GENRE_NAME_GAP);
                else
                  blocked = true;
              }
            }
            const room2 = blocked ? 0 : Math.floor(m.floatsLeft ? near - limit : limit - near);
            const needed = Math.min(m.natural, Math.max(GENRE_NAME_MIN, GENRE_NAME_SHARE * m.natural));
            writes.push({ name: m.name, mode: room2 < needed - 0.5 ? "hidden" : "side", room: Math.max(0, room2) });
          }
          continue;
        }
        const rowLeft = Math.min(...members.map((m) => m.icon.left));
        const rowTop = Math.min(...members.map((m) => m.icon.top));
        const rowBottom = Math.max(...members.map((m) => m.icon.bottom));
        const below = (rowTop + rowBottom) / 2 < card.top + card.height / 2;
        const room = Math.floor(right - left);
        members.forEach((m, i) => {
          const width = Math.min(m.natural, room);
          const x = Math.min(Math.max(rowLeft, left), right - width);
          const line = m.height + 2;
          const y = below ? rowBottom + GENRE_NAME_GAP + i * line : rowTop - GENRE_NAME_GAP - (members.length - i) * line + 2;
          const inside = y >= card.top + STACK_INSET - 0.5 && y + m.height <= card.bottom - STACK_INSET + 0.5;
          writes.push({ name: m.name, mode: inside ? "list" : "hidden", room, x: x - m.icon.left - m.borderLeft, y: y - m.icon.top - m.borderTop });
        });
      }
      for (const w of writes) {
        w.name.dataset.jeGenreFit = w.mode;
        w.name.style.maxWidth = `${w.room}px`;
        if (w.mode !== "list")
          continue;
        w.name.style.left = `${Math.round((w.x ?? 0) * 100) / 100}px`;
        w.name.style.right = "auto";
        w.name.style.top = `${Math.round((w.y ?? 0) * 100) / 100}px`;
        w.name.style.transform = "none";
      }
      if (tip)
        placeMoreTip(host, tip, card);
      host.dataset.jeGenreBound = "1";
    }
    function placeMoreTip(host, tip, card) {
      const box = tip.getBoundingClientRect();
      const busy = Array.from(host.querySelectorAll(':scope > .je-tag-slot:not([data-je-slot="hover"]) > [data-je-group] > *, :scope > .je-tag-slot:not([data-je-slot="hover"]) .genre-tag > .genre-text')).filter((el) => !el.matches(".genre-text") || el.dataset.jeGenreFit !== "hidden" && getComputedStyle(el).display !== "none").map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
      const left = card.left + (card.width - box.width) / 2;
      const right = left + box.width;
      const free = (top2) => busy.every((r) => r.right <= left - GENRE_NAME_GAP + 0.5 || r.left >= right + GENRE_NAME_GAP - 0.5 || r.bottom <= top2 - GENRE_NAME_GAP + 0.5 || r.top >= top2 + box.height + GENRE_NAME_GAP - 0.5);
      const tops = [card.top + STACK_INSET, ...busy.map((r) => r.bottom + GENRE_NAME_GAP)].sort((a, b) => a - b);
      const top = tops.find((y) => y >= card.top + STACK_INSET - 0.5 && y + box.height <= card.bottom - STACK_INSET + 0.5 && free(y));
      if (top === void 0) {
        tip.dataset.jeTipFit = "hidden";
        return;
      }
      tip.dataset.jeTipFit = "placed";
      tip.style.top = `${Math.round((top - card.top) * 100) / 100}px`;
    }
    function onReveal(event) {
      const target = event.target instanceof Element ? event.target : null;
      const pointer = event.type === "pointerover";
      const card = target?.closest(".card, .listItem");
      if (pointer && s.lingering && !(card && card.contains(s.lingering))) {
        const left = s.lingering.closest(".card, .listItem");
        s.lingering = null;
        if (left) deps.restLater(left);
      }
      if (!card)
        return;
      const host = card.querySelector(".je-tag-host");
      if (pointer && deps.hidesOnHover(host))
        return;
      revealIfStays(card);
    }
    function revealIfStays(card) {
      if (s.arriving?.card === card) return;
      s.arriving?.stop();
      const since = performance.now(), listening = new AbortController(), { signal } = listening, { href } = window.location;
      let movedAt = -Infinity, timer;
      const stop = () => {
        clearTimeout(timer);
        listening.abort();
        s.arriving = null;
      };
      const look = () => {
        const now = performance.now(), isLeaving = window.location.href !== href;
        if (isLeaving ? now - since < REVEAL_LEFT_PAGE_MS : now - since < REVEAL_AT_LATEST_MS && (JE.core.ui?.isScrolling() || now - movedAt < REVEAL_AFTER_MS)) {
          timer = setTimeout(look, REVEAL_AFTER_MS);
          return;
        }
        stop();
        if (card.isConnected && (card.matches(":hover") || card.matches(":focus-within"))) reveal(card);
      };
      document.addEventListener("pointermove", () => {
        movedAt = performance.now();
      }, { passive: true, signal });
      document.addEventListener("pointercancel", stop, { passive: true, signal });
      s.arriving = { card, stop };
      timer = setTimeout(look, REVEAL_AFTER_MS);
    }
    function reveal(card) {
      const host = card.querySelector(".je-tag-host");
      const live = deps.goLive(host);
      if (card === s.revealedCard && !live)
        return;
      s.revealedCard = card;
      try {
        fitReveal(host);
      } finally {
        if (live && host) deps.showNames(host);
      }
    }
    function revealDrawn(ctrl) {
      if (!s.revealedCard?.contains(ctrl.host)) return;
      deps.afterPaint(() => {
        if (s.controllers.get(ctrl.host) === ctrl && s.revealedCard?.contains(ctrl.host) && isRevealed(ctrl.host)) fitReveal(ctrl.host);
      });
    }
    if (typeof document !== "undefined" && document.addEventListener) {
      document.addEventListener("pointerover", onReveal, { passive: true });
      document.addEventListener("focusin", onReveal);
      document.addEventListener("pointerout", (event) => {
        const to = event.relatedTarget instanceof Node ? event.relatedTarget : null;
        if (s.revealedCard && !(to && s.revealedCard.contains(to)))
          s.revealedCard = null;
        const card = event.target instanceof Element ? event.target.closest(".card, .listItem") : null;
        if (!card || to && card.contains(to))
          return;
        deps.restLater(card);
        const host = card.querySelector(".je-tag-host");
        s.lastLeft.host = host;
        s.lastLeft.at = performance.now();
        const ctrl = host && s.uninspected.delete(host) ? s.controllers.get(host) : null;
        if (ctrl)
          deps.inspectLater(ctrl, false);
      }, { passive: true });
    }
    function cardLinkOf(host) {
      const card = host.closest(".card, .listItem");
      const image = card && Array.from(card.querySelectorAll(".cardImageContainer")).find((el) => el.matches(FOCUSABLE));
      if (image)
        return image;
      const around = host.parentElement?.closest(FOCUSABLE);
      if (around)
        return around;
      return card?.querySelector(FOCUSABLE) || null;
    }
    function toggleDescribedBy(el, id, on) {
      const ids = (el.getAttribute("aria-describedby") || "").split(/\s+/).filter((t) => t && t !== id);
      if (on)
        ids.push(id);
      if (ids.length)
        el.setAttribute("aria-describedby", ids.join(" "));
      else
        el.removeAttribute("aria-describedby");
    }
    function describeHidden(ctrl, names) {
      const link = names.length ? cardLinkOf(ctrl.host) : null;
      if (ctrl.described && (ctrl.described !== link || !names.length) && ctrl.moreTip) {
        toggleDescribedBy(ctrl.described, ctrl.moreTip.id, false);
        ctrl.described = null;
      }
      if (!names.length) {
        ctrl.moreTip?.remove();
        ctrl.moreTip = null;
        return;
      }
      let tip = ctrl.moreTip;
      if (!tip || tip.parentElement !== ctrl.host) {
        tip?.remove();
        tip = document.createElement("span");
        tip.className = "je-tag-more-tip";
        tip.id = `je-tag-more-${++s.moreTipSeq}`;
        tip.setAttribute("aria-hidden", "true");
        ctrl.host.appendChild(tip);
        ctrl.moreTip = tip;
      }
      const list = names.join(", ");
      const label = typeof JE.t === "function" ? JE.t("tag_layout_more_tags", { tags: list }) : "";
      const text = label && label !== "tag_layout_more_tags" ? label : list;
      if (tip.textContent !== text)
        tip.textContent = text;
      if (link && link !== ctrl.described) {
        toggleDescribedBy(link, tip.id, true);
        ctrl.described = link;
      }
    }
    return { applyFit, applyChipRows, isRevealed, fitReveal, revealDrawn, cardLinkOf, describeHidden };
  }

  // client/src/features/media-tags/types/quality/compact-quality.ts
  var COMPACT_QUALITY = {
    "Dolby Vision": [
      "DV",
      true
    ],
    "HDR10+": [
      "HDR+",
      true
    ],
    "BluRay": [
      "BD",
      true
    ],
    "Dolby Digital": [
      "DD",
      true
    ],
    "Dolby Digital+": [
      "DD+",
      true
    ],
    "DTS-HD MA": [
      "DTS-HD",
      true
    ],
    "DTS-HD HRA": [
      "DTS-HD",
      true
    ],
    "DTS-HD": [
      "DTS-HD",
      true
    ],
    "Dolby TrueHD": [
      "TrueHD",
      true
    ],
    "Dolby Atmos": [
      "Atmos",
      true
    ],
    "DTS:X": [
      "DTS:X",
      true
    ],
    "ATMOS": [
      "ATMOS",
      false
    ],
    "TRUEHD ATMOS": [
      "ATMOS",
      false
    ],
    "DD+ ATMOS": [
      "ATMOS",
      false
    ],
    "DTS-X": [
      "DTS-X",
      false
    ],
    "TRUEHD": [
      "TRUEHD",
      false
    ],
    "DTS": [
      "DTS",
      false
    ]
  };

  // client/src/features/media-tags/layout/layout-fitting.ts
  var SHAPE_RATIO = 1.2;
  function selectorsOf(list) {
    const out = [""];
    let depth = 0;
    for (const c of list.replace(/\/\*[\s\S]*?\*\//g, "")) {
      if (c === "(" || c === "[") depth++;
      else if (c === ")" || c === "]") depth--;
      if (c === "," && depth === 0) out.push("");
      else out[out.length - 1] += c;
    }
    return out.map((selector) => selector.trim());
  }
  function preserveLegacySizing(css) {
    return css.replace(/([^{}]+)\{([^{}]*)\}/g, (rule, selector, body) => {
      if (!body.includes("--je-tag-scale"))
        return rule;
      const declarations = body.split(";").filter((declaration) => declaration.includes("--je-tag-scale")).join(";") + ";";
      const original = declarations.replace(/calc\((clamp\([^)]*\)|[\d.]+(?:px|rem|em|cqw|vw)) \* var\(--je-tag-scale, 1\)(?: \* var\(--je-tag-gap, 1\))?\)/g, "$1");
      if (original === declarations)
        return rule;
      const scoped = selector.includes(".je-tag-host") ? selector.trim().replace(/\.je-tag-host/g, ".je-tag-host[data-je-legacy]") : selectorsOf(selector).filter((one) => !one.includes("::")).map((one) => `.je-tag-host[data-je-legacy] :is(${one})`).join(", ");
      return scoped ? `${rule}
${scoped} {${original}}` : rule;
    });
  }
  function revealSettings(conf) {
    return conf.density === "compact" ? conf : { ...conf, density: "compact" };
  }
  var FIT_MAX_ROWS = 2;
  var centreRowLimit = (height, offset) => Math.max(0, Math.min(height / 3, height / 2 - offset));
  function shapeOfSize(width, height) {
    return width > 0 && height > 0 && width / height > SHAPE_RATIO ? "landscape" : "portrait";
  }
  function compactQualityLabel(label) {
    const audio = /^(.*) (\d+\.\d+(?:\.\d+)?)$/.exec(label);
    const base = audio?.[1] || label;
    const compact = hasOwn(COMPACT_QUALITY, base) ? COMPACT_QUALITY[base] : void 0;
    if (!compact)
      return label;
    const [text, keepChannels] = compact;
    return text + (audio && keepChannels ? ` ${audio[2]}` : "");
  }
  function chipsThatFit(widths, available, gap, maxRows, moreWidth, rowsOut, moreOut) {
    const fits = (need, room) => need <= room + 0.01;
    const rowOf = [];
    let rows = 0;
    let x = 0;
    for (const w of widths) {
      if (rows === 0 || !fits(x + gap + w, available)) {
        rows++;
        x = w;
      } else
        x += gap + w;
      rowOf.push(rows);
    }
    if (rows <= maxRows && widths.every((w) => fits(w, available))) {
      rowsOut?.push(...rowOf);
      if (moreOut)
        moreOut.row = 0;
      return widths.map(() => true);
    }
    const roomOn = (row2) => row2 === maxRows ? available - gap - moreWidth : available;
    const usable = (w) => fits(w, maxRows === 1 ? roomOn(1) : available);
    let row = 1;
    x = 0;
    let ended = false;
    const shown = widths.map((w) => {
      if (maxRows > 0 && !ended && usable(w)) {
        if (fits(x === 0 ? w : x + gap + w, roomOn(row))) {
          x = x === 0 ? w : x + gap + w;
          rowsOut?.push(row);
          return true;
        }
        if (row < maxRows && x > 0 && fits(w, roomOn(row + 1))) {
          row++;
          x = w;
          rowsOut?.push(row);
          return true;
        }
        ended = true;
      }
      rowsOut?.push(0);
      return false;
    });
    if (moreOut)
      moreOut.row = x === 0 || fits(x + gap + moreWidth, available) ? Math.max(1, row) : row + 1;
    return shown;
  }
  function rowBudget(heights, moreHeight, limit, rowGap) {
    const tallest = [moreHeight, ...heights].filter((h) => h > 0).sort((a, b) => b - a);
    if (!tallest.length)
      return FIT_MAX_ROWS;
    for (let rows = FIT_MAX_ROWS; rows >= 1; rows--) {
      const height = tallest.slice(0, rows).reduce((sum, h) => sum + h, 0) + rowGap * (rows - 1);
      if (height <= limit + 0.01)
        return rows;
    }
    return 0;
  }
  function rowsHeight(shown, rows, heights, moreHeight, gap, moreRow) {
    const tallest = [];
    shown.forEach((on, i) => {
      if (on)
        tallest[(rows[i] ?? 0) - 1] = Math.max(tallest[(rows[i] ?? 0) - 1] || 0, heights[i] ?? 0);
    });
    if (shown.includes(false) && moreRow > 0)
      tallest[moreRow - 1] = Math.max(tallest[moreRow - 1] || 0, moreHeight);
    const used = tallest.filter((h) => h !== void 0);
    return used.reduce((sum, h) => sum + h, 0) + gap * Math.max(0, used.length - 1);
  }

  // client/src/features/media-tags/layout/fit-measure.ts
  var NARROW_CARD_PX = 160;
  var SAME_WIDTH_PX = 0.01;
  function createFitMeasure(s, JE, deps) {
    void JE;
    function holdsGroups(slotEl) {
      return childrenOf(slotEl).some((c) => !!c.dataset.jeGroup || c.classList.contains("je-award-large"));
    }
    function moreChipOf(slotEl) {
      const last = slotEl.lastElementChild;
      return last instanceof HTMLElement && last.classList.contains("je-tag-more") ? last : null;
    }
    function rowSlots(ctrl) {
      const slots = [];
      if (ctrl.outlet && ctrl.outlet.isConnected)
        slots.push(ctrl.outlet);
      const wrapping = ctrl.layout === "bands" ? "bottom" : "hover";
      for (const child of childrenOf(ctrl.host)) {
        if (child.classList.contains("je-tag-slot") && (child.dataset.jeSlot === wrapping || ctrl.layout === "corners" && s.CENTRE_SLOTS.has(child.dataset.jeSlot || ""))) {
          slots.push(child);
        }
      }
      return slots;
    }
    function posterStack(ctrl) {
      const slot = ctrl.layout === "caption" ? ctrl.host.querySelector(':scope > .je-tag-slot[data-je-slot="poster"]') : null;
      return slot ? [slot] : [];
    }
    function slotChips(slotEl) {
      const chips = [];
      for (const child of childrenOf(slotEl)) {
        if (child.dataset.jeGroup)
          chips.push(...childrenOf(child));
      }
      return chips;
    }
    function chipLabel(chip) {
      return chip.getAttribute("title") || chip.getAttribute("alt") || chip.querySelector(".rating-text")?.textContent?.trim() || (chip.textContent || "").trim();
    }
    function rowWidth(slotEl, style) {
      const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const width = parseFloat(style.width);
      if (!Number.isFinite(width))
        return slotEl.clientWidth - pad;
      return style.boxSizing === "border-box" ? width - pad - (parseFloat(style.borderLeftWidth) || 0) - (parseFloat(style.borderRightWidth) || 0) : width;
    }
    function indicatorGapsToMeasure(ctrl) {
      if (ctrl.layout !== "corners" || ctrl.host.dataset.jeLegacy !== "1")
        return null;
      for (const child of childrenOf(ctrl.host)) {
        const slot = child;
        if (!slot.classList.contains("je-tag-slot") || slot.dataset.jeSlot !== "tr")
          continue;
        const items = childrenOf(slot);
        const needs = items.some((el, i) => !!el.dataset.jeIndicatorGap && (i > 0 && !items[i - 1]?.dataset.jeIndicatorGap || !!el.style.getPropertyValue(INDICATOR_BEFORE)));
        return needs ? slot : null;
      }
      return null;
    }
    function needsShape(ctrl) {
      return deps.shapeOfCard(ctrl.host) === null && deps.shapesInUse();
    }
    function scheduleFit(ctrl) {
      deps.watchGlyphs();
      if (s.fitting || !(s.FIT_LAYOUTS.has(ctrl.layout || "") || centreSlots(ctrl).length || cornerLanguageGroups(ctrl).length || indicatorGapsToMeasure(ctrl) || needsShape(ctrl) || needsRadius(ctrl) || largeBox(ctrl)))
        return;
      deps.watchFonts();
      s.pendingFit.add(ctrl);
      deps.unsnap(ctrl);
      watchSize(ctrl.host);
      if (s.fitScheduled)
        return;
      s.fitScheduled = true;
      deps.afterPaint(flushFit);
    }
    const fittedWidths = s.fittedWidths;
    function watchSize(host) {
      if (typeof ResizeObserver !== "function" || fittedWidths.has(host))
        return;
      s.sizeObserver ?? (s.sizeObserver = new ResizeObserver(refitOnSizeChange));
      fittedWidths.set(host, { observed: -1, observedHeight: -1, fitted: -1, fittedHeight: -1, measured: null });
      s.sizeObserver.observe(host);
    }
    function unwatchSize(host) {
      if (!fittedWidths.has(host))
        return;
      fittedWidths.delete(host);
      s.sizeObserver?.unobserve(host);
    }
    function refitOnSizeChange(entries) {
      for (const entry of entries) {
        const host = entry.target;
        if (!(host instanceof HTMLElement))
          continue;
        const ctrl = s.controllers.get(host);
        const sizes = fittedWidths.get(host);
        if (!ctrl || !sizes || !host.isConnected) {
          unwatchSize(host);
          continue;
        }
        const width = entry.contentRect.width;
        const height = entry.contentRect.height;
        if (width <= 0)
          continue;
        if (s.unmeasured.delete(ctrl))
          deps.syncFlow(ctrl, deps.resolveLayout(ctrl));
        sizes.observed = width;
        sizes.observedHeight = height;
        const box = entry.borderBoxSize?.[0];
        sizes.boxWidth = box ? box.inlineSize : void 0;
        sizes.boxHeight = box ? box.blockSize : void 0;
        if (sizes.snapWidth !== void 0 && (Math.abs(width - sizes.snapWidth) >= SNAP_SAME_PX || Math.abs(height - (sizes.snapHeight ?? 0)) >= SNAP_SAME_PX)) {
          sizes.snapWidth = width;
          sizes.snapHeight = height;
          deps.snapAgain(ctrl);
        }
        if (sizes.fitted < 0) {
          sizes.fitted = width;
          sizes.fittedHeight = height;
          continue;
        }
        const measured = sizes.measured;
        sizes.measured = null;
        if (measured && Math.abs(width - measured.width) < 1 && Math.abs(height - measured.height) < 1) {
          sizes.fitted = width;
          sizes.fittedHeight = height;
          continue;
        }
        if (Math.abs(width - sizes.fitted) < SAME_WIDTH_PX && Math.abs(height - sizes.fittedHeight) < SAME_WIDTH_PX)
          continue;
        scheduleFit(ctrl);
      }
    }
    function edgeOf(ctrl) {
      const edge = ctrl.layout === "corners" ? ctrl.host.dataset.jeEdge : void 0;
      return (edge && hasOwn(EDGE_SPACINGS, edge) ? EDGE_SPACINGS[edge] : EDGE_SPACINGS.default) ?? 6;
    }
    function largeBox(ctrl) {
      return ctrl.layout === "corners" ? ctrl.host.querySelector(":scope > .je-tag-slot > .je-award-large") : null;
    }
    function measureAwardLift(ctrl) {
      const box = largeBox(ctrl);
      const slot = box?.parentElement;
      if (!box || !slot?.dataset.jeSlot?.startsWith("b")) return null;
      const bar = ctrl.host.parentElement?.querySelector(".itemProgressBar, .cardProgressBar, .cardProgress")?.getBoundingClientRect();
      return { box, lift: bar?.height ? Math.max(0, ctrl.host.getBoundingClientRect().bottom - bar.top) : 0 };
    }
    function measureCrowded(ctrl) {
      const slot = largeBox(ctrl)?.parentElement;
      if (!slot) return [];
      const host = ctrl.host.getBoundingClientRect();
      return slotChips(slot).map((chip) => {
        const b = chip.getBoundingClientRect();
        return { chip, beyond: b.height > 0 && (b.top < host.top - 1 || b.bottom > host.bottom + 1) };
      });
    }
    function needsRadius(ctrl) {
      return (ctrl.host.dataset.jeEdge === "flush" || !!largeBox(ctrl)) && !ctrl.host.style.getPropertyValue("--je-card-radius");
    }
    function cardRadiusOf(ctrl) {
      const parent = ctrl.host.parentElement;
      const art = parent?.classList.contains("cardScalable") && parent.querySelector(".cardImageContainer") || parent;
      if (!art)
        return "0px";
      const style = getComputedStyle(art);
      return style.borderTopLeftRadius || style.borderRadius.split(" ")[0] || "0px";
    }
    function flushFit() {
      s.fitScheduled = false;
      const list = Array.from(s.pendingFit).filter((c) => c.host.isConnected && s.controllers.get(c.host) === c);
      s.pendingFit.clear();
      if (list.length === 0)
        return;
      s.fitting = true;
      try {
        const widths = list.map((ctrl) => ctrl.host.clientWidth);
        const hostHeights = list.map((ctrl, i) => (widths[i] ?? 0) > 0 ? ctrl.host.clientHeight : 0);
        list.forEach((ctrl, i) => {
          const sizes = fittedWidths.get(ctrl.host);
          if (!sizes)
            return;
          sizes.fitted = (widths[i] ?? 0) > 0 ? sizes.observed : 0;
          sizes.fittedHeight = (widths[i] ?? 0) > 0 ? sizes.observedHeight : 0;
          const moved = (widths[i] ?? 0) > 0 && sizes.observed >= 0 && (Math.abs((widths[i] ?? 0) - sizes.observed) >= 1 || Math.abs((hostHeights[i] ?? 0) - sizes.observedHeight) >= 1);
          sizes.measured = moved ? { width: widths[i] ?? 0, height: hostHeights[i] ?? 0 } : null;
        });
        const heights = list.map((ctrl, i) => needsShape(ctrl) ? hostHeights[i] ?? 0 : 0);
        const radii = list.map((ctrl, i) => (widths[i] ?? 0) > 0 && needsRadius(ctrl) ? cardRadiusOf(ctrl) : null);
        const shown = list.filter((_ctrl, i) => (widths[i] ?? 0) > 0);
        const presented = /* @__PURE__ */ new Set();
        const narrowed = /* @__PURE__ */ new Set();
        list.forEach((ctrl, i) => {
          const narrow = (widths[i] ?? 0) > 0 && (widths[i] ?? 0) < NARROW_CARD_PX;
          if ((widths[i] ?? 0) === 0 || narrow === !!ctrl.narrow)
            return;
          ctrl.narrow = narrow;
          narrowed.add(ctrl);
        });
        list.forEach((ctrl, i) => {
          if (!needsShape(ctrl))
            return;
          const shape = (widths[i] ?? 0) > 0 ? shapeOfSize(widths[i] ?? 0, heights[i] ?? 0) : "portrait";
          const changed = shape !== ctrl.shape;
          ctrl.shape = shape;
          if (changed) {
            deps.presentAll(ctrl);
            presented.add(ctrl);
          }
        });
        for (const ctrl of narrowed) {
          if (ctrl.layout === "bands" && !presented.has(ctrl))
            deps.presentAll(ctrl);
        }
        list.forEach((ctrl, i) => {
          if (typeof radii[i] === "string")
            ctrl.host.style.setProperty("--je-card-radius", radii[i]);
        });
        for (const ctrl of shown)
          prepareFit(ctrl);
        const languages = shown.map(measureCornerLanguages);
        languages.forEach(deps.applyChipRows);
        const lifts = shown.map(measureAwardLift);
        for (const lift of lifts) {
          if (!lift) continue;
          lift.box.toggleAttribute("data-je-lifted", lift.lift > 0);
          lift.box.style.setProperty("--je-award-lift", `${lift.lift}px`);
        }
        const anchors = shown.map(measureAnchors);
        shown.forEach((_ctrl, i) => applyAnchors(anchors[i] || []));
        const plans = shown.map((ctrl, i) => {
          const plan = measureFit(ctrl);
          plan.rows.unshift(...languages[i] || []);
          return plan;
        });
        shown.forEach((ctrl, i) => plans[i] && deps.applyFit(ctrl, plans[i]));
        const crowded = shown.flatMap(measureCrowded);
        for (const { chip, beyond } of crowded) chip.toggleAttribute("data-je-beyond", beyond);
        for (const ctrl of shown)
          deps.awaitImages(ctrl);
      } finally {
        s.fitting = false;
      }
      for (const ctrl of list)
        deps.scheduleSnap(ctrl);
      const bound = new Set(s.genreAfterFit);
      s.genreAfterFit.clear();
      for (const ctrl of list)
        if (ctrl.host.dataset.jeGenreBound && deps.isRevealed(ctrl.host))
          bound.add(ctrl.host);
      for (const host of bound)
        if (host.isConnected)
          deps.fitReveal(host);
    }
    function centreSlots(ctrl) {
      return ctrl.layout === "corners" ? childrenOf(ctrl.host).filter((el) => s.CENTRE_SLOTS.has(el.dataset.jeSlot || "")) : [];
    }
    function measureAnchors(ctrl) {
      const centres = centreSlots(ctrl);
      if (!centres.length)
        return [];
      const conf = deps.resolveLayout(ctrl);
      const gap = 4 * (TAG_SCALES[conf.tagScale] ?? 1) * (TAG_GAPS[conf.tagGap] ?? 1);
      const edge = edgeOf(ctrl);
      const host = ctrl.host.getBoundingClientRect();
      const boxes = {};
      for (const el of childrenOf(ctrl.host)) {
        const slot = el.dataset.jeSlot;
        if (!["tl", "tr", "bl", "br"].includes(slot || ""))
          continue;
        boxes[slot || ""] = childrenOf(el).filter((g) => !!g.dataset.jeGroup).map((g) => g.getBoundingClientRect());
      }
      const width = (slots) => Math.max(edge, ...slots.flatMap((s2) => (boxes[s2] || []).map((b) => s2.endsWith("l") ? b.right - host.left + gap : host.right - b.left + gap)));
      const height = (slots) => Math.max(edge, ...slots.flatMap((s2) => (boxes[s2] || []).map((b) => s2.startsWith("t") ? b.bottom - host.top + gap : host.bottom - b.top + gap)));
      const scalable = ctrl.host.parentElement;
      const progress = scalable?.querySelector(".itemProgressBar, .cardProgressBar, .cardProgress");
      const flush = conf.edge === "flush";
      const bottom = progress ? Math.max(edge, host.bottom - progress.getBoundingClientRect().top + (flush ? 0 : gap)) : edge;
      let top = edge;
      const cornerReserve = width(["tl", "tr"]);
      let topReserve = cornerReserve;
      let overlayBottom = 0;
      const statusRow = flush && centres.find((el) => el.dataset.jeSlot === "tc");
      const overBadges = !!statusRow && !!slotChips(statusRow)[0]?.classList?.contains("status-tag");
      for (const overlay of overBadges ? [] : scalable?.querySelectorAll(".cardIndicators > *, .countIndicator, .playedIndicator") || []) {
        if (flush && overlay.querySelector(".countIndicator, .playedIndicator"))
          continue;
        const b = overlay.getBoundingClientRect();
        if (flush && (!b.width || !b.height))
          continue;
        if (b.bottom <= host.top || b.top >= host.top + host.height / 3)
          continue;
        overlayBottom = Math.max(overlayBottom, b.bottom - host.top + gap);
        const middle = host.left + host.width / 2;
        if (b.left < middle && b.right > middle)
          top = Math.max(top, b.bottom - host.top + gap);
        else
          topReserve = Math.max(topReserve, b.right <= middle ? b.right - host.left + gap : host.right - b.left + gap);
      }
      if (flush) {
        const row = centres.find((el) => el.dataset.jeSlot === "tc");
        const first = row && slotChips(row)[0];
        const firstWidth = first?.getBoundingClientRect().width || 0;
        if (top > 0 || firstWidth > host.width - 2 * topReserve + 0.01) {
          const below = Math.max(overlayBottom, height(["tl", "tr"]));
          if (below + (first?.getBoundingClientRect().height || 0) <= host.height / 2 + 0.01) {
            top = below;
            topReserve = 0;
          }
        } else
          top = 0;
      }
      const crossing = (slots, from, to) => Math.max(0, ...slots.flatMap((s2) => (boxes[s2] || []).filter((b) => b.bottom - host.top > from && b.top - host.top < to).map((b) => s2.endsWith("l") ? b.right - host.left + gap : host.right - b.left + gap)));
      const topRow = top + centreRowLimit(host.height, top);
      const bottomRow = host.height - bottom - centreRowLimit(host.height, bottom);
      topReserve = Math.max(topReserve, crossing(["bl", "br"], top, topRow));
      const bottomReserve = Math.max(width(["bl", "br"]), crossing(["tl", "tr"], bottomRow, host.height - bottom));
      const mark = scalable?.querySelector(".countIndicator, .playedIndicator")?.getBoundingClientRect();
      const markBottom = mark?.height ? mark.bottom - host.top : 0;
      const shiftOf = (el, above, below, highest = above) => {
        const chip = slotChips(el)[0]?.getBoundingClientRect().height || 0;
        const room = Math.max(0, host.height - 2 * Math.max(above, below)), from = (host.height - room) / 2;
        if (chip <= room || highest + chip > host.height - below) return 0;
        return Math.min(Math.max(from, highest), host.height - below - chip) - from;
      };
      return centres.map((el) => {
        const slot = el.dataset.jeSlot;
        const shift = slot === "ml" ? shiftOf(el, height(["tl"]), height(["bl"])) : slot === "mr" ? shiftOf(el, height(["tr"]), height(["br"]), Math.max(height(["tr"]), markBottom)) : 0;
        return { el, top, bottom, shift, reserve: slot === "tc" ? topReserve : slot === "bc" ? bottomReserve : slot === "ml" ? height(["tl", "bl"]) : slot === "mr" ? height(["tr", "br"]) : edge };
      });
    }
    function applyAnchors(anchors) {
      for (const { el, reserve, top, bottom, shift } of anchors) {
        if (shift) el.style.setProperty("--je-anchor-shift", `${shift}px`);
        else el.style.removeProperty("--je-anchor-shift");
        el.style.setProperty("--je-anchor-reserve", `${reserve}px`);
        el.style.setProperty("--je-anchor-top", `${top}px`);
        el.style.setProperty("--je-anchor-bottom", `${bottom}px`);
        el.toggleAttribute("data-je-flush-detached", el.dataset.jeSlot === "tc" && top > 0);
      }
    }
    function cornerLanguageGroups(ctrl) {
      return ctrl.layout === "corners" ? Array.from(ctrl.host.querySelectorAll(':scope > .je-tag-slot > [data-je-group="language"]')).filter((group) => /^[tb][lr]$/.test(group.parentElement?.dataset.jeSlot || "") && group.querySelector(".language-chip") && childrenOf(ctrl.host).some((slot) => slot.dataset.jeSlot === ((group.parentElement?.dataset.jeSlot || "").startsWith("t") ? "tc" : "bc") && slot.querySelector(".rating-tag"))) : [];
    }
    function measureCornerLanguages(ctrl) {
      const rows = [];
      const conf = deps.resolveLayout(ctrl);
      const gap = 4 * (TAG_SCALES[conf.tagScale] ?? 1) * (TAG_GAPS[conf.tagGap] ?? 1);
      const inner = Math.max(0, ctrl.host.clientWidth - 2 * edgeOf(ctrl));
      for (const group of cornerLanguageGroups(ctrl)) {
        const slot = group.parentElement?.dataset.jeSlot || "";
        const centre = childrenOf(ctrl.host).find((el) => el.dataset.jeSlot === (slot.startsWith("t") ? "tc" : "bc"));
        const rating = centre?.querySelector(".rating-tag");
        const centreMore = centre && moreChipOf(centre);
        const more = moreChipOf(group);
        if (!rating || !centreMore || !more)
          continue;
        const chips = childrenOf(group).filter((chip) => chip !== more);
        if (!chips.length)
          continue;
        const rects = chips.map((chip) => chip.getBoundingClientRect());
        const ratingWidth = rating.getBoundingClientRect().width;
        const moreRect = more.getBoundingClientRect();
        const languageMinimum = Math.max(rects[0]?.width || 0, chips.length > 1 ? moreRect.width : 0);
        const fullRoom = (inner - ratingWidth) / 2 - gap;
        const minimum = languageMinimum <= fullRoom ? Math.max(ratingWidth, centreMore.getBoundingClientRect().width) : centreMore.getBoundingClientRect().width;
        const available = Math.max(rects[0]?.width || 0, (inner - minimum) / 2 - gap);
        const height = ctrl.host.clientHeight * 0.9;
        const rowGap = parseFloat(getComputedStyle(group).rowGap) || 0;
        const shown = chipsThatFit(rects.map((rect, i) => i === 0 || rect.width <= available + 0.01 ? rect.height : Infinity), height, rowGap, 1, moreRect.height);
        shown[0] = true;
        rows.push({ slot: group, chips, shown, more: moreRect.width <= available + 0.01 && (rects[0]?.height || 0) + rowGap + moreRect.height <= height });
      }
      return rows;
    }
    function prepareFit(ctrl) {
      ctrl.host.querySelector(':scope > .je-tag-slot[data-je-slot="corner"]')?.style.removeProperty(STACK_LIFT);
      for (const root of [ctrl.host, ctrl.outlet]) {
        root?.querySelectorAll("[data-je-overflow]").forEach((el) => el.removeAttribute("data-je-overflow"));
        root?.querySelectorAll(".je-tag-fit-text").forEach((text) => text.replaceWith(...text.childNodes));
        root?.querySelectorAll("[data-je-fit-width]").forEach((el) => {
          el.removeAttribute("data-je-fit-width");
          el.style.removeProperty("--je-chip-fit-width");
        });
      }
      const languages = cornerLanguageGroups(ctrl);
      for (const slotEl of [...rowSlots(ctrl), ...languages, ...posterStack(ctrl)]) {
        const count = languages.includes(slotEl) ? childrenOf(slotEl).filter((el) => !el.classList.contains("je-tag-more")).length : slotChips(slotEl).length;
        let more = moreChipOf(slotEl) || slotEl.querySelector(":scope > .je-tag-more");
        if (count === 0) {
          more?.remove();
          continue;
        }
        if (!more) {
          more = document.createElement("span");
          more.className = "je-tag-more";
        }
        if (more !== slotEl.lastElementChild)
          slotEl.appendChild(more);
        const text = `+${count}`;
        if (more.textContent !== text)
          more.textContent = text;
      }
    }
    function rowRoom(ctrl, style, slotEl) {
      const raw = style.maxHeight;
      if (slotEl === ctrl.outlet) {
        const height = parseFloat(style.height);
        return height > 0 ? { inside: height, oneRow: height, gap: parseFloat(style.rowGap) || 0 } : null;
      }
      if (!raw || raw === "none")
        return ctrl.layout === "bands" && slotEl.dataset.jeSlot === "bottom" ? bandRoom(ctrl, style) : null;
      let limit = parseFloat(raw);
      if (raw.endsWith("%")) {
        const height = ctrl.host.clientHeight;
        if (!(height > 0))
          return null;
        limit = limit / 100 * height;
      }
      if (!Number.isFinite(limit))
        return null;
      const padTop = parseFloat(style.paddingTop) || 0;
      const padBottom = parseFloat(style.paddingBottom) || 0;
      return { inside: limit - padTop - padBottom, oneRow: limit - padBottom, gap: parseFloat(style.rowGap) || 0 };
    }
    function bandRoom(ctrl, style) {
      const height = ctrl.host.clientHeight;
      const top = ctrl.host.querySelector(':scope > .je-tag-slot[data-je-slot="top"]');
      const bottoms = Array.from(top?.querySelectorAll(":scope > [data-je-group] > *") || []).map((chip) => chip.getBoundingClientRect()).filter((r) => r.height > 0).map((r) => r.bottom);
      if (!(height > 0) || !bottoms.length)
        return null;
      const below = Math.max(...bottoms) - ctrl.host.getBoundingClientRect().top;
      const gap = parseFloat(style.rowGap) || 0;
      const inside = height - (parseFloat(style.paddingBottom) || 0) - below - gap;
      return { inside, oneRow: inside, gap };
    }
    function measureFit(ctrl) {
      const plan = { pillFacts: ctrl.pill ? pillFactsThatFit(ctrl.pill) : -1, rows: measurePosterStack(ctrl), indicator: measureIndicatorGaps(ctrl), stacks: measureStacks(ctrl), lift: measureCornerLift(ctrl) };
      const slots = rowSlots(ctrl);
      const sides = new Map(slots.filter((el) => ["ml", "mr"].includes(el.dataset.jeSlot || "")).map((el) => [el.dataset.jeSlot, slotChips(el).map((chip) => chip.getBoundingClientRect())]));
      const conf = deps.resolveLayout(ctrl);
      const mixedRatingSlots = new Set(cornerLanguageGroups(ctrl).map((group) => (group.parentElement?.dataset.jeSlot || "").startsWith("t") ? "tc" : "bc"));
      const innerWidth = sides.size ? Math.max(0, ctrl.host.clientWidth - 2 * edgeOf(ctrl)) : 0;
      const sideGap = 4 * (TAG_SCALES[conf.tagScale] ?? 1) * (TAG_GAPS[conf.tagGap] ?? 1);
      const half = Math.max(0, (innerWidth - sideGap) / 2);
      for (const slotEl of slots) {
        const chips = slotChips(slotEl);
        const more = moreChipOf(slotEl);
        if (chips.length === 0 || !more)
          continue;
        const style = getComputedStyle(slotEl);
        const vertical = ctrl.layout === "corners" && ["ml", "mr"].includes(slotEl.dataset.jeSlot || "");
        const opposite = sides.get(slotEl.dataset.jeSlot === "ml" ? "mr" : "ml") || [];
        const oppositeWidth = Math.min(half, Math.max(0, ...opposite.map((rect) => rect.width)));
        const available = vertical ? Math.max(0, Math.min(opposite.length ? half : innerWidth, innerWidth - oppositeWidth - sideGap)) : rowWidth(slotEl, style);
        const gap = parseFloat(style.columnGap) || 0;
        const rects = chips.map((chip) => chip.getBoundingClientRect());
        const widths = rects.map((r) => r.width);
        const moreRect = more.getBoundingClientRect();
        if (!(available > 0) && ctrl.layout !== "corners") {
          plan.rows.push({ slot: slotEl, chips, shown: chips.map(() => true), more: true });
          continue;
        }
        if (ctrl.layout === "corners") {
          const measured = parseFloat(slotEl.style.getPropertyValue("--je-anchor-reserve"));
          const reserve = Number.isFinite(measured) ? measured : edgeOf(ctrl);
          const offset = parseFloat(slotEl.style.getPropertyValue(slotEl.dataset.jeSlot === "tc" ? "--je-anchor-top" : "--je-anchor-bottom"));
          const limit = Math.max(0, vertical ? ctrl.host.clientHeight - 2 * reserve : ["tc", "bc"].includes(slotEl.dataset.jeSlot || "") ? centreRowLimit(ctrl.host.clientHeight, Number.isFinite(offset) ? offset : reserve) : ctrl.host.clientHeight / 3);
          if (!vertical && ctrl.host.clientHeight > 0 && available < moreRect.width - 0.01) {
            plan.rows.push({ slot: slotEl, chips, shown: chips.map(() => false), more: false });
            continue;
          }
          const heights2 = rects.map((r) => r.height);
          const rowGap = parseFloat(style.rowGap) || 0;
          let shown2 = null;
          let fittedRows = [];
          let fittedMoreRow = 0;
          const ratingFirst = mixedRatingSlots.has(slotEl.dataset.jeSlot || "") && !!chips[0]?.matches(".rating-tag");
          const fitWidths = widths.map((width, i) => i === 0 && !ratingFirst ? Math.min(width, Math.max(0, available)) : width);
          if (vertical) {
            shown2 = chipsThatFit(heights2.map((height, i) => (fitWidths[i] ?? 0) <= available + 0.01 ? height : Infinity), limit, rowGap, 1, moreRect.height);
          } else {
            const rows = [], moreRow = { row: 0 };
            const budget2 = rowBudget(heights2, moreRect.height, limit, rowGap);
            if (budget2 > 0) {
              shown2 = chipsThatFit(fitWidths, available, gap, budget2, moreRect.width, rows, moreRow);
              fittedRows = rows;
              fittedMoreRow = moreRow.row;
            }
          }
          if (!shown2?.[0] && !ratingFirst) {
            shown2 = chips.map((_, i) => i === 0);
            fittedRows = chips.map((_, i) => i === 0 ? 1 : 0);
            fittedMoreRow = 2;
          }
          if (!shown2)
            shown2 = chips.map(() => false);
          const moreFits = vertical ? (shown2.some(Boolean) ? (heights2[0] ?? 0) + rowGap : 0) + moreRect.height <= limit : rowsHeight(shown2, fittedRows, heights2, moreRect.height, rowGap, fittedMoreRow) <= limit;
          plan.rows.push({
            slot: slotEl,
            chips,
            shown: shown2,
            fittedRows,
            fittedMoreRow,
            width: vertical ? available : void 0,
            firstWidth: !ratingFirst && (widths[0] ?? 0) > available ? Math.max(0, available) : void 0,
            more: moreFits && limit >= moreRect.height && available >= moreRect.width
          });
          continue;
        }
        const room = rowRoom(ctrl, style, slotEl);
        if (!room) {
          plan.rows.push({ slot: slotEl, chips, shown: chipsThatFit(widths, available, gap, FIT_MAX_ROWS, moreRect.width), more: true });
          continue;
        }
        const heights = rects.map((r) => r.height);
        let budget = rowBudget(heights, moreRect.height, room.inside, room.gap);
        if (budget === 0 && Math.max(moreRect.height, ...heights) <= room.oneRow + 0.01)
          budget = 1;
        const shown = chipsThatFit(widths, available, gap, budget, moreRect.width);
        plan.rows.push(budget > 0 ? { slot: slotEl, chips, shown, more: true } : { slot: slotEl, chips, shown: chips.map(() => false), more: false });
      }
      return plan;
    }
    function measurePosterStack(ctrl) {
      const slot = posterStack(ctrl)[0];
      const more = slot && moreChipOf(slot);
      if (!more)
        return [];
      const height = ctrl.host.clientHeight;
      const chips = slotChips(slot);
      const top = ctrl.host.getBoundingClientRect().top;
      const bottoms = chips.map((chip) => chip.getBoundingClientRect().bottom - top);
      const limit = height - STACK_INSET;
      if (!(height > 0) || bottoms.every((bottom) => bottom <= limit + 0.01))
        return [{ slot, chips, shown: chips.map(() => true), more: true }];
      const room = limit - more.getBoundingClientRect().height - (parseFloat(getComputedStyle(slot).rowGap) || 0);
      let fits = true;
      return [{ slot, chips, shown: bottoms.map((bottom) => fits = fits && bottom <= room + 0.01), more: true }];
    }
    function measureStacks(ctrl) {
      const slots = s.STACK_SLOTS[ctrl.layout || ""];
      if (!slots)
        return [];
      const width = Math.max(0, ctrl.host.clientWidth - 2 * STACK_INSET);
      const out = [];
      for (const slot of childrenOf(ctrl.host)) {
        if (!slots.includes(slot.dataset.jeSlot || ""))
          continue;
        for (const group of childrenOf(slot)) {
          if (!group.dataset.jeGroup)
            continue;
          for (const chip of childrenOf(group)) {
            if (chip.getBoundingClientRect().width > width + 0.01)
              out.push({ chip, width });
          }
        }
      }
      return out;
    }
    function measureCornerLift(ctrl) {
      if (ctrl.layout !== "minimal")
        return null;
      const slots = childrenOf(ctrl.host);
      const corner = slots.find((el) => el.dataset.jeSlot === "corner");
      if (!corner)
        return null;
      const dots = slots.find((el) => el.dataset.jeSlot === "dots")?.getBoundingClientRect();
      const chipRects = (slot) => Array.from(slot?.querySelectorAll(":scope > [data-je-group] > *") || []).map((chip) => ({ chip, r: chip.getBoundingClientRect() })).filter(({ r }) => r.width > 0);
      const chips = chipRects(corner);
      const conf = deps.resolveLayout(ctrl);
      const gap = 4 * (TAG_SCALES[conf.tagScale] ?? 1) * (TAG_GAPS[conf.tagGap] ?? 1);
      const meets = !!dots?.width && chips.some(({ r }) => r.left < dots.right + gap && r.top < dots.bottom && r.bottom > dots.top);
      const lift = meets ? Math.max(0, corner.getBoundingClientRect().bottom - dots.top + gap) : 0;
      const host = ctrl.host.getBoundingClientRect();
      if (!(ctrl.host.clientHeight > 0))
        return { slot: corner, lift, hidden: [] };
      const ceiling = host.top + STACK_INSET;
      const above = chipRects(slots.find((el) => el.dataset.jeSlot === "top")).map(({ r }) => r);
      const hidden = [];
      for (const { chip, r } of chips.sort((a, b) => b.r.bottom - a.r.bottom)) {
        const top = r.top - lift;
        if (hidden.length || top < ceiling - 0.01 || above.some((t) => r.left < t.right && r.right > t.left && top < t.bottom + gap - 0.01))
          hidden.push(chip);
      }
      return { slot: corner, lift, hidden };
    }
    function measureIndicatorGaps(ctrl) {
      const slot = indicatorGapsToMeasure(ctrl);
      if (!slot)
        return [];
      const items = childrenOf(slot);
      const top = slot.getBoundingClientRect().top;
      const gap = parseFloat(getComputedStyle(slot).rowGap) || 0;
      const out = [];
      items.forEach((el, i) => {
        if (!el.dataset.jeIndicatorGap)
          return;
        const prev = items[i - 1];
        out.push({ el, before: !prev || prev.dataset.jeIndicatorGap ? null : Math.max(0, prev.getBoundingClientRect().bottom + gap - top) });
      });
      return out;
    }
    function pillFactsThatFit(pill) {
      const facts = Array.from(pill.querySelectorAll(".je-tag-pill-fact"));
      const excess = pill.scrollWidth - pill.clientWidth;
      let keep = facts.length;
      let freed = 0;
      while (keep > 1 && freed < excess - 0.5) {
        const fact = facts[keep - 1];
        if (!fact)
          break;
        const sep = fact.previousElementSibling;
        freed += fact.getBoundingClientRect().width + (sep ? sep.getBoundingClientRect().width : 0);
        keep--;
      }
      return keep;
    }
    function prepareFitText(first) {
      const chip = first.matches(".awards-link, .language-link") ? first.firstElementChild : first;
      if (!chip)
        return;
      if (chip.matches(".status-tag, .quality-overlay-label, .age-rating-tag, .je-logo-text")) {
        const text = document.createElement("span");
        text.className = "je-tag-fit-text";
        text.append(...chip.childNodes);
        chip.append(text);
      } else if (chip.matches(".language-chip")) {
        for (const node of Array.from(chip.childNodes)) {
          if (node.nodeType !== 3)
            continue;
          const text = document.createElement("span");
          text.className = "je-tag-fit-text";
          node.replaceWith(text);
          text.append(node);
        }
      }
    }
    return { holdsGroups, moreChipOf, posterStack, chipLabel, scheduleFit, unwatchSize, flushFit, prepareFitText, watchSize, edgeOf };
  }

  // client/src/features/media-tags/layout/flow.ts
  var FLOW_LAYOUTS = /* @__PURE__ */ new Set(["corners", "bands", "caption"]);
  var classOf = (el) => el.getAttribute("class") || "";
  function createFlow(s, JE, deps) {
    let flowSupport = null;
    let flowAllowed = null;
    let namesFloat = null;
    function flowSupported() {
      if (flowSupport === null) {
        const css = typeof CSS !== "undefined" && typeof CSS.supports === "function" ? CSS : null;
        flowSupport = !!css && css.supports("container-type", "size") && css.supports("max-height", "1cqh") && css.supports("overflow", "clip");
      }
      return flowSupport;
    }
    function flowAllowedByPage() {
      if (flowAllowed === null) {
        let value = "";
        try {
          value = getComputedStyle(document.documentElement).getPropertyValue("--je-tag-flow");
        } catch {
          value = "";
        }
        flowAllowed = String(value || "").trim().toLowerCase() !== "off";
      }
      return flowAllowed;
    }
    function genreNamesFloat(host) {
      if (namesFloat === null) {
        const name = host.querySelector(".genre-tag > .genre-text");
        if (!name) return true;
        let position = "";
        try {
          position = getComputedStyle(name).position;
        } catch {
          position = "";
        }
        namesFloat = position !== "static" && position !== "relative";
      }
      return namesFloat;
    }
    function flowFor(ctrl, conf, read = true) {
      if (!deps.api.restingFlow || !FLOW_LAYOUTS.has(conf.layout) || !flowSupported()) return false;
      if (flowAllowed === null && !read) return null;
      if (!flowAllowedByPage()) return false;
      if (conf.layout === "corners" && conf.edge === "flush") return false;
      const host = ctrl.host;
      if (!host.closest(".card, .listItem")) return false;
      const blur = host.dataset.jeBlur === "1";
      let names = false;
      for (const child of host.children) {
        if (!child.classList.contains("je-tag-slot") || !(child instanceof HTMLElement)) continue;
        if (s.CENTRE_SLOTS.has(child.dataset.jeSlot || "")) return false;
        if (child.querySelector(".language-flag-partial, .je-award-large")) return false;
        if (blur && child.querySelector(".status-tag")) return false;
        if (!names && child.querySelector(".genre-tag")) names = true;
      }
      if (!names) return true;
      if (namesFloat === null && !read) return null;
      return genreNamesFloat(host);
    }
    let flowSheets = -1;
    let reprobeQueued = false;
    function afterPaint(fn) {
      if (typeof JE.core.dom?.afterNextPaint === "function") JE.core.dom.afterNextPaint(fn);
      else requestAnimationFrame(fn);
    }
    function forgetPageCss() {
      flowAllowed = null;
      namesFloat = null;
      s.flowVerdicts.clear();
      s.flowAlike.clear();
      s.flowEpoch++;
    }
    function noteSheets() {
      const sheets = document.styleSheets ? document.styleSheets.length : 0;
      if (sheets === flowSheets) return;
      const first = flowSheets < 0;
      flowSheets = sheets;
      if (!first) queueReprobe();
    }
    function awaitSize(ctrl) {
      s.unmeasured.add(ctrl);
      deps.watchSize(ctrl.host);
    }
    function queueReprobe() {
      if (reprobeQueued) return;
      reprobeQueued = true;
      afterPaint(() => {
        reprobeQueued = false;
        reprobe();
      });
    }
    function reprobe() {
      forgetPageCss();
      for (const el of document.querySelectorAll(".je-tag-host")) {
        const ctrl = s.controllers.get(el);
        if (!ctrl || !ctrl.layout) continue;
        ctrl.layered.clear();
        deps.queueFlow(ctrl);
      }
    }
    const OWN_Z_INDEX = {
      [s.CONTAINER_CLASS.quality]: "100",
      [s.CONTAINER_CLASS.genre]: "101",
      [s.CONTAINER_CLASS.language]: "101",
      [s.CONTAINER_CLASS.rating]: "10",
      [s.CONTAINER_CLASS.ageRating]: "10",
      [s.CONTAINER_CLASS.status]: "10",
      [s.CONTAINER_CLASS.logos]: "10",
      [s.CONTAINER_CLASS.custom]: "10"
    };
    function flowContext(ctrl, conf) {
      const card = ctrl.host.closest(".card, .listItem");
      const page = ctrl.host.closest(".page, .mainAnimatedPage");
      const indicators = card ? card.querySelector(".cardIndicators") : null;
      return `${page ? page.id || classOf(page) : ""}|${card ? classOf(card) : ""}|${card ? card.getAttribute("data-type") || "" : ""}|${indicators ? Array.from(indicators.children, classOf).join(",") : ""}|${conf.layout}|${conf.legacy ? 1 : 0}|${deps.edgeOf(ctrl)}|${conf.tagScale}|${conf.tagGap}`;
    }
    function slotKinds(ctrl, conf) {
      const context = flowContext(ctrl, conf);
      const kinds = [];
      for (const child of ctrl.host.children) {
        if (!child.classList.contains("je-tag-slot") || !(child instanceof HTMLElement)) continue;
        kinds.push([child, `${context}|${child.dataset.jeSlot || ""}|${Array.from(child.children, classOf).join(",")}`]);
      }
      return kinds;
    }
    const imageWaits = /* @__PURE__ */ new WeakMap();
    const settledImages = /* @__PURE__ */ new WeakSet();
    function imagesLoading(slot) {
      for (const img of slot.querySelectorAll("img")) if (!img.complete && !img.closest("[data-je-overflow]")) return true;
      return false;
    }
    function awaitImages(ctrl) {
      const host = ctrl.host;
      const unsettled = Array.from(host.querySelectorAll("img")).filter((img) => !img.complete || img.naturalWidth === 0 && !settledImages.has(img));
      if (!unsettled.length) return;
      const known = imageWaits.get(ctrl);
      if (known) {
        for (const img of unsettled) known.waiting.add(img);
        return;
      }
      const waiting = new Set(unsettled);
      const settled = (event) => {
        if (event.target) settledImages.add(event.target);
        for (const img of waiting) if (img === event.target || !host.contains(img)) waiting.delete(img);
        if (!waiting.size) endImageWait(ctrl);
        if (!host.isConnected || !ctrl.layout) return;
        syncFlow(ctrl, deps.resolveLayout(ctrl));
        deps.refitCard(ctrl);
      };
      host.addEventListener("load", settled, true);
      host.addEventListener("error", settled, true);
      imageWaits.set(ctrl, {
        waiting,
        stop: () => {
          host.removeEventListener("load", settled, true);
          host.removeEventListener("error", settled, true);
        }
      });
    }
    function endImageWait(ctrl) {
      imageWaits.get(ctrl)?.stop();
      imageWaits.delete(ctrl);
    }
    function measurableKinds(ctrl, conf) {
      const kinds = slotKinds(ctrl, conf);
      const ready = kinds.filter(([slot]) => !imagesLoading(slot));
      if (ready.length < kinds.length) awaitImages(ctrl);
      return ready;
    }
    function laidOutAlike(ctrl, conf) {
      let known = true;
      let differs = false;
      let kinds = "";
      for (const [, key] of slotKinds(ctrl, conf)) {
        kinds += `${key}
`;
        const alike = s.flowAlike.get(key);
        if (alike === false) differs = true;
        if (alike === void 0) known = false;
      }
      ctrl.kinds = kinds;
      if (differs) return false;
      return known ? true : null;
    }
    function styleReader(el) {
      try {
        if (typeof el.computedStyleMap === "function") {
          const map = el.computedStyleMap();
          return (property) => {
            try {
              const value = map.get(property);
              return value === null || value === void 0 ? "" : String(value);
            } catch {
              return "";
            }
          };
        }
        const cs = getComputedStyle(el);
        return (property) => cs.getPropertyValue(property);
      } catch {
        return null;
      }
    }
    function layeredByPage(el) {
      const read = styleReader(el);
      if (!read) return false;
      const off = (property, none) => {
        const value = read(property);
        return !!value && value !== none;
      };
      if (off("position", "static") || off("transform", "none") || off("translate", "none") || off("rotate", "none") || off("scale", "none") || off("opacity", "1") || off("filter", "none") || off("backdrop-filter", "none") || off("mix-blend-mode", "normal") || off("clip-path", "none") || off("mask-image", "none") || off("perspective", "none") || off("will-change", "auto") || off("isolation", "auto") || /paint|layout|strict|content/.test(read("contain") || "")) return true;
      const z = read("z-index");
      return !!z && z !== "auto" && z !== OWN_Z_INDEX[el.classList[0] ?? ""];
    }
    const inspected = /* @__PURE__ */ new WeakMap();
    const inspectTimers = /* @__PURE__ */ new WeakMap();
    function layeredFlow(ctrl, conf, read, fresh) {
      const host = ctrl.host;
      let context = "";
      let unknown = false;
      const look = (el, where, passing = false) => {
        if (!context) context = flowContext(ctrl, conf);
        const key = `${context}|${where}|${el.tagName}|${classOf(el)}`;
        let layered = s.flowVerdicts.get(key);
        if (layered === void 0) {
          if (!read || passing) {
            unknown = true;
            if (fresh && !passing) fresh.add(key);
            return false;
          }
          layered = layeredByPage(el);
          s.flowVerdicts.set(key, layered);
          s.flowCounters.inspections++;
        }
        if (layered && el instanceof HTMLElement) ctrl.layered.add(el);
        return true;
      };
      const hides = deps.hidesOnHover(host);
      let hovered = false;
      if (hides) {
        try {
          hovered = !!host.closest(".card, .listItem")?.matches(":hover");
        } catch {
          hovered = false;
        }
      }
      const easingBack = hides && !hovered && s.lastLeft.host === host && performance.now() - s.lastLeft.at < REST_AFTER_MS;
      let fading = false;
      for (const child of host.children) {
        if (!child.classList.contains("je-tag-slot") || !(child instanceof HTMLElement)) continue;
        const slot = child.dataset.jeSlot || "";
        if (inspected.get(child) !== `${s.flowEpoch}`) {
          if (look(child, `${slot}|slot`, hovered || easingBack)) inspected.set(child, `${s.flowEpoch}`);
          else if (hovered || easingBack) fading = true;
        }
        for (const node of child.children) {
          const parts = node.getElementsByTagName("*");
          const stamp = `${s.flowEpoch}:${parts.length}`;
          if (inspected.get(node) === stamp) continue;
          const group = (node instanceof HTMLElement ? node.dataset.jeGroup : "") || classOf(node);
          let seen = look(node, `${slot}|${group}`);
          for (const part of Array.from(parts)) {
            if (part.namespaceURI !== "http://www.w3.org/1999/xhtml" && part.localName !== "svg") continue;
            if (part.classList.contains("genre-text")) continue;
            let chip = part;
            while (chip.parentElement && chip.parentElement !== node) chip = chip.parentElement;
            if (!look(part, `${slot}|${group}|${chip === part ? "" : classOf(chip)}`)) seen = false;
          }
          if (seen) inspected.set(node, stamp);
        }
      }
      if (fading) inspectLater(ctrl, hovered);
      if (ctrl.layered.size > 0) return true;
      return unknown ? null : false;
    }
    function inspectLater(ctrl, hovered) {
      const host = ctrl.host;
      if (hovered) {
        s.uninspected.add(host);
        return;
      }
      if (inspectTimers.has(host)) return;
      inspectTimers.set(host, setTimeout(() => {
        inspectTimers.delete(host);
        if (host.isConnected && s.controllers.get(host) === ctrl && ctrl.layout) syncFlow(ctrl, deps.resolveLayout(ctrl));
      }, REST_AFTER_MS));
    }
    function decideFlow(ctrl, conf) {
      const host = ctrl.host;
      const alike = laidOutAlike(ctrl, conf);
      const eligible = flowFor(ctrl, conf, false);
      if (eligible !== true) return eligible;
      for (const el of ctrl.layered) if (!host.contains(el)) ctrl.layered.delete(el);
      if (ctrl.layered.size > 0) return false;
      if (alike !== true) return alike;
      if (!host.dataset.jeLive && deps.notAtRest(host)) host.dataset.jeLive = "1";
      else if (host.dataset.jeLive && !s.restTimers.has(host) && s.lingering !== host && !deps.notAtRest(host)) delete host.dataset.jeLive;
      if (host.dataset.jeLive) return true;
      const layered = layeredFlow(ctrl, conf, false);
      return layered === null ? null : !layered;
    }
    function markFlow(ctrl, flow, measure = false) {
      const host = ctrl.host;
      if (flow !== (host.dataset.jeFlow === "1")) {
        if (flow) host.dataset.jeFlow = "1";
        else delete host.dataset.jeFlow;
        if (measure && deps.snapSupported()) s.pendingSnap.add(ctrl);
      }
      if (flow) ctrl.flowKinds = ctrl.kinds;
    }
    function syncFlow(ctrl, conf) {
      const host = ctrl.host;
      noteSheets();
      const flow = decideFlow(ctrl, conf);
      if (flow !== null) {
        markFlow(ctrl, flow);
        return;
      }
      deps.queueFlow(ctrl);
      if (host.dataset.jeFlow === "1" && ctrl.flowKinds === ctrl.kinds) return;
      markFlow(ctrl, false);
    }
    return {
      afterPaint,
      forgetPageCss,
      flowFor,
      syncFlow,
      decideFlow,
      markFlow,
      layeredFlow,
      measurableKinds,
      awaitSize,
      awaitImages,
      endImageWait,
      imagesLoading,
      queueReprobe,
      inspectLater
    };
  }

  // client/src/features/media-tags/layout/flow-idle.ts
  var ALIKE_PX = 0.1;
  var FLOW_IDLE_TIMEOUT_MS = 2e3;
  var IDLE_SLICE_MS = 12;
  var IDLE_SLICE_MIN_CARDS = 2;
  var IDLE_SLICE_MAX_CARDS = 48;
  var IDLE_LIGHT_CARD = 0.25;
  var IDLE_NEXT_TIMEOUT_MS = 500;
  var SCROLL_WAIT_MS = 300;
  var SCROLL_WAIT_MAX_MS = 6e3;
  function createFlowIdle(s, JE, deps) {
    let alikeScheduled = false;
    let flowQueued = 0;
    let flowSeen = 0;
    let putOffAt = 0;
    let idleMsPerCard = 1.5;
    function queueFlow(ctrl) {
      s.pendingAlike.add(ctrl);
      queueIdle();
    }
    function queueIdle() {
      flowQueued++;
      scheduleAlike();
    }
    function scheduleAlike(next = false) {
      if (alikeScheduled) return;
      alikeScheduled = true;
      flowSeen = flowQueued;
      if (typeof requestIdleCallback === "function") requestIdleCallback((deadline) => flushIdle(deadline), { timeout: next ? IDLE_NEXT_TIMEOUT_MS : FLOW_IDLE_TIMEOUT_MS });
      else setTimeout(() => flushIdle(), next ? 16 : 200);
    }
    function waitsForScroll() {
      const now = performance.now();
      if (!JE.core.ui?.isScrolling()) putOffAt = 0;
      else if (!putOffAt || now - putOffAt < SCROLL_WAIT_MAX_MS) {
        putOffAt || (putOffAt = now);
        alikeScheduled = true;
        setTimeout(() => {
          alikeScheduled = false;
          scheduleAlike();
        }, SCROLL_WAIT_MS);
        return true;
      }
      return false;
    }
    function idleSliceRoom(deadline) {
      let room = IDLE_SLICE_MS;
      try {
        if (deadline && deadline.didTimeout) room = IDLE_SLICE_MS / 2;
        else if (deadline && typeof deadline.timeRemaining === "function") room = Math.min(IDLE_SLICE_MS, deadline.timeRemaining());
      } catch {
      }
      return room;
    }
    function idleSliceCards(room) {
      return Math.max(IDLE_SLICE_MIN_CARDS, Math.min(IDLE_SLICE_MAX_CARDS, Math.floor(room / Math.max(idleMsPerCard, 0.05))));
    }
    function flushIdle(deadline) {
      alikeScheduled = false;
      if (waitsForScroll()) return;
      if (flowQueued !== flowSeen) {
        scheduleAlike();
        return;
      }
      const began = performance.now();
      const room = idleSliceRoom(deadline);
      for (; ; ) {
        const started = performance.now();
        const worked = idleSlice(idleSliceCards(room - (started - began)));
        if (worked > 0) idleMsPerCard = idleMsPerCard * 0.5 + (performance.now() - started) / worked * 0.5;
        const more = s.pendingAlike.size > 0 || s.pendingFreed.size > 0 || s.pendingSnap.size > 0 && deps.snapReady();
        if (!more) {
          putOffAt = 0;
          return;
        }
        if (worked > 0 || performance.now() - began >= room) break;
      }
      scheduleAlike(true);
    }
    function idleSlice(count) {
      const snapping = s.pendingSnap.size > 0 && deps.snapReady();
      const measuring = [];
      const deciding = [];
      const freed = [];
      let taken = 0;
      if (snapping) {
        for (const ctrl of s.pendingSnap) {
          if (taken >= count) break;
          measuring.push(ctrl);
          if (s.pendingAlike.has(ctrl)) {
            deciding.push(ctrl);
            taken += 1;
          } else taken += IDLE_LIGHT_CARD;
        }
      }
      for (const ctrl of s.pendingAlike) {
        if (taken >= count) break;
        if (snapping && s.pendingSnap.has(ctrl)) continue;
        deciding.push(ctrl);
        taken += 1;
      }
      for (const ctrl of s.pendingFreed) {
        if (taken >= count) break;
        freed.push(ctrl);
        taken += IDLE_LIGHT_CARD;
      }
      for (const ctrl of measuring) s.pendingSnap.delete(ctrl);
      for (const ctrl of deciding) {
        s.pendingAlike.delete(ctrl);
        s.pendingFreed.delete(ctrl);
      }
      for (const ctrl of freed) s.pendingFreed.delete(ctrl);
      const measuredBefore = s.snapCounters.cards;
      const plans = measuring.length ? deps.measureSnap(measuring) : null;
      const measured = s.snapCounters.cards - measuredBefore;
      const decided = flushAlike(deciding);
      let marked = 0;
      for (const ctrl of freed) {
        if (!ctrl.host.isConnected || s.controllers.get(ctrl.host) !== ctrl || !ctrl.layout || ctrl.host.dataset.jeFlow === "1") continue;
        if (deps.decideFlow(ctrl, deps.resolveLayout(ctrl)) === true) {
          deps.markFlow(ctrl, true, true);
          marked++;
        }
      }
      if (plans) deps.applySnap(plans);
      return decided + IDLE_LIGHT_CARD * (Math.max(0, measured - decided) + marked);
    }
    function boxesOf(host, slots, positioned) {
      const origin = host.getBoundingClientRect();
      return slots.map(([slot]) => {
        const boxes = [];
        const add = (el) => {
          const r = el.getBoundingClientRect();
          boxes.push(r.left - origin.left, r.top - origin.top, r.width, r.height);
        };
        add(slot);
        for (const node of slot.children) {
          if (positioned && (node.classList.contains(s.CONTAINER_CLASS.quality) || node.classList.contains(s.CONTAINER_CLASS.language))) {
            let cs;
            try {
              cs = getComputedStyle(node);
            } catch {
              cs = null;
            }
            if (cs && (cs.overflowX && cs.overflowX !== "hidden" || cs.overflowY && cs.overflowY !== "hidden")) return null;
          }
          add(node);
          for (const chip of node.children) add(chip);
        }
        return boxes;
      });
    }
    function askBrowser(probes) {
      if (!probes.length) return;
      const marked = probes.map((probe) => probe.host.dataset.jeFlow === "1");
      const flip = (host, flow) => {
        if (flow) host.dataset.jeFlow = "1";
        else delete host.dataset.jeFlow;
      };
      const first = probes.map((probe, i) => boxesOf(probe.host, probe.slots, !marked[i]));
      probes.forEach((probe, i) => {
        if (marked[i] && probe.ctrl) deps.layeredFlow(probe.ctrl, probe.conf, true);
      });
      probes.forEach((probe, i) => flip(probe.host, !marked[i]));
      const second = probes.map((probe, i) => boxesOf(probe.host, probe.slots, !!marked[i]));
      probes.forEach((probe, i) => {
        if (!marked[i] && probe.ctrl) deps.layeredFlow(probe.ctrl, probe.conf, true);
      });
      probes.forEach((probe, i) => {
        probe.slots.forEach(([, key], k) => {
          const a = first[i]?.[k], b = second[i]?.[k];
          s.flowAlike.set(key, !!a && !!b && a.length === b.length && a.every((value, at) => Math.abs(value - (b[at] ?? NaN)) <= ALIKE_PX));
        });
        flip(probe.host, !!marked[i]);
        s.flowCounters.probes += probe.slots.length;
      });
    }
    function flushAlike(cards) {
      if (!cards) {
        cards = Array.from(s.pendingAlike);
        s.pendingAlike.clear();
      }
      const list = cards.filter((c) => c.host.isConnected && s.controllers.get(c.host) === c && c.layout);
      const probes = [];
      const claimed = /* @__PURE__ */ new Set();
      const deciding = [];
      for (const ctrl of list) {
        const host = ctrl.host;
        const waits = !!host.dataset.jeLive || !(host.clientWidth > 0);
        if (waits) {
          if (deps.decideFlow(ctrl, deps.resolveLayout(ctrl)) === true) deps.markFlow(ctrl, true, true);
          else if (!host.dataset.jeLive) deps.awaitSize(ctrl);
          continue;
        }
        const conf = deps.resolveLayout(ctrl);
        deciding.push([ctrl, conf]);
        if (deps.flowFor(ctrl, conf, true) !== true) continue;
        const slots = deps.measurableKinds(ctrl, conf).filter(([, key]) => !s.flowAlike.has(key) && !claimed.has(key));
        for (const [, key] of slots) claimed.add(key);
        const fresh = /* @__PURE__ */ new Set();
        deps.layeredFlow(ctrl, conf, false, fresh);
        let inspect = false;
        for (const key of fresh) if (!claimed.has(key)) {
          claimed.add(key);
          inspect = true;
        }
        if (slots.length || inspect) probes.push({ host, slots, ctrl: inspect ? ctrl : null, conf });
      }
      askBrowser(probes);
      for (const [ctrl, conf] of deciding) {
        const flow = deps.decideFlow(ctrl, conf);
        if (flow !== null) deps.markFlow(ctrl, flow, true);
      }
      if (!probes.length) return deciding.length;
      for (const el of document.querySelectorAll(".je-tag-host:not([data-je-flow])")) {
        const ctrl = s.controllers.get(el);
        if (!ctrl || !ctrl.layout || s.pendingAlike.has(ctrl) || s.pendingFreed.has(ctrl)) continue;
        if (deps.decideFlow(ctrl, deps.resolveLayout(ctrl)) === true) s.pendingFreed.add(ctrl);
      }
      return deciding.length;
    }
    return {
      queueFlow,
      queueIdle,
      flushAlike,
      /** What the idle pass still has to do, and what a card costs a slice (performance checks). */
      idleStats: () => ({ waiting: s.pendingAlike.size + s.pendingFreed.size + s.pendingSnap.size, msPerCard: idleMsPerCard })
    };
  }

  // client/src/features/media-tags/layout/fonts-refit.ts
  var FONTS_SETTLE_MS = 150;
  var GLYPH_FONTS = { outlined: "JE Material Symbols Outlined", rounded: "JE Material Symbols Rounded" };
  var GLYPH_FAMILIES = new Set(Object.values(GLYPH_FONTS));
  var familyOf = (face) => face.family.replace(/["']/g, "");
  function noteGlyphs() {
    try {
      const all = Object.entries(GLYPH_FONTS), here = all.filter(([, family]) => Array.from(document.fonts).some((face) => face.status === "loaded" && familyOf(face) === family)).map(([word]) => word);
      const root = document.documentElement, words = here.join(" ");
      if (words && root.dataset.jeGlyphs !== words) root.dataset.jeGlyphs = words;
      return here.length === all.length;
    } catch {
      return false;
    }
  }
  function unicodeRanges(text) {
    const ranges = [];
    for (const part of String(text || "U+0-10FFFF").split(",")) {
      const found = /U\+([0-9a-f?]+)(?:-([0-9a-f]+))?/i.exec(part);
      if (!found || !found[1]) continue;
      const from = parseInt(found[1].replace(/\?/g, "0"), 16);
      const to = found[2] ? parseInt(found[2], 16) : parseInt(found[1].replace(/\?/g, "F"), 16);
      if (from <= to) ranges.push([from, to]);
    }
    return ranges;
  }
  function createFontsRefit(s, JE, deps) {
    void JE;
    let fontsWatched = false;
    let glyphsWatched = false;
    let fontsDue = 0;
    let fontRanges = [];
    function watchGlyphs() {
      if (glyphsWatched) return;
      glyphsWatched = true;
      if (noteGlyphs()) return;
      const note = () => {
        if (noteGlyphs()) document.fonts.removeEventListener?.("loadingdone", note);
      };
      try {
        document.fonts?.addEventListener?.("loadingdone", note);
        for (const face of document.fonts) if (GLYPH_FAMILIES.has(familyOf(face))) face.loaded?.then(note, () => void 0);
      } catch {
      }
    }
    function watchFonts() {
      if (fontsWatched) return;
      fontsWatched = true;
      try {
        document.fonts?.addEventListener?.("loadingdone", (event) => {
          const faces = event?.fontfaces;
          if (faces && !faces.length) return;
          if (!faces) fontRanges = null;
          else if (fontRanges) {
            try {
              for (const face of faces) fontRanges.push(...unicodeRanges(face.unicodeRange));
            } catch {
              fontRanges = null;
            }
          }
          if (!fontsDue) fontsDue = setTimeout(refitForFonts, FONTS_SETTLE_MS);
        });
      } catch {
      }
    }
    function refitForFonts() {
      fontsDue = 0;
      const ranges = fontRanges;
      fontRanges = [];
      const drawn = /* @__PURE__ */ new Map();
      const concerns = (host) => {
        if (!ranges) return true;
        const text = host.textContent || "";
        for (let i = 0; i < text.length; i++) {
          const code = text.codePointAt(i) ?? 0;
          if (code > 65535) i++;
          if (code <= 32) continue;
          let can = drawn.get(code);
          if (can === void 0) {
            can = ranges.some(([from = 0, to = 0]) => code >= from && code <= to);
            drawn.set(code, can);
          }
          if (can) return true;
        }
        return false;
      };
      for (const host of document.querySelectorAll(".je-tag-host")) {
        const ctrl = s.controllers.get(host);
        if (ctrl && ctrl.layout && concerns(host)) refitCard(ctrl);
      }
    }
    function refitCard(ctrl) {
      const card = ctrl.host.closest(".card, .listItem") || ctrl.host.parentElement;
      let busy = false;
      try {
        busy = !!card && card.matches(":hover, :focus-within");
      } catch {
        busy = false;
      }
      if (busy) {
        ctrl.refit = true;
        deps.snapLater(ctrl);
        return;
      }
      deps.scheduleFit(ctrl);
      if (!s.pendingFit.has(ctrl) && deps.snapSupported()) deps.snapAgain(ctrl);
    }
    return { watchFonts, watchGlyphs, refitCard };
  }

  // client/src/features/media-tags/layout/groups.ts
  function createGroups(s, JE, deps) {
    let together = null;
    function changedTogether(cards, ctrl, group) {
      const groups = cards.get(ctrl);
      if (groups) groups.add(group);
      else cards.set(ctrl, /* @__PURE__ */ new Set([group]));
    }
    function placeTogether(place) {
      if (together) {
        place();
        return;
      }
      const cards = together = /* @__PURE__ */ new Map();
      try {
        place();
      } finally {
        together = null;
        for (const [ctrl, changed] of cards) {
          if (s.controllers.get(ctrl.host) !== ctrl) continue;
          const conf = deps.resolveLayout(ctrl);
          if (ctrl.nodes.size > 0 && Array.from(ctrl.groups.keys()).some((group) => !changed.has(group)) && ctrl.layout === conf.layout && ctrl.lookKey === conf.lookKey && !deps.isAwaiting(ctrl.host) && standsAsItIs(ctrl, deps.reservesCaption(conf, ctrl.host))) presentGroups(ctrl, conf, changed);
          else deps.presentAll(ctrl);
        }
      }
    }
    function presentGroups(ctrl, conf, groups) {
      for (const group of groups) deps.presentGroup(ctrl, conf, group);
      if (conf.layout === "summary") deps.refreshPill(ctrl, conf);
      deps.syncIndicatorGap(ctrl, conf);
      deps.syncFlow(ctrl, conf);
      deps.scheduleFit(ctrl);
      deps.scheduleSnap(ctrl);
      deps.revealDrawn(ctrl);
    }
    function commitGroup(target, groupId, overlay) {
      const group = normalizeGroup(groupId);
      if (!group || !target)
        return false;
      if (!overlay || overlay.children.length === 0) {
        removeGroup(target, group);
        return false;
      }
      const ctrl = deps.controllerFor(target, true);
      if (!ctrl)
        return false;
      const previous = ctrl.groups.get(group);
      if (!ctrl.arrived)
        ctrl.arrived = /* @__PURE__ */ new Map();
      if (!ctrl.arrived.has(group))
        ctrl.arrived.set(group, previous ? previous.seq : ++ctrl.seq);
      ctrl.groups.set(group, { master: overlay, seq: ctrl.arrived.get(group) ?? ctrl.seq });
      if (together) {
        changedTogether(together, ctrl, group);
        return true;
      }
      const conf = deps.resolveLayout(ctrl);
      if (ctrl.layout !== conf.layout || ctrl.lookKey !== conf.lookKey) {
        deps.presentAll(ctrl);
      } else if (!deps.isAwaiting(ctrl.host)) {
        presentGroups(ctrl, conf, [group]);
      }
      return true;
    }
    function removeGroup(target, groupId) {
      const group = normalizeGroup(groupId);
      const ctrl = target ? deps.controllerFor(target, false) : null;
      if (!group || !ctrl || !ctrl.groups.has(group))
        return;
      ctrl.groups.delete(group);
      if (together) {
        changedTogether(together, ctrl, group);
        return;
      }
      deps.removeNodes(ctrl, group);
      if (deps.isAwaiting(ctrl.host))
        return;
      const conf = deps.resolveLayout(ctrl);
      if (conf.layout === "summary")
        deps.refreshPill(ctrl, conf);
      deps.syncIndicatorGap(ctrl, conf);
      deps.syncFlow(ctrl, conf);
      deps.scheduleFit(ctrl);
      deps.scheduleSnap(ctrl);
    }
    function hasGroup(target, groupId) {
      const group = normalizeGroup(groupId);
      const ctrl = target ? deps.controllerFor(target, false) : null;
      return !!(group && ctrl && ctrl.groups.has(group));
    }
    function getGroup(target, groupId) {
      const group = normalizeGroup(groupId);
      const ctrl = target ? deps.controllerFor(target, false) : null;
      return group && ctrl?.groups.get(group)?.master || null;
    }
    function refreshPresentation(targets) {
      const list = targets === void 0 ? Array.from(document.querySelectorAll(".je-tag-host")) : Array.isArray(targets) ? targets : [targets];
      for (const target of list) {
        const ctrl = deps.controllerFor(target, false);
        if (ctrl && ctrl.host.isConnected)
          deps.presentAll(ctrl);
      }
    }
    function describe(target) {
      const ctrl = target ? deps.controllerFor(target, false) : null;
      if (!ctrl)
        return [];
      const conf = deps.resolveLayout(ctrl);
      return Array.from(ctrl.groups.entries()).sort((a, b) => a[1].seq - b[1].seq).map(([group, rec]) => ({
        group,
        slot: conf.slots[group] === "caption" && !ctrl.outlet ? "poster" : conf.slots[group] || "off",
        seq: rec.seq,
        element: ctrl.nodes.get(group)?.[0] || null
      }));
    }
    function clearCard(target) {
      if (target?.dataset)
        delete target.dataset.jeReviewKey;
      if (target)
        s.cardData.delete(target);
      const host = deps.findHost(target);
      if (!host)
        return;
      s.cardData.delete(host);
      if (host.parentElement)
        s.cardData.delete(host.parentElement);
      delete host.dataset.jeReviewKey;
      deps.endAwait(host);
      const ctrl = host ? s.controllers.get(host) : null;
      if (!ctrl)
        return;
      forget(ctrl);
    }
    function forget(ctrl) {
      if (deps.contextOf(s.awaitingData, ctrl.host)?.cardId === ctrl.itemId)
        deps.endAwait(ctrl.host);
      deps.endImageWait(ctrl);
      deps.teardown(ctrl);
      s.controllers.delete(ctrl.host);
      deps.unwatchSize(ctrl.host);
      JE.tagPosterColours?.release(ctrl.host);
    }
    const canWait = (ctrl, onScreen, reserve) => !!ctrl?.layout && !!onScreen && !onScreen.has(ctrl.host) && !reserve && !ctrl.outlet;
    function standsAsItIs(ctrl, reserve) {
      const was = ctrl.presentedUnder, now = deps.settingsNow();
      if (!was || ctrl.pendingPresentation) return false;
      if (was === now) return true;
      if (was.rest !== now.rest || was.types === now.types || reserve || ctrl.outlet) return false;
      ctrl.presentedUnder = now;
      return true;
    }
    function removeGroupEverywhere(groupId) {
      s.settingsRevision++;
      const group = normalizeGroup(groupId), hosts = document.querySelectorAll(".je-tag-host"), onScreen = deps.hostsOnScreen(hosts);
      for (const host of hosts) {
        const own = s.controllers.get(host);
        const reserve = deps.reservesCaption(deps.resolveLayout(own || host), host);
        if (group && own && canWait(own, onScreen, reserve)) {
          if (!own.groups.delete(group)) continue;
          deps.removeNodes(own, group);
          deps.presentLater(own);
          continue;
        }
        removeGroup(host, groupId);
        const ctrl = reserve ? null : own;
        if (ctrl?.outlet && !deps.holdsGroups(ctrl.outlet)) {
          ctrl.outlet.remove();
          ctrl.outlet = null;
        }
      }
    }
    function clearAll() {
      s.settingsRevision++;
      for (const host of document.querySelectorAll(".je-tag-host"))
        clearCard(host);
      document.querySelectorAll(".je-tag-caption").forEach((el) => el.remove());
      document.querySelectorAll("[data-je-review-key]").forEach((el) => {
        delete el.dataset.jeReviewKey;
      });
      deps.releaseScale();
      deps.releaseBands();
    }
    function prepareCard(target) {
      if (!target || !deps.reservesCaption(deps.resolveLayout(deps.findHost(target) || target), target))
        return;
      const host = deps.ensureHost(target);
      if (!host || deps.isIgnoredContext(host))
        return;
      const ctrl = deps.controllerFor(host, true);
      if (ctrl && (ctrl.layout !== "caption" || !ctrl.outlet?.isConnected && deps.captionAnchor(ctrl.host)))
        deps.presentAll(ctrl);
    }
    function syncBodyClasses() {
      if (!document.body)
        return;
      document.body.classList.toggle("je-tags-hide-on-hover", !!JE.currentSettings?.tagsHideOnHover);
    }
    function reinitialize() {
      deps.invalidateSettings();
      syncBodyClasses();
      if (s.reinitPending)
        return s.reinitPending;
      const onScreen = deps.hostsOnScreen(document.querySelectorAll(".je-tag-host"));
      s.reinitPending = Promise.resolve().then(() => {
        s.reinitPending = null;
        deps.invalidateSettings();
        JE.drawDue?.();
        const owned = /* @__PURE__ */ new Set();
        for (const host of document.querySelectorAll(".je-tag-host")) {
          const el = host;
          const reserve = deps.reservesCaption(deps.resolveLayout(s.controllers.get(el) || el), el);
          const ctrl = deps.controllerFor(el, reserve && !deps.isIgnoredContext(el));
          if (!ctrl)
            continue;
          if (!standsAsItIs(ctrl, reserve)) {
            if (canWait(ctrl, onScreen, reserve)) {
              deps.presentLater(ctrl);
              continue;
            }
            deps.presentAll(ctrl);
          }
          if (ctrl.outlet)
            owned.add(ctrl.outlet);
        }
        document.querySelectorAll(".je-tag-caption").forEach((el) => {
          if (!owned.has(el))
            el.remove();
        });
        document.dispatchEvent(new CustomEvent("je:tag-layout-changed"));
      });
      return s.reinitPending;
    }
    return { placeTogether, commitGroup, removeGroup, hasGroup, getGroup, refreshPresentation, describe, clearCard, forget, removeGroupEverywhere, clearAll, prepareCard, reinitialize };
  }

  // client/src/features/media-tags/types/quality/quality-data.ts
  var resolutionOrder = ["8K", "4K", "1440p", "1080p", "1080i", "720p", "576p", "576i", "480p", "480i", "LOW-RES", "SD"];
  var sourceOrder = ["REMUX", "BluRay", "WEB", "HD DVD", "DVD", "VHS", "HDTV", "SDTV", "Physical", "CAM", "TS", "TC", "SCR"];
  var editionOrder = [];
  var dynamicRangeOrder = ["Dolby Vision", "HDR10+", "HDR10", "HLG", "HDR", "SDR"];
  var specialFormatOrder = ["IMAX", "3D"];
  var codecOrder = ["VVC", "AV1", "HEVC", "H265", "VP9", "H264", "VP8", "XVID", "DIVX", "VC-1", "WMV", "MPEG2", "MPEG4", "MJPEG", "THEORA", "ProRes"];
  var audioOrder = ["TRUEHD ATMOS", "DTS-X", "ATMOS", "DD+ ATMOS", "TRUEHD", "DTS-HD MA", "PCM", "FLAC", "DTS-HD HRA", "DTS-HD", "Dolby Digital+", "DTS", "Dolby Digital", "7.1", "6.1", "5.1"];
  var CATEGORIES = [
    { key: "resolution", items: resolutionOrder, settingKey: "showResolutionTag", pluginKey: "ShowResolutionTag", orderUserKey: "resolutionTagOrder", orderPluginKey: "ResolutionTagOrder", defaultOrder: 1 },
    { key: "source", items: sourceOrder, settingKey: "showSourceTag", pluginKey: "ShowSourceTag", orderUserKey: "sourceTagOrder", orderPluginKey: "SourceTagOrder", defaultOrder: 2 },
    { key: "dynamicRange", items: dynamicRangeOrder, settingKey: "showDynamicRangeTag", pluginKey: "ShowDynamicRangeTag", orderUserKey: "dynamicRangeTagOrder", orderPluginKey: "DynamicRangeTagOrder", defaultOrder: 3 },
    { key: "specialFormat", items: specialFormatOrder, settingKey: "showSpecialFormatTag", pluginKey: "ShowSpecialFormatTag", orderUserKey: "specialFormatTagOrder", orderPluginKey: "SpecialFormatTagOrder", defaultOrder: 4 },
    { key: "videoCodec", items: codecOrder, settingKey: "showVideoCodecTag", pluginKey: "ShowVideoCodecTag", orderUserKey: "videoCodecTagOrder", orderPluginKey: "VideoCodecTagOrder", defaultOrder: 5 },
    { key: "audio", items: audioOrder, settingKey: "showAudioInfoTag", pluginKey: "ShowAudioInfoTag", orderUserKey: "audioInfoTagOrder", orderPluginKey: "AudioInfoTagOrder", defaultOrder: 6 },
    { key: "edition", items: editionOrder, settingKey: "showEditionTag", pluginKey: "ShowEditionTag", orderUserKey: "editionTagOrder", orderPluginKey: "EditionTagOrder", defaultOrder: 7 },
    { key: "runtime", items: [], settingKey: "showRuntimeTag", pluginKey: "ShowRuntimeTag", orderUserKey: "runtimeTagOrder", orderPluginKey: "RuntimeTagOrder", defaultOrder: 8, fallback: false },
    { key: "aspectRatio", items: [], settingKey: "showAspectRatioTag", pluginKey: "ShowAspectRatioTag", orderUserKey: "aspectRatioTagOrder", orderPluginKey: "AspectRatioTagOrder", defaultOrder: 9, fallback: false },
    { key: "frameRate", items: [], settingKey: "showFrameRateTag", pluginKey: "ShowFrameRateTag", orderUserKey: "frameRateTagOrder", orderPluginKey: "FrameRateTagOrder", defaultOrder: 10, fallback: false },
    { key: "versions", items: [], settingKey: "showVersionsTag", pluginKey: "ShowVersionsTag", orderUserKey: "versionsTagOrder", orderPluginKey: "VersionsTagOrder", defaultOrder: 11, fallback: false },
    { key: "bitrate", items: [], settingKey: "showBitrateTag", pluginKey: "ShowBitrateTag", orderUserKey: "bitrateTagOrder", orderPluginKey: "BitrateTagOrder", defaultOrder: 12, fallback: false }
  ];
  var TAG_TO_CATEGORY = /* @__PURE__ */ new Map();
  for (const cat of CATEGORIES) {
    for (const item of cat.items) TAG_TO_CATEGORY.set(item, cat.key);
  }
  var CATEGORY_BY_KEY = new Map(CATEGORIES.map((c) => [c.key, c]));

  // client/src/features/media-tags/layout/chips.ts
  var BOX_CHIPS = [".quality-overlay-label", ".rating-tag", ".age-rating-tag", ".status-tag", ".awards-tag", ".je-logo-chip", ".custom-tag", ".language-chip"];
  var FLUSH_BOXES = [...BOX_CHIPS, ".genre-tag"];
  var CHIP_CLASSES = [...FLUSH_BOXES, ".language-flag", ".awards-link", ".language-link", ".je-tag-more"];
  var CHIPS = CHIP_CLASSES.map((name) => `:where(${name})`);

  // client/src/features/media-tags/layout/kind-looks.ts
  var TAG_KINDS = DEFAULT_ORDER.flatMap((group) => group === "quality" ? CATEGORIES.map((category) => ({ id: category.key, group, setting: category.settingKey })) : [{ id: group, group }]);
  var KIND_IDS = new Set(TAG_KINDS.map((kind) => kind.id));
  var KIND_LOOK_LIMITS = {
    opacity: { min: 10, max: 100, step: 5, fallback: 100 },
    scale: { min: 50, max: 200, step: 5, fallback: 100 }
  };
  var FIELDS = ["opacity", "scale"];
  function readKindValue(value, field) {
    if (typeof value !== "number" || !Number.isFinite(value)) return void 0;
    const { min, max } = KIND_LOOK_LIMITS[field];
    return Math.min(max, Math.max(min, Math.round(value)));
  }
  function readKindLooks(raw) {
    const out = /* @__PURE__ */ Object.create(null);
    if (!Array.isArray(raw)) return out;
    for (const entry of raw) {
      const kind = pick(entry, "kind");
      if (typeof kind !== "string" || !KIND_IDS.has(kind) || hasOwn(out, kind)) continue;
      const look = {};
      for (const field of FIELDS) {
        const value = readKindValue(pick(entry, field), field);
        if (value !== void 0) look[field] = value;
      }
      if (Object.keys(look).length) out[kind] = look;
    }
    return out;
  }
  function effectiveKindLooks(own, admin) {
    const out = {};
    for (const { id } of TAG_KINDS) {
      const opacity = own[id]?.opacity ?? admin[id]?.opacity ?? KIND_LOOK_LIMITS.opacity.fallback;
      const scale = own[id]?.scale ?? admin[id]?.scale ?? KIND_LOOK_LIMITS.scale.fallback;
      if (opacity !== KIND_LOOK_LIMITS.opacity.fallback || scale !== KIND_LOOK_LIMITS.scale.fallback) out[id] = { opacity, scale };
    }
    return out;
  }
  function kindLooksOf(settings, plugin, legacy) {
    return legacy ? {} : effectiveKindLooks(readKindLooks(pick(settings, "tagKindLooks")), readKindLooks(pick(plugin, "tagKindLooks")));
  }
  function pinKindLooks(doc, plugin) {
    const admin = readKindLooks(pick(plugin, "tagKindLooks"));
    const list = Array.isArray(doc.tagKindLooks) ? doc.tagKindLooks.slice() : [];
    const own = readKindLooks(list);
    const pins = TAG_KINDS.filter(({ id }) => hasOwn(admin, id) && !hasOwn(own, id)).map(({ id }) => ({ kind: id, opacity: KIND_LOOK_LIMITS.opacity.fallback, scale: KIND_LOOK_LIMITS.scale.fallback }));
    if (!pins.length) return false;
    doc.tagKindLooks = [...list, ...pins];
    return true;
  }
  function kindLooksToWire(looks) {
    const out = [];
    for (const { id } of TAG_KINDS) {
      if (!hasOwn(looks, id)) continue;
      const entry = { kind: id };
      for (const field of FIELDS) {
        const value = readKindValue(looks[id]?.[field], field);
        if (value !== void 0) entry[field] = value;
      }
      if (entry.opacity !== void 0 || entry.scale !== void 0) out.push(entry);
    }
    return out;
  }
  function qualityKindOf(chip) {
    return chip.dataset.jeTagKind || chip.dataset.jeQualityCategory || TAG_TO_CATEGORY.get(chip.dataset.quality || "") || "";
  }
  var KIND_LOOKS_ATTR = "data-je-kind-looks";
  function kindLooksCss(looks, id) {
    const n = Number(id);
    if (!Number.isSafeInteger(n) || n < 0 || String(n) !== String(id)) throw new TypeError("kind looks: the id must be a number");
    const hosts = [`.je-tag-host[${KIND_LOOKS_ATTR}="${n}"] > .je-tag-slot`, `.je-tag-caption[${KIND_LOOKS_ATTR}="${n}"]`];
    const rules = [];
    for (const { id: kind, group } of TAG_KINDS) {
      const look = hasOwn(looks, kind) ? looks[kind] : void 0;
      if (!look) continue;
      const opacity = readKindValue(look.opacity, "opacity") ?? KIND_LOOK_LIMITS.opacity.fallback;
      const scale = readKindValue(look.scale, "scale") ?? KIND_LOOK_LIMITS.scale.fallback;
      const body = [opacity !== 100 ? `filter: opacity(${opacity / 100});` : "", scale !== 100 ? `--je-tag-scale: calc(var(--je-tag-base-scale, 1) * ${scale / 100});` : ""].filter(Boolean).join(" ");
      if (!body) continue;
      const chips = group === "quality" ? [`[data-je-group="quality"] > [data-je-tag-kind="${kind}"]`] : CHIP_CLASSES.map((chip) => `[data-je-group="${group}"] > ${chip}`);
      if (group === "awards" && opacity !== 100) rules.push(`${hosts[0]} > .je-award-large > .je-award-large-item { filter: opacity(${opacity / 100}); }`);
      rules.push(`${hosts.flatMap((host) => chips.map((chip) => `${host} > ${chip}`)).join(", ")} { ${body} }`);
    }
    if (!rules.length) return "";
    return [`:is(.je-tag-host, .je-tag-caption)[${KIND_LOOKS_ATTR}="${n}"] { --je-tag-base-scale: var(--je-tag-scale, 1); }`, ...rules].join("\n");
  }

  // client/src/features/media-tags/layout/live.ts
  function createLive(s, JE, deps) {
    void JE;
    const focusWatched = /* @__PURE__ */ new WeakSet();
    function hidesOnHover(host) {
      if (!host || !document.body?.classList.contains("je-tags-hide-on-hover")) return false;
      const layout2 = host.dataset.jeLayout;
      return layout2 !== "summary" && layout2 !== "minimal";
    }
    function notAtRest(host) {
      try {
        const card = host.closest(".card, .listItem");
        const at = !!card && (card.matches(":focus-within") || !hidesOnHover(host) && card.matches(":hover"));
        if (at && card) watchFocusOut(card);
        return at;
      } catch {
        return false;
      }
    }
    function watchFocusOut(card) {
      if (focusWatched.has(card)) return;
      focusWatched.add(card);
      card.addEventListener("focusout", (event) => {
        const to = event instanceof FocusEvent && event.relatedTarget instanceof Node ? event.relatedTarget : null;
        if (!(to && card.contains(to))) restLater(card);
      });
    }
    function goLive(host) {
      if (!host || host.dataset.jeFlow !== "1") return false;
      const due = s.restTimers.get(host);
      if (due !== void 0) {
        clearTimeout(due);
        s.restTimers.delete(host);
      }
      if (host.dataset.jeLive) return false;
      host.dataset.jeLive = "in";
      const card = host.closest(".card, .listItem");
      if (card) watchFocusOut(card);
      return true;
    }
    function showNames(host) {
      if (host.dataset.jeLive !== "in") return;
      const name = host.querySelector(".genre-tag > .genre-text");
      try {
        if (name) void getComputedStyle(name).opacity;
      } catch {
      }
      host.dataset.jeLive = "1";
    }
    function restLater(card) {
      const host = card.querySelector(".je-tag-host[data-je-live]");
      if (!host || s.restTimers.has(host)) return;
      s.restTimers.set(host, setTimeout(() => {
        s.restTimers.delete(host);
        if (notAtRest(host)) {
          let over = false;
          try {
            over = card.matches(":hover");
          } catch {
            over = false;
          }
          if (over) s.lingering = host;
          return;
        }
        delete host.dataset.jeLive;
        const ctrl = s.controllers.get(host);
        if (ctrl && host.isConnected) deps.syncFlow(ctrl, deps.resolveLayout(ctrl));
      }, REST_AFTER_MS));
    }
    return { hidesOnHover, notAtRest, goLive, showNames, restLater };
  }

  // client/src/features/media-tags/layout/layout-setting.ts
  var READ = /^[tT]ag(?!s|Style|Cache|Offered)|TagsPosition$|^[rR]atingTagsOn|^[lL]ogoTagsMaxLogos$|^(?:Quality|Awards)TagImages$|^AwardsTagImage(?:Sizes|Arrangement)$/;
  var decidesLayout = (name) => READ.test(name);

  // client/src/features/media-tags/layout/looks.ts
  function createLooks(s, JE, deps) {
    function requireLook() {
      const look = JE.core.tagLook;
      if (!look)
        throw new Error("Tag looks must load before resolving item rules");
      return look;
    }
    const normalizeSettings2 = (settings, plugin) => normalizeSettings(settings ?? JE.currentSettings, plugin ?? JE.pluginConfig, kindLooksOf);
    const isLegacySettings2 = (settings) => isLegacySettings(settings ?? JE.currentSettings);
    const singleChipGroup2 = (group, config = JE.pluginConfig) => singleChipGroup(group, config);
    const promoteLegacySettings2 = (settings) => {
      const source = settings ?? JE.currentSettings;
      const changed = promoteLegacySettings(source);
      if (changed && source) pinKindLooks(source, JE.pluginConfig);
      if (changed && source === JE.currentSettings) invalidateSettings();
      return changed;
    };
    const lookSettingsCache = /* @__PURE__ */ new Map();
    const lookSettings2 = (base, look, locked) => {
      const settings = lookSettings(base, look, locked, JE.currentSettings, JE.pluginConfig);
      const key = settings.lookKey + "|" + (settings.order ? "o" : "");
      const cached = lookSettingsCache.get(key);
      if (cached)
        return cached;
      lookSettingsCache.set(key, settings);
      return settings;
    };
    function applySize(element, conf) {
      element.style.setProperty("--je-tag-scale", String(TAG_SCALES[conf.tagScale] ?? 1));
      element.style.setProperty("--je-tag-gap", String(TAG_GAPS[conf.tagGap] ?? 1));
      const id = kindLooksId(conf.kindLooks);
      if (id) element.setAttribute(KIND_LOOKS_ATTR, id);
      else if (element.hasAttribute(KIND_LOOKS_ATTR)) element.removeAttribute(KIND_LOOKS_ATTR);
    }
    const KIND_LOOKS_STYLE = "je-tag-kind-looks";
    const MAX_KIND_LOOK_SETS = 32;
    const kindLookIdOf = /* @__PURE__ */ new WeakMap();
    const kindLookSets = /* @__PURE__ */ new Map();
    let kindLookSeq = 0;
    function kindLooksId(looks) {
      if (!looks) return "";
      const known = kindLookIdOf.get(looks);
      if (known !== void 0) return known;
      const key = Object.entries(looks).map(([kind, look]) => `${kind}:${look.opacity}:${look.scale}`).join(",");
      let set = key ? kindLookSets.get(key) : void 0;
      if (key) {
        const added = !set;
        if (set) kindLookSets.delete(key);
        else set = { id: ++kindLookSeq, looks };
        kindLookSets.set(key, set);
        for (const old of kindLookSets.keys()) {
          if (kindLookSets.size <= MAX_KIND_LOOK_SETS) break;
          kindLookSets.delete(old);
        }
        if (added) JE.core.ui?.injectCss(KIND_LOOKS_STYLE, [...kindLookSets.values()].map((entry) => kindLooksCss(entry.looks, entry.id)).join("\n"));
      }
      const id = set ? String(set.id) : "";
      kindLookIdOf.set(looks, id);
      return id;
    }
    function settingsSource() {
      const s2 = JE.currentSettings, plugin = JE.pluginConfig;
      return { settings: s2, plugin, enabled: DEFAULT_ORDER.map((g) => s2?.[ENABLED_SETTING[g]] && (g !== "awards" || plugin?.AwardsTagsEnabled !== false) ? "1" : "0").join("") };
    }
    let now = null;
    function settingsNow() {
      currentSettings();
      if (now?.revision !== s.settingsRevision) {
        const { settings, plugin, enabled } = settingsSource();
        const read = (document2) => Object.entries(document2 ?? {}).filter(([name]) => decidesLayout(name));
        now = { revision: s.settingsRevision, types: enabled, rest: JSON.stringify([read(settings), read(plugin)]) };
      }
      return now;
    }
    function currentSettings() {
      const source = settingsSource();
      if (!s.cachedSettings || !s.cachedSource || s.cachedSource.settings !== source.settings || s.cachedSource.plugin !== source.plugin || s.cachedSource.enabled !== source.enabled) {
        if (s.cachedSettings) s.settingsRevision++;
        s.cachedSettings = normalizeSettings2();
        s.cachedSource = source;
      }
      return s.cachedSettings;
    }
    function invalidateSettings() {
      lookSettingsCache.clear();
      s.settingsRevision++;
      s.cachedSettings = null;
      s.cachedLooks = null;
      deps.forgetPageCss();
    }
    function currentLooks() {
      if (!s.cachedLooks)
        s.cachedLooks = JE.core.tagLook?.read() || { rules: [], locks: /* @__PURE__ */ new Map(), overrides: /* @__PURE__ */ new Map() };
      if (!s.cachedLooks.overrides)
        s.cachedLooks.overrides = /* @__PURE__ */ new Map();
      return s.cachedLooks;
    }
    function injectStyles() {
      if (s.stylesInjected || typeof deps.api.buildStyles !== "function" || !JE.core.ui?.injectCss)
        return;
      s.stylesInjected = true;
      JE.core.ui.injectCss("je-tag-layout", deps.api.buildStyles());
      window.addEventListener("resize", refitOnResize, { passive: true });
    }
    const RESIZE_SETTLE_MS = 250;
    let resizeSettle = 0;
    let probedWidth = typeof window !== "undefined" ? window.innerWidth : 0;
    let refitWidth = probedWidth;
    let refitTall = typeof window !== "undefined" ? window.innerHeight >= window.innerWidth : false;
    function refitOnResize() {
      if (resizeSettle) clearTimeout(resizeSettle);
      resizeSettle = setTimeout(() => {
        resizeSettle = 0;
        if (window.innerWidth === probedWidth) return;
        probedWidth = window.innerWidth;
        deps.queueReprobe();
      }, RESIZE_SETTLE_MS);
      const tall = window.innerHeight >= window.innerWidth;
      if (window.innerWidth === refitWidth && tall === refitTall) return;
      if (s.resizeQueued)
        return;
      s.resizeQueued = true;
      requestAnimationFrame(() => {
        s.resizeQueued = false;
        refitWidth = window.innerWidth;
        refitTall = window.innerHeight >= window.innerWidth;
        for (const host of document.querySelectorAll(".je-tag-host")) {
          const ctrl = s.controllers.get(host);
          if (ctrl)
            deps.scheduleFit(ctrl);
        }
      });
    }
    return { requireLook, normalizeSettings: normalizeSettings2, isLegacySettings: isLegacySettings2, singleChipGroup: singleChipGroup2, promoteLegacySettings: promoteLegacySettings2, lookSettings: lookSettings2, applySize, settingsNow, settingsSource, currentSettings, invalidateSettings, currentLooks, injectStyles };
  }

  // client/src/features/media-tags/layout/moved-cards.ts
  function createMovedCards(s, JE, deps) {
    function lift(host) {
      const ctrl = s.controllers.get(host);
      if (!ctrl || ctrl.layout !== "corners" || ctrl.groups.size === 0 || ctrl.outlet || ctrl.pill || ctrl.moreTip || ctrl.described || ctrl.pendingPresentation || host.isConnected || s.pendingFit.has(ctrl) || deps.isAwaiting(host)) return null;
      deps.currentSettings();
      const due = s.restTimers.get(host);
      if (due !== void 0) {
        clearTimeout(due);
        s.restTimers.delete(host);
      }
      if (s.lingering === host) s.lingering = null;
      delete host.dataset.jeLive;
      delete host.dataset.jeGenreBound;
      ctrl.refit = false;
      for (const queue of [s.pendingAlike, s.pendingFreed, s.pendingSnap]) queue.delete(ctrl);
      deps.endImageWait(ctrl);
      deps.unwatchSize(host);
      deps.endSnapWait(host);
      host.remove();
      JE.tagPosterColours?.release(host);
      JE.statusTagBackdrop?.release?.(host);
      return { host, settings: s.settingsRevision, css: s.flowEpoch };
    }
    function land({ host, settings, css }, scalable) {
      const ctrl = s.controllers.get(host);
      const overlay = childrenOf(scalable).find((child) => child.classList.contains("cardOverlayContainer")) ?? null;
      deps.currentSettings();
      if (!ctrl || host.isConnected || settings !== s.settingsRevision || deps.findHost(scalable) || deps.cardIdentity(scalable) !== ctrl.itemId) return false;
      scalable.insertBefore(host, overlay);
      const conf = deps.resolveLayout(ctrl);
      if (conf.layout !== ctrl.layout || conf.lookKey !== ctrl.lookKey) deps.presentAll(ctrl);
      else {
        if (css !== s.flowEpoch) ctrl.layered.clear();
        deps.syncFlow(ctrl, conf);
        deps.scheduleFit(ctrl);
        deps.scheduleSnap(ctrl);
        deps.revealDrawn(ctrl);
        JE.tagPosterColours?.track(host);
      }
      JE.statusTagBackdrop?.resume?.(host);
      return true;
    }
    return { lift, land };
  }

  // client/src/features/media-tags/layout/present-later.ts
  var SLICE = { cards: 4, ms: 8 };
  var IDLE_TIMEOUT_MS = 100;
  var MARGIN = 0.25;
  function createPresentLater(s, deps) {
    const waiting = /* @__PURE__ */ new Set();
    let scheduled = false;
    let seen = null;
    function hostsOnScreen(hosts) {
      if (seen) return seen;
      const height = window.innerHeight, width = window.innerWidth, shown = /* @__PURE__ */ new Set();
      let measured = false;
      for (const host of hosts) {
        const box = host.getBoundingClientRect();
        if (!(box.width > 0 && box.height > 0)) continue;
        measured = true;
        if (box.bottom > -height * MARGIN && box.top < height * (1 + MARGIN) && box.right > 0 && box.left < width) shown.add(host);
      }
      if (!measured) return null;
      seen = shown;
      setTimeout(() => {
        seen = null;
      }, 0);
      return shown;
    }
    function presentLater(ctrl) {
      ctrl.pendingPresentation = true;
      waiting.add(ctrl);
      schedule();
    }
    function schedule() {
      if (scheduled) return;
      scheduled = true;
      if (typeof requestIdleCallback === "function") requestIdleCallback(presentSlice, { timeout: IDLE_TIMEOUT_MS });
      else setTimeout(presentSlice, 16);
    }
    function presentSlice() {
      scheduled = false;
      const started = performance.now();
      let done = 0;
      for (const ctrl of waiting) {
        waiting.delete(ctrl);
        if (!ctrl.pendingPresentation || s.controllers.get(ctrl.host) !== ctrl) continue;
        if (!ctrl.host.isConnected) {
          deps.presentWhenBack(ctrl);
          continue;
        }
        deps.presentAll(ctrl);
        if (++done >= SLICE.cards && performance.now() - started >= SLICE.ms) break;
      }
      if (waiting.size > 0) schedule();
    }
    return { hostsOnScreen, presentLater };
  }

  // client/src/features/media-tags/layout/large-awards.ts
  var CARD = {
    portrait: { height: 1.5, side: 1 },
    landscape: { height: 9 / 16, side: 9 / 16 }
  };
  var BESIDE_MARK = 0.75;
  var GAP = 0.02;
  var MARK = "je-award-large-chip";
  function markLargeAwards(node, images, look, shape, mark = false) {
    const card = CARD[shape];
    const row = look.arrangement === "row";
    const room = row ? mark ? BESIDE_MARK : 1 : 0.9 * card.height;
    let used = 0;
    for (const chip of childrenOf(node)) {
      const image = images.of("awards", chip.dataset.jeAward);
      const size = look.sizes[chip.dataset.jeAward ?? ""];
      if (!image || !size) continue;
      const width = card.side * size / 100 * Math.min(1, image.width / image.height);
      const length = row ? width : width * image.height / image.width;
      const next = used + (used > 0 ? GAP : 0) + length;
      if (next > room + 1e-4) break;
      used = next;
      chip.classList.add(MARK);
      chip.style.setProperty("--je-award-width", `${Math.round(width * 1e4) / 100}%`);
      if (look.arrangement !== "single") continue;
      node.prepend(chip);
      return true;
    }
    return false;
  }
  var isLargeAward = (chip) => chip.classList.contains(MARK);
  function liftLargeAwards(node, images, look) {
    const chips = childrenOf(node).filter(isLargeAward);
    if (!chips.length) return null;
    const box = node.ownerDocument.createElement("div");
    box.className = "je-award-large";
    box.dataset.jeArrangement = look.arrangement === "row" ? "row" : "stack";
    for (const chip of chips) {
      const image = images.of("awards", chip.dataset.jeAward);
      if (!image) continue;
      const item = node.ownerDocument.createElement("div");
      item.className = "je-award-large-item";
      item.dataset.jeAward = chip.dataset.jeAward;
      item.style.width = chip.style.getPropertyValue("--je-award-width");
      item.setAttribute("role", "img");
      item.setAttribute("aria-label", chip.title);
      const img = node.ownerDocument.createElement("img");
      img.width = image.width;
      img.height = image.height;
      img.alt = "";
      img.decoding = "async";
      img.draggable = false;
      img.onerror = () => {
        chip.classList.remove(MARK);
        chip.classList.add("je-award-large-own");
        item.replaceWith(chip);
      };
      img.src = image.src;
      item.append(img);
      box.append(item);
      chip.remove();
    }
    return box;
  }

  // client/src/features/media-tags/layout/tag-images.ts
  var IMAGE_MAX_ASPECT = 5;
  var imageBoxSupported = null;
  function imageBox() {
    if (imageBoxSupported === null) {
      const css = typeof CSS !== "undefined" && typeof CSS.supports === "function" ? CSS : null;
      imageBoxSupported = !!css && css.supports("aspect-ratio", "2 / 1") && css.supports("writing-mode", "vertical-lr");
    }
    return imageBoxSupported;
  }
  var IMAGE_PAINT = ["background-color", "background-image", "background-size", "background-position", "background-repeat", "background-origin", "background-clip", "border-color", "box-shadow", "outline", "--je-tag-ring-color", "aspect-ratio"];
  var LABEL_OF = {
    quality: (chip) => chip.classList.contains("quality-overlay-label") ? chip.dataset.quality : void 0,
    awards: (chip) => chip.classList.contains("awards-tag") ? chip.dataset.jeAward : void 0
  };
  function applyTagImages(group, node, images, keeps) {
    if (!images?.any(group)) return;
    const boxed = imageBox();
    for (const chip of childrenOf(node)) {
      if (keeps?.(chip)) continue;
      const image = images.of(group, LABEL_OF[group](chip));
      if (!image) continue;
      const text = chip.textContent || "";
      const own = [...chip.childNodes];
      const doc = chip.ownerDocument;
      const img = doc.createElement("img");
      img.className = "je-quality-image";
      img.src = image.src;
      img.width = image.width;
      img.height = image.height;
      img.alt = "";
      img.decoding = "async";
      img.draggable = false;
      img.onerror = () => {
        chip.classList.remove("je-quality-image-chip", "je-quality-image-box");
        for (const prop of [...IMAGE_PAINT, "background", "border", "padding"]) chip.style.removeProperty(prop);
        chip.replaceChildren(...own);
      };
      const label = doc.createElement("span");
      label.className = "je-quality-image-text";
      label.textContent = text;
      chip.replaceChildren(img, label);
      chip.classList.add("je-quality-image-chip");
      if (boxed) {
        const ratio = Math.min(image.width / image.height, IMAGE_MAX_ASPECT);
        const size = image.width / image.height > IMAGE_MAX_ASPECT ? "contain" : "100% 100%";
        chip.classList.add("je-quality-image-box");
        const url = `url("${String(image.src).replace(/["\\\n\r]/g, (c) => encodeURIComponent(c))}")`;
        const paint = [
          ["background-color", "transparent"],
          ["background-image", url],
          ["background-size", size],
          ["background-position", "center"],
          ["background-repeat", "no-repeat"],
          ["background-origin", "border-box"],
          ["background-clip", "border-box"],
          ["border-color", "transparent"],
          ["box-shadow", "none"],
          ["outline", "none"],
          ["--je-tag-ring-color", "transparent"],
          ["aspect-ratio", `${Math.round(ratio * 1e4) / 1e4} / 1`]
        ];
        for (const [prop, value] of paint) chip.style.setProperty(prop, value, "important");
      } else {
        const paint = [["background", "none"], ["border", "0"], ["box-shadow", "none"], ["padding", "0"], ["outline", "none"], ["--je-tag-ring-color", "transparent"]];
        for (const [prop, value] of paint) chip.style.setProperty(prop, value, "important");
      }
      if (!chip.title) chip.title = text;
    }
  }

  // client/src/features/media-tags/pipeline/tag-images.ts
  var takesImages = (group) => group === "quality" || group === "awards";

  // client/src/features/media-tags/layout/present.ts
  var PILL_MAX_FACTS = 3;
  var RATING_CHIP_LABELS = [["rating-tag-tmdb", "community"], ["rating-tag-critic", "critic"], ["rating-tag-userreview", "userReview"]];
  function createPresent(s, JE, deps) {
    function isHiddenChip(group, chip) {
      const H = JE.core.tagHidden;
      if (!H?.any(group)) return false;
      switch (group) {
        case "quality":
          return H.hides(group, chip.dataset.quality);
        case "genre":
          return H.hides(group, chip.dataset.jeGenre);
        case "status":
          return H.hides(group, chip.dataset.jeStatus);
        case "awards":
          return H.hides(group, chip.dataset.jeAward);
        case "custom":
          return H.hides(group, chip.dataset.jeCustom);
        case "logos":
          return H.hides(group, chip.dataset.jeLogoStyle);
        case "ageRating":
          return H.hidesAgeRating(chip.querySelector("[rating]")?.getAttribute("rating") ?? chip.getAttribute("rating"));
        case "rating": {
          const own = chip.dataset.jeRatingSource || chip.querySelector("[data-je-rating-source]")?.getAttribute("data-je-rating-source");
          return H.hides(group, own || RATING_CHIP_LABELS.find(([cls]) => chip.classList.contains(cls))?.[1]);
        }
        case "language": {
          const kind = chip.dataset.jeLanguage;
          if (kind === "subtitles") return H.hides(group, "subtitles");
          if (kind === "countBadge") return H.hides(group, "countBadge") || H.hides(group, chip.dataset.jeLanguageLabel);
          return false;
        }
        default:
          return false;
      }
    }
    function largeAwardsFor(ctrl, conf, group, slot) {
      if (group !== "awards" || conf.layout !== "corners" || ctrl.shape === "list" || !["tl", "tr", "bl", "br"].includes(slot)) return null;
      return JE.core.tagImages?.largeAwards?.() ?? null;
    }
    function applyDensityAndCap(group, node, conf, large, landscape, mark) {
      for (const chip of childrenOf(node)) if (isHiddenChip(group, chip)) chip.remove();
      if (conf.density === "compact") {
        if (group === "quality") {
          for (const chip of node.querySelectorAll(".quality-overlay-label")) {
            const text = chip.textContent || "";
            const short = chip.dataset.jeCompact || compactQualityLabel(text);
            if (short !== text)
              chip.textContent = short;
          }
        } else if (group === "rating") {
          for (const chip of node.querySelectorAll(".rating-tag--source"))
            chip.dataset.jeRatingCompact = "1";
          if (node.querySelector(".rating-tag-tmdb"))
            node.querySelector(".rating-tag-critic")?.remove();
        } else if (group === "status") {
          for (const chip of node.querySelectorAll("[data-je-compact]")) {
            chip.textContent = chip.dataset.jeCompact || chip.textContent;
          }
        }
      }
      applyTextOverrides(group, node);
      const images = JE.core.tagImages;
      const only = !!large && !!images && markLargeAwards(node, images, large, landscape ? "landscape" : "portrait", mark);
      if (takesImages(group)) applyTagImages(group, node, images, (chip) => only || isLargeAward(chip));
      const cap = conf.caps[group] > 0 && only ? conf.caps[group] + 1 : conf.caps[group];
      if (cap > 0) {
        while (node.children.length > cap)
          node.lastElementChild?.remove();
      }
    }
    function applyTextOverrides(group, node) {
      const T = JE.core.tagText;
      if (!T) return;
      for (const chip of childrenOf(node)) {
        let target = null;
        let text = null;
        if (group === "quality") {
          text = T.of(group, chip.dataset.quality);
          target = chip;
        } else if (group === "genre") {
          text = T.of(group, chip.dataset.jeGenre);
          target = chip.querySelector(".genre-text");
          if (text) chip.title = text;
        } else if (group === "status") {
          text = T.of(group, chip.dataset.jeStatus);
          target = chip;
          delete chip.dataset.jeCompact;
        } else if (group === "awards") {
          text = T.of(group, chip.dataset.jeAward);
          target = chip.lastElementChild;
          if (text) {
            chip.title = [text, ...chip.title.split(" · ").slice(1)].join(" · ");
            chip.setAttribute("aria-label", chip.title);
          }
        }
        if (text && target) target.textContent = text;
      }
    }
    function buildChips(group, master, conf, host, large = null, landscape = false, mark = false) {
      const node = cloneElement(master);
      node.dataset.jeGroup = group;
      if (group === "quality") {
        for (const chip of childrenOf(node)) {
          if (!chip.dataset.jeTagKind) {
            const kind = qualityKindOf(chip);
            if (kind) chip.dataset.jeTagKind = kind;
          }
        }
      }
      for (const img of node.querySelectorAll("img"))
        img.onerror = () => img.remove();
      applyDensityAndCap(group, node, conf, large, landscape, mark);
      if ((group === "language" || group === "awards") && host) {
        const link = deps.cardLinkOf(host);
        if (link?.matches("a[href]") && !link.contains(host)) {
          for (const chip of childrenOf(node)) {
            if (isLargeAward(chip)) continue;
            const anchor = document.createElement("a");
            anchor.className = group === "language" ? "language-link" : "awards-link";
            anchor.href = link.getAttribute("href") || "";
            anchor.title = chip.getAttribute("title") || "";
            anchor.setAttribute("tabindex", "-1");
            for (const attr of ["target", "rel"]) {
              if (link.hasAttribute(attr))
                anchor.setAttribute(attr, link.getAttribute(attr) || "");
            }
            chip.replaceWith(anchor);
            anchor.appendChild(chip);
          }
        }
      }
      return node;
    }
    function buildDots(master, conf) {
      const copy = buildChips("quality", master, { ...conf, density: "full" });
      const labels = [];
      const dots = document.createElement("div");
      dots.className = "je-tag-dots";
      dots.dataset.jeGroup = "quality";
      for (const chip of childrenOf(copy)) {
        const label = chip.textContent || "";
        const kind = s.DOT_KIND.find(([cls]) => !!cls && chip.classList.contains(cls))?.[1] || "codec";
        const dot = document.createElement("span");
        dot.className = "je-tag-dot";
        dot.dataset.jeDot = kind;
        dot.title = label;
        dot.setAttribute("aria-hidden", "true");
        dots.appendChild(dot);
        labels.push(label);
      }
      if (labels.length === 0)
        return null;
      dots.setAttribute("role", "img");
      dots.setAttribute("aria-label", labels.join(", "));
      dots.title = labels.join(" · ");
      return dots;
    }
    function pillFact(group, master) {
      switch (group) {
        case "quality": {
          const labels = Array.from(master.querySelectorAll(".quality-overlay-label"));
          const resolution = labels.find((l) => l.classList.contains("resolution"))?.textContent || "";
          const range = labels.map((l) => l.dataset.quality || "").find((q) => s.DYNAMIC_RANGE.includes(q)) || "";
          const text = [resolution, range ? JE.core.tagText?.of("quality", range) || compactQualityLabel(range) : ""].filter(Boolean).join(" ") || labels[0]?.textContent || "";
          return text ? { text } : null;
        }
        case "rating": {
          const source = master.querySelector(".rating-tag--source");
          if (source)
            return { text: source.getAttribute("aria-label") || source.textContent };
          const community = master.querySelector(".rating-tag-tmdb .rating-text")?.textContent;
          if (community)
            return { text: community, glyph: "★" };
          const critic = master.querySelector(".rating-tag-critic .rating-text")?.textContent;
          if (critic)
            return { text: critic };
          const review = master.querySelector(".je-userreview-tag .rating-text")?.textContent;
          return review ? { text: review, glyph: "♥" } : null;
        }
        case "awards": {
          const chip = childrenOf(master)[0];
          return chip ? { text: chip.textContent, title: chip.title } : null;
        }
        case "status":
        case "ageRating": {
          const text = (master.firstElementChild?.textContent || "").trim();
          return text ? { text } : null;
        }
        case "language": {
          const first = childrenOf(master)[0];
          if (first?.classList.contains("language-code") || first?.classList.contains("language-count-badge")) {
            const copy = cloneElement(first);
            const marker = copy.querySelector(".language-cc");
            const glyph = marker?.textContent || void 0;
            marker?.remove();
            return { text: (copy.textContent || "").trim(), glyph, title: first.getAttribute("title") || void 0 };
          }
          const img = first instanceof HTMLImageElement ? first : first?.querySelector("img");
          if (!img)
            return null;
          const flag = cloneElement(img);
          flag.className = "je-tag-pill-flag";
          flag.onerror = () => flag.remove();
          return {
            text: img.getAttribute("alt") || "",
            title: first?.getAttribute("title") || void 0,
            glyph: first?.querySelector(".language-cc")?.textContent || void 0,
            flag
          };
        }
        case "genre": {
          const text = master.querySelector(".genre-tag")?.getAttribute("title") || "";
          return text ? { text } : null;
        }
        case "logos": {
          const text = master.querySelector(".je-logo-chip")?.getAttribute("title") || "";
          return text ? { text } : null;
        }
        case "custom": {
          const text = childrenOf(master)[0]?.dataset.jeCustom || "";
          return text ? { text } : null;
        }
        default:
          return null;
      }
    }
    function rankOf(ctrl, conf, group) {
      if (conf.order)
        return conf.order.indexOf(group);
      return ctrl.groups.get(group)?.seq ?? Number.MAX_SAFE_INTEGER;
    }
    function slotElement(ctrl, slot) {
      if (slot === "caption")
        return ensureOutlet(ctrl);
      for (const child of childrenOf(ctrl.host)) {
        if (child.classList.contains("je-tag-slot") && child.dataset.jeSlot === slot) {
          return child;
        }
      }
      const el = document.createElement("div");
      el.className = "je-tag-slot";
      el.dataset.jeSlot = slot;
      const rank = s.SLOT_ORDER.indexOf(slot);
      const children = childrenOf(ctrl.host);
      const isSlot = (child) => child.classList.contains("je-tag-slot");
      let next = children.find((child) => isSlot(child) && s.SLOT_ORDER.indexOf(child.dataset.jeSlot || "") > rank);
      if (!next) {
        let last = -1;
        children.forEach((child, i) => {
          if (isSlot(child))
            last = i;
        });
        next = last >= 0 ? children[last + 1] : void 0;
      }
      if (next)
        ctrl.host.insertBefore(el, next);
      else
        ctrl.host.appendChild(el);
      return el;
    }
    function ensureOutlet(ctrl) {
      if (ctrl.outlet && ctrl.outlet.isConnected)
        return ctrl.outlet;
      const anchor = deps.captionAnchor(ctrl.host);
      if (!anchor)
        return null;
      let outlet = childrenOf(anchor.parent).find((c) => c.classList.contains("je-tag-caption")) || null;
      if (!outlet) {
        outlet = document.createElement("div");
        outlet.className = "je-tag-slot je-tag-caption";
        outlet.dataset.jeSlot = "caption";
        anchor.parent.insertBefore(outlet, anchor.before);
      }
      outlet.dataset.jeOwner = String(++s.outletSeq);
      outlet.replaceChildren();
      ctrl.outlet = outlet;
      return ctrl.outlet;
    }
    function reservesCaption(conf, el) {
      if (!conf.reserveCaption)
        return false;
      const scopes = JE.core.tagScopes;
      if (!scopes)
        return true;
      return DEFAULT_ORDER.some((g) => conf.slots[g] === "caption" && !!JE.currentSettings?.[ENABLED_SETTING[g]] && !scopes.excludes(g, el));
    }
    function placeSorted(ctrl, conf, slotEl, node) {
      if (!slotEl)
        return;
      const rank = rankOf(ctrl, conf, normalizeGroup(node.dataset.jeGroup) || "quality");
      let before = null;
      for (const sibling of childrenOf(slotEl)) {
        const group = normalizeGroup(sibling.dataset.jeGroup);
        if (group && rankOf(ctrl, conf, group) > rank) {
          before = sibling;
          break;
        }
      }
      slotEl.insertBefore(node, before || deps.moreChipOf(slotEl));
    }
    function removeNodes(ctrl, group) {
      const nodes = ctrl.nodes.get(group);
      if (!nodes)
        return;
      ctrl.nodes.delete(group);
      for (const node of nodes) {
        const slot = node.parentElement;
        node.remove();
        if (slot && slot !== ctrl.outlet && slot.classList.contains("je-tag-slot") && !deps.holdsGroups(slot))
          slot.remove();
      }
    }
    function effectiveSlot(ctrl, conf, group) {
      const slot = conf.slots[group] || "off";
      if (slot === "caption" && !ensureOutlet(ctrl))
        return "poster";
      return slot;
    }
    function refreshPill(ctrl, conf) {
      if (ctrl.pill) {
        const slot = ctrl.pill.parentElement;
        ctrl.pill.remove();
        if (slot && slot.children.length === 0)
          slot.remove();
        ctrl.pill = null;
      }
      if (conf.layout !== "summary")
        return;
      const groups = Array.from(ctrl.groups.keys()).filter((g) => conf.slots[g] === "pill").sort((a, b) => rankOf(ctrl, conf, a) - rankOf(ctrl, conf, b));
      const facts = [];
      for (const group of groups) {
        const master = ctrl.groups.get(group)?.master;
        if (!master)
          continue;
        const shown = buildChips(group, master, conf);
        const fact = pillFact(group, shown);
        if (fact)
          facts.push({ group, ...fact });
        if (facts.length >= PILL_MAX_FACTS)
          break;
      }
      if (facts.length === 0)
        return;
      const link = facts.some((f) => f.group === "language" || f.group === "awards") ? deps.cardLinkOf(ctrl.host) : null;
      const pill = document.createElement(link?.matches("a[href]") && !link.contains(ctrl.host) ? "a" : "div");
      if (pill.tagName === "A" && link) {
        pill.setAttribute("href", link.getAttribute("href") || "");
        pill.setAttribute("tabindex", "-1");
        for (const attr of ["target", "rel"]) {
          if (link.hasAttribute(attr))
            pill.setAttribute(attr, link.getAttribute(attr) || "");
        }
      }
      pill.className = "je-tag-pill";
      const spoken = [];
      facts.forEach((fact, i) => {
        if (i > 0) {
          const sep = document.createElement("span");
          sep.className = "je-tag-pill-sep";
          sep.setAttribute("aria-hidden", "true");
          sep.textContent = "·";
          pill.appendChild(sep);
        }
        const span = document.createElement("span");
        span.className = "je-tag-pill-fact";
        span.dataset.jeGroup = fact.group;
        if (fact.title)
          span.title = fact.title;
        if (fact.glyph) {
          const glyph = document.createElement("span");
          glyph.className = fact.group === "language" ? "language-cc" : "je-tag-pill-glyph";
          glyph.setAttribute("aria-hidden", "true");
          glyph.textContent = fact.glyph;
          span.append(glyph, " ");
        }
        if (fact.flag) {
          span.appendChild(fact.flag);
        } else {
          span.append(fact.text);
        }
        pill.appendChild(span);
        spoken.push(fact.title || fact.text);
      });
      pill.title = spoken.join(" · ");
      pill.setAttribute("aria-label", spoken.join(", "));
      slotElement(ctrl, "pill")?.appendChild(pill);
      ctrl.pill = pill;
    }
    function presentGroup(ctrl, conf, group) {
      removeNodes(ctrl, group);
      const rec = ctrl.groups.get(group);
      if (!rec)
        return;
      const slot = effectiveSlot(ctrl, conf, group);
      if (slot === "off")
        return;
      const nodes = [];
      if (slot === "dots") {
        const dots = buildDots(rec.master, conf);
        if (dots) {
          placeSorted(ctrl, conf, slotElement(ctrl, "dots"), dots);
          nodes.push(dots);
        }
      } else if (slot !== "pill") {
        const large = largeAwardsFor(ctrl, conf, group, slot);
        const chips = buildChips(
          group,
          rec.master,
          slot === "hover" || conf.layout === "bands" && ctrl.narrow ? revealSettings(conf) : conf,
          ctrl.host,
          large,
          ctrl.shape === "landscape",
          slot === "tl" && !!ctrl.host.parentElement?.querySelector(".countIndicator, .playedIndicator")
        );
        const box = large && JE.core.tagImages ? liftLargeAwards(chips, JE.core.tagImages, large) : null;
        if (conf.layout === "corners")
          chips.dataset.jeCorner = SLOT_TO_POSITION[slot];
        if (conf.layout === "corners" && conf.legacy && conf.indicatorGap.has(group))
          for (const el of box ? [box, chips] : [chips]) el.dataset.jeIndicatorGap = "1";
        if (box) {
          slotElement(ctrl, slot)?.prepend(box);
          nodes.push(box);
        }
        if (chips.children.length > 0) {
          placeSorted(ctrl, conf, slotElement(ctrl, slot), chips);
          nodes.push(chips);
        }
      }
      if (s.SUMMARY_SLOTS.has(slot) && (conf.layout === "summary" || conf.layout === "minimal")) {
        const full = buildChips(group, rec.master, revealSettings(conf), ctrl.host);
        if (full.children.length > 0) {
          placeSorted(ctrl, conf, slotElement(ctrl, "hover"), full);
          nodes.push(full);
        }
      }
      ctrl.nodes.set(group, nodes);
    }
    function syncIndicatorGap(ctrl, conf) {
      const on = conf.layout === "corners" && !conf.legacy && Array.from(ctrl.groups.keys()).some((g) => conf.indicatorGap.has(g) && (ctrl.nodes.get(g)?.length || 0) > 0);
      if (on)
        ctrl.host.dataset.jeIndicatorGap = "1";
      else
        delete ctrl.host.dataset.jeIndicatorGap;
      ctrl.host.toggleAttribute("data-je-status-top", conf.layout === "corners" && !!ctrl.nodes.get("status")?.some((el) => el.closest(".je-tag-slot")?.dataset.jeSlot === "tc"));
    }
    function teardown(ctrl) {
      for (const group of Array.from(ctrl.nodes.keys()))
        removeNodes(ctrl, group);
      ctrl.pill?.remove();
      ctrl.pill = null;
      for (const child of childrenOf(ctrl.host)) {
        if (child.classList.contains("je-tag-slot"))
          child.remove();
      }
      ctrl.outlet?.remove();
      ctrl.outlet = null;
      deps.describeHidden(ctrl, []);
      ctrl.layout = null;
      ctrl.lookKey = "";
      ctrl.host.style.removeProperty("--je-tag-scale");
      ctrl.host.style.removeProperty("--je-tag-gap");
      ctrl.host.removeAttribute(KIND_LOOKS_ATTR);
      delete ctrl.host.dataset.jeLayout;
      delete ctrl.host.dataset.jeLegacy;
      delete ctrl.host.dataset.jeLocked;
      ctrl.host.removeAttribute("data-je-status-top");
      ctrl.host.removeAttribute("data-je-reveal-full");
      delete ctrl.host.dataset.jeIndicatorGap;
      delete ctrl.host.dataset.jeShape;
      delete ctrl.host.dataset.jeEdge;
      delete ctrl.host.dataset.jeGenreBound;
      delete ctrl.host.dataset.jeFlow;
      delete ctrl.host.dataset.jeLive;
      const due = s.restTimers.get(ctrl.host);
      if (due !== void 0) {
        clearTimeout(due);
        s.restTimers.delete(ctrl.host);
      }
      if (s.lingering === ctrl.host) s.lingering = null;
      ctrl.layered.clear();
      ctrl.kinds = "";
      ctrl.flowKinds = "";
      s.pendingAlike.delete(ctrl);
      s.pendingFreed.delete(ctrl);
      s.pendingSnap.delete(ctrl);
    }
    function presentAll(ctrl) {
      ctrl.pendingPresentation = false;
      const declaredShape = deps.shapeOfCard(ctrl.host);
      if (declaredShape)
        ctrl.shape = declaredShape;
      const conf = deps.resolveLayout(ctrl);
      const shaped = deps.shapesInUse();
      ctrl.presentedUnder = deps.settingsNow();
      teardown(ctrl);
      ctrl.layout = conf.layout;
      ctrl.lookKey = conf.lookKey;
      ctrl.host.dataset.jeLayout = conf.layout;
      deps.applySize(ctrl.host, conf);
      if (shaped) {
        if (ctrl.shape === null) {
          ctrl.lookKey = "";
          deps.scheduleFit(ctrl);
          return;
        }
        ctrl.host.dataset.jeShape = ctrl.shape;
      }
      if (conf.legacy)
        ctrl.host.dataset.jeLegacy = "1";
      if (reservesCaption(conf, ctrl.host) && !deps.isIgnoredContext(ctrl.host)) {
        const outlet = ensureOutlet(ctrl);
        if (outlet)
          deps.applySize(outlet, conf);
      }
      if (conf.locked)
        ctrl.host.dataset.jeLocked = "1";
      if (conf.layout === "corners" && conf.edge && conf.edge !== "default")
        ctrl.host.dataset.jeEdge = conf.edge;
      if (deps.isAwaiting(ctrl.host))
        return;
      const groups = Array.from(ctrl.groups.keys()).sort((a, b) => rankOf(ctrl, conf, a) - rankOf(ctrl, conf, b));
      for (const group of groups)
        presentGroup(ctrl, conf, group);
      refreshPill(ctrl, conf);
      syncIndicatorGap(ctrl, conf);
      deps.syncFlow(ctrl, conf);
      deps.scheduleFit(ctrl);
      deps.scheduleSnap(ctrl);
      deps.revealDrawn(ctrl);
      JE.tagPosterColours?.track(ctrl.host);
    }
    return { reservesCaption, removeNodes, refreshPill, presentGroup, syncIndicatorGap, teardown, presentAll };
  }

  // client/src/features/media-tags/layout/snap-grid.ts
  var MOVE_ONLY = /^matrix\(1, 0, 0, 1, (-?[\d.e-]+), (-?[\d.e-]+)\)$/;
  var TRANSLATE_PX = /^(-?[\d.e-]+)(px|%)(?: (-?[\d.e-]+)(px|%))?(?: 0px)?$/;
  var NO_SCALE = /^(?:none|1(?: 1){0,2})$/;
  var NO_ROTATE = /^(?:none|(?:.* )?0deg)$/;
  function startsPixelGrid(style, moves) {
    const contain = style.contain || "";
    const paint = /\b(?:paint|content|strict)\b/.test(contain);
    const layout2 = /\b(?:layout|content|strict)\b/.test(contain);
    const styled = /\b(?:style|content|strict)\b/.test(contain) || !!style.containerType && style.containerType !== "normal";
    return paint || layout2 && styled || /\b(?:transform|scale|rotate)\b/.test(style.willChange || "") || !!style.contentVisibility && style.contentVisibility !== "visible" || !moves;
  }
  function createGridReader(epoch) {
    const gridFacts = /* @__PURE__ */ new WeakMap();
    function gridFact(el) {
      let fact = gridFacts.get(el);
      if (fact && fact.epoch === epoch()) return fact;
      fact = { epoch: epoch(), starts: false, move: null };
      try {
        const style = getComputedStyle(el);
        const transform = style.transform || "none";
        const matrix = transform === "none" ? null : MOVE_ONLY.exec(transform);
        const translate = style.translate && style.translate !== "none" ? style.translate : "";
        const shift = translate ? TRANSLATE_PX.exec(translate) : null;
        const turned = !NO_SCALE.test(style.scale || "none") || !NO_ROTATE.test(style.rotate || "none");
        const moves = (transform === "none" || !!matrix) && (!translate || !!shift) && !turned;
        fact.starts = startsPixelGrid(style, moves);
        if (!fact.starts && (matrix || shift)) {
          let dx = 0;
          let dy = 0;
          if (shift) {
            const box = shift[2] === "%" || shift[4] === "%" ? el.getBoundingClientRect() : null;
            dx = Number(shift[1]) * (shift[2] === "%" && box ? box.width / 100 : 1);
            dy = Number(shift[3] || 0) * (shift[4] === "%" && box ? box.height / 100 : 1);
          }
          fact.move = [(matrix ? Number(matrix[1]) : 0) + dx, (matrix ? Number(matrix[2]) : 0) + dy];
        }
      } catch {
      }
      if (!fact.move) gridFacts.set(el, fact);
      return fact;
    }
    function gridOrigin(el, memo) {
      if (!el || el === document.documentElement) return { x: 0, y: 0 };
      const known = memo.get(el);
      if (known) return known;
      const fact = gridFact(el);
      let origin;
      if (fact.starts) {
        const rect = el.getBoundingClientRect();
        origin = { x: rect.left, y: rect.top };
      } else {
        const up = gridOrigin(el.parentElement, memo);
        const move = fact.move;
        origin = move ? { x: up.x + (move[0] ?? 0), y: up.y + (move[1] ?? 0) } : up;
      }
      memo.set(el, origin);
      return origin;
    }
    return { gridOrigin };
  }
  function snapUnits(value, scale) {
    const units = toUnits(value, scale);
    return wholePixel(units) * 64 - units;
  }
  var toUnits = (value, scale) => Math.round(value * scale * 64);
  var wholePixel = (units) => Math.floor(units / 64 + 0.5);
  function flushSnapUnits(start, size, edge, scale) {
    const units = snapUnits(start, scale);
    const end = toUnits(start + size, scale);
    const wall = toUnits(edge, scale);
    if (Math.abs(wall - end) > 32) return units;
    return units + Math.max(0, wholePixel(wall) - wholePixel(end + units)) * 64;
  }

  // client/src/features/media-tags/layout/snap.ts
  var SNAPPED_GROUPS = /* @__PURE__ */ new Set(["genre", "quality", "language", "rating", "ageRating", "status", "logos"]);
  var SNAP_SETTLE_MS = 120;
  var SNAP_AGAIN_EVENTS = ["pointerleave", "focusout", "transitionend", "transitioncancel", "animationend", "animationcancel"];
  var SNAP_PROPERTIES = [["vx", "--je-snap-x"], ["vy", "--je-snap-y"], ["left", "--je-band-left"]];
  var SCALED_PX = 0.05;
  function createSnap(s, JE, deps) {
    void JE;
    const nudges = /* @__PURE__ */ new WeakMap();
    let snapSettle = 0;
    let snapSupport = null;
    let scaleObserver = null;
    const snapWaiting = /* @__PURE__ */ new WeakSet();
    const grid = createGridReader(() => s.flowEpoch);
    const unitsToPx = (units) => units / 64 / s.layoutScale;
    function snapSupported() {
      if (snapSupport === null) {
        snapSupport = false;
        try {
          snapSupport = navigator.vendor === "Google Inc." && typeof ResizeObserver === "function" && typeof ResizeObserverEntry === "function" && "devicePixelContentBoxSize" in ResizeObserverEntry.prototype;
        } catch {
          snapSupport = false;
        }
        if (snapSupport) {
          for (const [, name] of SNAP_PROPERTIES) {
            try {
              CSS.registerProperty({ name, syntax: "*", inherits: false });
            } catch {
            }
          }
        }
      }
      return snapSupport && deps.api.wholePixels;
    }
    function watchScale() {
      if (scaleObserver || typeof ResizeObserver !== "function") return;
      try {
        scaleObserver = new ResizeObserver((entries) => {
          const entry = entries[entries.length - 1];
          const css = entry?.contentBoxSize?.[0]?.inlineSize ?? 0;
          const device = entry?.devicePixelContentBoxSize?.[0]?.inlineSize ?? 0;
          if (!(css > 0 && device > 0)) return;
          const ratio = window.devicePixelRatio || 1;
          const scale = Math.abs(device - css * ratio) <= 1 ? ratio : Math.round(device / css * 100) / 100;
          if (scale === s.layoutScale) return;
          const first = !s.layoutScale;
          s.layoutScale = scale;
          if (!first) for (const el of document.querySelectorAll(".je-tag-host")) {
            const ctrl = s.controllers.get(el);
            if (ctrl && ctrl.layout) s.pendingSnap.add(ctrl);
          }
          if (s.pendingSnap.size) deps.queueIdle();
        });
        scaleObserver.observe(document.documentElement, { box: "device-pixel-content-box" });
        deps.watchFonts();
      } catch {
        scaleObserver = null;
        snapSupport = false;
      }
    }
    function snapReady() {
      if (!snapSupported()) {
        s.pendingSnap.clear();
        return false;
      }
      if (!s.layoutScale) {
        watchScale();
        return false;
      }
      return true;
    }
    function scheduleSnap(ctrl, settle = false) {
      if (!snapSupported()) return;
      watchScale();
      s.pendingSnap.add(ctrl);
      if (!settle) {
        deps.queueIdle();
        return;
      }
      if (snapSettle) clearTimeout(snapSettle);
      snapSettle = setTimeout(() => {
        snapSettle = 0;
        deps.queueIdle();
      }, SNAP_SETTLE_MS);
    }
    function unsnap(ctrl) {
      for (const slot of ctrl.host.children) {
        for (const node of slot.children) {
          if (!(node instanceof HTMLElement) || !nudges.has(node)) continue;
          nudges.delete(node);
          for (const [, name] of SNAP_PROPERTIES) node.style.removeProperty(name);
        }
      }
    }
    function snapAgain(ctrl) {
      if (ctrl.layout === "bands") unsnap(ctrl);
      scheduleSnap(ctrl, true);
    }
    function noteSnapSize(host, width, height) {
      deps.watchSize(host);
      const sizes = s.fittedWidths.get(host);
      if (!sizes) return;
      const known = width > 0 && sizes.observed >= 0;
      sizes.snapWidth = known ? sizes.observed : width;
      sizes.snapHeight = known ? sizes.observedHeight : height;
    }
    function scaled(host, rect) {
      const sizes = s.fittedWidths.get(host);
      const width = host.offsetWidth;
      const height = host.offsetHeight;
      if (sizes && sizes.boxWidth !== void 0 && sizes.boxHeight !== void 0) {
        let agrees = false;
        for (const [across, down] of [[sizes.boxWidth, sizes.boxHeight], [sizes.boxHeight, sizes.boxWidth]]) {
          if (Math.abs(across - width) > 0.5 || Math.abs(down - height) > 0.5) continue;
          agrees = true;
          if (Math.abs(rect.width - across) <= SCALED_PX && Math.abs(rect.height - down) <= SCALED_PX) return false;
        }
        if (agrees) return true;
      }
      return Math.abs(rect.width - width) > 0.51 || Math.abs(rect.height - height) > 0.51;
    }
    function snapLater(ctrl) {
      const host = ctrl.host;
      const card = host.closest(".card, .listItem") || host.parentElement;
      if (!card || snapWaiting.has(host)) return;
      snapWaiting.add(host);
      s.snapCounters.deferred++;
      const inState = (state) => {
        try {
          return card.matches(state);
        } catch {
          return false;
        }
      };
      const settling = () => {
        try {
          return card.getAnimations({ subtree: true }).some((animation) => animation.playState === "running" && /^(?:transform|scale|translate|rotate|zoom)$/.test(animation.transitionProperty || ""));
        } catch {
          return false;
        }
      };
      const again = (event) => {
        if (event.type === "pointerleave") {
          if (event.target !== card || settling()) return;
        } else if (event.type === "focusout") {
          const to = event instanceof FocusEvent ? event.relatedTarget : null;
          if (to instanceof Node && card.contains(to) || settling()) return;
        } else if (inState(":hover") || inState(":focus-within")) {
          return;
        }
        for (const type of SNAP_AGAIN_EVENTS) card.removeEventListener(type, again, true);
        snapWaiting.delete(host);
        if (!(host.isConnected && s.controllers.get(host) === ctrl && ctrl.layout)) return;
        if (ctrl.refit) {
          ctrl.refit = false;
          deps.scheduleFit(ctrl);
        }
        scheduleSnap(ctrl, true);
      };
      for (const type of SNAP_AGAIN_EVENTS) card.addEventListener(type, again, true);
    }
    function measureSnap(cards) {
      if (!snapReady()) return null;
      if (!cards) {
        cards = Array.from(s.pendingSnap);
        s.pendingSnap.clear();
      }
      const started = performance.now();
      const list = cards.filter((c) => c.host.isConnected && s.controllers.get(c.host) === c && c.layout);
      const plans = [];
      const memo = /* @__PURE__ */ new Map();
      for (const ctrl of list) {
        if (s.pendingFit.has(ctrl)) continue;
        const host = ctrl.host;
        const hostRect = host.getBoundingClientRect();
        if (!(hostRect.width > 0 && hostRect.height > 0)) {
          noteSnapSize(host, 0, 0);
          continue;
        }
        if (scaled(host, hostRect)) {
          snapLater(ctrl);
          continue;
        }
        s.snapCounters.cards++;
        const flush = ctrl.layout === "corners" && host.dataset.jeEdge === "flush";
        let any = false;
        let loading = false;
        for (const slot of host.children) {
          if (!slot.classList.contains("je-tag-slot") || !(slot instanceof HTMLElement)) continue;
          const band = ctrl.layout === "bands" && slot.dataset.jeSlot === "top";
          const items = [];
          let origin = null;
          for (const node of slot.children) {
            if (!(node instanceof HTMLElement)) continue;
            const group = node.dataset.jeGroup;
            const snapped = !!group && SNAPPED_GROUPS.has(group);
            if (!snapped && !band) continue;
            const was = nudges.get(node);
            const rect = node.getBoundingClientRect();
            if (!(rect.width > 0 && rect.height > 0)) {
              if (was) plans.push({ node, x: 0, y: 0, vx: 0, left: 0, band: null });
              continue;
            }
            origin ?? (origin = grid.gridOrigin(slot, memo));
            const ux = rect.left - origin.x - (was ? was.x : 0);
            const uy = rect.top - origin.y - (was ? was.y : 0);
            const across = flush ? flushSnapUnits(ux, rect.width, hostRect.right - origin.x, s.layoutScale) : snapUnits(ux, s.layoutScale);
            const down = flush ? flushSnapUnits(uy, rect.height, hostRect.bottom - origin.y, s.layoutScale) : snapUnits(uy, s.layoutScale);
            items.push({ node, rect, ux, uy, dx: snapped ? unitsToPx(across) : 0, dy: snapped ? unitsToPx(down) : 0, group: !!group });
          }
          if (!loading && deps.imagesLoading(slot)) loading = true;
          if (!items.length) continue;
          any = true;
          if (band) deps.watchBand(slot);
          const values = !band || !origin ? null : deps.bandHeld(slot) ? items.map(() => null) : deps.bandNudges(slot, origin, items);
          items.forEach((item, i) => {
            if (!item.group) return;
            if (!values) {
              plans.push({ node: item.node, x: item.dx, y: item.dy, vx: item.dx, left: 0, band: null });
              return;
            }
            const value = values[i];
            plans.push({ node: item.node, x: value ? item.dx : 0, y: item.dy, vx: value ? value.vx : 0, left: value ? value.left : 0, band: slot });
          });
        }
        if (any) noteSnapSize(host, hostRect.width, hostRect.height);
        if (loading) deps.awaitImages(ctrl);
      }
      s.snapCounters.passes++;
      s.snapCounters.passMs += performance.now() - started;
      return plans;
    }
    function applySnap(plans) {
      for (const plan of plans) {
        const { node } = plan;
        const was = nudges.get(node);
        const next = { x: plan.x, y: plan.y, vx: plan.vx ? `${plan.vx}px` : "", vy: plan.y ? `${plan.y}px` : "", left: plan.left ? `${plan.left}px` : "" };
        for (const [key, name] of SNAP_PROPERTIES) {
          if ((was ? was[key] : "") === next[key]) continue;
          if (next[key]) node.style.setProperty(name, next[key]);
          else node.style.removeProperty(name);
          s.snapCounters.moved++;
          if (plan.band && key !== "vy") deps.noteBandWrite(plan.band);
        }
        if (next.vx || next.vy || next.left) nudges.set(node, next);
        else nudges.delete(node);
      }
    }
    function releaseScale() {
      scaleObserver?.disconnect();
      scaleObserver = null;
    }
    function flushSnap() {
      const plans = measureSnap();
      if (plans) applySnap(plans);
    }
    function endSnapWait(host) {
      snapWaiting.delete(host);
    }
    return {
      endSnapWait,
      snapSupported,
      snapReady,
      scheduleSnap,
      unsnap,
      snapAgain,
      snapLater,
      measureSnap,
      applySnap,
      flushSnap,
      releaseScale,
      /** Counts of the whole-pixel pass and the time its reads took (performance checks). */
      snapStats: () => ({ ...s.snapCounters, scale: s.layoutScale, waiting: s.pendingSnap.size })
    };
  }

  // client/src/features/media-tags/layout/snap-bands.ts
  var BAND_OWN_MS = 1e3;
  var BAND_LINE_PX = 1;
  function createSnapBands(s, JE, deps) {
    void JE;
    let bandObserver = null;
    const bandSizes = /* @__PURE__ */ new WeakMap();
    const bandRooms = /* @__PURE__ */ new WeakMap();
    const bandWrites = /* @__PURE__ */ new WeakMap();
    const bandHeld = /* @__PURE__ */ new WeakSet();
    let bandsWatched = /* @__PURE__ */ new WeakSet();
    const toUnits2 = (px) => Math.round(px * s.layoutScale * 64);
    const unitsToPx = (units) => units / 64 / s.layoutScale;
    function onBandSizes(entries) {
      for (const entry of entries) {
        const slot = entry.target;
        if (!slot.isConnected) {
          bandObserver?.unobserve(slot);
          bandsWatched.delete(slot);
          bandSizes.delete(slot);
          continue;
        }
        const seen = bandSizes.get(slot);
        const { width, height } = entry.contentRect;
        bandSizes.set(slot, [width, height]);
        const host = slot.closest(".je-tag-host");
        const ctrl = host ? s.controllers.get(host) : null;
        if (!ctrl || !ctrl.layout || !(slot instanceof HTMLElement)) continue;
        const wrote = bandWrites.get(slot);
        const recent = wrote !== void 0 && performance.now() - wrote < BAND_OWN_MS;
        const room = bandRooms.get(slot);
        const own = recent && room !== void 0 && bandSignature(slot) === room.held;
        const lines = own && room !== void 0 && Math.abs(height - room.height) >= BAND_LINE_PX;
        const changed = seen ? Math.abs((seen[0] ?? 0) - width) >= SNAP_SAME_PX || Math.abs((seen[1] ?? 0) - height) >= SNAP_SAME_PX : lines;
        if (!changed) continue;
        if (bandHeld.has(slot)) {
          if (own) continue;
          bandHeld.delete(slot);
        } else if (lines) {
          bandHeld.add(slot);
          s.snapCounters.held++;
        }
        deps.snapAgain(ctrl);
        if (bandHeld.has(slot)) bandWrites.set(slot, performance.now());
      }
    }
    function bandSignature(slot) {
      try {
        const style = getComputedStyle(slot);
        const box = slot.getBoundingClientRect();
        const pad = (side) => parseFloat(style.getPropertyValue(`padding-${side}`)) || 0;
        const rects = [];
        for (const child of slot.children) {
          const rect = child.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) rects.push(rect);
        }
        return bandHolds(box.width - pad("left") - pad("right"), style.columnGap, rects);
      } catch {
        return "";
      }
    }
    function bandHolds(room, gap, rects) {
      return `${toUnits2(room)}:${gap}:${rects.map((rect) => `${toUnits2(rect.width)}x${toUnits2(rect.height)}`).join(",")}`;
    }
    function watchBand(slot) {
      if (bandsWatched.has(slot)) return;
      bandsWatched.add(slot);
      if (!bandObserver) bandObserver = new ResizeObserver(onBandSizes);
      bandObserver.observe(slot);
    }
    function releaseBands() {
      bandObserver?.disconnect();
      bandObserver = null;
      bandsWatched = /* @__PURE__ */ new WeakSet();
    }
    function bandNudges(slot, origin, items) {
      const out = new Array(items.length).fill(null);
      let gap = 0;
      let start = 0;
      let end = 0;
      try {
        const style = getComputedStyle(slot);
        const box = slot.getBoundingClientRect();
        const pad = (side) => parseFloat(style.getPropertyValue(`padding-${side}`)) || 0;
        gap = Math.floor((parseFloat(style.columnGap) || 0) * s.layoutScale * 64 + 1e-3);
        start = toUnits2(box.left + pad("left") - origin.x);
        end = toUnits2(box.right - pad("right") - origin.x);
        bandRooms.set(slot, { height: box.height - pad("top") - pad("bottom"), held: bandHolds(box.width - pad("left") - pad("right"), style.columnGap, items.map((item) => item.rect)) });
      } catch {
        return out;
      }
      const at = (i) => items[i];
      const lines = [];
      items.forEach((item, i) => {
        const line = lines[lines.length - 1];
        if (line && Math.abs(at(line[0] ?? 0).uy - item.uy) < 1) line.push(i);
        else lines.push([i]);
      });
      const pixel = 64 * s.layoutScale;
      const plans = lines.map((line) => {
        const n = line.length;
        const x = line.map((i) => toUnits2(at(i).ux));
        const w = line.map((i) => toUnits2(at(i).rect.width));
        const d = line.map((i) => toUnits2(at(i).dx));
        const xs = (j) => x[j] ?? 0, ws = (j) => w[j] ?? 0, ds = (j) => d[j] ?? 0;
        const free = end - start - w.reduce((sum, width) => sum + width, 0) - gap * (n - 1);
        const plan = { values: null, free, gives: 0, head: ws(0), headNudge: ds(0) };
        if (line.some((i) => !at(i).group)) return plan;
        const first = at(line[0] ?? 0).node === slot.firstElementChild;
        const between = (j) => xs(j + 1) - (xs(j) + ws(j)) - gap;
        let roomy = first ? n === 1 || between(0) >= 2 * pixel : xs(0) - start >= pixel;
        for (let j = first ? 1 : 0; j < n - 1; j++) roomy = roomy && between(j) >= pixel;
        if (!roomy) return plan;
        const lengths = (j) => j >= (first ? 2 : 1);
        plan.values = line.map((_, j) => ({ vx: unitsToPx(ds(j)), left: lengths(j) ? unitsToPx(between(j - 1) + ds(j)) : 0 }));
        const taken = d.reduce((sum, nudge, j) => sum + (first && j === 0 ? nudge : -nudge) + (lengths(j) ? between(j - 1) + nudge : 0), 0);
        plan.gives = Math.max(0, -taken);
        return plan;
      });
      const slack = Math.max(4, Math.round(pixel / 8));
      for (let k = 0; k + 1 < plans.length; k++) {
        const above = plans[k];
        const below = plans[k + 1];
        if (!above || !below || !above.values && !below.values) continue;
        const room = above.free + (above.values ? above.gives : 0);
        const needs = below.head - (below.values ? Math.max(0, below.headNudge) : 0) + gap;
        if (room + slack >= needs) {
          above.values = null;
          below.values = null;
        }
      }
      plans.forEach((plan, k) => {
        const values = plan.values;
        if (values) (lines[k] ?? []).forEach((i, j) => {
          out[i] = values[j] ?? null;
        });
      });
      return out;
    }
    return {
      bandNudges,
      watchBand,
      releaseBands,
      /** A band's margins across were just written or taken off (onBandSizes blames a change of lines on them for a moment). */
      noteBandWrite: (slot) => {
        bandWrites.set(slot, performance.now());
      },
      /** Whether a band is held: left as it is across until it changes size for another reason. */
      bandHeld: (slot) => bandHeld.has(slot)
    };
  }

  // client/src/features/media-tags/layout/tag-layout.ts
  function createTagLayout(JE) {
    const s = createLayoutState();
    const deps = {};
    Object.assign(deps, createLooks(s, JE, deps));
    Object.assign(deps, createCardContext(s, JE, deps));
    Object.assign(deps, createPresent(s, JE, deps));
    Object.assign(deps, createFitMeasure(s, JE, deps));
    Object.assign(deps, createFitApply(s, JE, deps));
    Object.assign(deps, createGroups(s, JE, deps));
    const flow = createFlow(s, JE, deps);
    const idle = createFlowIdle(s, JE, deps);
    const snap = createSnap(s, JE, deps);
    const moved = createMovedCards(s, JE, deps);
    Object.assign(deps, createPresentLater(s, deps), flow, idle, createLive(s, JE, deps), snap, createSnapBands(s, JE, deps), createFontsRefit(s, JE, deps));
    JE.session?.onUserChange?.("tag-layout", () => {
      deps.invalidateSettings();
      deps.clearAll();
      s.cardData = /* @__PURE__ */ new WeakMap();
      s.awaitingData = /* @__PURE__ */ new WeakMap();
    });
    const VOCABULARY_KEYS = {
      group: {},
      slot: {},
      language: {},
      tab: {},
      adminTab: {},
      field: {},
      builtin: {},
      "type": {
        "movie": "jellyseerr_card_badge_movie",
        "series": "tag_looks_type_series",
        "season": "jellyseerr_report_issue_season",
        "episode": "jellyseerr_report_issue_episode",
        "boxset": "jellyseerr_card_badge_collection",
        "video": "jellyseerr_report_issue_type_video"
      },
      "layout": {
        "corners": "tag_looks_layout_corners",
        "bands": "tag_looks_layout_bands",
        "caption": "panel_settings_ui_tag_slot_caption_caption",
        "summary": "tag_layout_summary",
        "minimal": "tag_looks_layout_minimal"
      },
      "edge": {
        "default": "common_default",
        "tight": "panel_settings_ui_tag_edge_tight",
        "flush": "panel_settings_ui_tag_edge_flush"
      },
      "gap": {
        "tight": "panel_settings_ui_tag_edge_tight",
        "default": "common_default",
        "roomy": "tag_gap_roomy"
      },
      "preset": {
        "default": "common_default",
        "glass": "panel_settings_ui_tag_style_preset_glass",
        "outline": "panel_settings_ui_tag_style_preset_outline",
        "dark": "panel_settings_ui_tag_style_preset_dark",
        "light": "panel_settings_ui_tag_style_preset_light",
        "mono": "panel_settings_ui_tag_style_preset_mono",
        "poster": "panel_settings_ui_tag_style_preset_poster"
      }
    };
    VOCABULARY_KEYS.group = {
      "status": "panel_settings_ui_tag_group_status",
      "quality": "panel_settings_ui_tag_group_quality",
      "rating": "panel_settings_ui_tag_group_rating",
      "age_rating": "panel_settings_ui_tag_group_age_rating",
      "logos": "common_logos",
      "language": "panel_settings_ui_tag_group_language",
      "genre": "common_genre",
      "custom": "common_custom",
      "awards": "awards_label"
    };
    VOCABULARY_KEYS.slot = {
      "off": "panel_settings_ui_tag_slot_off",
      "corners_tl": "panel_settings_ui_tag_slot_corners_tl",
      "corners_tc": "panel_settings_ui_tag_slot_corners_tc",
      "corners_bc": "panel_settings_ui_tag_slot_corners_bc",
      "corners_ml": "panel_settings_ui_tag_slot_corners_ml",
      "corners_mr": "panel_settings_ui_tag_slot_corners_mr",
      "corners_c": "panel_settings_ui_tag_slot_corners_c",
      "corners_tr": "panel_settings_ui_tag_slot_corners_tr",
      "corners_bl": "panel_settings_ui_tag_slot_corners_bl",
      "corners_br": "panel_settings_ui_tag_slot_corners_br",
      "bands_top": "panel_settings_ui_tag_slot_bands_top",
      "bands_bottom": "panel_settings_ui_tag_slot_bands_bottom",
      "caption_poster": "panel_settings_ui_tag_slot_caption_poster",
      "caption_caption": "panel_settings_ui_tag_slot_caption_caption",
      "summary_pill": "panel_settings_ui_tag_slot_summary_pill",
      "summary_hover": "panel_settings_ui_tag_slot_summary_hover",
      "minimal_top": "panel_settings_ui_tag_slot_minimal_top",
      "minimal_dots": "panel_settings_ui_tag_slot_minimal_dots",
      "minimal_corner": "panel_settings_ui_tag_slot_minimal_corner",
      "minimal_hover": "panel_settings_ui_tag_slot_summary_hover"
    };
    VOCABULARY_KEYS.language = {
      "partial_tooltip": "language_tags_partial_tooltip",
      "audio": "jellyseerr_report_issue_type_audio",
      "subtitles": "jellyseerr_report_issue_type_subtitles",
      "style": "panel_settings_subtitles_style",
      "flags": "language_tags_flags",
      "codes": "language_tags_codes",
      "count_badge": "language_tags_count_badge",
      "badge_off": "track_off",
      "badge_only": "language_tags_badge_only",
      "badge_both": "language_tags_badge_both",
      "dual": "language_tags_dual",
      "multi": "language_tags_multi",
      "count_tooltip": "language_tags_count_tooltip",
      "subtitles_sdh": "language_tags_subtitles_sdh"
    };
    VOCABULARY_KEYS.tab = {
      "layout": "common_layout",
      "groups": "common_groups",
      "badges": "panel_media_tags_tab_badges",
      "badges_short": "common_badges",
      "rules": "panel_media_tags_tab_rules",
      "rules_short": "common_rules",
      "colours": "common_colours",
      "server": "common_server",
      "server_name": "panel_media_tags_tab_server_name"
    };
    VOCABULARY_KEYS.adminTab = {
      "overview": "admin_tags_tab_overview",
      "layout": "admin_tags_tab_layout",
      "groups": "common_groups",
      "rules": "common_rules",
      "colours": "common_colours",
      "badges": "panel_media_tags_tab_badges",
      "server": "common_server"
    };
    VOCABULARY_KEYS.field = {
      "library": "tag_looks_field_library",
      "type": "tag_looks_field_type",
      "genre": "common_genre",
      "agerating": "tag_looks_field_agerating"
    };
    VOCABULARY_KEYS.builtin = {
      "cinephile": "tag_presets_builtin_cinephile",
      "cinephile_desc": "tag_presets_builtin_cinephile_desc",
      "minimal": "tag_looks_layout_minimal",
      "minimal_desc": "tag_presets_builtin_minimal_desc",
      "kids": "tag_presets_builtin_kids",
      "kids_desc": "tag_presets_builtin_kids_desc"
    };
    function sizeLabel(kind, value) {
      return kind === "scale" ? `${Math.round((TAG_SCALES[value] ?? 1) * 100)}%` : JE.t(VOCABULARY_KEYS.gap[value] || "");
    }
    const api = {
      sizeLabel,
      VOCABULARY_KEYS,
      isLegacySettings: deps.isLegacySettings,
      GROUPS: DEFAULT_ORDER.slice(),
      LAYOUT_SLOTS,
      DEFAULT_ORDER: DEFAULT_ORDER.slice(),
      DEFAULT_CAPS: { ...DEFAULT_CAPS },
      MAX_CAP,
      preserveLegacySizing,
      TAG_SCALES,
      TAG_GAPS,
      TAG_KINDS,
      KIND_LOOK_LIMITS,
      readKindLooks,
      kindLooksToWire,
      kindLooksCss,
      readScale,
      readGap,
      EDGE_SPACINGS: { ...EDGE_SPACINGS },
      DEFAULT_PROFILES,
      SHAPES: SHAPES.slice(),
      RECOMMENDED_SHAPES,
      CONTAINER_CLASS: s.CONTAINER_CLASS,
      SLOT_TO_POSITION,
      POSITION_TO_SLOT,
      POSITION_SETTINGS,
      buildStyles: null,
      /**
       * Whether resting cards may be laid out in flow (flow.ts flowFor). Off, every card keeps the positioned
       * layout; refreshPresentation() applies a change to cards already on the page (the pixel-comparison harness
       * flips it).
       */
      restingFlow: true,
      /**
       * Decide a card's resting layout again: something outside this module changed what it may be (a status tag
       * gained or lost its live backdrop filter, the status-tag painter).
       */
      syncFlowOf(host) {
        const ctrl = host ? s.controllers.get(host) : null;
        if (ctrl && ctrl.layout) deps.syncFlow(ctrl, deps.resolveLayout(ctrl));
      },
      /** What is remembered of the page's CSS, and how often it was asked (performance checks). */
      flowStats: () => ({ alike: s.flowAlike.size, verdicts: s.flowVerdicts.size, ...s.flowCounters }),
      /**
       * Whether group containers are nudged to the whole pixel they were painted from when they were contained
       * (snap.ts). Off, they stay where the layout puts them; refreshPresentation() applies a change to cards
       * already on the page (the pixel-comparison harness flips it).
       */
      wholePixels: true,
      /** Run the pending whole-pixel pass now (tests; the page runs it in idle time). */
      flushSnap: snap.flushSnap,
      /** Counts of the whole-pixel pass and the time its reads took (performance checks). */
      snapStats: snap.snapStats,
      /** What the idle pass still has to do, and what a card costs a slice (performance checks). */
      idleStats: idle.idleStats,
      normalizeGroup,
      readEdge,
      normalizeSettings: deps.normalizeSettings,
      promoteLegacySettings: deps.promoteLegacySettings,
      invalidateSettings: deps.invalidateSettings,
      resolveLayout: deps.resolveLayout,
      lookSource: deps.lookSource,
      setPreviewLook: deps.setPreviewLook,
      shapeOf: deps.shapeOf,
      shapeOfCard: deps.shapeOfCard,
      readShapeOverrides,
      shapesToWire,
      setCardContext: deps.setCardContext,
      cardIdentity: deps.cardIdentity,
      awaitCardContext: deps.awaitCardContext,
      releaseCardContext: deps.releaseCardContext,
      resumePresentation: deps.resumePresentation,
      resumeDue: deps.resumeDue,
      ensureHost: deps.ensureHost,
      placeTogether: deps.placeTogether,
      /** Take a finished card's host along to the next card of its item (moved-cards.ts; the tag pipeline's kept-cards.ts). */
      lift: moved.lift,
      land: moved.land,
      commitGroup: deps.commitGroup,
      removeGroup: deps.removeGroup,
      hasGroup: deps.hasGroup,
      getGroup: deps.getGroup,
      refreshPresentation: deps.refreshPresentation,
      describe: deps.describe,
      clearCard: deps.clearCard,
      clearAll: deps.clearAll,
      removeGroupEverywhere: deps.removeGroupEverywhere,
      prepareCard: deps.prepareCard,
      compactQualityLabel,
      singleChipGroup: deps.singleChipGroup,
      reinitialize: deps.reinitialize,
      flushFit: deps.flushFit,
      fitReveal: deps.fitReveal,
      chipsThatFit,
      rowsHeight,
      rowBudget,
      isGroup: (name) => normalizeGroup(name) !== null
    };
    Object.assign(deps, { api });
    return api;
  }

  // client/src/features/shared/open-title.ts
  function openTitle(hash) {
    const host = window, router = host.Emby?.Page;
    if (router?.show && router.lastPath !== hash.slice(1)) void router.show(hash);
    else window.location.hash = router?.show ? hash.replace("#/", "#!/") : hash;
  }
  function followTitleLink(event) {
    if (event.defaultPrevented || !(event instanceof MouseEvent) || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element && event.target.closest('a[href^="#/details?"]');
    if (!link || link.target || link.hash === window.location.hash) return;
    event.preventDefault();
    openTitle(link.hash);
  }

  // client/src/features/media-tags/layout/tag-layout-entry.ts
  var bridge = tagRulesHost();
  bridge.core ?? (bridge.core = {});
  var layout = createTagLayout({
    get currentSettings() {
      return bridge.currentSettings || {};
    },
    get pluginConfig() {
      return bridge.pluginConfig || {};
    },
    core: {
      get tagLook() {
        return bridge.core?.tagLook;
      },
      ui: {
        injectCss: (id, css) => bridge.core?.ui?.injectCss(id, css),
        isScrolling: () => bridge.core?.ui?.isScrolling?.() ?? false
      },
      dom: { afterNextPaint: (callback) => bridge.core?.dom?.afterNextPaint ? bridge.core.dom.afterNextPaint(callback) : requestAnimationFrame(callback) },
      tagRenderer: { isIgnoredContext: (element) => bridge.core?.tagRenderer?.isIgnoredContext(element) ?? false },
      tagScopes: { excludes: (group, element) => bridge.core?.tagScopes?.excludes(group, element) ?? false },
      get tagHidden() {
        return bridge.core?.tagHidden;
      },
      get tagText() {
        return bridge.core?.tagText;
      },
      get tagImages() {
        return bridge.core?.tagImages;
      }
    },
    // Resolve these services at call time: their ordered entries follow the layout.
    tagPosterColours: {
      track: (host) => bridge.tagPosterColours?.track(host),
      release: (host) => bridge.tagPosterColours?.release(host)
    },
    get statusTagBackdrop() {
      return bridge.statusTagBackdrop;
    },
    drawDue: () => bridge.tagPipeline?.scanIfDue?.(),
    session: { onUserChange: (name, callback) => bridge.session?.onUserChange?.(name, callback) },
    t: (key, values) => bridge.t(key, values)
  });
  bridge.mediaTagsSettingsUi = { get registry() {
    return export3(bridge);
  } };
  bridge.core.tagLayout = layout;
  bridge.reinitializeTagLayout = layout.reinitialize;
  bridge.core.lifecycle?.register("title-links").addListener(document, "click", followTitleLink);
})();
})();
//# sourceMappingURL=tag-layout.js.map
