(() => {
"use strict";
(() => {
  // client/src/features/shared/live-feature.ts
  function liveFeature(JE2, feature) {
    let started = false;
    return JE2.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }

  // client/src/features/chrome/host.ts
  function chromeContext(JE2, facades) {
    return featureContext("chrome", JE2, { facades });
  }
  function hostClient() {
    const host = window;
    return host.ApiClient;
  }
  function optionalBridge() {
    const host = window;
    return host.JellyfinEnhanced;
  }

  // client/src/core/jellyfin-modules.ts
  var isObject = (value) => value !== null && typeof value === "object";
  function createModuleFinder(name) {
    let modules;
    return (word, is) => {
      try {
        const host = window;
        if (!modules) host.webpackChunk?.push([[name], {}, (given) => {
          modules = given;
        }]);
        for (const [id, module] of Object.entries(modules?.m ?? {})) {
          if (!String(module).includes(word)) continue;
          const found = Object.values(modules?.(id) ?? {}).find(is);
          if (found) return found;
        }
      } catch {
      }
      return null;
    };
  }

  // client/src/features/chrome/custom-css.ts
  var isUserSettings = (value) => isObject(value) && typeof value["customCss"] === "function" && typeof value["disableCustomCss"] === "function";
  var SHEET_WAIT = 1e4;
  var REST_WAIT = 2e3;
  var SETTLED = ["load", "error"];
  var hostModule = createModuleFinder("je-custom-css");
  var settings;
  function createCustomCss() {
    const sheets = /* @__PURE__ */ new Map();
    let loading = null;
    let covering = null;
    function load(url) {
      const known = sheets.get(url);
      if (known) return known.there;
      const link = document.createElement("link");
      const there = new Promise((resolve) => {
        link.addEventListener("load", () => {
          resolve(true);
        });
        link.addEventListener("error", () => {
          link.remove();
          sheets.delete(url);
          resolve(false);
        });
      });
      sheets.set(url, { link, there });
      link.rel = "stylesheet";
      link.media = "not all";
      link.href = url;
      document.head.appendChild(link);
      return there;
    }
    function available() {
      const host = window;
      settings ?? (settings = hostModule('"disableCustomCss"', isUserSettings));
      return !!settings && !!host.Events;
    }
    function draw() {
      const host = window;
      if (settings) host.Events?.trigger(settings, "change", ["customCss"]);
    }
    function coverWith(style, css) {
      const cover = covering = new AbortController(), { signal } = cover;
      const limit = setTimeout(() => {
        cover.abort();
      }, SHEET_WAIT);
      for (const name of SETTLED) {
        document.addEventListener(name, ({ target }) => {
          if (target instanceof HTMLStyleElement && target !== style && target.textContent === css) cover.abort();
        }, { capture: true, signal });
      }
      signal.addEventListener("abort", () => {
        clearTimeout(limit);
        style.remove();
      });
    }
    function redraw({ css, imports, sheet, shown, failed }) {
      loading?.abort();
      const change = loading = new AbortController(), { signal } = change;
      let next = null;
      let limit;
      signal.addEventListener("abort", () => {
        clearTimeout(limit);
        next?.remove();
      });
      const end = (step) => () => {
        if (loading !== change) return;
        loading = null;
        clearTimeout(limit);
        step();
      };
      const fail = end(() => {
        next?.remove();
        failed();
      });
      const show = end(() => {
        covering?.abort();
        if (next) coverWith(next, css);
        draw();
        shown();
      });
      limit = setTimeout(fail, SHEET_WAIT);
      const there = sheet ? load(sheet) : Promise.resolve(true);
      if (!imports) {
        show();
        return;
      }
      next = document.createElement("style");
      next.textContent = css;
      next.addEventListener("load", show);
      next.addEventListener("error", () => {
        void there.then((came) => {
          (came ? show : fail)();
        });
      });
      document.body.appendChild(next);
      void there.then((came) => {
        if (loading !== change) return;
        if (!came) {
          fail();
          return;
        }
        clearTimeout(limit);
        limit = setTimeout(show, REST_WAIT);
      });
    }
    function forget() {
      const unfinished = loading !== null;
      loading?.abort();
      covering?.abort();
      loading = covering = null;
      for (const { link } of sheets.values()) link.remove();
      sheets.clear();
      return unfinished;
    }
    return { available, draw, forget, load, redraw };
  }

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element = create.call(document, tag, is);
    if (element.getAttribute("is") !== is) element.setAttribute("is", is);
    return element;
  }

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/features/chrome/theme-selector.ts
  var THEMES = Object.freeze({
    "Default": "",
    "Aurora": "aurora.css",
    "Banana": "banana.css",
    "Coal": "coal.css",
    "Coral": "coral.css",
    "Forest": "forest.css",
    "Grass": "grass.css",
    "Jellyblue": "jellyblue.css",
    "Jellyflix": "jellyflix.css",
    "Jellypurple": "jellypurple.css",
    "Lavender": "lavender.css",
    "Liquid Glass": "liquidglass.css",
    "Midnight": "midnight.css",
    "Mint": "mint.css",
    "Ocean": "ocean.css",
    "Peach": "peach.css",
    "Watermelon": "watermelon.css"
  });
  var LOG = "🪼 Jellyfin Enhanced: Jellyfish Theme Selector:";
  var CSS_STYLE_ID = "jellyfin-theme-selector-css";
  var SELECTOR_ID = "jellyfin-theme-selector";
  var NOTIFICATION_DELAY = 1e3;
  var DEBOUNCE_DELAY = 100;
  var APPLIED_KEY = "jellyfin-theme-applied";
  function themeImport(baseUrl, filename) {
    return filename ? `@import url("${baseUrl}${filename}");` : "";
  }
  var HEAD_ITEM = /\s+|\/\*[\s\S]*?(?:\*\/|$)|@(?:charset|layer|import)\b(?:\/\*(?:[^*]|\*(?!\/))*\*\/|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|\((?:"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|\([^()]*\)|[^()"'])*\)|(?!\/\*)[^;"'(){}\\])*(?:;|$)/iy;
  var COLOR_IMPORT = /^@import\s*(?:url\(\s*)?["']?[^"'()\s]*(?:\/JellyfinEnhanced\/cdn\/jellyfish|\/n00bcodr\/Jellyfish(?:@[^/"']+)?)\/colors\/([a-z]+\.css)["']?\s*\)?\s*;?$/i;
  var TRAILING_COMMENT = /[ \t]*\/\*(?:[^*\r\n]|\*(?!\/))*\*\//y;
  var OLD_BLOCK_MARKERS = /\/\* Jellyfin Enhanced theme selector: (?:start|end) \*\/\r?\n?/g;
  function readStatements(css) {
    const statements = [];
    const themeFiles = Object.values(THEMES);
    let at = 0;
    while (at < css.length) {
      const marker = css.startsWith("<!--", at) ? 4 : css.startsWith("-->", at) ? 3 : 0;
      if (marker) {
        at += marker;
        continue;
      }
      HEAD_ITEM.lastIndex = at;
      const match = HEAD_ITEM.exec(css);
      if (!match || !match[0]) break;
      at = HEAD_ITEM.lastIndex;
      const text = match[0];
      if (text[0] !== "@") continue;
      const isImport = /^@import/i.test(text);
      if (/^@layer/i.test(text) && statements.some((statement) => statement.isImport)) break;
      const file = COLOR_IMPORT.exec(text)?.[1]?.toLowerCase() ?? null;
      statements.push({ start: match.index, end: at, isImport, file: file && themeFiles.includes(file) ? file : null, open: !text.endsWith(";") });
    }
    return statements;
  }
  function themeIn(css) {
    const themes = readStatements(css).filter((statement) => statement.file);
    const file = themes.length ? themes[themes.length - 1]?.file : "";
    return Object.keys(THEMES).find((name) => THEMES[name] === file) ?? "Default";
  }
  function withTheme(css, line) {
    let rest = css.replace(OLD_BLOCK_MARKERS, "");
    for (const theme of readStatements(rest).filter((statement) => statement.file).reverse()) {
      rest = rest.slice(0, theme.start) + rest.slice(theme.end).replace(/^\r?\n/, "");
    }
    if (!line) return rest;
    const statements = readStatements(rest);
    const last = statements.filter((statement) => statement.isImport).pop() ?? statements.pop();
    if (!last) return rest ? `${line}
${rest}` : line;
    TRAILING_COMMENT.lastIndex = last.end;
    const end = TRAILING_COMMENT.test(rest) ? TRAILING_COMMENT.lastIndex : last.end;
    return `${rest.slice(0, last.end)}${last.open ? ";" : ""}${rest.slice(last.end, end)}
${line}${rest.slice(end)}`;
  }
  function utcDay(date) {
    return date.toISOString().split("T")[0] ?? "";
  }
  function createThemeSelector(JE2, readClient) {
    const baseUrl = JE2.cdn.url("jellyfish", "colors/");
    const t = (key, params) => JE2.t?.(key, params) || key;
    let observer = null;
    let debounceTimer;
    const customCss = createCustomCss();
    let shownCss = null;
    const storageKey = (userId, key) => `${userId}-${key}`;
    function read(userId, key, fallback = null) {
      try {
        const value = localStorage.getItem(storageKey(userId, key));
        return value === null ? fallback : value;
      } catch (error) {
        console.error("🪼 Jellyfin Enhanced: Theme selector storage read error", error);
        return fallback;
      }
    }
    function write(userId, key, value) {
      try {
        localStorage.setItem(storageKey(userId, key), value);
        return true;
      } catch (error) {
        console.error("🪼 Jellyfin Enhanced: Theme selector storage write error", error);
        return false;
      }
    }
    function remove(userId, key) {
      try {
        localStorage.removeItem(storageKey(userId, key));
        return true;
      } catch (error) {
        console.error(`${LOG} localStorage remove error:`, error);
        return false;
      }
    }
    const isRandomEnabled = (userId) => read(userId, "randomThemeEnabled") === "true";
    function currentUserId() {
      try {
        const userId = readClient()?.getCurrentUserId?.();
        if (typeof userId === "string" && userId.trim() !== "") return userId;
      } catch (error) {
        console.error(`${LOG} Error extracting user ID:`, error);
      }
      console.error(`${LOG} Could not extract user ID`);
      return null;
    }
    function stillSignedIn(userId) {
      try {
        return readClient()?.getCurrentUserId?.() === userId;
      } catch {
        return false;
      }
    }
    function setTheme(userId, filename, name = "Default") {
      let css;
      try {
        css = localStorage.getItem(storageKey(userId, "customCss")) ?? "";
      } catch (error) {
        console.error("🪼 Jellyfin Enhanced: Theme selector storage read error", error);
        return null;
      }
      const next = withTheme(css, themeImport(baseUrl, filename));
      const stored = next.trim() ? write(userId, "customCss", next) : remove(userId, "customCss");
      if (!stored) return null;
      console.log(`${LOG} Theme set to: ${name}`);
      return next;
    }
    function readAhead() {
      if (!customCss.available()) return;
      for (const filename of Object.values(THEMES)) if (filename) void customCss.load(baseUrl + filename);
    }
    function changeTheme(userId, filename, name, label, takenBack) {
      const before = read(userId, "customCss", "") ?? "", css = setTheme(userId, filename, name);
      const select = (theme) => {
        const list = document.querySelector("#theme-selector-select");
        if (list) list.value = theme;
      };
      if (css === null) {
        select(themeIn(before));
        takenBack?.();
        return;
      }
      if (!customCss.available()) {
        rememberApplied(label);
        console.log(`${LOG} Reloading to apply theme: ${name}`);
        window.location.reload();
        return;
      }
      shownCss ?? (shownCss = before);
      const back = shownCss;
      select(name);
      customCss.redraw({
        css,
        imports: css !== back && readStatements(css).some((statement) => statement.isImport),
        sheet: filename && css !== back ? baseUrl + filename : null,
        shown() {
          shownCss = null;
          notify(t("theme_selector_applied", { theme: label }));
        },
        failed() {
          shownCss = null;
          if ((read(userId, "customCss", "") ?? "") === css) {
            if (back) write(userId, "customCss", back);
            else remove(userId, "customCss");
            select(themeIn(back));
          }
          takenBack?.();
          notify(t("theme_selector_failed", { theme: name }), true);
        }
      });
    }
    function notify(message, failed) {
      const host = window;
      try {
        JE2.toast?.(escapeHtml(message), 3e3, { failed, unseen: true });
        if (host.Dashboard?.alert) host.Dashboard.alert(message);
        else if (host.require) host.require(["toast"], (toast) => toast(message));
        else console.log(`${LOG} Notification: ${message}`);
      } catch (error) {
        console.error(`${LOG} Failed to show notification:`, error);
      }
    }
    function checkPostRefreshNotification() {
      try {
        const pending = sessionStorage.getItem(APPLIED_KEY);
        if (pending) {
          sessionStorage.removeItem(APPLIED_KEY);
          setTimeout(() => notify(t("theme_selector_applied", { theme: pending })), NOTIFICATION_DELAY);
        }
      } catch (error) {
        console.error(`${LOG} Session storage error:`, error);
      }
    }
    function rememberApplied(label) {
      try {
        sessionStorage.setItem(APPLIED_KEY, label);
      } catch (error) {
        console.error(`${LOG} Session storage error:`, error);
      }
    }
    function applyRandomThemeIfNeeded() {
      const userId = currentUserId();
      if (!userId || !isRandomEnabled(userId)) return;
      const today = utcDay(/* @__PURE__ */ new Date());
      const lastDay = read(userId, "lastRandomThemeDate");
      if (today === lastDay) {
        console.log(`${LOG} Random theme already applied for today.`);
        return;
      }
      console.log(`${LOG} New day detected! Applying a random theme.`);
      const names = Object.keys(THEMES).filter((name2) => name2 !== "Default");
      const name = names[Math.floor(Math.random() * names.length)] ?? "Default";
      if (!write(userId, "lastRandomThemeDate", today)) return;
      changeTheme(userId, THEMES[name] ?? "", name, t("theme_selector_applied_daily", { theme: name }), () => {
        if (lastDay) write(userId, "lastRandomThemeDate", lastDay);
        else remove(userId, "lastRandomThemeDate");
      });
    }
    function injectCustomCss() {
      if (document.getElementById(CSS_STYLE_ID)) return;
      const style = document.createElement("style");
      style.id = CSS_STYLE_ID;
      style.textContent = `
            #theme-selector-body {
                display: flex !important;
                align-items: center;
                justify-content: flex-start;
                flex-direction: row;
                flex-wrap: wrap;
                gap: 1em;
                padding: .4em .75em;
            }
            #theme-selector-select {
                max-width: 200px !important;
                min-width: 150px !important;
            }
            #random-theme-button {
                padding: 0.5em 0.5em !important;
                height: auto !important;
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                gap: 0.3em;
                background-color: transparent;
                border-radius: 10px;
                transition: background-color 0.3s ease;
            }
            #random-theme-button.active {
                background-color: #4CAF50;
                color: white;
            }
            /* The remote is on it (TV): Jellyfin's own colours for that, which the two rules above would win over. */
            #random-theme-button.show-focus:focus {
                background-color: var(--jf-palette-primary-main, #00a4dc);
                color: var(--jf-palette-primary-contrastText, rgba(0, 0, 0, .87));
            }
        `;
      document.head.appendChild(style);
      console.log(`${LOG} Custom CSS injected`);
    }
    function icon(name, className = "material-icons") {
      const element = document.createElement("span");
      element.className = className;
      element.textContent = name;
      element.setAttribute("aria-hidden", "true");
      return element;
    }
    function guardOwner(userId, container) {
      if (stillSignedIn(userId)) return true;
      console.warn(`${LOG} Signed-in user changed; discarding the previous user's selector.`);
      container.remove();
      scheduleCheck();
      return false;
    }
    function createSelect(userId, container) {
      const select = createCustomElement("select", "emby-select");
      select.classList.add("emby-select-withcolor", "emby-select");
      select.id = "theme-selector-select";
      select.setAttribute("aria-label", t("theme_selector_select"));
      select.removeAttribute("label");
      const selected = themeIn(read(userId, "customCss", "") ?? "");
      for (const name of Object.keys(THEMES)) {
        const option = document.createElement("option");
        option.value = name;
        option.textContent = name === "Default" ? t("common_default") : name;
        if (name === selected) option.selected = true;
        select.appendChild(option);
      }
      for (const name of ["pointerdown", "focus"]) select.addEventListener(name, readAhead, { once: true });
      select.addEventListener("change", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!guardOwner(userId, container)) return;
        const name = select.value;
        const filename = THEMES[name];
        if (filename === void 0) return;
        changeTheme(userId, filename, name, name);
      });
      return select;
    }
    function createRandomButton(userId, container) {
      const button = createCustomElement("button", "emby-button");
      button.classList.add("emby-button");
      button.id = "random-theme-button";
      button.setAttribute("aria-label", t("theme_selector_random"));
      button.setAttribute("title", t("theme_selector_random"));
      const text = document.createElement("span");
      text.style.fontSize = "0.85em";
      const update = () => {
        const enabled = isRandomEnabled(userId);
        button.classList.toggle("active", enabled);
        text.textContent = enabled ? t("theme_selector_daily") : "";
        button.setAttribute("aria-pressed", enabled.toString());
      };
      button.appendChild(icon("shuffle"));
      button.appendChild(text);
      update();
      button.addEventListener("click", () => {
        if (!guardOwner(userId, container)) return;
        const next = !isRandomEnabled(userId);
        write(userId, "randomThemeEnabled", String(next));
        notify(t(next ? "theme_selector_random_on" : "theme_selector_random_off"));
        console.log(`${LOG} Random daily theme set to: ${next}`);
        update();
        if (next) applyRandomThemeIfNeeded();
      });
      return button;
    }
    function buildSelector(userId) {
      const container = document.createElement("div");
      container.className = "theme-selector-container listItem-border";
      container.id = SELECTOR_ID;
      container.dataset.jeThemeUser = userId;
      const item = document.createElement("div");
      item.className = "listItem";
      item.id = "theme-selector-item";
      const palette = icon("palette", "material-icons listItemIcon listItemIcon-transparent");
      palette.id = "theme-selector-icon";
      const body = document.createElement("div");
      body.className = "listItemBody";
      body.id = "theme-selector-body";
      const label = document.createElement("div");
      label.className = "listItemBodyText";
      label.id = "theme-selector-label";
      label.textContent = t("theme_selector_theme");
      body.appendChild(label);
      body.appendChild(createRandomButton(userId, container));
      body.appendChild(createSelect(userId, container));
      item.appendChild(palette);
      item.appendChild(body);
      container.appendChild(item);
      return container;
    }
    function injectThemeSelector() {
      try {
        const target = document.querySelector(".verticalSection .headerUsername");
        const section = target?.closest(".verticalSection");
        if (!section) return false;
        const userId = currentUserId();
        if (!userId) return false;
        console.log(`${LOG} Creating theme selector element...`);
        section.appendChild(buildSelector(userId));
        console.log(`${LOG} Successfully injected!`);
        return true;
      } catch (error) {
        console.error(`${LOG} Injection error:`, error);
        return false;
      }
    }
    const isOnPreferencesPage = () => !!(document.querySelector(".headerUsername") && document.querySelector(".lnkUserProfile"));
    function check() {
      const existing = document.getElementById(SELECTOR_ID);
      if (existing && existing instanceof HTMLElement && existing.dataset.jeThemeUser && !stillSignedIn(existing.dataset.jeThemeUser)) existing.remove();
      if (isOnPreferencesPage() && !document.getElementById(SELECTOR_ID)) {
        console.log(`${LOG} Preferences page detected and selector is missing. Injecting...`);
        injectThemeSelector();
      }
    }
    function scheduleCheck() {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(check, DEBOUNCE_DELAY);
    }
    const drop = () => {
      document.getElementById(SELECTOR_ID)?.remove();
    };
    const rebuild = () => {
      drop();
      if (observer) scheduleCheck();
    };
    function start(undo) {
      undo(() => {
        clearTimeout(debounceTimer);
        observer?.unsubscribe();
        observer = null;
        drop();
        shownCss = null;
        if (customCss.forget()) customCss.draw();
        document.getElementById(CSS_STYLE_ID)?.remove();
      });
      injectCustomCss();
      applyRandomThemeIfNeeded();
      checkPostRefreshNotification();
      observer = JE2.helpers?.onBodyMutation?.("theme-selector", scheduleCheck, { outsideCards: true }) ?? null;
      scheduleCheck();
      return (change) => {
        if (change.words) rebuild();
      };
    }
    JE2.session?.onUserChange("theme-selector", () => {
      shownCss = null;
      customCss.forget();
      rebuild();
    });
    return { start };
  }

  // client/src/features/chrome/theme-selector-entry.ts
  var JE = optionalBridge();
  if (JE) {
    chromeContext(JE, ["initializeThemeSelector"]).own.initializeThemeSelector = liveFeature(JE, {
      name: "theme-selector",
      config: ["ThemeSelectorEnabled"],
      words: true,
      enabled: () => JE.pluginConfig?.ThemeSelectorEnabled !== false,
      start: createThemeSelector(JE, () => hostClient()).start
    });
  }
})();
})();
//# sourceMappingURL=theme-selector.js.map
