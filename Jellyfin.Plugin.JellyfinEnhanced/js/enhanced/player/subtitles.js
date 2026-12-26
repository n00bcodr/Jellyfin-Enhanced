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

  // client/src/features/player/host.ts
  function playerHost() {
    const host = window;
    const JE2 = host.JellyfinEnhanced;
    if (!JE2) throw new Error("Player loaded before Jellyfin Enhanced");
    const ctx = featureContext("player", JE2, {
      internalSlots: ["player", "nowPlaying", "autoSkip", "subtitleSync", "osdPlayback"],
      internalsObject: () => JE2.internals = JE2.internals || {}
    });
    const requireApi = () => {
      if (!host.ApiClient) throw new Error("Jellyfin API unavailable");
      return host.ApiClient;
    };
    const ApiClient = {
      getCurrentUserId: () => host.ApiClient?.getCurrentUserId() ?? null,
      accessToken: () => host.ApiClient?.accessToken?.() ?? "",
      deviceId: () => host.ApiClient?.deviceId?.() ?? "",
      serverId: () => {
        const id = host.ApiClient?.serverId;
        return typeof id === "function" ? id.call(host.ApiClient) : id ?? "";
      },
      serverAddress: () => requireApi().serverAddress(),
      getUrl: (path, params) => requireApi().getUrl(path, params),
      ajax: (options) => requireApi().ajax(options),
      getItem: (userId, itemId) => requireApi().getItem(userId, itemId)
    };
    return { JE: JE2, ApiClient, ctx };
  }

  // client/src/features/player/lifetime.ts
  function createPlayerLifetime(JE2, name) {
    let generation = 0;
    let controller = new AbortController();
    const cleanups = /* @__PURE__ */ new Set();
    const timers = /* @__PURE__ */ new Set();
    function reset() {
      generation++;
      controller.abort();
      controller = new AbortController();
      for (const cleanup of cleanups) cleanup();
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    }
    JE2.session?.onUserChange(name + "-lifetime", reset);
    if (JE2.core?.navigation) JE2.core.navigation.onNavigate(reset);
    else window.addEventListener("hashchange", reset);
    function lease(video) {
      const captured = generation, hash = location.hash;
      const session = JE2.session?.createLease?.();
      const source = video ? video.currentSrc || video.src : null;
      return { signal: controller.signal, current: () => captured === generation && hash === location.hash && (!session || session.isCurrent()) && (!video || video.isConnected && (video.currentSrc || video.src) === source) };
    }
    return {
      lease,
      reset,
      onReset(cleanup) {
        cleanups.add(cleanup);
        return () => cleanups.delete(cleanup);
      },
      timeout(callback, delay) {
        const id = window.setTimeout(() => {
          timers.delete(id);
          callback();
        }, delay);
        timers.add(id);
        return id;
      },
      cancel(id) {
        if (id != null) {
          clearTimeout(id);
          timers.delete(id);
        }
      },
      sleep(delay, signal) {
        return new Promise((resolve) => {
          if (signal.aborted) {
            resolve();
            return;
          }
          const done = () => {
            clearTimeout(id);
            signal.removeEventListener("abort", done);
            resolve();
          };
          const id = window.setTimeout(done, delay);
          signal.addEventListener("abort", done, { once: true });
        });
      }
    };
  }

  // client/src/features/shared/settings-values.ts
  function isSafeCssColor(value) {
    if (typeof value !== "string") return false;
    const v = value.trim();
    if (!/^(?:#[0-9a-f]{3,4}|#[0-9a-f]{6}|#[0-9a-f]{8}|[a-z]+|(?:rgba?|hsla?)\([\d\s.,%/+-]*\))$/i.test(v)) return false;
    return typeof CSS === "undefined" || typeof CSS.supports !== "function" || CSS.supports("color", v);
  }
  function isSafeFontFamily(value) {
    return typeof value === "string" && /^[\w\s,.'-]+$/.test(value) && (value.split("'").length - 1) % 2 === 0;
  }

  // client/src/features/shared/osd-playback.ts
  function playerVideo() {
    const container = document.querySelector(".videoPlayerContainer");
    if (container) return container.querySelector("video");
    return Array.from(document.querySelectorAll("video")).find((video) => !video.closest(".page")) ?? null;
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

  // client/src/features/player/subtitles.ts
  var { JE } = playerHost();
  var lifetime = createPlayerLifetime(JE, "subtitles");
  var subtitleObserver = null;
  var currentSubtitleStyle = { textColor: "", bgColor: "", fontSize: 1.2, fontFamily: "inherit", textShadow: void 0 };
  var STYLED_ATTR = "data-je-subtitle-styled";
  var ORIGINAL_STYLE_ATTR = "data-je-original-style";
  var TEXT_SELECTOR = ".videoSubtitlesInner, .videoSecondarySubtitlesInner";
  var PLAYER_CLASSES = ["videoPlayerContainer", "videoSubtitles", "videoSubtitlesInner", "videoSecondarySubtitlesInner"];
  var isSafeFontSize = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;
  var leastPx = (vw) => Number((vw * 40 / 3).toFixed(1));
  function markStyled(el) {
    if (el.hasAttribute(STYLED_ATTR)) return;
    el.setAttribute(ORIGINAL_STYLE_ATTR, el.getAttribute("style") || "");
    el.setAttribute(STYLED_ATTR, "");
  }
  function restoreOriginalStyle(el) {
    const original = el.getAttribute(ORIGINAL_STYLE_ATTR);
    el.removeAttribute(STYLED_ATTR);
    el.removeAttribute(ORIGINAL_STYLE_ATTR);
    if (original) el.setAttribute("style", original);
    else el.removeAttribute("style");
  }
  var named = (key, preset) => Object.defineProperty(preset, "name", { get: () => JE.t(key), enumerable: true });
  JE.subtitlePresets = [
    "panel_settings_subtitles_style_clean_white",
    "panel_settings_subtitles_style_classic_black_box",
    "panel_settings_subtitles_style_netflix",
    "panel_settings_subtitles_style_cinema_yellow",
    "panel_settings_subtitles_style_soft_gray",
    "panel_settings_subtitles_style_high_contrast"
  ].flatMap((key, index) => {
    const look = SUBTITLE_LOOKS[index];
    return look ? [named(key, { ...look, previewText: "Aa" })] : [];
  });
  JE.fontSizePresets = [
    named("panel_settings_subtitles_size_tiny", { size: 0.8, previewText: "Aa" }),
    named("panel_settings_subtitles_size_small", { size: 1, previewText: "Aa" }),
    named("panel_settings_subtitles_size_normal", { size: 1.2, previewText: "Aa" }),
    named("panel_settings_subtitles_size_large", { size: 1.8, previewText: "Aa" }),
    named("panel_settings_subtitles_size_extra_large", { size: 2, previewText: "Aa" }),
    named("panel_settings_subtitles_size_gigantic", { size: 3, previewText: "Aa" })
  ];
  JE.fontFamilyPresets = [
    named("common_default", { family: "inherit", previewText: "AaBb" }),
    { name: "Noto Sans", family: "Noto Sans,sans-serif", previewText: "AaBb" },
    named("panel_settings_subtitles_font_sans_serif", { family: "Arial,Helvetica,sans-serif", previewText: "AaBb" }),
    named("panel_settings_subtitles_font_typewriter", { family: "Courier New,Courier,monospace", previewText: "AaBb" }),
    { name: "Roboto", family: "Roboto Mono,monospace", previewText: "AaBb" }
  ];
  var AUTO_SHADOW = "0 0 4px #000, 0 0 8px #000, 1px 1px 2px #000";
  function outlineShadow(width, color) {
    const steps = 16;
    const parts = [];
    for (let i = 0; i < steps; i++) {
      const angle = Math.PI * 2 * i / steps;
      const x = (Math.cos(angle) * width).toFixed(3);
      const y = (Math.sin(angle) * width).toFixed(3);
      parts.push(`${x}em ${y}em 0 ${color}`);
    }
    return parts.join(", ");
  }
  JE.subtitleTextEffectPresets = [
    named("panel_settings_subtitles_text_effect_auto", { shadow: null, previewText: "Aa" }),
    named("panel_settings_subtitles_text_effect_none", { shadow: "none", previewText: "Aa" }),
    named("panel_settings_subtitles_text_effect_shadow", { shadow: AUTO_SHADOW, previewText: "Aa" }),
    named("panel_settings_subtitles_text_effect_outline", { shadow: outlineShadow(0.08, "#000"), previewText: "Aa" }),
    named("panel_settings_subtitles_text_effect_outline_shadow", { shadow: `${outlineShadow(0.08, "#000")}, 0.12em 0.12em 0.2em rgba(0,0,0,0.85)`, previewText: "Aa" })
  ];
  JE.getSubtitleTextShadow = (bgColor, presetIndex) => {
    const index = presetIndex ?? JE.currentSettings.selectedTextEffectPresetIndex;
    const preset = typeof index === "number" && Number.isInteger(index) && JE.subtitleTextEffectPresets[index] || JE.subtitleTextEffectPresets[0];
    if (preset && preset.shadow !== null) return preset.shadow;
    return bgColor === "transparent" || bgColor === "#00000000" ? AUTO_SHADOW : "none";
  };
  JE.decodeSubtitleColor = (input, fallback) => {
    if (input === "transparent") return { swatch: fallback.fallbackSwatch, alphaValue: 0 };
    const isHex = typeof input === "string" && /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(input);
    if (!isHex) return { swatch: fallback.fallbackSwatch, alphaValue: fallback.fallbackAlphaValue };
    const swatch = input.slice(0, 7);
    const alphaValue = input.length === 9 ? parseInt(input.slice(7, 9), 16) : 255;
    return { swatch, alphaValue: Number.isNaN(alphaValue) ? fallback.fallbackAlphaValue : alphaValue };
  };
  function applySubtitlePosition() {
    const containers = document.querySelectorAll(".videoSubtitles");
    if (!containers.length) return;
    const disabled = JE.currentSettings.disableCustomSubtitleStyles;
    containers.forEach((container) => {
      if (disabled) {
        if (container.hasAttribute(STYLED_ATTR)) restoreOriginalStyle(container);
      } else {
        markStyled(container);
        const xPct = JE.currentSettings.subtitleHorizontalPosition ?? 50;
        const yPct = JE.currentSettings.subtitleVerticalPosition ?? 95;
        container.style.setProperty("position", "absolute", "important");
        container.style.setProperty("left", `${xPct}%`, "important");
        container.style.setProperty("top", "auto", "important");
        container.style.setProperty("bottom", `${100 - yPct}%`, "important");
        container.style.setProperty("transform", "translateX(-50%)", "important");
        container.style.setProperty("text-align", "center", "important");
        container.style.setProperty("width", "100%", "important");
        container.style.setProperty("max-width", "none", "important");
        container.style.setProperty("gap", "0.25em", "important");
      }
    });
  }
  function removeInjectedStyles() {
    document.querySelectorAll(`.videoSubtitlesInner[${STYLED_ATTR}], .videoSecondarySubtitlesInner[${STYLED_ATTR}], .videoSubtitles[${STYLED_ATTR}]`).forEach(restoreOriginalStyle);
    const styleElement = document.querySelector("#je-html-videoplayer-cuestyle");
    if (styleElement?.sheet) {
      try {
        while (styleElement.sheet && styleElement.sheet.cssRules.length > 0) styleElement.sheet.deleteRule(0);
      } catch (e) {
      }
    }
    if (subtitleObserver) {
      subtitleObserver.unsubscribe();
      subtitleObserver = null;
    }
  }
  JE.applySubtitlePosition = applySubtitlePosition;
  function forceApplyInlineStyles(element) {
    if (!element || JE.currentSettings.disableCustomSubtitleStyles) return;
    markStyled(element);
    element.style.setProperty("background-color", currentSubtitleStyle.bgColor, "important");
    element.style.setProperty("color", currentSubtitleStyle.textColor, "important");
    const { fontSize } = currentSubtitleStyle;
    element.style.setProperty("font-size", `${fontSize}vw`, "important");
    element.style.setProperty("font-size", `max(${fontSize}vw, ${leastPx(fontSize)}px)`, "important");
    element.style.setProperty("font-family", currentSubtitleStyle.fontFamily, "important");
    element.style.setProperty("text-shadow", currentSubtitleStyle.textShadow || "none", "important");
    element.style.setProperty("border-radius", "5px", "important");
    if (currentSubtitleStyle.bgColor && currentSubtitleStyle.bgColor !== "transparent") {
      element.style.setProperty("padding", "0.2em 0.4em", "important");
    } else {
      element.style.setProperty("padding", "0", "important");
    }
    element.style.setProperty("font-weight", "normal", "important");
    element.style.setProperty("font-style", "normal", "important");
    element.style.setProperty("font-variant", "normal", "important");
    if (element.classList.contains("videoSecondarySubtitlesInner")) return;
    element.style.setProperty("margin-top", "0", "important");
    element.style.setProperty("margin-bottom", "0", "important");
  }
  var isPlayerElement = (node) => node instanceof Element && PLAYER_CLASSES.some((name) => node.classList.contains(name));
  function startSubtitleObserver() {
    if (subtitleObserver) subtitleObserver.unsubscribe();
    subtitleObserver = JE.helpers.onBodyMutation("subtitles", (mutations) => {
      const offVideoPage = JE.isVideoPage?.() === false;
      for (const mutation of mutations) {
        const intoPlayer = !offVideoPage || isPlayerElement(mutation.target);
        for (const node of mutation.addedNodes) {
          if (node instanceof HTMLElement) {
            if (!intoPlayer && !isPlayerElement(node)) continue;
            if (node.matches(TEXT_SELECTOR)) {
              forceApplyInlineStyles(node);
            } else if (node.querySelectorAll) {
              node.querySelectorAll(TEXT_SELECTOR).forEach(forceApplyInlineStyles);
            }
            if (node.classList.contains("videoSubtitles") || node.querySelector?.(".videoSubtitles")) {
              applySubtitlePosition();
            }
          }
        }
      }
    }, { outsideCards: true });
  }
  JE.applySubtitleStyles = (rawTextColor, rawBgColor, rawFontSize, rawFontFamily, textShadow) => {
    const textColor = isSafeCssColor(rawTextColor) ? rawTextColor : "#FFFFFFFF";
    const bgColor = isSafeCssColor(rawBgColor) ? rawBgColor : "#00000000";
    const fontSize = isSafeFontSize(rawFontSize) ? rawFontSize : 1.2;
    const fontFamily = isSafeFontFamily(rawFontFamily) ? rawFontFamily : "inherit";
    currentSubtitleStyle = { textColor, bgColor, fontSize, fontFamily, textShadow };
    document.querySelectorAll(TEXT_SELECTOR).forEach(forceApplyInlineStyles);
    applySubtitlePosition();
    startSubtitleObserver();
    const oldStyleElement = document.querySelector("#htmlvideoplayer-cuestyle");
    if (oldStyleElement?.sheet) {
      let styleElement = document.querySelector("#je-html-videoplayer-cuestyle");
      if (!styleElement?.sheet) {
        styleElement = document.createElement("style");
        styleElement.id = "je-html-videoplayer-cuestyle";
        document.head.appendChild(styleElement);
      }
      try {
        while (styleElement.sheet && styleElement.sheet.cssRules.length > 0) styleElement.sheet.deleteRule(0);
        if (JE.currentSettings.disableCustomSubtitleStyles) return;
        const cueRule = `
                video.htmlvideoplayer::cue {
                    background-color: ${bgColor} !important;
                    color: ${textColor} !important;
                    font-size: ${fontSize}vw !important; font-size: max(${fontSize}vw, ${leastPx(fontSize)}px) !important;
                    font-family: ${fontFamily} !important;
                    text-shadow: ${textShadow || "none"} !important;
                }`;
        styleElement.sheet?.insertRule(cueRule, 0);
      } catch (e) {
        console.error("🪼 Jellyfin Enhanced: Failed to apply ::cue styles:", e);
      }
    }
  };
  JE.applySavedStylesWhenReady = () => {
    if (!playerVideo()) {
      if (subtitleObserver) {
        subtitleObserver.unsubscribe();
        subtitleObserver = null;
      }
      return;
    }
    if (JE.currentSettings.disableCustomSubtitleStyles) {
      removeInjectedStyles();
      return;
    }
    const textColor = isSafeCssColor(JE.currentSettings.customSubtitleTextColor) ? JE.currentSettings.customSubtitleTextColor : "#FFFFFFFF";
    const bgColor = isSafeCssColor(JE.currentSettings.customSubtitleBgColor) ? JE.currentSettings.customSubtitleBgColor : "#00000000";
    const textShadow = JE.getSubtitleTextShadow(bgColor);
    const fontSizePreset = JE.fontSizePresets[JE.currentSettings.selectedFontSizePresetIndex ?? 2];
    const fontFamilyPreset = JE.fontFamilyPresets[JE.currentSettings.selectedFontFamilyPresetIndex ?? 0];
    if (fontSizePreset && fontFamilyPreset) {
      JE.applySubtitleStyles(
        textColor,
        bgColor,
        fontSizePreset.size,
        fontFamilyPreset.family,
        textShadow
      );
    }
  };
  lifetime.onReset(removeInjectedStyles);
  JE.live?.feature({
    name: "subtitle-styles",
    settings: [
      "disableCustomSubtitleStyles",
      "customSubtitleTextColor",
      "customSubtitleBgColor",
      "selectedFontSizePresetIndex",
      "selectedFontFamilyPresetIndex",
      "selectedTextEffectPresetIndex",
      "subtitleHorizontalPosition",
      "subtitleVerticalPosition"
    ],
    apply: () => {
      JE.applySavedStylesWhenReady();
    }
  });
})();
})();
//# sourceMappingURL=subtitles.js.map
