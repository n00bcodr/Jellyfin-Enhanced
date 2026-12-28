(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }

  // client/src/features/settings/host.ts
  function settingsHost() {
    const host = window;
    const JE = host.JellyfinEnhanced;
    if (!JE) throw new Error("Settings require Jellyfin Enhanced");
    const ctx2 = featureContext("settings", JE, {});
    return { JE, ctx: ctx2, apiClient: () => host.ApiClient, actions: host.Dashboard };
  }

  // client/src/features/settings/state.ts
  function installState(JE) {
    JE.CONFIG = {
      // Use getters so values always reflect the latest pluginConfig even if assigned later
      // 0 is a real value (toasts off), so only a missing or invalid setting falls back to 1500.
      get TOAST_DURATION() {
        const value = JE.pluginConfig?.ToastDuration;
        return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 1500;
      },
      // A second at least: 15, meant as seconds, closed the panel the moment it opened.
      get HELP_PANEL_AUTOCLOSE_DELAY() {
        return Math.max(1e3, Number(JE.pluginConfig?.HelpPanelAutocloseDelay) || 15e3);
      }
    };
    JE.state = JE.state || {
      activeShortcuts: {},
      // { itemId, surface: 'continuewatching'|'nextup'|null, ts } captured on a menu trigger.
      removeContext: null
    };
    JE.keyCombo = function(e) {
      const key = e.key;
      const isLetter = /^[a-zA-Z]$/.test(key);
      const isShiftedSymbol = key.length === 1 && key !== " " && !isLetter;
      return (e.metaKey ? "Meta+" : "") + (e.ctrlKey ? "Ctrl+" : "") + (e.altKey ? "Alt+" : "") + (e.shiftKey && !isShiftedSymbol ? "Shift+" : "") + (isLetter ? key.toUpperCase() : key);
    };
    JE.normalizeShortcutKey = function(key) {
      if (typeof key !== "string") return key;
      return key.replace(/Shift\+([^A-Za-z0-9\s,./;'\[\]\\=`-])$/, "$1");
    };
    JE.initializeShortcuts = function() {
      const pluginDefaults = JE.pluginConfig || {};
      const userShortcutsConfig = JE.userConfig?.shortcuts || {};
      const defaultShortcuts = Array.isArray(pluginDefaults.Shortcuts) ? pluginDefaults.Shortcuts.reduce((acc, s) => {
        if (s && s.Name && s.Key !== void 0) acc[s.Name] = s.Key;
        return acc;
      }, {}) : {};
      const userShortcuts = Array.isArray(userShortcutsConfig.Shortcuts) ? userShortcutsConfig.Shortcuts.reduce((acc, s) => {
        if (s && s.Name && s.Key !== void 0) acc[s.Name] = s.Key;
        return acc;
      }, {}) : {};
      JE.state.activeShortcuts = JE.state.activeShortcuts || {};
      Object.assign(JE.state.activeShortcuts, defaultShortcuts, userShortcuts);
      Object.keys(JE.state.activeShortcuts).forEach(function(name) {
        JE.state.activeShortcuts[name] = JE.normalizeShortcutKey(JE.state.activeShortcuts[name] ?? "");
      });
    };
  }

  // client/src/features/settings/inheritance.ts
  var INHERITED_KEYS = [
    "showEditionTag",
    "editionTagOrder",
    "showLowQualitySourceTag",
    "resolutionTagOrder",
    "sourceTagOrder",
    "dynamicRangeTagOrder",
    "specialFormatTagOrder",
    "videoCodecTagOrder",
    "audioInfoTagOrder",
    "seriesQualityAggregation",
    "showRuntimeTag",
    "showAspectRatioTag",
    "showFrameRateTag",
    "showVersionsTag",
    "showBitrateTag",
    "runtimeTagOrder",
    "aspectRatioTagOrder",
    "frameRateTagOrder",
    "versionsTagOrder",
    "bitrateTagOrder",
    "qualityAudioDisplayMode",
    "qualityVideoCodecDisplayMode",
    "qualityHdrDisplayMode",
    "qualityMinimumResolution",
    "qualityHideSdr"
  ];
  var inheritance = /* @__PURE__ */ new WeakMap();
  function installInheritance(JE) {
    JE.inheritedSettingKeys = Object.freeze(INHERITED_KEYS.slice());
    JE.isSettingInherited = (settings, key) => {
      const state = inheritance.get(settings);
      return !!state && state.inherited.has(key) && settings[key] === state.defaults[key];
    };
    JE.setSettingInherited = (settings, key, inherit) => {
      const state = inheritance.get(settings);
      if (!state || !INHERITED_KEYS.includes(key)) return false;
      if (inherit) {
        state.inherited.add(key);
        settings[key] = state.defaults[key];
      } else {
        state.inherited.delete(key);
      }
      return true;
    };
    JE.inheritedSettingDefault = (settings, key) => inheritance.get(settings)?.defaults[key];
  }
  var withInheritance = (settings, source) => {
    const state = inheritance.get(settings);
    if (!state) return source;
    let out = source;
    for (const key of [...state.inherited]) {
      if (settings[key] !== state.defaults[key]) {
        state.inherited.delete(key);
        continue;
      }
      if (out === source) out = { ...source };
      out[key] = null;
    }
    return out;
  };

  // client/src/features/shared/rating-settings.ts
  var RATING_SOURCE_IDS = [
    "community",
    "critic",
    "imdb",
    "tmdb",
    "rtCritic",
    "rtAudience",
    "metacritic",
    "letterboxd",
    "trakt",
    "myAnimeList",
    "metacriticUser",
    "rogerEbert",
    "mdblist"
  ];
  function isRatingSource(value) {
    return typeof value === "string" && RATING_SOURCE_IDS.some((id) => id === value);
  }
  function normalizeRatingSources(value) {
    return Array.isArray(value) ? [...new Set(value.filter(isRatingSource))] : null;
  }
  function resolveRatingMinScore(userValue, adminValue) {
    const minimum = Number(userValue ?? adminValue ?? 0);
    return Number.isFinite(minimum) ? Math.max(0, Math.min(10, minimum)) : 0;
  }
  function resolveRatingColorByScore(userValue, adminValue) {
    return (userValue ?? adminValue) === true;
  }

  // client/src/features/shared/subtitle-looks.ts
  var SUBTITLE_LOOKS = [
    { textColor: "#FFFFFFFF", bgColor: "transparent" },
    { textColor: "#FFFFFFFF", bgColor: "#000000FF" },
    { textColor: "#FFFFFFFF", bgColor: "#000000B2" },
    { textColor: "#FFFF00FF", bgColor: "#000000B2" },
    { textColor: "#FFFFFFFF", bgColor: "#444444B2" },
    { textColor: "#000000FF", bgColor: "#FFFFFFFF" }
  ];

  // client/src/features/settings/defaults.ts
  function loadSettings(JE) {
    const userSettings = JE.userConfig?.settings || {};
    const pluginDefaults = JE.pluginConfig || {};
    const hardcodedDefaults = {
      autoPauseEnabled: true,
      autoResumeEnabled: false,
      autoPipEnabled: false,
      autoSkipIntro: false,
      autoSkipOutro: false,
      autoSkipRecap: false,
      autoSkipPreview: false,
      autoSkipCommercial: false,
      selectedStylePresetIndex: 0,
      selectedFontSizePresetIndex: 2,
      selectedFontFamilyPresetIndex: 0,
      selectedTextEffectPresetIndex: 0,
      customSubtitleTextColor: "#FFFFFFFF",
      customSubtitleBgColor: "#00000000",
      usingCustomColors: false,
      disableCustomSubtitleStyles: false,
      subtitleVerticalPosition: 95,
      subtitleHorizontalPosition: 50,
      randomButtonEnabled: true,
      randomIncludeMovies: true,
      randomIncludeShows: true,
      randomUnwatchedOnly: false,
      randomScopeCurrentContainer: false,
      randomSourceId: "",
      showWatchProgress: false,
      showFileSizes: false,
      showItemBitrate: false,
      requestsStatusBadgeEnabled: true,
      showAudioLanguages: true,
      removeContinueWatchingEnabled: false,
      watchProgressMode: "percentage",
      itemBitrateMode: "video",
      watchProgressTimeFormat: "hours",
      pauseScreenEnabled: true,
      pauseScreenDelaySeconds: 5,
      useNativePosterTags: true,
      qualityTagsEnabled: false,
      genreTagsEnabled: false,
      languageTagsEnabled: false,
      ratingTagsEnabled: false,
      ageRatingTagsEnabled: false,
      statusTagsEnabled: false,
      logoTagsEnabled: false,
      awardsTagsEnabled: false,
      awardsTagsPosition: "top-left",
      peopleTagsEnabled: false,
      tagsHideOnHover: false,
      showResolutionTag: true,
      showSourceTag: true,
      showDynamicRangeTag: true,
      showSpecialFormatTag: true,
      showVideoCodecTag: true,
      showAudioInfoTag: true,
      // Source and edition preferences.
      showEditionTag: true,
      editionTagOrder: 7,
      showRuntimeTag: false,
      runtimeTagOrder: 8,
      showAspectRatioTag: false,
      aspectRatioTagOrder: 9,
      showFrameRateTag: false,
      frameRateTagOrder: 10,
      showVersionsTag: false,
      versionsTagOrder: 11,
      showBitrateTag: false,
      bitrateTagOrder: 12,
      showLowQualitySourceTag: false,
      resolutionTagOrder: 1,
      sourceTagOrder: 2,
      dynamicRangeTagOrder: 3,
      specialFormatTagOrder: 4,
      videoCodecTagOrder: 5,
      audioInfoTagOrder: 6,
      qualityTagsPosition: "top-left",
      genreTagsPosition: "top-right",
      languageTagsPosition: "bottom-left",
      ratingTagsPosition: "bottom-right",
      ageRatingTagsPosition: "bottom-right",
      logoTagsPosition: "bottom-left",
      statusTagsPosition: "top-right",
      ratingTagsOnMovies: true,
      ratingTagsOnSeries: true,
      ratingTagsOnSeasons: true,
      ratingTagsOnEpisodes: true,
      ratingTagsOnContinueWatching: true,
      ratingTagsOnNextUp: true,
      ratingTagsShowCommunity: true,
      ratingTagsShowCritic: true,
      statusTagsJustAdded: true,
      statusTagsNewRelease: true,
      statusTagsTrending: true,
      statusTagsSchedule: true,
      statusTagsMilestones: true,
      statusTagsSeriesStatus: false,
      statusTagsScenes: false,
      statusTagsLeaving: false,
      statusTagsDirectPlay: false,
      // Custom tag group (the administrator's tag/collection rules, tags/customtags.js).
      customTagsEnabled: false,
      customTagsPosition: "top-left",
      // Language Tags display (normalized in tags/languagetags.js).
      languageTagsShowAudio: true,
      languageTagsShowSubtitles: false,
      languageTagsStyle: "flags",
      languageTagsCountBadge: "off",
      // Poster tag layout scalars (0 = a document from before layouts; see core/tag-layout.js).
      tagLayout: "corners",
      tagLabelDensity: "full",
      tagLayoutSettingsVersion: 0,
      tagScale: "default",
      tagGap: "default",
      qualityAudioDisplayMode: "highest",
      qualityVideoCodecDisplayMode: "highest",
      qualityHdrDisplayMode: "highest",
      qualityMinimumResolution: "off",
      qualityHideSdr: false,
      qualityTagsPreferredAudioLanguage: "",
      // Series/season quality aggregation policy.
      seriesQualityAggregation: "representative",
      showRatingInPlayer: true,
      reviewsExpandedByDefault: false,
      contentWarningsExpanded: false,
      displayLanguage: "",
      calendarDisplayMode: "list",
      calendarDefaultViewMode: "agenda",
      disableAllShortcuts: false,
      longPress2xEnabled: false,
      subtitleSyncButtonEnabled: false,
      pipButtonEnabled: false,
      jumpBackButtonEnabled: false,
      lastOpenedTab: "shortcuts"
    };
    const pluginDefaultAliases = {
      selectedStylePresetIndex: "DefaultSubtitleStyle",
      selectedFontSizePresetIndex: "DefaultSubtitleSize",
      selectedFontFamilyPresetIndex: "DefaultSubtitleFont",
      selectedTextEffectPresetIndex: "DefaultSubtitleTextEffect",
      displayLanguage: "DefaultLanguage",
      watchProgressMode: "WatchProgressDefaultMode"
    };
    const getPluginDefault = (key) => [key, key.charAt(0).toUpperCase() + key.slice(1), pluginDefaultAliases[key] ?? key].map((name) => pluginDefaults[name]).find((value) => value != null);
    const mergedSettings = { ...userSettings };
    for (const key in hardcodedDefaults) {
      const value = userSettings[key];
      const usable = value != null && (typeof value !== "object" || Array.isArray(value) && value.length > 0);
      mergedSettings[key] = usable ? value : getPluginDefault(key) ?? hardcodedDefaults[key];
    }
    mergedSettings.languageTagsPriority = JE.core?.mediaLanguage?.priorityList(userSettings.languageTagsPriority) ?? null;
    mergedSettings.languageTagsPriorityStrict = typeof userSettings.languageTagsPriorityStrict === "boolean" ? userSettings.languageTagsPriorityStrict : null;
    mergedSettings.ratingTagsSources = normalizeRatingSources(userSettings.ratingTagsSources);
    mergedSettings.ratingTagsMinScore = resolveRatingMinScore(userSettings.ratingTagsMinScore, pluginDefaults.RatingTagsMinScore);
    mergedSettings.ratingTagsColorByScore = resolveRatingColorByScore(userSettings.ratingTagsColorByScore, pluginDefaults.RatingTagsColorByScore);
    for (const key of ["tagLayouts", "tagGroupCaps", "tagGroupScopes", "tagLayoutLocks", "tagShapeOverrides"]) {
      const value = userSettings[key];
      mergedSettings[key] = value && typeof value === "object" && !Array.isArray(value) ? value : null;
    }
    for (const key of ["tagGroupOrder", "tagKindLooks", "tagLookRules"]) {
      const value = userSettings[key];
      mergedSettings[key] = Array.isArray(value) ? value : null;
    }
    for (const key of ["tagEdgeSpacing", "tagStylePreset"]) {
      const value = userSettings[key];
      mergedSettings[key] = value && typeof value === "string" ? value : null;
    }
    mergedSettings.tagScale = userSettings.tagScale ?? null;
    mergedSettings.tagGap = userSettings.tagGap ?? null;
    mergedSettings.displayLanguage = userSettings.displayLanguage ?? (getPluginDefault("displayLanguage") || "");
    mergedSettings.lastOpenedTab = userSettings.lastOpenedTab || "shortcuts";
    const styleIndex = Number(mergedSettings.selectedStylePresetIndex), style = SUBTITLE_LOOKS[styleIndex];
    const nonePicked = mergedSettings.customSubtitleTextColor === hardcodedDefaults.customSubtitleTextColor && mergedSettings.customSubtitleBgColor === hardcodedDefaults.customSubtitleBgColor;
    if (style && mergedSettings.usingCustomColors !== true && (styleIndex > 0 || !nonePicked)) {
      mergedSettings.customSubtitleTextColor = style.textColor;
      mergedSettings.customSubtitleBgColor = style.bgColor;
    }
    mergedSettings.languageTagsStyle = String(mergedSettings.languageTagsStyle).trim().toLowerCase() === "codes" ? "codes" : "flags";
    const languageBadge = String(mergedSettings.languageTagsCountBadge).trim().toLowerCase();
    mergedSettings.languageTagsCountBadge = ["only", "both"].includes(languageBadge) ? languageBadge : "off";
    const defaults = {};
    const inherited = /* @__PURE__ */ new Set();
    for (const key of INHERITED_KEYS) {
      defaults[key] = getPluginDefault(key) ?? hardcodedDefaults[key];
      if (userSettings[key] == null) inherited.add(key);
    }
    inheritance.set(mergedSettings, { defaults, inherited });
    return mergedSettings;
  }

  // client/src/features/shared/saved-answer.ts
  var isWhole = (answer) => !!answer && typeof answer === "object" && "headers" in answer && "json" in answer && typeof answer.json === "function";
  async function readSaved(answer) {
    return isWhole(answer) ? { body: await answer.json(), stamp: answer.headers.get("X-JE-Live") } : { body: answer, stamp: null };
  }

  // client/src/features/shared/settings-contract.ts
  function settingsDocumentContract() {
    const host = window;
    const contract = host.__JE_BOOTSTRAP_CONTRACT__;
    const parse = contract?.parseSettingsDocument;
    if (!contract || typeof parse !== "function") return void 0;
    return {
      parseSettingsDocument(value, isAdmin) {
        const result = Reflect.apply(parse, contract, [value, isAdmin]);
        if (!isRevisioned(result)) throw new TypeError("Settings validator returned an unexpected value");
        return result;
      }
    };
  }
  function isRevisioned(value) {
    if (value === null || typeof value !== "object") return false;
    const settings = Reflect.get(value, "Settings");
    return typeof Reflect.get(value, "Revision") === "string" && settings !== null && typeof settings === "object";
  }

  // client/src/features/settings/newer.ts
  function createNewer(JE) {
    const stored = /* @__PURE__ */ new WeakMap();
    const hold = (settings) => ({
      values: new Map(Object.entries(settings).map(([key, value]) => [key, JSON.stringify(value)])),
      following: new Set(JE.inheritedSettingKeys.filter((key) => JE.isSettingInherited(settings, key)))
    });
    const since = (held, settings) => (key) => !!held && (JSON.stringify(settings[key]) !== held.values.get(key) || JE.isSettingInherited(settings, key) !== held.following.has(key));
    function takeOver(settings, newer) {
      const changedHere = since(stored.get(settings), settings);
      const changed = new Set([...Object.keys(settings), ...Object.keys(newer)].filter(changedHere));
      const mine = inheritance.get(settings), theirs = inheritance.get(newer);
      for (const key of Object.keys(settings)) if (!changed.has(key) && !(key in newer)) delete settings[key];
      for (const [key, value] of Object.entries(newer)) if (!changed.has(key)) settings[key] = value;
      if (theirs) inheritance.set(settings, {
        defaults: theirs.defaults,
        inherited: new Set(JE.inheritedSettingKeys.filter((key) => (changed.has(key) ? mine : theirs)?.inherited.has(key)))
      });
      stored.set(settings, hold(newer));
    }
    return {
      hold,
      /** The server has these values of the settings: they were just read, or a save of them succeeded. */
      remember(settings, held = hold(settings)) {
        stored.set(settings, held);
      },
      /** The same for an object that is remembered already only if it is not: it may have been changed since. */
      rememberOnce(settings) {
        if (!stored.has(settings)) stored.set(settings, hold(settings));
      },
      /**
       * Put a newer document in place, or without one the administrator's defaults as they are now. What was changed here
       * stays and is saved on top of it. Returns the names of the settings that are different now.
       * @param also Settings that are being saved, when they are another object than the current ones.
       */
      adopt(document2, also) {
        const loaded = JE.userConfig;
        if (document2 && loaded) {
          const mine = loaded.settings ?? {}, changedHere = since(stored.get(mine), mine);
          loaded.settings = { ...document2.settings, ...Object.fromEntries(Object.entries(mine).filter(([key]) => changedHere(key))) };
          loaded.settingsRevision = document2.settingsRevision;
          stored.set(loaded.settings, hold(document2.settings));
        }
        const newer = JE.loadSettings(), current = JE.currentSettings;
        if (also && also !== current) takeOver(also, newer);
        if (!current) {
          JE.currentSettings = newer;
          return new Set(Object.keys(newer));
        }
        const changed = since(hold(current), current);
        takeOver(current, newer);
        return new Set([...Object.keys(current), ...Object.keys(newer)].filter(changed));
      }
    };
  }

  // client/src/features/settings/save.ts
  var HOLD_LIMIT_MS = 5e3;
  var SIGN_OUT_LIMIT_MS = 5e3;
  var LOOK_MS = 250;
  var READ_MS = 4e3;
  var CONFLICT_LIMIT = 5;
  var isReceipt = (value) => value !== null && typeof value === "object" && "Revision" in value && typeof value.Revision === "string" && Object.keys(value).length === 1;
  var statusOf = (error) => Object(error).status;
  function installSave(JE, getClient, ctx2, actions2) {
    const acknowledgedSettings = /* @__PURE__ */ new WeakMap();
    const _saveChain = {};
    let epoch = 0;
    const loaded = /* @__PURE__ */ new WeakMap();
    const identityOf = () => {
      const client = getClient();
      return `${client?.getUrl("/")}|${client?.getCurrentUserId()}|${client?.accessToken?.() || ""}|${typeof client?.serverId === "function" ? client.serverId() : client?.serverId}|${epoch}`;
    };
    const newer = createNewer(JE);
    const saving = /* @__PURE__ */ new Map();
    let leaving = "", signOuts = 0;
    const lost = /* @__PURE__ */ new Map();
    const stillSaving = (callOff) => {
      let over = () => {
      };
      const save = new Promise((resolve) => {
        over = resolve;
      });
      saving.set(save, callOff);
      watchButton();
      return (error) => {
        if (error && leaving && saving.has(save)) lost.set(save, error);
        saving.delete(save);
        watchButton();
        over();
      };
    };
    JE.stillSaving = stillSaving;
    const tell = (error, stays = !!document.querySelector(".je-after-sign-out")) => {
      const key = statusOf(error) === 413 ? "save_too_large" : "toast_settings_save_failed", translated = JE.t?.(key);
      const box = JE.toast?.(translated && translated !== key ? translated : "Your settings could not be saved. Please try again.", stays ? READ_MS : void 0, { failed: true });
      if (stays) box?.classList.add("je-after-sign-out");
    };
    const attempt = (show) => {
      try {
        show();
      } catch (error) {
        console.error("🪼 Jellyfin Enhanced: Sign-out:", error);
      }
    };
    const signOut = actions2?.logout;
    if (actions2 && signOut) actions2.logout = () => {
      let waits = false;
      attempt(() => {
        waits = wait(actions2, signOut);
      });
      if (!waits) signOut.call(actions2);
    };
    function wait(actions3, signOut2) {
      const who = identityOf(), until = Date.now() + SIGN_OUT_LIMIT_MS;
      if (leaving === who || !saving.size) return leaving === who;
      let looks = 0, clock;
      const end = () => {
        clearTimeout(clock);
        window.removeEventListener("pagehide", ending);
        document.removeEventListener("visibilitychange", ending);
        if (leaving !== who) return;
        leaving = "";
        if (identityOf() !== who) {
          attempt(watchButton);
          attempt(() => actions3.hideLoadingMsg?.());
          return;
        }
        if (saving.size || lost.size) attempt(() => {
          tell([...lost.values()].pop(), true);
        });
        signOuts++;
        for (const callOff of saving.values()) attempt(() => {
          callOff?.();
        });
        saving.clear();
        attempt(watchButton);
        signOut2.call(actions3);
      };
      const look = () => {
        clock = setTimeout(look, LOOK_MS);
        if (identityOf() !== who || Date.now() >= until || looks++ * LOOK_MS >= SIGN_OUT_LIMIT_MS) end();
      };
      const ending = (event) => {
        const client = getClient();
        const over = event.type === "pagehide" ? event.target === document : document.visibilityState === "hidden" && !(document.documentElement.classList.contains("layout-desktop") && window.matchMedia?.("(pointer: fine)").matches);
        if (client && over && identityOf() === who) fetch(client.getUrl("/Sessions/Logout"), {
          method: "POST",
          keepalive: true,
          headers: { Authorization: `MediaBrowser Token="${client.accessToken?.()}"` }
        }).catch(() => {
        });
        if (Date.now() >= until) end();
      };
      leaving = who;
      lost.clear();
      look();
      window.addEventListener("pagehide", ending);
      document.addEventListener("visibilitychange", ending);
      const saved = async () => {
        while (saving.size && leaving === who) {
          await Promise.all(saving.keys());
          await new Promise((resolve) => {
            setTimeout(resolve);
          });
        }
        end();
      };
      void saved();
      attempt(() => actions3.showLoadingMsg?.());
      return true;
    }
    const pressed = (event) => {
      if (!(event.target instanceof Element && event.target.closest("#myPreferencesMenuPage .btnLogout"))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      actions2?.logout?.();
    };
    function watchButton() {
      if (signOut && (saving.size || leaving)) document.addEventListener("click", pressed, true);
      else if (signOut) document.removeEventListener("click", pressed, true);
    }
    const load = JE.loadSettings;
    JE.loadSettings = () => {
      const settings = load();
      newer.remember(settings);
      if (JE.userConfig?.settings) newer.rememberOnce(JE.userConfig.settings);
      const binding = { identity: identityOf(), origin: JE.userConfig };
      loaded.set(settings, binding);
      for (const doc of [JE.userConfig?.shortcuts, JE.userConfig?.bookmark, JE.userConfig?.elsewhere, JE.userConfig?.hiddenContent]) {
        if (doc) loaded.set(doc, binding);
      }
      return settings;
    };
    JE.adoptSettings = newer.adopt;
    async function readNewer(client, userId) {
      const answer = await client.ajax({ type: "GET", url: client.getUrl(`/JellyfinEnhanced/user-settings/${userId}/settings-document?_=${Date.now()}`), dataType: "json" });
      const contract = settingsDocumentContract();
      if (!contract) throw new Error("Settings validator unavailable");
      const document2 = contract.parseSettingsDocument(answer, JE.userConfig?.settings?.isAdmin === true);
      return { settings: JE.toCamelCase(document2.Settings), settingsRevision: document2.Revision };
    }
    if (typeof document !== "undefined") document.addEventListener("je:user-changed", () => {
      epoch++;
      saving.clear();
      watchButton();
    });
    const saveUserSettings = async (fileName, settings, options = {}) => {
      const isCurrentSettings = settings === JE.currentSettings;
      const throwOnError = options?.throwOnError === true, before = signOuts;
      const tells = fileName === "settings.json" || !throwOnError;
      let failureCurrent = () => !options.isCurrent || options.isCurrent();
      const handleError = async (e) => {
        if (!failureCurrent()) {
          if (throwOnError) throw e;
          return;
        }
        await options.onError?.(e);
        if (tells && leaving !== identityOf() && failureCurrent() && (!options.notifyOnError || options.notifyOnError())) tell(e);
        if (throwOnError) throw e;
        console.error(`🪼 Jellyfin Enhanced: Failed to save ${fileName}:`, e);
      };
      try {
        const ApiClient = getClient();
        if (!ApiClient) {
          throw new Error("ApiClient not available");
        }
        const userId = ApiClient.getCurrentUserId();
        if (!userId) {
          throw new Error("User ID not available");
        }
        const identity = identityOf();
        const origin = JE.userConfig;
        const binding = loaded.get(settings);
        if (binding && (binding.identity !== identity || binding.origin !== origin)) return;
        const current = () => before === signOuts && getClient() === ApiClient && identity === identityOf() && origin === JE.userConfig && (!options.isCurrent || options.isCurrent());
        failureCurrent = current;
        const serialize = () => {
          let source = settings;
          const getStatusDateContext = fileName === "settings.json" && isCurrentSettings && settings.statusTagsEnabled ? ctx2.peer("getStatusDateContext") : void 0;
          if (typeof getStatusDateContext === "function") {
            const context = getStatusDateContext();
            source = { ...settings, nativePosterDateLocale: context.locale, nativePosterTimeZone: context.timeZone };
          }
          let dataToSave = source;
          if (fileName === "settings.json" && isCurrentSettings && JE.userConfig?.settings?.useNativePosterTags == null) {
            dataToSave = { ...source, useNativePosterTags: null };
          }
          if (fileName === "settings.json") dataToSave = withInheritance(settings, dataToSave);
          if ((fileName === "bookmark.json" || fileName === "settings.json") && typeof JE.toPascalCase === "function") {
            dataToSave = JE.toPascalCase(dataToSave);
          }
          return JSON.stringify(dataToSave);
        };
        const snapshot = fileName === "settings.json" ? null : serialize();
        const cacheKey = `${identity}:${fileName}`;
        const send = async (last) => {
          const serialized = fileName === "settings.json" ? serialize() : snapshot;
          const revision = origin?.settingsRevision;
          const held = newer.hold(settings), stored = origin?.settings, storedHeld = stored && newer.hold(stored);
          if (fileName === "settings.json") {
            if (!revision) throw new Error("Settings were not loaded with a revision. Opening the settings panel loads them.");
            const saved = acknowledgedSettings.get(settings);
            if (saved && saved.json === serialized && saved.revision === revision && saved.identity === identity && saved.origin === origin) return true;
          }
          let response, stamp = null;
          try {
            response = await ApiClient.ajax({
              type: "POST",
              url: ApiClient.getUrl(`/JellyfinEnhanced/user-settings/${userId}/${fileName === "settings.json" ? "settings-document" : fileName}`),
              data: fileName === "settings.json" ? JSON.stringify({ Revision: revision, Settings: JSON.parse(serialized || "{}") }) : serialized || "{}",
              contentType: "application/json",
              ...options.madeFrom && { headers: { "X-JE-Live": options.madeFrom } }
            });
            if (fileName === "settings.json") ({ body: response, stamp } = await readSaved(response));
          } catch (error) {
            if (fileName !== "settings.json" || last || statusOf(error) !== 409 || !current()) throw error;
            const document2 = await readNewer(ApiClient, userId);
            if (!current()) throw error;
            const changed = newer.adopt(document2, settings);
            void JE.live?.changed(changed);
            return false;
          }
          if (!current()) return true;
          if (fileName === "settings.json") {
            if (!isReceipt(response) || !response.Revision)
              throw new Error("Invalid settings save response");
            if (origin) origin.settingsRevision = response.Revision;
            acknowledgedSettings.set(settings, { json: serialized, revision: response.Revision, identity, origin });
            newer.remember(settings, held);
            if (stored) newer.remember(stored, storedHeld);
            if (JE.live?.savedSettings(stamp)) {
              const sent = { ...stored, ...JE.toCamelCase(JSON.parse(serialized || "{}")), isAdmin: stored?.isAdmin };
              const changed = newer.adopt({ settings: sent, settingsRevision: response.Revision }, settings);
              if (changed.size) void JE.live.changed(changed);
            }
          }
          return true;
        };
        const post = async () => {
          if (before !== signOuts) throw new Error("Signed out before it was saved");
          if (!current()) return;
          options.beforeSave?.();
          for (let refused = 0; current(); refused++) if (await send(refused === CONFLICT_LIMIT)) {
            lost.delete(settings);
            return;
          }
        };
        const save = (_saveChain[cacheKey] || Promise.resolve()).then(post).catch((e) => {
          if (tells && leaving === identity) lost.set(options.onError ? {} : settings, Object(e));
          if (current()) return handleError(e);
          if (throwOnError) throw e;
        });
        _saveChain[cacheKey] = save.catch(() => {
        });
        return save;
      } catch (e) {
        return handleError(e);
      }
    };
    const saveStates = /* @__PURE__ */ new WeakMap();
    JE.getSettingsSaveState = () => {
      const settings = JE.currentSettings;
      const state = settings && saveStates.get(settings);
      const binding = settings && loaded.get(settings);
      const current = !!binding && binding.identity === identityOf() && binding.origin === JE.userConfig;
      return { version: state?.version ?? 0, pending: state?.pending ?? 0, current };
    };
    JE.holdSettingsSaves = (until) => {
      const key = `${identityOf()}:settings.json`;
      let held = true;
      const wait2 = () => new Promise((resolve) => {
        const release = () => {
          held = false;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(release, HOLD_LIMIT_MS);
        until.then(release, release);
      });
      _saveChain[key] = (_saveChain[key] || Promise.resolve()).then(wait2);
      return () => held;
    };
    const saveCounted = async (fileName, settings, options) => {
      if (fileName !== "settings.json") return saveUserSettings(fileName, settings, options);
      let state = saveStates.get(settings);
      if (!state) {
        state = { version: 0, pending: 0 };
        saveStates.set(settings, state);
      }
      state.version++;
      state.pending++;
      try {
        await saveUserSettings(fileName, settings, options);
      } finally {
        state.pending--;
      }
    };
    JE.saveUserSettings = (fileName, settings, options) => {
      const save = saveCounted(fileName, settings, options), saved = stillSaving(), done = () => {
        saved();
      };
      save.then(done, done);
      return save;
    };
  }

  // client/src/features/settings/entry.ts
  var { JE: je, ctx, apiClient, actions } = settingsHost();
  installState(je);
  installInheritance(je);
  je.loadSettings = () => loadSettings(je);
  installSave(je, apiClient, ctx, actions);
})();
})();
//# sourceMappingURL=config.js.map
