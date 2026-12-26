(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/generated-shared/stub/client/src/features/spoiler-guard/ownership.ts
  var shared = /* @__PURE__ */ sharedModule("features/spoiler-guard/ownership");
  var export0 = /* @__PURE__ */ sharedExport(shared, "own");

  // client/generated-shared/stub/client/src/features/spoiler-guard/host.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/spoiler-guard/host");
  var export02 = /* @__PURE__ */ sharedExport(shared2, "spoilerHost");

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/core/answer-first.ts
  var FAILURE_MS = 6e3;
  function createAnswerFirst(say, report) {
    const lines = /* @__PURE__ */ new Map();
    let told = 0;
    function attempt(step) {
      try {
        step();
      } catch (error) {
        report(error);
      }
    }
    const givesState = ({ press }) => press.state !== void 0;
    function both({ takeBack: later }, { takeBack: earlier }) {
      return () => {
        attempt(later);
        attempt(earlier);
      };
    }
    async function send(key, line) {
      while (lines.get(key) === line) {
        const [entry] = line;
        if (!entry) {
          lines.delete(key);
          return;
        }
        const { press } = entry;
        try {
          const answer = await press.send();
          if (lines.get(key) !== line) return;
          line.shift();
          attempt(() => {
            press.done?.(answer);
          });
        } catch (error) {
          if (lines.get(key) !== line) return;
          line.shift();
          const next = givesState(entry) && line.find(givesState);
          if (next) {
            next.takeBack = both(next, entry);
            continue;
          }
          told = Date.now() + FAILURE_MS;
          attempt(entry.takeBack);
          attempt(() => {
            const text = press.failed(error);
            if (text) say(text);
          });
        }
      }
    }
    return {
      press(press) {
        const running = lines.get(press.key), line = running ?? [];
        const before = line.filter(givesState).pop();
        if (before && before.press.state === press.state) return;
        const entry = { press, takeBack() {
        } };
        line.push(entry);
        lines.set(press.key, line);
        try {
          entry.takeBack = press.show();
        } catch (error) {
          line.pop();
          if (!running) lines.delete(press.key);
          throw error;
        }
        if (givesState(entry) && before && before !== line[0] && before === line[line.length - 2]) {
          line.splice(-2, 1);
          entry.takeBack = both(entry, before);
          const sent = line.slice(0, -1).filter(givesState).pop();
          if (sent && sent.press.state === press.state) {
            line.pop();
            sent.takeBack = both(entry, sent);
          }
        }
        if (!running) void send(press.key, line);
      },
      unconfirmed: (key) => lines.get(key)?.filter(givesState).pop()?.press.state,
      busy: () => lines.size > 0 || Date.now() < told,
      /** Another user: nothing of the one before is sent, shown or said any more. */
      forget() {
        lines.clear();
        told = 0;
      }
    };
  }
  function answerFirst(JE2) {
    const core = JE2.core ?? (JE2.core = {});
    if (core.answerFirst) return core.answerFirst;
    const { press, forget, ...rest } = createAnswerFirst(
      (text) => {
        JE2.toast?.(escapeHtml(text), FAILURE_MS, { failed: true });
      },
      (error) => {
        console.error("🪼 Jellyfin Enhanced: after a press:", error);
      }
    );
    JE2.session?.onUserChange?.("answer-first", forget);
    return core.answerFirst = {
      ...rest,
      press(what) {
        JE2.session?.checkNow?.("answer-first");
        press(what);
      }
    };
  }

  // client/src/core/ui/held-key.ts
  var isPressKey = (event) => event.key === "Enter" || event.key === " " || event.keyCode === 195;
  function pressOnce() {
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", letGo, true);
  }
  function letGo() {
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("keyup", letGo, true);
  }
  function onKey(event) {
    if (!event.repeat) {
      letGo();
      return;
    }
    if (!isPressKey(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  // client/src/features/spoiler-guard/settings-tab.ts
  var { JE, internal } = export02();
  var owner = export0(JE, "settings-tab", false);
  var logPrefix = "🪼 Jellyfin Enhanced [SpoilerGuard]:";
  var wanted = {};
  JE.session?.onUserChange("spoilerguard-wanted-prefs", () => {
    wanted = {};
  });
  var saves = export0(JE, "settings-saves", false);
  function paint(box) {
    const key = box.dataset.pref;
    if (!key) return;
    const value = { ...internal.getUserPrefs(), ...wanted }[key];
    box.checked = key === "SkipDisableConfirm" ? !!value : value !== false;
  }
  function save(box) {
    const key = box.dataset.pref;
    if (!key) return;
    const value = key === "SkipDisableConfirm" ? box.checked : box.checked ? null : false;
    const token = saves.lease(), answers = answerFirst(JE);
    answers.press({
      key: "spoiler-prefs",
      state: JSON.stringify(Object.entries({ ...internal.getUserPrefs(), ...wanted, [key]: value }).sort()),
      show() {
        const had = key in wanted, before = wanted[key];
        wanted[key] = value;
        return () => {
          if (had) wanted[key] = before;
          else delete wanted[key];
          if (answers.unconfirmed("spoiler-prefs") === void 0) wanted = {};
          document.querySelectorAll(`input[id^="sbPref"][data-pref="${key}"]`).forEach(paint);
        };
      },
      async send() {
        if (!internal.isStateLoaded()) await internal.whenLoaded();
        token.check();
        if (!internal.isLoadOk()) throw new Error("Initial Spoiler Guard load failed; refusing to overwrite preferences.");
        await internal.setUserPrefs({ ...internal.getUserPrefs(), ...wanted });
      },
      done() {
        if (answers.unconfirmed("spoiler-prefs") === void 0) wanted = {};
      },
      failed(error) {
        console.error(`${logPrefix} preference save failed:`, error);
        return JE.t("spoiler_blur_error_toast");
      }
    });
  }
  internal.buildSettingsHtml = function(ctx) {
    if (JE.pluginConfig?.SpoilerBlurEnabled !== true) return "";
    const prefs = { ...internal.getUserPrefs(), ...wanted };
    const adminOn = {
      seriesOverview: JE.pluginConfig.SpoilerStripSeriesOverview !== false,
      overview: JE.pluginConfig.SpoilerStripOverview !== false,
      tags: JE.pluginConfig.SpoilerStripTags !== false,
      chapters: JE.pluginConfig.SpoilerStripChapters !== false,
      taglines: JE.pluginConfig.SpoilerStripTaglines !== false,
      ratings: JE.pluginConfig.SpoilerStripRatings !== false,
      premiereDate: JE.pluginConfig.SpoilerStripPremiereDate !== false,
      replaceTitle: JE.pluginConfig.SpoilerReplaceTitle !== false,
      cast: JE.pluginConfig.SpoilerStripCast !== false,
      reviews: JE.pluginConfig.SpoilerStripReviews !== false,
      // Trickplay seek previews (admin SpoilerBlurTrickplay, default on).
      trickplay: JE.pluginConfig.SpoilerBlurTrickplay !== false,
      // Season posters are protected unless the admin keeps them visible.
      seasonPosters: JE.pluginConfig.SpoilerKeepSeasonPosters !== true,
      // Advanced per-category reveals. Gated on the admin having
      // explicitly ENABLED advanced mode (not "not disabled" like the
      // strip categories above) — there is nothing to opt out of while
      // the uniform strip is in force. The row also runs the opposite
      // direction of effect from its neighbours: the same checkbox
      // mechanics (checked => null/inherit, unchecked => false) make
      // this user's Spoiler Guard STRICTER when unchecked, restoring
      // the uniform full strip instead of the admin's reveals.
      advanced: JE.pluginConfig.SpoilerAdvancedMode === true
    };
    const checked = (value) => value === false ? "" : "checked";
    const row = (id, pref, label, description, gate) => gate ? `
            <div style="margin-bottom:8px;padding:12px;background:${ctx.presetBoxBackground};border-radius:6px;border-left:3px solid rgba(255,255,255,0.15);">
                <label style="display:flex;align-items:center;gap:12px;cursor:pointer;">
                    <input type="checkbox" id="${id}" ${checked(prefs[pref])} data-pref="${pref}" style="width:16px;height:16px;accent-color:${ctx.toggleAccentColor};cursor:pointer;">
                    <div><div style="font-weight:500;font-size:13px;">${escapeHtml(JE.t(label))}</div><div style="font-size:11px;color:rgba(255,255,255,0.5);margin-top:1px;">${escapeHtml(JE.t(description))}</div></div>
                </label>
            </div>` : "";
    return `
            <section class="je-pane" data-pane="spoiler-guard">
                <h3 class="je-pane-title">${JE.icon(JE.IconName.BLUR_ON)} ${escapeHtml(JE.t("panel_settings_spoiler_guard"))}</h3>
                <div style="padding:0 16px 16px 16px;">
                    <div style="font-weight:500;font-size:13px;color:rgba(255,255,255,0.7);margin-bottom:8px;padding-left:4px;">${escapeHtml(JE.t("panel_settings_spoiler_guard_overrides_section"))}</div>
                    ${row("sbPrefHideSeriesOverview", "HideSeriesDescriptions", "panel_settings_spoiler_guard_override_series_overview", "panel_settings_spoiler_guard_override_series_overview_desc", adminOn.seriesOverview)}
                    ${row("sbPrefHideOverview", "HideEpisodeDescriptions", "panel_settings_spoiler_guard_override_overview", "panel_settings_spoiler_guard_override_overview_desc", adminOn.overview)}
                    ${row("sbPrefReplaceTitle", "ReplaceEpisodeTitles", "panel_settings_spoiler_guard_override_titles", "panel_settings_spoiler_guard_override_titles_desc", adminOn.replaceTitle)}
                    ${row("sbPrefHideChapters", "HideChapterNames", "panel_settings_spoiler_guard_override_chapters", "panel_settings_spoiler_guard_override_chapters_desc", adminOn.chapters)}
                    ${row("sbPrefHideCast", "HideCast", "panel_settings_spoiler_guard_override_cast", "panel_settings_spoiler_guard_override_cast_desc", adminOn.cast)}
                    ${row("sbPrefHideRatings", "HideRatings", "panel_settings_spoiler_guard_override_ratings", "panel_settings_spoiler_guard_override_ratings_desc", adminOn.ratings)}
                    ${row("sbPrefHideAirDate", "HideAirDate", "panel_settings_spoiler_guard_override_air_date", "panel_settings_spoiler_guard_override_air_date_desc", adminOn.premiereDate)}
                    ${row("sbPrefHideTaglines", "HideTaglines", "panel_settings_spoiler_guard_override_taglines", "panel_settings_spoiler_guard_override_taglines_desc", adminOn.taglines)}
                    ${row("sbPrefHideTags", "HideTags", "panel_settings_spoiler_guard_override_tags", "panel_settings_spoiler_guard_override_tags_desc", adminOn.tags)}
                    ${row("sbPrefHideSeasonPosters", "HideSeasonPosters", "panel_settings_spoiler_guard_override_season_posters", "panel_settings_spoiler_guard_override_season_posters_desc", adminOn.seasonPosters)}
                    ${row("sbPrefHideReviews", "HideReviews", "panel_settings_spoiler_guard_override_reviews", "panel_settings_spoiler_guard_override_reviews_desc", adminOn.reviews)}
                    ${row("sbPrefHideTrickplay", "HideTrickplay", "panel_settings_spoiler_guard_override_trickplay", "panel_settings_spoiler_guard_override_trickplay_desc", adminOn.trickplay)}
                    ${row("sbPrefUseAdvancedCategories", "UseAdvancedCategories", "panel_settings_spoiler_guard_override_advanced", "panel_settings_spoiler_guard_override_advanced_desc", adminOn.advanced)}
                    <div style="margin-top:12px;padding:12px;background:${ctx.presetBoxBackground};border-radius:6px;border-left:3px solid ${ctx.toggleAccentColor};">
                        <label style="display:flex;align-items:center;gap:12px;cursor:pointer;">
                            <input type="checkbox" id="sbPrefSkipDisableConfirm" ${prefs.SkipDisableConfirm ? "checked" : ""} data-pref="SkipDisableConfirm" style="width:16px;height:16px;accent-color:${ctx.toggleAccentColor};cursor:pointer;">
                            <div><div style="font-weight:500;font-size:13px;">${escapeHtml(JE.t("panel_settings_spoiler_guard_skip_confirm"))}</div><div style="font-size:11px;color:rgba(255,255,255,0.5);margin-top:1px;">${escapeHtml(JE.t("panel_settings_spoiler_guard_skip_confirm_desc"))}</div></div>
                        </label>
                    </div>
                </div>
            </section>`;
  };
  internal.wireSettings = function(ctx) {
    owner.reset();
    if (JE.pluginConfig?.SpoilerBlurEnabled !== true) return;
    const token = owner.lease();
    const current = () => token.current() && ctx.help.isConnected;
    const boxes = Array.from(ctx.help.querySelectorAll('input[type="checkbox"][id^="sbPref"][data-pref]'));
    if (boxes.length === 0) return;
    const setDisabled = (disabled) => boxes.forEach((box) => {
      box.disabled = disabled;
    });
    let stopWaiting = null;
    const unwatch = () => {
      stopWaiting?.();
      stopWaiting = null;
    };
    const watch = () => {
      if (stopWaiting) return;
      stopWaiting = owner.listen(window, "je:spoiler-state-changed", () => {
        if (!current() || JE.pluginConfig?.SpoilerBlurEnabled !== true) {
          unwatch();
          return;
        }
        if (!internal.isLoadOk()) return;
        unwatch();
        boxes.forEach(paint);
        setDisabled(false);
      });
    };
    let syncs = 0;
    const sync = () => {
      const run = ++syncs;
      unwatch();
      void (async function() {
        try {
          await internal.whenLoaded();
          if (!current() || run !== syncs) return;
          if (!internal.isLoadOk()) {
            setDisabled(true);
            watch();
            return;
          }
          boxes.forEach(paint);
          setDisabled(false);
        } catch (e) {
          if (!current() || run !== syncs) return;
          console.warn(`${logPrefix} preference sync failed:`, e);
          setDisabled(true);
          watch();
        }
      })();
    };
    ctx.onClose?.(() => {
      if (token.current()) {
        stopWaiting = null;
        owner.reset();
      }
    });
    ctx.onHide?.(() => {
      if (token.current()) {
        syncs++;
        unwatch();
      }
    });
    ctx.onShowAgain?.(() => {
      if (token.current()) sync();
    });
    boxes.forEach(function(box) {
      owner.listen(box, "change", function() {
        pressOnce();
        save(box);
        ctx.resetAutoCloseTimer();
      });
    });
    sync();
  };
})();
})();
//# sourceMappingURL=settings-tab.js.map
