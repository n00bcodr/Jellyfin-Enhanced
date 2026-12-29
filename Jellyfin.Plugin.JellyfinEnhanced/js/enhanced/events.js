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

  // client/src/features/chrome/host.ts
  function eventsContext(JE) {
    return featureContext("chrome", JE, {
      facades: ["keyListener", "initializeEnhancedScript"],
      internalSlots: ["canonicalCombo"],
      internalsObject: () => JE.internals || (JE.internals = {})
    });
  }
  function chromeBridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize before chrome modules");
    return host.JellyfinEnhanced;
  }
  function hostClient() {
    const host = window;
    return host.ApiClient;
  }
  function idString(value) {
    return typeof value === "string" && value.length > 0 ? value : null;
  }
  function readClientIdentity(client) {
    let userId = null;
    let serverId = null;
    try {
      userId = idString(client?.getCurrentUserId?.());
    } catch {
    }
    try {
      const raw = client?.serverId;
      serverId = idString(typeof raw === "function" ? raw.call(client) : raw) || idString(client?._serverInfo?.Id);
    } catch {
    }
    return { userId, serverId };
  }
  function captureIdentity(session, client) {
    const live = readClientIdentity(client);
    let epoch = null;
    try {
      epoch = typeof session?.getEpoch === "function" ? session.getEpoch() : null;
    } catch {
      epoch = null;
    }
    const read = (get) => {
      try {
        return idString(get());
      } catch {
        return null;
      }
    };
    const token = read(() => client?.accessToken?.());
    const root = read(() => client?.getUrl?.("/"));
    return {
      userId: live.userId,
      serverId: live.serverId,
      epoch,
      client,
      credentialsCurrent: () => read(() => client?.accessToken?.()) === token && read(() => client?.getUrl?.("/")) === root
    };
  }
  function isSameIdentity(owner, current) {
    return owner.client === current.client && owner.credentialsCurrent() && current.credentialsCurrent() && owner.userId === current.userId && owner.serverId === current.serverId && owner.epoch === current.epoch;
  }

  // client/src/features/shared/latin-combo.ts
  var isQuestionMark = (key) => /^[?\u061f\uff1f]$/.test(key);
  var SIGNS = { BracketLeft: "[", BracketRight: "]", Comma: ",", Period: ".", Slash: "/" };
  function latinCombo(combo, { key, code, shiftKey }, taken) {
    if (taken.includes(combo) || !/^(?!\p{Script=Latin})[\p{L}\p{M}]+$/u.test(key)) return combo;
    const letter = /^Key(.)$/.exec(code)?.[1], latin = letter ?? (!shiftKey && SIGNS[code]);
    if (!latin) return combo;
    const modifiers = combo.slice(0, -key.length);
    return modifiers + (letter && shiftKey && !modifiers.endsWith("Shift+") ? "Shift+" : "") + latin;
  }

  // client/src/features/shared/open-settings.ts
  function openSettings(JE) {
    const open = JE.showEnhancedPanel;
    if (!open || open.jeAsked) return;
    open.jeAsked = !!open.jeLazyGroup;
    void Promise.resolve(JE.showEnhancedPanel?.()).finally(() => {
      open.jeAsked = false;
    });
  }

  // client/src/features/shared/osd-playback.ts
  function playerVideo() {
    const container = document.querySelector(".videoPlayerContainer");
    if (container) return container.querySelector("video");
    return Array.from(document.querySelectorAll("video")).find((video) => !video.closest(".page")) ?? null;
  }
  function addsControls(records) {
    const settings = ".btnVideoOsdSettings";
    return records.some((record) => Array.from(record.addedNodes).some((node) => node instanceof Element && (node.matches(settings) || !!node.querySelector(settings))));
  }

  // client/src/features/shared/alt-gr.ts
  var isAltGr = (event) => event.getModifierState?.("AltGraph") === true;

  // client/src/features/chrome/typed-word.ts
  var PAUSE_MS = 1e4;
  var WITHIN = /* @__PURE__ */ new Set(["Backspace", "Delete", "Shift", "CapsLock", "Control", "AltGraph", "Dead", "Process"]);
  function fieldInFocus() {
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement)) return null;
    return ["INPUT", "TEXTAREA"].includes(focused.tagName) || focused.isContentEditable ? focused : null;
  }
  function finishTypedWords(signal) {
    let word = null;
    document.addEventListener("pointerdown", () => {
      word = null;
    }, { capture: true, passive: true, signal });
    document.addEventListener("keydown", (event) => {
      if (WITHIN.has(event.key) || event.key === "Alt" && isAltGr(event)) return;
      if (event.key.length !== 1 || event.metaKey || !isAltGr(event) && (event.ctrlKey || event.altKey)) {
        word = null;
        return;
      }
      const now = event.timeStamp, field = fieldInFocus();
      if (field) {
        word = { field, at: now };
        return;
      }
      const taker = document.activeElement;
      if (!word || now - word.at > PAUSE_MS || !taker || taker === document.body || taker.tagName === "SELECT") {
        word = null;
        return;
      }
      word.field.focus({ preventScroll: true });
      if (document.activeElement === word.field) word.at = now;
      else word = null;
    }, { capture: true, signal });
  }

  // client/src/features/chrome/search-key.ts
  var FIELD = "#searchPage:not(.hide) #searchTextInput";
  var ADDRESS = /^#\/search\b/;
  var WAIT_MS = 1e4;
  var MODIFIERS = /* @__PURE__ */ new Set(["Shift", "AltGraph", "Control", "Alt", "Meta", "CapsLock"]);
  function createSearchKey(JE, isTyping2) {
    let coming = null;
    let held = null;
    function stop() {
      document.removeEventListener("pointerdown", stop, true);
      window.removeEventListener("hashchange", wentBack);
      coming?.wait.abort();
      coming = null;
    }
    function wentBack() {
      if (!ADDRESS.test(location.hash)) stop();
    }
    function arrived(field) {
      const words = coming?.typed;
      stop();
      if (!(field instanceof HTMLInputElement)) return;
      field.focus();
      if (!words) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, words + field.value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    function keep(event) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return true;
    }
    return {
      open(event) {
        held = { code: event.code, key: event.key };
        const button = document.querySelector("button.headerSearchButton");
        const waitForElement = JE.core?.dom?.waitForElement;
        button?.click();
        const field = document.querySelector(FIELD);
        if (field) {
          arrived(field);
          return;
        }
        if (!button || !waitForElement || coming) return;
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        const mine = coming = { typed: "", wait: new AbortController() };
        document.addEventListener("pointerdown", stop, true);
        window.addEventListener("hashchange", wentBack);
        void waitForElement(FIELD, { timeout: WAIT_MS, quiet: true, signal: mine.wait.signal }).then((found) => {
          if (coming === mine) arrived(found);
        });
      },
      opening: () => coming !== null,
      /** Asked for every key before anything else is. @returns Whether it was for the search, which has it then. */
      takes(event) {
        if (MODIFIERS.has(event.key)) return false;
        if (event.repeat && event.code === held?.code) return keep(event);
        const again = held !== null && event.code === held.code && event.key === held.key;
        held = null;
        if (!coming) return false;
        const field = document.querySelector(FIELD);
        if (event.key === "Escape" || !field && isTyping2()) {
          stop();
          return false;
        }
        const written = event.key > "";
        const sign = written || event.key.length === 1;
        if (event.metaKey || (event.ctrlKey || event.altKey && !written) && !(sign && isAltGr(event))) return false;
        if (event.key === "Backspace") coming.typed = coming.typed.slice(0, -1);
        else if (sign) {
          const pressedAgain = again && !coming.typed && !/[\p{L}\p{N}]/u.test(event.key);
          if (!pressedAgain) coming.typed += event.key;
        } else if (event.key !== "Enter") return false;
        if (field) arrived(field);
        return keep(event);
      }
    };
  }

  // client/src/features/chrome/typing.ts
  var TAKES_LETTERS = '[role="combobox"], [role="listbox"], [role="menu"], [role="menubar"], [role="tree"], [role="textbox"], [role="searchbox"]';
  function isTyping(focused = document.activeElement) {
    return ["INPUT", "TEXTAREA", "SELECT"].includes(focused?.tagName ?? "") || focused instanceof HTMLElement && focused.isContentEditable || !!focused?.closest(TAKES_LETTERS);
  }

  // client/src/features/chrome/events.ts
  var MODIFIER_ORDER = ["Meta", "Ctrl", "Alt", "Shift"];
  function canonicalCombo(combo) {
    if (typeof combo !== "string" || !combo) return combo;
    const modifiers = /* @__PURE__ */ new Set();
    let rest = combo;
    let match;
    while (match = /^(Meta|Ctrl|Alt|Shift)\+(?=.)/.exec(rest)) {
      modifiers.add(match[1] ?? "");
      rest = rest.slice(match[0].length);
    }
    const key = /^[a-zA-Z]$/.test(rest) ? rest.toUpperCase() : rest;
    return MODIFIER_ORDER.filter((name) => modifiers.has(name)).map((name) => name + "+").join("") + key;
  }
  function canonicalShortcuts(active) {
    const canonical = {};
    for (const [name, combo] of Object.entries(active || {})) canonical[name] = canonicalCombo(combo);
    return canonical;
  }
  var KEEPS_FOCUS = '.MuiModal-root, [aria-modal="true"]:not(#pause-screen-overlay)';
  var SHEET_SELECTOR = ".actionSheet, .actionSheetScroller, .dialogContainer";
  var ASKED_ABOUT_TWICE = '[data-playlistid], [data-type="Playlist"]';
  function createEvents(ctx2) {
    const JE = ctx2.core;
    const search = createSearchKey(JE, isTyping);
    let installed = false;
    function panelKeyListener(event) {
      keepFocusOfBusyButton(event);
      if (document.getElementById("jellyfin-enhanced-panel") || isTyping() || document.activeElement?.closest(KEEPS_FOCUS) || search.opening()) return;
      if (isQuestionMark(event.key) && (event.key === "?" || JE.pluginConfig?.DisableAllShortcuts || !Object.values(canonicalShortcuts(JE.state.activeShortcuts)).includes(JE.keyCombo(event)))) {
        event.preventDefault();
        event.stopPropagation();
        openSettings(JE);
      }
    }
    function playerActions(event) {
      return [
        ["BookmarkCurrentTime", () => {
          const bookmarks = ctx2.peer("bookmarks");
          if (bookmarks?.showModal) bookmarks.showModal("add");
          else if (JE.pluginConfig?.BookmarksEnabled && JE.loader) {
            void JE.loader.ensure(["bookmarks"]).then(() => {
              if (JE.isVideoPage()) ctx2.peer("bookmarks")?.showModal?.("add");
            });
          } else console.warn("🪼 Jellyfin Enhanced: New bookmark system not loaded, using fallback");
        }],
        ["CycleAspectRatio", () => JE.cycleAspect?.()],
        // Toggles jellyfin-web's own stats panel through its settings menu, kept invisible;
        // the plugin-rendered overlay is the fallback (player/playback-info.ts).
        ["ShowPlaybackInfo", () => JE.togglePlaybackInfo?.()],
        // A second press closes it.
        ["SubtitleMenu", () => JE.openTrackMenu?.("button.btnSubtitles", "toast_no_subtitles_found")],
        // Ships without a key (upstream #1129). An open menu (Escape closes it) is not stacked on.
        ["AudioMenu", () => {
          if (!document.querySelector(".actionSheet")) JE.openTrackMenu?.("button.btnAudio", "toast_no_audio_tracks_found");
        }],
        // Never on auto-repeat: each cycle is a real stream switch (transcode restarts).
        ["CycleSubtitleTracks", () => {
          if (!event.repeat) JE.cycleSubtitleTrack?.();
        }],
        // Ships without a key (upstream #1155).
        ["TurnSubtitlesOff", () => {
          if (!event.repeat) JE.turnSubtitlesOff?.();
        }],
        ["CycleAudioTracks", () => {
          if (!event.repeat) JE.cycleAudioTrack?.();
        }],
        ["ResetPlaybackSpeed", () => JE.resetPlaybackSpeed?.()],
        ["IncreasePlaybackSpeed", () => JE.adjustPlaybackSpeed?.("increase")],
        ["DecreasePlaybackSpeed", () => JE.adjustPlaybackSpeed?.("decrease")],
        ["OpenEpisodePreview", () => JE.toggleEpisodePreview?.()],
        ["SkipIntroOutro", () => JE.skipIntroOutro?.()],
        ["FrameStepBack", () => JE.frameStep?.("back")],
        ["FrameStepForward", () => JE.frameStep?.("forward")],
        ["DecreaseSubtitleOffset", () => JE.adjustSubtitleOffset?.(-0.1)],
        ["IncreaseSubtitleOffset", () => JE.adjustSubtitleOffset?.(0.1)],
        ["JumpToLastPosition", () => JE.jumpToLastPosition?.()],
        ["SubtitleSync", () => {
          if (!event.repeat) JE.toggleSubtitleSync?.();
        }]
      ];
    }
    function keyListener(event) {
      if (search.takes(event)) return;
      if (JE.pluginConfig?.DisableAllShortcuts || isTyping()) return;
      if (event.target instanceof Element && event.target.closest("[data-je-own-keys]")) return;
      if (document.activeElement?.hasAttribute("data-je-key-recorder")) return;
      const key = event.key;
      let combo = JE.keyCombo(event);
      if (key === "Tab" || combo === "Escape") return;
      const shortcuts = canonicalShortcuts(JE.state.activeShortcuts);
      combo = latinCombo(combo, event, Object.values(shortcuts));
      const onVideoPage = JE.isVideoPage();
      let done = true;
      if (combo === shortcuts.OpenSearch) {
        event.preventDefault();
        search.open(event);
        JE.toast(JE.t("toast_search"));
      } else if (combo === shortcuts.GoToHome) {
        event.preventDefault();
        window.location.hash = "#/home.html";
        JE.toast(JE.t("toast_home"));
      } else if (combo === shortcuts.GoToDashboard) {
        event.preventDefault();
        window.location.hash = "#/dashboard";
        JE.toast(JE.t("toast_dashboard"));
      } else if (combo === shortcuts.QuickConnect) {
        event.preventDefault();
        window.location.hash = "#/quickconnect";
        JE.toast(`${JE.icon?.(JE.IconName?.LINK) ?? ""} ${JE.t("shortcut_QuickConnect")}`);
      } else if (combo === shortcuts.PlayRandomItem && !onVideoPage) {
        event.preventDefault();
        if (!event.repeat) document.getElementById("randomItemButton")?.click();
      } else done = false;
      if (done) {
        if (onVideoPage) event.stopImmediatePropagation();
        return;
      }
      if (!onVideoPage) return;
      const action = playerActions(event).find(([name]) => combo === shortcuts[name]);
      if (action) {
        event.preventDefault();
        event.stopImmediatePropagation();
        action[1]();
        return;
      }
      const isDigit = /^[0-9]$/.test(key);
      if ((isDigit || /^Digit[0-9]$/.test(event.code)) && !event.altKey && !event.ctrlKey && !event.metaKey) {
        if (shortcuts.JumpToPercentage === "") {
          event.preventDefault();
          event.stopImmediatePropagation();
        } else if (isDigit) {
          JE.jumpToPercentage?.(parseInt(key, 10) * 10);
        }
      }
    }
    function setupDOMObserver() {
      const runPageSpecificFunctions = () => {
        if (JE.isVideoPage()) {
          JE.addOsdSettingsButton?.();
          JE.addSubtitleSyncButton?.();
          JE.addPlayerButtons?.();
          JE.initializeAutoSkipObserver?.();
          JE.applySavedStylesWhenReady?.();
          const video = playerVideo();
          if (video) JE.attachSeekTracker?.(video);
          JE.watchOsdPosition?.();
        } else {
          JE.stopAutoSkip?.();
          JE.stopWatchingOsdPosition?.();
        }
      };
      JE.helpers.onBodyMutation("player-controls", (records) => {
        if (!JE.isVideoPage() || !addsControls(records)) return;
        JE.addOsdSettingsButton?.();
        JE.addSubtitleSyncButton?.();
        JE.addPlayerButtons?.();
      }, { priority: 2, outsideCards: true });
      JE.helpers.onBodyMutation("dom-observer", JE.helpers.throttle(() => {
        runPageSpecificFunctions();
        JE.addRandomButton?.();
        JE.addUserPreferencesLink?.();
      }, 100), { outsideCards: true });
    }
    function observeActionSheets() {
      let scheduled = false;
      const runInjection = () => {
        scheduled = false;
        if (!JE.currentSettings.removeContinueWatchingEnabled) return;
        if (typeof JE.addRemoveButton === "function") JE.addRemoveButton();
        else console.warn("🪼 Jellyfin Enhanced: addRemoveButton not available");
        if (typeof JE.addMultiSelectRemoveButton === "function") JE.addMultiSelectRemoveButton();
      };
      const touchesActionSheet = (mutations) => {
        for (const mutation of mutations) {
          if (mutation.target instanceof Element && mutation.target.closest(SHEET_SELECTOR)) return true;
          for (const node of mutation.addedNodes) {
            if (node instanceof Element && (node.matches(SHEET_SELECTOR) || node.querySelector(SHEET_SELECTOR))) return true;
          }
        }
        return false;
      };
      JE.helpers.onBodyMutation("action-sheets", (mutations) => {
        if (JE.currentSettings?.removeContinueWatchingEnabled === false) return;
        if (scheduled || !touchesActionSheet(mutations)) return;
        scheduled = true;
        requestAnimationFrame(runInjection);
      }, { priority: 1, outsideCards: true });
    }
    function addContextMenuListener() {
      const capture = (itemElement) => {
        if (!itemElement) {
          JE.state.removeContext = null;
          return;
        }
        const card = itemElement.closest(".card") || itemElement;
        const itemId = (card instanceof HTMLElement ? card.dataset.id : void 0) || (itemElement instanceof HTMLElement ? itemElement.dataset.id : void 0) || null;
        if (!itemId) {
          JE.state.removeContext = null;
          return;
        }
        const surface = typeof JE.detectCardSurface === "function" ? JE.detectCardSurface(card) : null;
        JE.state.removeContext = { itemId, surface, card, ts: Date.now() };
      };
      let hearNoMore = () => void 0;
      const follow = (event) => {
        var _a;
        const { target } = event;
        if (!(target instanceof Element) || (event.type === "click" ? !target.closest('button[data-action="menu"]') : event.detail?.command !== "menu")) return;
        const card = target.closest(".card[data-id]") || target.closest("[data-id]");
        hearNoMore();
        const press = { itemId: card?.dataset.id ?? null, ts: Date.now() }, client = hostClient(), ask = client?.getItem;
        ((_a = JE.state).removePresses || (_a.removePresses = [])).push(press);
        if (!client || !ask) return;
        const heard = client.getItem = (userId, itemId) => {
          const answer = ask.call(client, userId, itemId);
          if (event.eventPhase) {
            press.ts = Infinity;
            answer.then(() => {
              press.ts = Date.now();
              press.read = !card?.closest(ASKED_ABOUT_TWICE);
            }, () => {
              press.ts = 0;
            });
          }
          return answer;
        };
        setTimeout(hearNoMore = () => {
          if (client.getItem === heard) client.getItem = ask;
        });
      };
      const insideOpenMenu = (target) => !!target.closest(".actionSheetContent, .actionSheet, .dialogContainer, dialog");
      document.body.addEventListener("mousedown", (event) => {
        if (!JE.currentSettings.removeContinueWatchingEnabled || !(event.target instanceof Element)) return;
        const menuButton = event.target.closest('button[data-action="menu"]');
        if (!menuButton) return;
        capture(menuButton.closest(".card[data-id]") || menuButton.closest("[data-id]"));
        document.body.addEventListener("click", follow, { capture: true, once: true });
      }, true);
      document.body.addEventListener("contextmenu", (event) => {
        if (!JE.currentSettings.removeContinueWatchingEnabled || !(event.target instanceof Element)) return;
        if (insideOpenMenu(event.target)) return;
        capture(event.pointerType === "touch" ? null : event.target.closest(".card[data-id]"));
        document.body.addEventListener("command", follow, { capture: true, once: true });
      }, true);
    }
    function clearLocalStorageIfRequested() {
      try {
        const serverClear = Number(JE.pluginConfig.ClearLocalStorageTimestamp) || 0;
        const localCleared = parseInt(localStorage.getItem("jellyfinEnhancedLastCleared") || "0", 10);
        if (serverClear > localCleared) {
          localStorage.removeItem("jellyfinEnhancedSettings");
          localStorage.setItem("jellyfinEnhancedLastCleared", serverClear.toString());
        }
      } catch (error) {
        console.warn("🪼 Jellyfin Enhanced: Could not apply the local-storage reset request:", error);
      }
    }
    function installLongPress() {
      const onVideoPage = (name) => (event) => {
        if (!JE.isVideoPage() && name !== "handleLongPressUp" && name !== "handleLongPressCancel") return;
        if (event.isTrusted === false) return;
        JE[name]?.(event);
      };
      document.addEventListener("mousedown", onVideoPage("handleLongPressDown"), true);
      document.addEventListener("mouseup", onVideoPage("handleLongPressUp"), true);
      document.addEventListener("mousemove", onVideoPage("handleLongPressMove"), true);
      document.addEventListener("click", onVideoPage("handleLongPressClick"), true);
      document.addEventListener("mouseleave", onVideoPage("handleLongPressCancel"), true);
      document.addEventListener("touchstart", onVideoPage("handleLongPressDown"), { capture: true, passive: false });
      document.addEventListener("touchmove", onVideoPage("handleLongPressMove"), { capture: true, passive: false });
      document.addEventListener("touchend", onVideoPage("handleLongPressUp"), { capture: true, passive: false });
      document.addEventListener("touchcancel", onVideoPage("handleLongPressCancel"), { capture: true, passive: false });
    }
    function installVisibility() {
      const pausedOwners = /* @__PURE__ */ new Map();
      const mediaSource = (video) => video.currentSrc || video.getAttribute("src") || video.src;
      const clearPaused = (video) => {
        pausedOwners.delete(video);
        delete video.dataset.wasPlayingBeforeHidden;
      };
      for (const name of ["emptied", "loadstart"]) document.addEventListener(name, (event) => {
        if (event.target instanceof HTMLVideoElement) clearPaused(event.target);
      }, true);
      JE.session?.onUserChange("chrome-auto-resume", () => {
        for (const video of pausedOwners.keys()) delete video.dataset.wasPlayingBeforeHidden;
        pausedOwners.clear();
      });
      let autoPipVideo = null;
      const canAutoPip = (video) => document.pictureInPictureEnabled && !video.disablePictureInPicture && video.readyState >= HTMLMediaElement.HAVE_METADATA;
      const exitAutoPip = () => {
        const pipVideo = autoPipVideo;
        autoPipVideo = null;
        if (pipVideo && document.pictureInPictureElement === pipVideo) {
          document.exitPictureInPicture().catch((error) => console.error("🪼 Jellyfin Enhanced: Auto PiP Error:", error));
        }
      };
      document.addEventListener("leavepictureinpicture", (event) => {
        if (event.target === autoPipVideo) autoPipVideo = null;
      }, true);
      document.addEventListener("visibilitychange", () => {
        const video = playerVideo();
        if (!video) return;
        JE.attachSeekTracker?.(video);
        if (document.hidden) {
          if (!video.paused && JE.currentSettings.autoPauseEnabled && !JE.watchingTogether?.()) {
            pausedOwners.set(video, { identity: captureIdentity(JE.session, hostClient()), source: mediaSource(video) });
            video.pause();
            video.dataset.wasPlayingBeforeHidden = "true";
          }
          if (JE.currentSettings.autoPipEnabled && !document.pictureInPictureElement && canAutoPip(video)) {
            video.requestPictureInPicture().then(() => {
              autoPipVideo = video;
              if (!document.hidden) exitAutoPip();
            }).catch((error) => {
              if (!(error instanceof Error && error.name === "NotAllowedError")) console.error("🪼 Jellyfin Enhanced: Auto PiP Error:", error);
            });
          }
        } else {
          const owner = pausedOwners.get(video);
          if (video.paused && JE.currentSettings.autoResumeEnabled && owner && owner.source === mediaSource(video) && isSameIdentity(owner.identity, captureIdentity(JE.session, hostClient()))) {
            Promise.resolve(video.play()).catch((error) => console.debug("🪼 Jellyfin Enhanced: Auto resume refused:", error));
          }
          clearPaused(video);
          exitAutoPip();
        }
      });
    }
    function keepFocusOfBusyButton(event) {
      const button = document.activeElement;
      if (event.key !== "Enter" && event.key !== " " || !(button instanceof HTMLButtonElement)) return;
      const giveBack = () => {
        if (document.activeElement === document.body && button.isConnected) button.focus({ preventScroll: true });
      };
      setTimeout(() => {
        if (!button.disabled) {
          giveBack();
          return;
        }
        const waiting = new MutationObserver(() => {
          if (button.disabled) return;
          waiting.disconnect();
          giveBack();
        });
        waiting.observe(button, { attributes: true, attributeFilter: ["disabled"] });
      }, 200);
    }
    async function askForMissingShortcuts() {
      const owner = JE.userConfig, client = hostClient(), userId = client?.getCurrentUserId();
      if (owner?.shortcuts !== null || !client || !userId) return;
      try {
        const stored = await client.ajax({ type: "GET", url: client.getUrl(`/JellyfinEnhanced/user-settings/${userId}/shortcuts.json?_=${Date.now()}`), dataType: "json" });
        const list = Object(stored).Shortcuts;
        if (JE.userConfig !== owner || owner.shortcuts !== null || !Array.isArray(list)) return;
        owner.shortcuts = { Shortcuts: list };
        for (const action of Object.keys(JE.state.activeShortcuts ?? {})) delete JE.state.activeShortcuts?.[action];
        JE.initializeShortcuts?.();
      } catch (error) {
        console.warn("🪼 Jellyfin Enhanced: The keyboard shortcuts could not be loaded:", error);
      }
    }
    function initializeEnhancedScript() {
      clearLocalStorageIfRequested();
      JE.injectGlobalStyles?.();
      JE.addPluginMenuButton?.();
      JE.addUserMenuLink?.();
      JE.addRandomButton?.();
      JE.applySavedStylesWhenReady?.();
      setupDOMObserver();
      observeActionSheets();
      if (installed) return;
      installed = true;
      JE.live?.feature({ name: "local-storage-reset", config: ["ClearLocalStorageTimestamp"], apply: clearLocalStorageIfRequested });
      addContextMenuListener();
      const words = new AbortController();
      JE.core?.lifecycle?.register("typed-words").track(words);
      finishTypedWords(words.signal);
      document.addEventListener("keydown", panelKeyListener);
      document.addEventListener("keydown", keyListener, true);
      document.addEventListener("je:user-data-loaded", () => {
        void askForMissingShortcuts();
      }, { signal: words.signal });
      void askForMissingShortcuts();
      installLongPress();
      installVisibility();
    }
    return { keyListener, initializeEnhancedScript };
  }

  // client/src/features/chrome/events-entry.ts
  var ctx = eventsContext(chromeBridge());
  ctx.own.canonicalCombo = canonicalCombo;
  ctx.core.canonicalCombo = canonicalCombo;
  var events = createEvents(ctx);
  ctx.own.keyListener = events.keyListener;
  ctx.own.initializeEnhancedScript = events.initializeEnhancedScript;
})();
})();
//# sourceMappingURL=events.js.map
