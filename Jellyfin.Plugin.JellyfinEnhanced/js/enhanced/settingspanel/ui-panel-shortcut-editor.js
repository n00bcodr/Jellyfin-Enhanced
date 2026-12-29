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

  // client/src/features/shared/panel-host.ts
  function panelHost() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new TypeError("Jellyfin Enhanced must load before the settings panel");
    return host.JellyfinEnhanced;
  }
  function apiClient() {
    const client = optionalApiClient();
    if (!client) throw new ReferenceError("ApiClient is not defined");
    return client;
  }
  function optionalApiClient() {
    const host = window;
    return host.ApiClient;
  }
  function currentUserKey() {
    return optionalApiClient()?.getCurrentUserId?.() || "";
  }

  // client/src/features/settings-panel/host.ts
  function settingsPanelContext(JE) {
    return featureContext("settings-panel", JE, {
      internalSlots: ["enhancedUi"],
      internalsObject: () => JE.internals = JE.internals || {}
    });
  }
  function registry(JE) {
    JE.internals = JE.internals || {};
    return JE.internals.enhancedUi = JE.internals.enhancedUi || {};
  }

  // client/src/features/shared/dom.ts
  function queryElement(root, selector) {
    const found = root.querySelector(selector);
    return found instanceof HTMLElement ? found : null;
  }
  function queryElements(root, selector) {
    return Array.from(root.querySelectorAll(selector)).filter((node) => node instanceof HTMLElement);
  }

  // client/src/features/shared/latin-combo.ts
  var isQuestionMark = (key) => /^[?\u061f\uff1f]$/.test(key);

  // client/src/core/ui/tv-back.ts
  function isTvBackKey(event) {
    const key = "key" in event ? event.key : void 0;
    const code = "keyCode" in event ? event.keyCode : void 0;
    return code !== 229 && (key === "Escape" || key === "BrowserBack" || key === "GoBack" || code === 27 || code === 10009 || code === 461);
  }

  // client/src/features/settings-panel/shortcut-rules.ts
  var PLAYER_ACTIONS = /* @__PURE__ */ new Set([
    "BookmarkCurrentTime",
    "CycleAspectRatio",
    "ShowPlaybackInfo",
    "SubtitleMenu",
    "AudioMenu",
    "CycleSubtitleTracks",
    "TurnSubtitlesOff",
    "CycleAudioTracks",
    "ResetPlaybackSpeed",
    "IncreasePlaybackSpeed",
    "DecreasePlaybackSpeed",
    "OpenEpisodePreview",
    "SkipIntroOutro",
    "FrameStepBack",
    "FrameStepForward",
    "DecreaseSubtitleOffset",
    "IncreaseSubtitleOffset",
    "JumpToLastPosition",
    "SubtitleSync"
  ]);
  var JELLYFIN_PLAYER_KEYS = /* @__PURE__ */ new Set([
    " ",
    "Enter",
    "Escape",
    "ArrowLeft",
    "ArrowRight",
    "ArrowUp",
    "ArrowDown",
    "PageUp",
    "PageDown",
    "Home",
    "End",
    "K",
    "J",
    "L",
    "M",
    "F",
    "Shift+N",
    "Shift+P"
  ]);
  var NUMBER_KEY = /^[0-9]$/;
  function rejectsBinding(action, combo, active, defaults, canonical) {
    const wanted = canonical(combo);
    const isDefault = (name) => canonical(defaults.find((s) => s.Name === name)?.Key ?? "") === wanted;
    if (!isDefault(action)) {
      if (PLAYER_ACTIONS.has(action) && JELLYFIN_PLAYER_KEYS.has(wanted)) return true;
      if (active.JumpToPercentage !== "" && NUMBER_KEY.test(wanted)) return true;
    }
    if (action === "JumpToPercentage" && Object.keys(active).some((name) => name !== action && NUMBER_KEY.test(canonical(active[name] ?? "")))) return true;
    return Object.keys(active).some((name) => name !== action && canonical(active[name] ?? "") === wanted && !(isDefault(name) && isDefault(action)));
  }
  function overrideFor(action, key, defaults) {
    const defaultConfig = defaults.find((s) => s.Name === action);
    return { ...defaultConfig, Name: defaultConfig?.Name ?? action, Key: key };
  }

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
  function answerFirst(JE) {
    const core = JE.core ?? (JE.core = {});
    if (core.answerFirst) return core.answerFirst;
    const { press, forget, ...rest } = createAnswerFirst(
      (text) => {
        JE.toast?.(escapeHtml(text), FAILURE_MS, { failed: true });
      },
      (error) => {
        console.error("🪼 Jellyfin Enhanced: after a press:", error);
      },
      (callOff) => JE.stillSaving?.(callOff)
    );
    JE.session?.onUserChange?.("answer-first", forget);
    return core.answerFirst = {
      ...rest,
      press(what) {
        JE.session?.checkNow?.("answer-first");
        press(what);
      }
    };
  }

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

  // client/src/features/settings-panel/shortcut-save.ts
  var notStored = /* @__PURE__ */ new WeakMap();
  async function readStored() {
    const client = apiClient();
    const { body, stamp } = await readSaved(await client.ajax({ type: "GET", url: client.getUrl(`/JellyfinEnhanced/user-settings/${client.getCurrentUserId()}/shortcuts.json?_=${Date.now()}`) }));
    const stored = Object(body).Shortcuts;
    if (!Array.isArray(stored)) throw new Error("Invalid shortcuts document");
    return { stored, stamp };
  }
  function saveShortcuts(JE, { Shortcuts: list }, action) {
    const user = currentUserKey(), isCurrent = () => currentUserKey() === user;
    const keyOf = (name) => list.find(({ Name }) => Name === name)?.Key;
    const changed = notStored.get(list) ?? /* @__PURE__ */ new Map();
    notStored.set(list, changed.set(action, keyOf(action)));
    answerFirst(JE).press({
      key: "shortcuts",
      own: true,
      state: JSON.stringify(list),
      // It is on the page already, and stays when the server does not take it: then it goes along with the next one.
      show: () => () => {
      },
      send() {
        const save = saveOnStored(async (refused) => {
          let Shortcuts = list, madeFrom = JE.live?.stamp() ?? null;
          if (refused) {
            const { stored, stamp } = await readStored();
            if (!isCurrent()) throw new Error("Another user has signed in");
            Shortcuts = [...stored.filter(({ Name }) => !changed.has(Name)), ...list.filter(({ Name }) => changed.has(Name))];
            madeFrom = stamp;
          }
          const sent = [...changed.keys()].map((name) => [name, keyOf(name)]), options = { throwOnError: true, isCurrent, madeFrom };
          await JE.saveUserSettings("shortcuts.json", { Shortcuts }, options);
          for (const [name, key] of sent) if (keyOf(name) === key) changed.delete(name);
        });
        return JE.live?.wrote(save) ?? save;
      },
      failed(error) {
        console.error("🪼 Jellyfin Enhanced: Failed to save shortcuts.json:", error);
        const key = Object(error).status === 413 ? "save_too_large" : "toast_settings_save_failed", text = JE.t(key);
        return text && text !== key ? text : "Your settings could not be saved. Please try again.";
      }
    });
  }

  // client/src/features/settings-panel/ui-panel-shortcut-editor.ts
  function installUiPanelShortcutEditor(JE, featureCtx = settingsPanelContext(JE)) {
    const internal = registry(JE);
    internal.wireShortcutEditor = function(ctx) {
      const { help, pluginShortcuts, primaryAccentColor, kbdBackground } = ctx;
      const shortcuts = JE.userConfig.shortcuts;
      if (JE.pluginConfig.DisableAllShortcuts || !shortcuts) return;
      const displayKey = (key) => key || JE.t("panel_shortcuts_disabled") || "Disabled";
      const keyElementFor = (action) => queryElement(help, `.shortcut-key[data-action="${action}"]`);
      const addIndicator = (labelWrapper) => {
        const indicator = document.createElement("span");
        indicator.className = "modified-indicator";
        indicator.title = JE.t("panel_shortcuts_modified");
        indicator.setAttribute("role", "img");
        indicator.setAttribute("aria-label", indicator.title);
        indicator.style.cssText = `color:${primaryAccentColor}; font-size: 20px; line-height: 1;`;
        indicator.textContent = "•";
        labelWrapper.prepend(indicator);
      };
      const isTaken = (action, combo) => rejectsBinding(action, combo, JE.state.activeShortcuts, pluginShortcuts, featureCtx.peer("canonicalCombo") || ((value) => value));
      const showRejected = (keyElement) => {
        keyElement.style.background = "rgb(255 0 0 / 60%)";
        keyElement.classList.add("shake-error");
        setTimeout(() => {
          keyElement.classList.remove("shake-error");
          if (kbdBackground !== void 0) keyElement.style.background = kbdBackground;
        }, 500);
      };
      const applyDisabledVisuals = (action) => {
        const keyElement = keyElementFor(action);
        if (!keyElement) return;
        const isDisabled = JE.state.activeShortcuts[action] === "";
        const row = keyElement.closest('div[style*="justify-content: space-between"]');
        if (row instanceof HTMLElement) row.style.opacity = isDisabled ? "0.5" : "";
        queryElement(help, `.shortcut-toggle[data-action="${action}"]`)?.setAttribute("aria-pressed", String(isDisabled));
      };
      const setShortcutDisabled = (action, disabled) => {
        const userShortcuts = shortcuts.Shortcuts;
        const shortcutIndex = userShortcuts.findIndex((s) => s.Name === action);
        const existing = userShortcuts[shortcutIndex];
        if (disabled) {
          if (existing) {
            existing.Key = "";
          } else {
            userShortcuts.push(overrideFor(action, "", pluginShortcuts));
          }
          JE.state.activeShortcuts[action] = "";
        } else {
          const defaultConfig = pluginShortcuts.find((s) => s.Name === action);
          const defaultKey = defaultConfig ? defaultConfig.Key : "";
          if (defaultKey && isTaken(action, defaultKey)) {
            const keyElement2 = keyElementFor(action);
            if (keyElement2) showRejected(keyElement2);
            return false;
          }
          if (shortcutIndex > -1) {
            userShortcuts.splice(shortcutIndex, 1);
          }
          JE.state.activeShortcuts[action] = defaultKey;
        }
        saveShortcuts(JE, shortcuts, action);
        const keyElement = keyElementFor(action);
        if (keyElement && document.activeElement !== keyElement) {
          keyElement.textContent = displayKey(JE.state.activeShortcuts[action]);
        }
        const labelWrapper = keyElement?.parentElement?.nextElementSibling ?? null;
        const indicator = labelWrapper ? labelWrapper.querySelector(".modified-indicator") : null;
        if (disabled) {
          if (labelWrapper && !indicator) addIndicator(labelWrapper);
        } else if (indicator) {
          indicator.remove();
        }
        applyDisabledVisuals(action);
        return true;
      };
      queryElements(help, ".shortcut-key:not([data-readonly])").forEach((keyElement) => {
        const getOriginalKey = () => JE.state.activeShortcuts[keyElement.dataset.action ?? ""];
        keyElement.addEventListener("click", () => keyElement.focus());
        const leaveEditMode = () => {
          if (help.isConnected) help.focus({ preventScroll: true });
          if (document.activeElement === keyElement) keyElement.blur();
        };
        keyElement.addEventListener("focus", () => {
          keyElement.textContent = JE.t("panel_shortcuts_listening");
          if (primaryAccentColor !== void 0) keyElement.style.borderColor = primaryAccentColor;
          keyElement.style.width = "100px";
        });
        keyElement.addEventListener("blur", () => {
          keyElement.textContent = displayKey(getOriginalKey());
          keyElement.style.borderColor = "transparent";
          keyElement.style.width = "auto";
        });
        keyElement.addEventListener("keydown", (e) => {
          if (e.key === "Tab") return;
          e.preventDefault();
          e.stopPropagation();
          if (isTvBackKey(e)) {
            leaveEditMode();
            JE.core?.ui?.swallowTvBack?.();
            return;
          }
          const action = keyElement.dataset.action ?? "";
          if (e.key === "Backspace") {
            if (setShortcutDisabled(action, false)) leaveEditMode();
            return;
          }
          if (e.key === "Delete") {
            setShortcutDisabled(action, true);
            leaveEditMode();
            return;
          }
          if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) {
            return;
          }
          const labelWrapper = keyElement.parentElement?.nextElementSibling ?? null;
          const combo = JE.keyCombo(e);
          const isPanelKey = isQuestionMark(e.key);
          if (isPanelKey || isTaken(action, combo)) {
            showRejected(keyElement);
            return;
          }
          const userShortcut = shortcuts.Shortcuts.find((s) => s.Name === action);
          if (userShortcut) {
            userShortcut.Key = combo;
          } else {
            shortcuts.Shortcuts.push(overrideFor(action, combo, pluginShortcuts));
          }
          saveShortcuts(JE, shortcuts, action);
          JE.state.activeShortcuts[action] = combo;
          keyElement.textContent = combo;
          if (labelWrapper && !labelWrapper.querySelector(".modified-indicator")) addIndicator(labelWrapper);
          applyDisabledVisuals(action);
          leaveEditMode();
        });
      });
      queryElements(help, ".shortcut-toggle").forEach((toggleButton) => {
        toggleButton.addEventListener("click", (e) => {
          e.stopPropagation();
          const action = toggleButton.dataset.action ?? "";
          const isDisabled = JE.state.activeShortcuts[action] === "";
          setShortcutDisabled(action, !isDisabled);
        });
      });
    };
  }
  installUiPanelShortcutEditor(panelHost());
})();
})();
//# sourceMappingURL=ui-panel-shortcut-editor.js.map
