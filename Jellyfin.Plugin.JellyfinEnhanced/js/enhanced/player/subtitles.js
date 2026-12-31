(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function featureContext(feature, core2, slots) {
    const shared = core2.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core2, slots);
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
    return /^#(.{4}|.{8})$/.test(v) || typeof CSS === "undefined" || typeof CSS.supports !== "function" || CSS.supports("color", v);
  }
  function knownColor(color) {
    const known = !/^#([\da-f]{4}|[\da-f]{8})$/i.test(color) || typeof CSS === "undefined" || typeof CSS.supports !== "function" || CSS.supports("color", color);
    if (known) return isSafeCssColor(color) ? color : "";
    const all = color.length < 9 ? color.slice(1).replace(/./g, "$&$&") : color.slice(1);
    return `rgba(${parseInt(all.slice(0, 2), 16)},${parseInt(all.slice(2, 4), 16)},${parseInt(all.slice(4, 6), 16)},${Math.round(parseInt(all.slice(6), 16) / 255 * 1e3) / 1e3})`;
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
    const textColor = knownColor(isSafeCssColor(rawTextColor) ? rawTextColor : "#FFFFFFFF");
    const bgColor = knownColor(isSafeCssColor(rawBgColor) ? rawBgColor : "#00000000");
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

  // client/src/core/dom/old-styles.ts
  var QUOTED = /"(?:\\[^]|[^"\\\n])*"|'(?:\\[^]|[^'\\\n])*'|\\[^]/.source;
  function sealed(text, i) {
    const mark = text[i];
    if (mark === "\\") return i + 1;
    if (mark === '"' || mark === "'") {
      let end = i + 1;
      while (end < text.length && text[end] !== mark && text[end] !== "\n") end += text[end] === "\\" ? 2 : 1;
      return text[end] === mark ? end : -1;
    }
    if (mark !== "(" || text.slice(Math.max(0, i - 3), i).toLowerCase() !== "url" || /^\s*["']/.test(text.slice(i + 1, i + 9))) return -1;
    while (i + 1 < text.length && text[i + 1] !== ")") i += text[i + 1] === "\\" ? 2 : 1;
    return i;
  }
  function eachMark(text, marks, at) {
    for (let i = 0; i < text.length; i++) {
      const mark = text[i], end = sealed(text, i);
      if (marks.indexOf(mark) >= 0 && (end < 0 || mark === "(")) at(i, mark);
      if (end >= 0) i = end;
    }
  }
  var has = (text, ...some) => some.some((one) => text.indexOf(one) >= 0);
  function quiet(text) {
    if (!has(text, '"', "'", "\\", "url(")) return text;
    let said = "";
    for (let i = 0; i < text.length; i++) {
      const end = sealed(text, i);
      if (end < 0 || text[i] === "(") said += text[i];
      if (end < 0) continue;
      said += "_".repeat(end + 1 - said.length);
      i = end;
    }
    return said.slice(0, text.length);
  }
  function cut(text, separator) {
    const parts = [];
    let depth = 0, from = 0;
    const take = (to) => {
      const part = text.slice(from, to).trim();
      if (part) parts.push(part);
      from = to + 1;
    };
    eachMark(text, `()[]${separator}`, (index, mark) => {
      if (mark === separator) {
        if (!depth) take(index);
      } else depth += mark === "(" || mark === "[" ? 1 : -1;
    });
    take(text.length);
    return parts;
  }
  function opened(text, open, write) {
    const plain = open.test(text) ? quiet(text) : "", found = open.exec(plain);
    if (!found) return null;
    const from = found.index + found[0].length;
    let to = from;
    for (let depth = 1; depth && to < plain.length; to++) depth += plain[to] === "(" ? 1 : plain[to] === ")" ? -1 : 0;
    return write(cut(text.slice(from, to - 1), ","), text.slice(0, found.index), text.slice(to), found[1]);
  }
  function isSafeRule(rule) {
    const open = [];
    let safe = true;
    eachMark(rule, `"'(){}/`, (index, mark) => {
      if (mark === "/") {
        if (rule[index + 1] === "*") safe = false;
        return;
      }
      if (mark === "{" && open.length && rule[0] !== "@" || mark === "}" && open.length < 2 && index < rule.length - 1) safe = false;
      if (mark === "(" || mark === "{") open.push(mark);
      else if (open.pop() !== (mark === ")" ? "(" : mark === "}" ? "{" : mark)) safe = false;
    });
    return safe && !open.length;
  }
  var lastPart = (selector) => {
    const plain = quiet(selector);
    return Math.max(...[" ", ">", "+", "~"].map((mark) => plain.lastIndexOf(mark))) + 1;
  };
  function writtenOut(selector) {
    return opened(selector, /:(is|where|not(?=\((?:"[^"]*"|'[^']*'|[^)"',\s])*[,\s]))\(/, (inside, before, after, name) => {
      const each = inside.flatMap(writtenOut);
      if (name === "not") {
        const written = before + each.filter((one) => cut(one, " ").length < 2).map((one) => `:not(${one})`).join("") + after;
        return written === selector ? [selector] : writtenOut(written);
      }
      const place = lastPart(before), around = before.slice(0, place), own = before.slice(place);
      return each.flatMap((one) => {
        const last = lastPart(one), path = one.slice(0, last), found = one.slice(last);
        const ways = /* @__PURE__ */ new Set([...!path || /(^|[^>+~] )$/.test(around) ? [around + path] : [], ...path && !/[>+~] $/.test(path) ? [path + around] : []]);
        return [...ways].flatMap((way) => writtenOut(way + (/^[a-z*]/i.test(found) ? found + own : own + found) + after));
      });
    }) ?? [selector];
  }
  function weight(selector) {
    return opened(selector, /:(is|where|not|has|-webkit-any)\(/, (inside, before, after, name) => weight(before + after) + (name === "where" ? 0 : name === "-webkit-any" ? 1e3 : Math.max(0, ...inside.map(weight)))) ?? (quiet(selector).replace(/\([^)]*\)/g, "").match(/\[[^\]]*\]|(?:::?|[.#])?[\w-]+/g) ?? []).reduce((all, one) => all + (one.startsWith("#") ? 1e6 : /^(?:::|\w)/.test(one) ? 1 : 1e3), 0);
  }
  function evened(selector, heavy) {
    if (!heavy) return null;
    let now = weight(selector);
    if (now === heavy) return selector;
    const [{ length: long }] = /^(?:(?!::)[^])*/.exec(quiet(selector)), text = selector.slice(0, long), end = selector.slice(long), parts = cut(text, " "), at = parts.length - 1, last = parts[at] ?? "";
    const of = (sum, unit) => Math.floor(sum / unit) % 1e3, over = (unit) => of(now, unit) - of(heavy, unit);
    for (const [i, first] of [...parts.slice(0, -1).map((_, i2) => [i2, ""]), [at, last.slice(0, /^(?:[.#]?[\w-]+|\[[^\]]*\])?/.exec(quiet(last))[0].length)], [at, ""]]) {
      const all = i === at ? last : parts[i] ?? "", rest = all.slice(first.length);
      if (!(over(1) > 0 ? weight(rest) % 1e3 : over(1e3) > 0 && weight(rest) > 1e3)) continue;
      parts[i] = `${first}:-webkit-any(${rest})`;
      now = weight(parts.join(" ") + end);
    }
    parts[0] += [":not(#je-none)", ":not(.je-none)", ":not(je-none)"].map((not, i) => not.repeat(Math.max(0, -over(1e3 ** (2 - i))))).join("");
    return parts.join(" ") + end;
  }
  function unmixed(line) {
    return !has(line, "color-mix(") ? line : opened(line, /color-mix\(/, ([, first = "", second], before, after) => {
      const [, colour = first, share = 50] = /^(.*\S) ([\d.]+)%$/.exec(first) ?? [];
      return unmixed(before + (second === "transparent" && +share < 50 ? `rgba(128,128,128,${+share / 100})` : colour) + after);
    }) ?? line;
  }
  var SIDES = ["top", "right", "bottom", "left"];
  var length = (size) => size === "0" ? "0px" : size;
  function sides(line, rtl, vars) {
    if ("mpi".indexOf(line[0] ?? "") < 0) return line;
    const [, kind, at = "", end, value = "", important = ""] = /^(margin|padding|inset)(?:-(top|right|bottom|left|block|inline))?(?:-(start|end))?\s*:([^!]*)(!.*)?$/.exec(line) ?? [];
    if (!kind || kind === "padding" && !/block|inline/.test(at)) return line;
    const values = cut(value, " "), both = at === "block" ? ["top", "bottom"] : at === "inline" ? rtl ? ["right", "left"] : ["left", "right"] : at ? [at] : SIDES;
    return both.map((side, i) => {
      const size = values[i] ?? values[i - 2] ?? values[0] ?? "";
      if (end && end === "end" !== (i === 1)) return "";
      return kind === "margin" && vars ? `--je-${side}:${/\bauto\b/.test(size) ? size : `calc(${length(size)} + var(--je-gap-${side},0px))`}${important};margin-${side}:var(--je-${side})${important}` : `${kind === "inset" ? "" : `${kind}-`}${side}:${size}${important}`;
    }).filter(Boolean).join(";");
  }
  var spaceBy = (vars) => (side, size) => vars ? `--je-gap-${side}:${size};margin-${side}:var(--je-${side},${size})!important;` : `margin-${side}:${size};`;
  var BESIDE = new RegExp(`\\[(?:${QUOTED}|[^\\]"'\\\\])*\\]|\\([-+\\dn\\s]*\\)|\\s*([>+~])\\s*`, "g");
  function createTranslation(engine2) {
    const { supports, rtl } = engine2, older = engine2.older?.(supports, opened, cut) ?? null, vars = older?.vars ?? true, space = spaceBy(vars);
    const focusVisible = supports("selector(:focus-visible)"), ratio = supports("(aspect-ratio:1)");
    const flexGap = supports("(inset:0)") || supports("(appearance:none)");
    const boxes = /* @__PURE__ */ new Map();
    let late = [];
    const conditions = (selector) => [...new Set(selector.slice(lastPart(selector)).replace(/:[\w-]+\([^)]*\)/g, "").match(/[.#:][\w-]+|\[[^\]]*\]/g) ?? [selector])].sort();
    function known(selector) {
      const some = conditions(selector).slice(0, 6).reduce((names, one) => [...names, ...names.map((name) => name + one)], [""]);
      return Object.assign({}, ...some.map((name) => boxes.get(name)).sort((a, b) => (a?.many ?? 0) - (b?.many ?? 0)));
    }
    function gapOf({ direction = "row", row = "0", column = "0" }) {
      const down = direction.startsWith("column"), back = direction.endsWith("reverse");
      return { side: down ? back ? "top" : "bottom" : back === rtl() ? "right" : "left", size: length(down ? row : column) };
    }
    const lines = ({ direction, wrap, row = "0" }) => ["top", "bottom"].map((side) => space(side, wrap && !direction?.startsWith("column") ? `calc(${length(row)}/2)` : "0px")).join("");
    function gapRules(selector, heavy, said, everywhere) {
      const own = {};
      for (const line of said) {
        if ("dfgrc".indexOf(line[0] ?? "") < 0) continue;
        const [, name = "", text = ""] = /^(display|flex-\w+|(?:row-|column-)?gap)\s*:\s*([^!]*[^!\s])/.exec(line) ?? [];
        if (!name || !supports(`(${name.endsWith("gap") ? "margin" : name}:${text})`)) continue;
        const [row = "0", column = row] = cut(text, " ");
        if (name === "display") own.display = text;
        if (/direction|flow/.test(name)) own.direction = /(row|column)(-reverse)?/.exec(text)?.[0] ?? "row";
        if (/wrap|flow/.test(name)) own.wrap = /\bwrap/.test(text) ? "wrap" : "";
        if (/^(row-)?gap/.test(name)) own.row = row;
        if (/^(column-)?gap/.test(name)) own.column = column;
      }
      if (!Object.keys(own).length || selector.includes("::")) return [];
      const before = known(selector), had = !!(before.row || before.column), names = conditions(selector);
      if (own.display === "contents") {
        late.push(() => {
          const around = known(selector.slice(0, lastPart(selector)).replace(/[\s>]+$/, "")), { side: side2, size: size2 } = gapOf(around);
          return size2 === "0px" ? [] : [`${heavy}>:nth-child(n){${lines(around)}${space("right", "0px")}${space("left", "0px")}}`, `${heavy}>:not(:last-child),${heavy}:not(:last-child)>*{${space(side2, size2)}}`];
        });
        return [];
      }
      const box = { ...before, ...own, many: names.length };
      if (boxes.size > 5e3) boxes.clear();
      if (everywhere) boxes.set(names.join(""), box);
      if (!/flex/.test(box.display ?? "flex")) return [];
      const { side, size } = gapOf(box), was = gapOf(before).side;
      const rules = size !== "0px" || had ? [`${heavy}>:not(:last-child),${heavy}>[data-je-text]{${space(side, size)}${had && was !== side ? space(was, "0px") : ""}}`] : [];
      if (box.wrap && !box.direction?.startsWith("column") && length(box.row ?? "0") !== "0px") rules.push(`${heavy}>*{${lines(box)}}`);
      if (own.wrap && size !== "0px") rules.push(`${heavy}{column-gap:calc(2*(${size}))}`);
      return rules;
    }
    function rule(selector, body, everywhere) {
      const plainFocus = focusVisible ? selector : selector.replace(/:focus-visible/g, ":focus");
      const meant = cut(older?.selector(plainFocus) ?? plainFocus, ",").flatMap((one) => {
        if (!one.includes("(")) return [{ text: one, heavy: one }];
        const spaced = one.replace(BESIDE, (all, between) => between ? ` ${between} ` : all);
        return writtenOut(spaced).flatMap((text) => {
          const heavy = text === spaced ? text : evened(text, weight(spaced));
          return heavy === null ? [] : [{ text, heavy }];
        });
      }), selectors = meant.map(({ heavy }) => heavy);
      const said = cut(body, ";").filter((line, i, all) => !has(line, "color-mix(", "cq") || !/color-mix\(|\dcq/.test(line) || !all.slice(0, i).some((one) => one.split(":")[0] === line.split(":")[0])).map(unmixed);
      const { lines: inWords, inside } = older?.rule(said, () => known(selectors[0] ?? selector).column) ?? { lines: said, inside: [] };
      const lines2 = vars ? inWords : inWords.map(unmixed), declarations = lines2.map((line) => sides(line, rtl(), vars)).join(";").replace(/(\d)[dsl](v[hw])\b/g, "$1$2").replace(/([\d.]+)cq[iw]\b/g, "calc($1*1.7px)");
      const [, wide, high = 1] = ratio || !has(declarations, "aspect-ratio") ? [] : /(?:^|;)aspect-ratio:\s*([\d.]+)(?:\s*\/\s*([\d.]+))?/.exec(declarations) ?? [];
      const rules = [
        ...((older ? /:has\(|::|:focus-within| i\]/ : /:has\(|::/).test(selector) || !selectors.length ? selectors : [selectors.join()]).map((one) => `${one}{${declarations}}`),
        // (Nor has it a use for one that says how high it is.)
        ...wide && !/(?:^|;)height:\s*\d/.test(declarations) ? selectors.map((one) => `${one}::before{content:"";float:left;padding-top:${100 * +high / +wide}%}`) : [],
        ...inside.flatMap(([which, what]) => selectors.map((one) => `${one}${which}{${what}}`)),
        ...flexGap ? [] : meant.flatMap((one) => gapRules(one.text, one.heavy, lines2, everywhere))
      ];
      return older ? rules.map(older.flat) : rules;
    }
    const steps = (body) => body.replace(/\{([^{}]*)\}/g, (_, step) => `{${older?.rule(cut(step, ";").map(unmixed)).lines.join(";") ?? step}}`);
    function sheet(css, everywhere = true) {
      const rules = [], around = late, brackets = [];
      let from = 0, open = 0;
      late = [];
      const text = `${css}}}}`;
      eachMark(text, "{}()[]", (index, mark) => {
        const opening = mark === "}" ? "{" : mark === ")" ? "(" : mark === "]" ? "[" : "";
        if (!opening) {
          if (mark === "{" && !brackets.length) open = index;
          brackets.push(mark);
        }
        if (!opening || brackets[brackets.length - 1] !== opening) return;
        brackets.pop();
        if (mark !== "}" || brackets.length) return;
        const body = text.slice(open + 1, index);
        let head = text.slice(from, open).trim();
        from = index + 1;
        for (let [one = ""] = cut(head, ";"); head[0] === "@" && one !== head; [one = ""] = cut(head, ";")) {
          if (rules.every((rule2) => rule2.startsWith("@import"))) rules.push(`${one};`);
          head = head.slice(one.length).replace(/^\s*;\s*/, "");
        }
        if (cut(head, ";")[0] !== head) return;
        if (/^@(media|supports|container|layer)/.test(head)) rules.push(`${head}{${sheet(body, false).join("")}}`);
        else if (head.startsWith("@")) rules.push(`${older?.head(head) ?? head}{${older && /^@keyframes/.test(head) ? steps(body) : body}}`);
        else rules.push(...rule(head, body, everywhere));
      });
      rules.push(...late.flatMap((last) => last()));
      late = around;
      return rules;
    }
    const plain = new RegExp(`(${QUOTED})|(?:/\\*[^]*?\\*/|\\s){2,}|/\\*[^]*?\\*/|[^\\S ]`, "g");
    const read = (css) => {
      const text = css.replace(plain, (_, quoted) => quoted ?? " ");
      older?.note(text, quiet(text));
      return text;
    };
    return Object.assign((css, everywhere = true) => sheet(read(css), everywhere), {
      /** Takes notice of the variables in a style sheet that is translated later. */
      note(css) {
        if (older) read(css);
      },
      /** For a browser from before Chromium 80, which has everything of JE's translated. */
      older
    });
  }
  var OURS = /\bje-(?!header-actions-host|search-)|jellyseerr|jellyfin-?enhanced|jellyfin-release-notes|(?:genre|language)-tags-styles|quality-tag-enhanced|tmdb-review|pause-screen-|(?:arr|letterboxd)-links?-|theme-selector|seerr-detail-|(?:plugin|activity)-icons-|streaming-(?:lookup|settings|result)|mediaInfoItem-/i;
  var isOurs = (element) => !!element && !element.matches("html,head,body") && (OURS.test(`${element.id} ${element.getAttribute("class") ?? ""}`) || element.matches("[data-je-playback-info]") || isOurs(element.parentElement));
  var NEWER = /inset|gap|aspect-ratio|color-mix|\d([dsl]v[hw]|cq[iw])|:(is|where|has|focus-visible)|:not\([^)]*[,\s]|(margin|padding)-(block|inline)\s*:/;
  var lookedAt = (more = []) => ["style", ...[...more, "gap", "inset", "aspect-ratio", "color-mix", "dv", "sv", "lv", "cqw", "cqi", "-block", "-inline"].map((word) => `[style*="${word}"]`)].join();
  function namesIn(css) {
    const names = [], said = (text) => (text.match(/[.#][\w-]+/g) ?? []).map((name) => name.slice(1));
    for (const [, head = "", body = ""] of css.replace(/\/\*[^]*?\*\/|:not\([^()]*\)/g, "").matchAll(/(?:^|[{};])([^{};]+)(?=\{([^{}]*))/g)) {
      if (!/^\s*@/.test(head)) for (const one of cut(head, ",")) {
        const outside = said(one.replace(/\([^]*\)/, "")), each = outside.length ? [outside] : said(one).map((name) => [name]);
        if (!each.length && NEWER.test(body)) return [];
        names.push(...each);
      }
    }
    return names;
  }
  function followStyles(dom, document2, engine2) {
    const translate = createTranslation(engine2), { older } = translate, LOOKED_AT = lookedAt(older?.words), isNewer = (css) => !!older || NEWER.test(css);
    const done = /* @__PURE__ */ new WeakSet(), inline = /* @__PURE__ */ new Map();
    const there = /* @__PURE__ */ new Set(), waiting = /* @__PURE__ */ new Map();
    let news = true;
    const put = (sheet, rules) => {
      for (const rule of rules) try {
        sheet.insertRule(isSafeRule(rule) ? rule : "", sheet.cssRules.length);
      } catch {
      }
    };
    const extra = document2.head.appendChild(document2.createElement("style"));
    function sheetOf(style) {
      const css = style.textContent ?? "";
      if (css && style.sheet && !done.has(style.sheet) && isNewer(css) && isOurs(style)) {
        news = true;
        translate.note(css);
        waiting.set(style, namesIn(quiet(css)));
      }
    }
    function translated(style) {
      const css = style.textContent ?? "", { sheet } = style;
      waiting.delete(style);
      if (!sheet || done.has(sheet)) return;
      done.add(sheet);
      const rules = translate(css);
      while (sheet.cssRules.length) sheet.deleteRule(0);
      put(sheet, rules);
    }
    function attributeOf(box) {
      let css = box.getAttribute("style");
      if (!css || !isNewer(css) || !isOurs(box)) return box.removeAttribute("data-je-old");
      css = cut(css, ";").filter((line) => (/^(display|flex|margin)/.test(line) || NEWER.test(line) || older?.words.some((word) => line.includes(word))) && !/[{}]|^display:\s*none/.test(line)).join(";");
      let name = inline.get(css);
      if (!name && extra.sheet && inline.size < 1e3) {
        inline.set(css, name = String(inline.size));
        put(extra.sheet, translate(`[data-je-old="${name}"]{${css}}`, false));
      }
      if (name && box.getAttribute("data-je-old") !== name) box.setAttribute("data-je-old", name);
    }
    function textAfter(last) {
      for (let next = last?.nextSibling; next; next = next.nextSibling) {
        if (next instanceof Element) return;
        if (next instanceof Text && next.data.trim()) last?.setAttribute("data-je-text", "");
      }
    }
    function look(element) {
      if (element instanceof HTMLStyleElement) sheetOf(element);
      else attributeOf(element);
    }
    const note = ({ id, classList }) => [id, ...classList].forEach((name) => {
      news = news || !there.has(name);
      there.add(name);
    });
    const lookIn = (root) => {
      look(root);
      root.querySelectorAll(LOOKED_AT).forEach(look);
      textAfter(root);
      root.querySelectorAll(":last-child").forEach(textAfter);
      [root, ...root.querySelectorAll("[class],[id]")].forEach(note);
    };
    function settle() {
      if (news) {
        for (const [style, names] of waiting) if (!style.sheet || !names.length || names.some((all) => all.every((name) => there.has(name)))) translated(style);
      }
      news = false;
    }
    lookIn(document2.documentElement);
    settle();
    dom.createObserver("je-old-styles", (records) => {
      const boxes = /* @__PURE__ */ new Set();
      for (const { target, addedNodes, attributeName } of records) {
        if (!(target instanceof Element)) continue;
        if (attributeName) note(target);
        if (addedNodes.length) boxes.add(target);
        addedNodes.forEach((node) => {
          if (node instanceof Element) lookIn(node);
        });
      }
      for (const box of boxes) {
        look(box);
        textAfter(box.lastElementChild);
      }
      settle();
    }, document2.documentElement, { childList: true, subtree: true, attributeFilter: ["class"] });
  }

  // client/src/host/dom-host.ts
  function domBridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must be initialized before DOM core");
    return host.JellyfinEnhanced;
  }

  // client/src/host/old-engine.ts
  var isOldEngine = () => !!window.CSS?.supports && !CSS.supports("selector(:is(a))");
  function oldEngine() {
    if (!isOldEngine()) return null;
    for (const side of ["top", "right", "bottom", "left"]) {
      for (const name of [`--je-${side}`, `--je-gap-${side}`]) CSS.registerProperty?.({ name, syntax: "*", inherits: false });
    }
    return { supports: (condition) => CSS.supports(condition), rtl: () => document.documentElement.dir === "rtl" };
  }

  // client/src/core/dom/old-styles-entry.ts
  var core = domBridge().core;
  var engine = oldEngine();
  if (core?.dom && engine) followStyles(core.dom, document, { ...engine, older: core.olderWords });
})();
})();
//# sourceMappingURL=subtitles.js.map
