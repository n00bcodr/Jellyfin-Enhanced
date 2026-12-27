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
    return key === "Escape" || key === "BrowserBack" || key === "GoBack" || code === 27 || code === 10009 || code === 461;
  }

  // client/src/features/settings-panel/shortcut-rules.ts
  var PLAYER_ACTIONS = /* @__PURE__ */ new Set([
    "BookmarkCurrentTime",
    "CycleAspectRatio",
    "ShowPlaybackInfo",
    "SubtitleMenu",
    "AudioMenu",
    "CycleSubtitleTracks",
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
        JE.saveUserSettings("shortcuts.json", shortcuts);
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
          JE.saveUserSettings("shortcuts.json", shortcuts);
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
