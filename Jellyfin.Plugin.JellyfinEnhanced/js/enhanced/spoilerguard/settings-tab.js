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
  function createAnswerFirst(say, report, stillSaving = () => void 0) {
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
    function forget() {
      lines.clear();
      told = 0;
    }
    async function send(key, line) {
      while (lines.get(key) === line) {
        const [entry] = line;
        if (!entry) {
          lines.delete(key);
          return;
        }
        const { press } = entry, saved = press.own ? stillSaving(forget) : void 0;
        try {
          const answer = await press.send();
          if (lines.get(key) !== line) return;
          line.shift();
          attempt(() => {
            press.done?.(answer);
          });
          saved?.();
        } catch (error) {
          if (lines.get(key) !== line) return;
          line.shift();
          const next = givesState(entry) && line.find(givesState);
          if (next) {
            next.takeBack = both(next, entry);
            saved?.();
            continue;
          }
          told = Date.now() + FAILURE_MS;
          attempt(entry.takeBack);
          attempt(() => {
            const text = press.failed(error);
            if (text !== "") saved?.(Object(error));
            if (text) say(text);
          });
          saved?.();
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
      forget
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
      },
      (callOff) => JE2.stillSaving?.(callOff)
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
  var isPressKey = (event) => event.key === "Enter" || event.key === " " || event.code === "Space" || event.keyCode === 13 || event.keyCode === 195;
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

  // client/src/features/shared/idle-control.ts
  var isIdle = (control) => control.getAttribute("aria-disabled") === "true";
  function swallow(event) {
    if (!isIdle(event.currentTarget)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function setIdle(control, off) {
    control.addEventListener("click", swallow, true);
    if (off) {
      control.setAttribute("aria-disabled", "true");
      pressOnce();
    } else control.removeAttribute("aria-disabled");
  }

  // client/src/features/shared/page-chrome.ts
  var CSS_ID = "je-page-chrome-css";
  var CSS = `
.je-page-topbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; margin: 0 0 20px; }
.je-page-title { display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 48px; margin: 0; font-size: 32px; font-weight: 700; line-height: 1.25; letter-spacing: normal; }
.je-page-title .material-icons.je-page-icon { font-size: 36px; opacity: 0.85; flex: none; }
.je-page-title img.je-page-icon { height: 40px; width: auto; flex: none; filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.4)); }
.je-page-name { min-width: 0; overflow-wrap: anywhere; }
.je-page-count { font-size: 17px; font-weight: 400; opacity: 0.6; }
.je-page-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; margin-inline-start: auto; }
.je-page-refresh { background: none; border: 0; cursor: pointer; color: inherit; opacity: 0.75; padding: 8px; border-radius: 50%; display: flex; align-items: center; justify-content: center; }
.je-page-refresh:hover:not([aria-disabled="true"]), .je-page-refresh:focus-visible { opacity: 1; background: color-mix(in srgb, currentColor 10%, transparent); }
.je-page-refresh[aria-disabled="true"] { cursor: default; }
.je-page-refresh .material-icons { font-size: 22px; }
.je-page-refresh.je-page-refresh-spin .material-icons { animation: je-page-spin 0.8s linear infinite; }
@keyframes je-page-spin { to { transform: rotate(360deg); } }
.je-page-state { text-align: center; padding: 32px 16px; font-size: 15px; opacity: 0.7; }
.je-page-state button { margin-top: 12px; background: none; color: inherit; border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 6px; padding: 6px 16px; cursor: pointer; font: inherit; }
.je-page-state button:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
@media (max-width: 600px) { .je-page-topbar { margin-bottom: 14px; } .je-page-title { font-size: 26px; min-height: 40px; } .je-page-title .material-icons.je-page-icon { font-size: 30px; } .je-page-title img.je-page-icon { height: 32px; } }
@media (prefers-reduced-motion: reduce) { .je-page-refresh.je-page-refresh-spin .material-icons { animation: none; } }
`;
  function ensurePageChromeCss() {
    if (document.getElementById(CSS_ID)) return;
    const style = document.createElement("style");
    style.id = CSS_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
  }
  function errorStateHtml(text, retryLabel, retryAttrs = "") {
    ensurePageChromeCss();
    const button = retryLabel ? `<div><button type="button" ${retryAttrs}>${escapeHtml(retryLabel)}</button></div>` : "";
    return `<div class="je-page-state" role="alert">${escapeHtml(text)}${button}</div>`;
  }

  // client/src/core/ui/tv-back.ts
  function isTvBackKey(event) {
    const key = "key" in event ? event.key : void 0;
    const code = "keyCode" in event ? event.keyCode : void 0;
    return code !== 229 && (key === "Escape" || key === "BrowserBack" || key === "GoBack" || code === 27 || code === 10009 || code === 461);
  }

  // client/src/features/shared/modal-focus.ts
  var CONTROLS = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]';
  var OPEN = "[data-je-window]";
  function controlsOf(root) {
    const laidOut = document.body.getClientRects().length > 0;
    return [...root.querySelectorAll(CONTROLS)].filter((control) => control.tabIndex >= 0 && (!laidOut || control.getClientRects().length > 0));
  }
  function focusWindow(JE2, dialog) {
    const active = document.activeElement, first = JE2.core?.ui?.isTvLayout?.() ? controlsOf(dialog)[0] : void 0;
    if (active !== dialog && dialog.contains(active) || active === dialog && !first) return;
    pressOnce();
    (first ?? dialog).focus({ preventScroll: true });
  }
  function holdFocus(JE2, dialog, close, opener) {
    const before = document.activeElement, ui = JE2.core?.ui, address = window.location.href;
    const heading = dialog.querySelector("h1, h2, h3");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("data-je-window", "");
    dialog.setAttribute("data-je-own-keys", "");
    if (heading && !dialog.hasAttribute("aria-label")) {
      heading.id || (heading.id = `je-window-title-${Math.random().toString(36).slice(2)}`);
      dialog.setAttribute("aria-labelledby", heading.id);
    }
    dialog.classList.add("focuscontainer");
    dialog.tabIndex = -1;
    dialog.style.outline = "none";
    const onKey2 = (event) => {
      if ([...document.querySelectorAll(OPEN)].pop() !== dialog) return;
      if (isTvBackKey(event)) {
        if (document.activeElement?.matches('[role="combobox"][aria-expanded="true"]')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
        ui?.swallowTvBack?.();
        return;
      }
      if (event.key !== "Tab") return;
      const controls = controlsOf(dialog), first = controls[0] ?? dialog, last = controls[controls.length - 1] ?? dialog;
      const active = document.activeElement, outside = !dialog.contains(active);
      const target = event.shiftKey ? active === first || active === dialog || outside ? last : null : active === last || outside ? first : null;
      if (!target) return;
      event.preventDefault();
      target.focus();
    };
    const onLeave = () => {
      if (window.location.href !== address) close();
    };
    document.addEventListener("keydown", onKey2, true);
    window.addEventListener("popstate", onLeave);
    const leaveStep = ui?.windowStep?.(dialog, close);
    focusWindow(JE2, dialog);
    return (goesOn) => {
      document.removeEventListener("keydown", onKey2, true);
      window.removeEventListener("popstate", onLeave);
      leaveStep?.(goesOn);
      dialog.removeAttribute("data-je-window");
      const active = document.activeElement;
      if (active && active !== document.body && !dialog.contains(active)) return;
      const back = before instanceof HTMLElement && before !== document.body && before.isConnected ? before : opener?.();
      if (!back) return;
      pressOnce();
      back.focus({ preventScroll: true });
    };
  }

  // client/src/features/shared/question.css
  var question_default = ".je-question {\n  position: fixed;\n  inset: 0;\n  z-index: 1000001; /* over Jellyfin's own windows (999999): a menu can still be open or closing */\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  background: rgba(0, 0, 0, .75);\n}\n.je-question-box {\n  box-sizing: border-box;\n  width: 90%;\n  max-width: 480px;\n  max-height: 85vh;\n  overflow-y: auto;\n  padding: 24px;\n  border-radius: 12px;\n  background: #181818;\n  color: #fff;\n  box-shadow: 0 8px 32px rgba(0, 0, 0, .8);\n}\n.je-question-title { margin: 0 0 12px; font-size: 20px; font-weight: 600; }\n.je-question-text { margin: 0; color: #ccc; line-height: 1.5; }\n.je-question-answers { display: flex; flex-wrap: wrap; gap: 12px; justify-content: flex-end; margin-top: 24px; }\n.je-question-answers button {\n  padding: 10px 20px;\n  border: 1px solid rgba(255, 255, 255, .2);\n  border-radius: 6px;\n  background: rgba(255, 255, 255, .08);\n  color: #fff;\n  font: inherit;\n  cursor: pointer;\n}\n.je-question-answers button:hover { background: rgba(255, 255, 255, .15); }\n.je-question-answers button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }\n.je-question-answers .je-question-yes { background: #b3261e; border-color: #b3261e; }\n.je-question-answers .je-question-yes:hover { background: #c9372e; }\n";

  // client/src/features/shared/question.ts
  var holdHere = (JE2) => (element, closed) => {
    const close = () => {
      if (!element.isConnected) return;
      element.remove();
      release();
      closed();
    };
    const release = holdFocus(JE2, element, close);
    element.querySelector("button")?.focus();
    return close;
  };
  function ask(JE2, { text, accept }, hold = holdHere(JE2)) {
    return new Promise((resolve) => {
      const element = document.createElement("div"), box = document.createElement("div");
      element.className = "je-question";
      box.className = "je-question-box";
      const make = (tag, className, words) => Object.assign(document.createElement(tag), { className, textContent: words });
      const answers = make("div", "je-question-answers", "");
      const no = make("button", "je-question-no", JE2.t("remove_confirm_cancel")), yes = make("button", "je-question-yes", accept);
      no.type = yes.type = "button";
      answers.append(no, yes);
      box.append(make("h2", "je-question-title", accept), make("p", "je-question-text", text), answers);
      element.append(make("style", "", question_default), box);
      document.body.appendChild(element);
      let answer = false;
      const close = hold(element, () => {
        resolve(answer);
      });
      no.addEventListener("click", close);
      const isAnswer = (event) => event.detail < 2;
      yes.addEventListener("click", (event) => {
        if (isAnswer(event)) {
          answer = true;
          close();
        }
      });
      element.addEventListener("click", (event) => {
        if (event.target === element && isAnswer(event)) close();
      });
    });
  }

  // client/src/features/shared/damaged-list.ts
  async function offerAnew(JE2, startAnew, hold = holdHere(JE2), why = "") {
    if (!await ask(JE2, { text: `${why} ${JE2.t("start_anew_confirm")}`.trim(), accept: JE2.t("start_anew") }, hold)) return false;
    const done = await startAnew();
    if (!done) JE2.toast?.(JE2.t("start_anew_failed"), 5e3, { failed: true });
    return done;
  }
  function damagedNotice(JE2, text, startAnew, hold) {
    const notice = document.createElement("div");
    notice.className = "je-damaged-list";
    notice.innerHTML = errorStateHtml(text, JE2.t("start_anew"));
    notice.querySelector("button")?.addEventListener("click", (event) => {
      void press(event.currentTarget);
    });
    async function press(button) {
      await offerAnew(JE2, () => {
        setIdle(button, true);
        return startAnew();
      }, hold);
      setIdle(button, false);
    }
    return notice;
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
  function defaultFor(key) {
    return key === "AutoEnableOnFirstPlay" ? JE.pluginConfig?.SpoilerAutoEnableOnFirstPlay === true : key !== "SkipDisableConfirm";
  }
  function paint(box) {
    const key = box.dataset.pref;
    if (!key) return;
    const value = { ...internal.getUserPrefs(), ...wanted }[key];
    box.checked = value ?? defaultFor(key);
  }
  internal.paintPrefs = () => {
    document.querySelectorAll('input[id^="sbPref"][data-pref]').forEach(paint);
  };
  function save(box) {
    const key = box.dataset.pref;
    if (!key) return;
    const value = key !== "SkipDisableConfirm" && box.checked === defaultFor(key) ? null : box.checked;
    const token = saves.lease(), answers = answerFirst(JE);
    answers.press({
      key: "spoiler-prefs",
      own: true,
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
    const row = (id, pref, label, description, gate) => gate ? `
            <div style="margin-bottom:8px;padding:12px;background:${ctx.presetBoxBackground};border-radius:6px;border-left:3px solid rgba(255,255,255,0.15);">
                <label style="display:flex;align-items:center;gap:12px;cursor:pointer;">
                    <input type="checkbox" id="${id}" ${prefs[pref] ?? defaultFor(pref) ? "checked" : ""} data-pref="${pref}" style="width:16px;height:16px;accent-color:${ctx.toggleAccentColor};cursor:pointer;">
                    <div><div style="font-weight:500;font-size:13px;">${escapeHtml(JE.t(label))}</div><div style="font-size:11px;color:rgba(255,255,255,0.5);margin-top:1px;">${escapeHtml(JE.t(description))}</div></div>
                </label>
            </div>` : "";
    return `
            <section class="je-pane" data-pane="spoiler-guard">
                <h3 class="je-pane-title">${JE.icon(JE.IconName.BLUR_ON)} ${escapeHtml(JE.t("panel_settings_spoiler_guard"))}</h3>
                <div style="padding:0 16px 16px 16px;">
                    ${row("sbPrefEnabled", "Enabled", "panel_settings_spoiler_guard_enabled", "panel_settings_spoiler_guard_enabled_desc", true)}
                    ${row("sbPrefAutoEnableOnFirstPlay", "AutoEnableOnFirstPlay", "panel_settings_spoiler_guard_first_play", "panel_settings_spoiler_guard_first_play_desc", JE.pluginConfig.SpoilerAutoEnableSeries !== false)}
                    <div style="font-weight:500;font-size:13px;color:rgba(255,255,255,0.7);margin-bottom:8px;padding-left:4px;">${escapeHtml(JE.t("panel_settings_spoiler_guard_overrides_section"))}</div>
                    ${row("sbPrefHideSeriesOverview", "HideSeriesDescriptions", "panel_settings_spoiler_guard_override_series_overview", "panel_settings_spoiler_guard_override_series_overview_desc", adminOn.seriesOverview)}
                    ${row("sbPrefHideOverview", "HideEpisodeDescriptions", "panel_settings_spoiler_guard_override_overview", "panel_settings_spoiler_guard_override_overview_desc", adminOn.overview)}
                    ${row("sbPrefReplaceTitle", "ReplaceEpisodeTitles", "panel_settings_spoiler_guard_override_titles", "panel_settings_spoiler_guard_override_titles_desc", adminOn.replaceTitle)}
                    ${row("sbPrefHideChapters", "HideChapterNames", "panel_settings_spoiler_guard_override_chapters", "panel_settings_spoiler_guard_override_chapters_desc", adminOn.chapters)}
                    ${row("sbPrefHideCast", "HideCast", "panel_settings_spoiler_guard_override_cast", "panel_settings_spoiler_guard_override_cast_desc", adminOn.cast)}
                    ${row("sbPrefHideRatings", "HideRatings", "panel_settings_spoiler_guard_override_ratings", "panel_settings_spoiler_guard_override_ratings_desc", adminOn.ratings)}
                    ${row("sbPrefHideAirDate", "HideAirDate", "panel_settings_spoiler_guard_override_air_date", "panel_settings_spoiler_guard_override_air_date_desc", adminOn.premiereDate)}
                    ${row("sbPrefHideTaglines", "HideTaglines", "panel_settings_spoiler_guard_override_taglines", "panel_settings_spoiler_guard_override_taglines_desc", adminOn.taglines)}
                    ${row("sbPrefHideEpisodeThumbnails", "HideEpisodeThumbnails", "panel_settings_spoiler_guard_override_episode_thumbnails", "panel_settings_spoiler_guard_override_episode_thumbnails_desc", JE.pluginConfig.SpoilerKeepEpisodeThumbnails !== true)}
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
    let closeQuestion;
    const holdQuestion = (element, closed) => {
      ctx.help.append(element);
      return closeQuestion = holdHere(JE)(element, closed);
    };
    const setDisabled = (disabled) => {
      boxes.forEach((box) => {
        box.disabled = disabled;
      });
      const title = ctx.help.querySelector('[data-pane="spoiler-guard"] .je-pane-title'), said = ctx.help.querySelector(".je-damaged-list");
      if (!disabled || !internal.isDamaged()) said?.remove();
      else if (!said) title?.after(damagedNotice(JE, JE.t("spoiler_guard_damaged"), internal.startAnew, holdQuestion));
    };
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
      closeQuestion?.();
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
