(() => {
"use strict";
(() => {
  // client/src/bootstrap/loader/keys.ts
  var isRecord = (value) => typeof value === "object" && value !== null;
  var isDocument = (value) => isRecord(value) && !Array.isArray(value);
  function convertKeys(value, convert) {
    if (!isDocument(value)) return value;
    return Object.fromEntries(Object.keys(value).map((key) => [convert(key), convertKeys(value[key], convert)]));
  }
  var toCamelCase = (value) => convertKeys(value, (key) => key.charAt(0).toLowerCase() + key.slice(1));
  var toPascalCase = (value) => convertKeys(value, (key) => key.charAt(0).toUpperCase() + key.slice(1));
  var plainId = (id) => String(id ?? "").replace(/-/g, "").toLowerCase();

  // client/src/host/component-groups-host.ts
  var broughtIntoOldPage = () => window.__JE_OTHER_BUILD ?? "";
  var isCacheKey = (text2) => /^[\w.-]{1,64}$/.test(text2);
  var standsInForOldScript = (text2) => text2.includes("__JE_OTHER_BUILD");
  function resetBundleGlobals() {
    window.__JE_BUNDLE_MODULES = void 0;
  }
  function takeBundle() {
    const host = window;
    const bundle = { modules: host.__JE_BUNDLE_MODULES, total: host.__JE_BUNDLE_TOTAL };
    delete host.__JE_BUNDLE_MODULES;
    return bundle;
  }
  function takeGroupBundles(ids) {
    const defined = window.__JE_BUNDLES ?? {};
    const taken = /* @__PURE__ */ Object.create(null);
    for (const id of ids) {
      const bundle = defined[id];
      taken[id] = isRecord(bundle) && "modules" in bundle && "total" in bundle ? { modules: bundle.modules, total: bundle.total } : void 0;
      delete defined[id];
    }
    return taken;
  }
  function countBundleModule() {
    const host = window;
    host.__JE_BUNDLE_PROGRESS = Math.max(0, host.__JE_BUNDLE_PROGRESS || 0) + 1;
  }
  function aliasNamespace(namespace) {
    const host = window;
    if (!host.JE) host.JE = namespace;
  }

  // client/src/bootstrap/loader/polyfills.ts
  function installReplaceChildren() {
    for (const proto of [Element.prototype, Document.prototype, DocumentFragment.prototype]) {
      if (typeof proto.replaceChildren === "function") continue;
      Object.defineProperty(proto, "replaceChildren", {
        configurable: true,
        writable: true,
        value(...nodes) {
          while (this.lastChild) this.removeChild(this.lastChild);
          this.append(...nodes);
        }
      });
    }
  }

  // client/src/host/bootstrap-pages-host.ts
  function forgetHostUser(api) {
    if (!api._currentUser) return false;
    api._currentUser = null;
    return true;
  }
  var settingsWait = () => !!window.jeKeptChanges;
  function installNamespace(namespace) {
    window.JellyfinEnhanced = namespace;
    return namespace;
  }
  var liveNamespace = () => window.JellyfinEnhanced;
  var optionalClient = () => window.ApiClient;
  function client() {
    const api = optionalClient();
    if (!api) throw new Error("Jellyfin ApiClient is not available");
    return api;
  }
  var read = (path, api = client(), dataType = "json") => api.ajax({ type: "GET", url: api.getUrl(path), dataType });
  function readBootstrapValidator() {
    const contract = window.__JE_BOOTSTRAP_CONTRACT__;
    const { parseBootstrap, parseSettingsDocument, parseBookmarkDocument } = contract ?? {};
    if (typeof parseBootstrap !== "function" || typeof parseSettingsDocument !== "function" || typeof parseBookmarkDocument !== "function") return null;
    return { parseBootstrap, parseSettingsDocument, parseBookmarkDocument };
  }

  // client/src/core/jellyfin-modules.ts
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

  // client/src/host/language-host.ts
  var isTranslations = (value) => isRecord(value) && typeof value["updateCurrentCulture"] === "function";
  var isQueries = (value) => isRecord(value) && typeof value["isFetching"] === "function" && typeof value["clear"] === "function";
  var hostModule = createModuleFinder("je-language");
  var ASK_AGAIN_MS = 100;
  var ASK_AT_MOST = 600;
  var translations;
  var queries;
  var waiting = false;
  var asked = 0;
  var switching = false;
  function switchHostLanguage() {
    if (waiting) return;
    translations ?? (translations = hostModule("updateCurrentCulture:", isTranslations));
    queries ?? (queries = hostModule("networkMode:", isQueries));
    if (queries?.isFetching() && asked++ < ASK_AT_MOST) {
      waiting = true;
      setTimeout(() => {
        waiting = false;
        switchHostLanguage();
      }, ASK_AGAIN_MS);
      return;
    }
    asked = 0;
    switching = true;
    try {
      translations?.updateCurrentCulture();
    } catch (error) {
      console.warn("🪼 Jellyfin Enhanced: Jellyfin keeps its language until the page is loaded again:", error);
    } finally {
      switching = false;
    }
  }
  function onHostLanguage(changed) {
    window.Events?.on(document, "LANGUAGE_CHANGE", () => {
      if (!switching) changed();
    });
  }

  // client/src/bootstrap/loader/identity.ts
  function sameUser(left, right) {
    const expected = plainId(left);
    return !!expected && expected === plainId(right);
  }
  function currentUserId(client2) {
    const id = client2.getCurrentUserId?.();
    return typeof id === "string" && id ? id : null;
  }
  function hostAdministrator(user, userId, message) {
    const policy = isRecord(user) && sameUser(user.Id, userId) ? user.Policy : null;
    const administrator = isRecord(policy) ? policy.IsAdministrator : null;
    if (typeof administrator !== "boolean") throw new Error(message);
    return administrator;
  }
  function createIdentityScope(target) {
    let epoch = 0;
    target.addEventListener("je:user-changed", () => {
      epoch++;
    });
    return {
      key: (client2) => JSON.stringify([
        epoch,
        client2.getCurrentUserId?.(),
        typeof client2.serverId === "function" ? client2.serverId() : client2.serverId,
        client2.getUrl("/"),
        client2.accessToken?.()
      ])
    };
  }

  // client/src/bootstrap/loader/script-tag.ts
  var scriptTag = () => document.querySelector('script[plugin="Jellyfin Enhanced"]');
  function scriptServerUrl() {
    const src = scriptTag()?.src ?? "";
    return src.slice(0, Math.max(0, src.lastIndexOf("/JellyfinEnhanced/script")));
  }
  var scriptAddress = () => scriptTag()?.src ?? "";
  var cameLate = () => scriptTag()?.hasAttribute("data-try") === true;
  var splashIsOff = () => scriptTag()?.getAttribute("splash") === "off";
  var isDevMode = () => scriptTag()?.getAttribute("dev") === "true";
  var apart = "";
  function useOtherAddresses() {
    apart = "-other";
  }
  function getScriptVersion() {
    if (isDevMode()) return Date.now();
    return `${scriptTag()?.getAttribute("version") || liveNamespace()?.pluginVersion || Date.now()}${apart}`;
  }
  var addressOf = (file) => `/JellyfinEnhanced/js/${file}?v=${getScriptVersion()}${false ? "&old=1" : ""}`;
  function scriptTagVersion() {
    return (scriptTag()?.getAttribute("version") || "").split("-")[0] ?? "";
  }
  function scriptWasCached() {
    const src = scriptTag()?.src;
    const [timing] = src && typeof performance.getEntriesByName === "function" ? performance.getEntriesByName(src, "resource") : [];
    return !timing || !("transferSize" in timing) || Number(timing.transferSize) <= Number(Reflect.get(timing, "encodedBodySize"));
  }

  // client/src/bootstrap/loader/script-loader.ts
  function appendScript(src, configure, onLoad, onError) {
    const script = document.createElement("script");
    script.src = src;
    configure?.(script);
    script.onload = () => {
      script.remove();
      onLoad?.();
    };
    script.onerror = (error) => {
      script.remove();
      onError?.(error);
    };
    document.head.appendChild(script);
  }
  var scriptLoaded = (src, configure) => new Promise((resolve) => {
    appendScript(src, configure, () => resolve(true), () => resolve(false));
  });
  var scriptUrl = (name) => client().getUrl(addressOf(name));
  var reportFailed = (name, error) => {
    console.error(`🪼 Jellyfin Enhanced: Failed to load script '${name}'`, error);
  };
  async function bring(url, how) {
    const response = await fetch(url, how);
    return { response, text: await response.text() };
  }
  var isPage = (response, text2) => response.ok && /^\s*</.test(text2);
  async function scriptRan(src, ran, configure) {
    for (let again = false; ; again = true) {
      if (await scriptLoaded(src, configure) && ran()) return true;
      if (again || broughtIntoOldPage() || !await bring(src, { cache: "reload" }).then(({ response }) => response.ok, () => false)) return false;
    }
  }
  function fetchScripts(scripts) {
    return Promise.all(scripts.map(async (name) => {
      try {
        let { response, text: text2 } = await bring(scriptUrl(name));
        if (isPage(response, text2)) ({ response, text: text2 } = await bring(scriptUrl(name), { cache: "reload" }));
        if (isPage(response, text2)) throw new Error("a web page came in its place");
        if (response.ok) return standsInForOldScript(text2) ? "replaced" : "here";
        reportFailed(name, new Error(`HTTP ${response.status}`));
        return response.status < 500 && response.status !== 408 && response.status !== 429 ? "gone" : "failed";
      } catch (error) {
        reportFailed(name, error);
        return "silent";
      }
    }));
  }
  async function serverAnswers() {
    try {
      const response = await fetch(client().getUrl("/JellyfinEnhanced/cache-key"), { cache: "no-store" });
      return response.ok && isCacheKey((await response.text()).trim());
    } catch {
      return false;
    }
  }
  function loadScripts(scripts) {
    return Promise.all(scripts.map((name) => new Promise((resolve) => {
      appendScript(
        scriptUrl(name),
        (script) => {
          script.async = false;
        },
        () => resolve(true),
        (error) => {
          reportFailed(name, error);
          resolve(false);
        }
      );
    })));
  }

  // client/src/bootstrap/loader/bootstrap-client.ts
  var STARTUP_ANSWER_MAX_AGE_MS = 1e4;
  function createBootstrapClient(JE, identity) {
    let contractPromise = null;
    let prefetched = null;
    let bootstrapPromise = null;
    let bootstrapFor = "";
    let early = null;
    function loadBootstrapContract(api = client()) {
      return contractPromise ?? (contractPromise = scriptRan(api.getUrl(addressOf("contracts/bootstrap.js")), () => !!readBootstrapValidator()).then(() => {
        const contract = readBootstrapValidator();
        if (contract) return contract;
        contractPromise = null;
        throw new Error("Bootstrap validator unavailable");
      }));
    }
    async function fetchBootstrap(expectedUserId) {
      const api = client();
      const started = identity.key(api);
      const bootstrap = await requestBootstrap(api, expectedUserId);
      if (!sessionUnchanged(api, identity, started)) throw new Error("Bootstrap identity changed");
      return bootstrap;
    }
    async function requestBootstrap(api, expectedUserId) {
      const askHost = () => typeof api.getCurrentUser === "function" ? api.getCurrentUser() : Promise.reject(new Error("Authenticated host user unavailable"));
      const [contract, hostUser, payload] = await Promise.all([
        loadBootstrapContract(api),
        askHost(),
        read(`/JellyfinEnhanced/bootstrap?_=${Date.now()}`, api)
      ]);
      const parse = (user) => contract.parseBootstrap(payload, expectedUserId, hostAdministrator(user, expectedUserId, "Authenticated host user unavailable"));
      try {
        return parse(hostUser);
      } catch (error) {
        if (!forgetHostUser(api)) throw error;
        return parse(await askHost());
      }
    }
    function requestEarly(api) {
      const answer = requestBootstrap(api, currentUserId(api) ?? "");
      answer.catch(() => {
      });
      early = { key: identity.key(api), startedAt: Date.now(), answer };
      return answer;
    }
    const awaitsSignIn = () => early !== null && Date.now() - early.startedAt <= STARTUP_ANSWER_MAX_AGE_MS;
    function takeEarly(key) {
      const answer = awaitsSignIn() && early?.key === key ? early.answer : null;
      early = null;
      return answer;
    }
    function storePrefetched(bootstrap, userId) {
      prefetched = { userId, identity: identity.key(client()), receivedAt: Date.now(), parts: { ...bootstrap.Prefetched } };
    }
    JE.takePrefetched = (name, maxAgeMs = STARTUP_ANSWER_MAX_AGE_MS) => {
      if (!prefetched || prefetched.identity !== identity.key(client())) return void 0;
      const value = prefetched.parts[name];
      delete prefetched.parts[name];
      return sameUser(prefetched.userId, currentUserId(client())) && Date.now() - prefetched.receivedAt <= maxAgeMs ? value ?? void 0 : void 0;
    };
    function getBootstrap(userId) {
      const key = identity.key(client());
      if (bootstrapPromise && bootstrapFor === key + userId) return bootstrapPromise;
      bootstrapFor = key + userId;
      const answer = takeEarly(key)?.catch(() => fetchBootstrap(userId)) ?? fetchBootstrap(userId);
      const promise = answer.then((payload) => {
        if (key !== identity.key(client())) throw new Error("Bootstrap identity changed");
        if (!sameUser(payload.UserId, userId)) throw new Error("Bootstrap response is for a different user");
        storePrefetched(payload, userId);
        return payload;
      }).catch((error) => {
        if (bootstrapPromise === promise) bootstrapPromise = null;
        throw error;
      });
      bootstrapPromise = promise;
      return promise;
    }
    const clearPrefetched = () => {
      prefetched = null;
    };
    return { loadBootstrapContract, fetchBootstrap, requestEarly, getBootstrap, clearPrefetched, awaitsSignIn };
  }
  var sessionUnchanged = (api, identity, key) => api === client() && key === identity.key(api);

  // client/src/core/live.ts
  var KEEP_MS = 36 * 36e5;
  var PAGES = "JE_pages";
  var listed = (wanted, changed) => new Set(wanted && [...changed].filter((key) => wanted.some((name) => name.endsWith("*") ? key.startsWith(name.slice(0, -1)) : key === name)));
  function concerning(feature, change) {
    const config = listed(feature.config, change.config), settings = listed(feature.settings, change.settings);
    const documents = listed(feature.documents, change.documents);
    const answers2 = !!feature.answers && change.answers, words2 = !!feature.words && change.words;
    return config.size || settings.size || documents.size || answers2 || words2 ? { ...change, config, settings, documents, answers: answers2, words: words2 } : null;
  }
  var both = (left, right) => /* @__PURE__ */ new Set([...left, ...right]);
  var together = (a, b) => ({
    config: both(a.config, b.config),
    settings: both(a.settings, b.settings),
    documents: both(a.documents, b.documents),
    stored: { ...a.stored, ...b.stored },
    answers: a.answers || b.answers,
    words: a.words || b.words,
    user: a.user || b.user
  });
  function createLiveFeatures(report) {
    const features = /* @__PURE__ */ new Map();
    const waiting2 = /* @__PURE__ */ new Map();
    let begun = /* @__PURE__ */ new Set();
    function tell(feature, change) {
      const earlier = waiting2.get(feature.name);
      const all = earlier ? together(earlier, change) : change;
      try {
        if (feature.busy?.(all)) {
          waiting2.set(feature.name, all);
          return;
        }
        waiting2.delete(feature.name);
        feature.apply(all);
      } catch (error) {
        report(feature.name, error);
      }
    }
    function declare(feature) {
      features.set(feature.name, feature);
      begun.add(feature.name);
      return () => {
        if (features.get(feature.name) !== feature) return;
        features.delete(feature.name);
        waiting2.delete(feature.name);
      };
    }
    function undoOne(undo) {
      if (typeof undo === "function") {
        undo();
        return;
      }
      if (!undo || typeof undo !== "object") return;
      if ("disconnect" in undo && typeof undo.disconnect === "function") undo.disconnect();
      else if ("teardown" in undo && typeof undo.teardown === "function") undo.teardown();
    }
    return {
      feature: declare,
      switched(feature) {
        let running = null;
        let refresh;
        const stop = () => {
          const undo = running?.reverse() ?? [];
          running = null;
          refresh = void 0;
          for (const each of undo) {
            try {
              undoOne(each);
            } catch (error) {
              report(feature.name, error);
            }
          }
        };
        const start2 = () => {
          if (running || !feature.enabled()) return;
          begun.add(feature.name);
          const mine = running = [];
          try {
            refresh = feature.start((undo) => {
              mine.push(undo);
            });
          } catch (error) {
            stop();
            throw error;
          }
        };
        declare({
          ...feature,
          on: () => running !== null,
          apply(change) {
            if (running && refresh && feature.enabled()) {
              refresh(change);
              return;
            }
            stop();
            start2();
          }
        });
        return start2;
      },
      /** Whether a feature takes this document over itself. One that is off does not: it starts with what is in JE.userConfig. */
      owns: (document2) => [...features.values()].some((feature) => feature.documents?.includes(document2) && feature.on?.() !== false),
      /**
       * Tell the features concerned: those for privacy (`first`) or the others, each in the order they were declared. What
       * the change itself brought to the page in between (a group it needs, a feature it switched on) has nothing to take over.
       */
      announce(change, first) {
        if (first) begun = /* @__PURE__ */ new Set();
        for (const feature of [...features.values()]) {
          const part = !!feature.first === first && (change.words || !begun.has(feature.name)) ? concerning(feature, change) : null;
          if (part) tell(feature, part);
        }
      },
      /** Ask those that were busy again. */
      retry() {
        for (const [name, change] of [...waiting2]) {
          const feature = features.get(name);
          if (feature) tell(feature, change);
        }
      },
      waiting: () => waiting2.size
    };
  }

  // client/src/bootstrap/loader/kept-note.ts
  function keptFor(live, mark) {
    const { owner, since } = live.kept;
    if (!mark || owner !== mark) live.kept = { owner: mark ?? owner, since: since || owner || !mark ? Date.now() : 0 };
    try {
      const [whose, at] = localStorage.getItem(PAGES)?.split("\n") ?? [];
      if (whose && (whose !== mark || Date.now() - +at >= KEEP_MS)) {
        localStorage.removeItem(PAGES);
        indexedDB.deleteDatabase(PAGES);
      }
    } catch {
    }
  }

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/bootstrap/loader/translate.ts
  var PLURAL_PARAMS = ["count", "days", "n", "items", "hours", "minutes", "seconds"];
  function createTranslator(scope) {
    return (key, params = {}) => {
      const translations2 = scope()?.translations ?? {};
      let text2 = translations2[key] || key;
      const counted = params ? PLURAL_PARAMS.find((name) => {
        const value = params[name];
        return typeof value === "number" && Number.isFinite(value);
      }) : void 0;
      if (params && counted && translations2[key]) {
        const english = scope()?.translationsFromEnglish;
        const ownLang = scope()?.translationsLang || "en";
        const keyIsEnglish = !!english?.has(key);
        const lang = keyIsEnglish ? "en" : ownLang;
        const sameSource = (variant2) => variant2 in translations2 && (!english || keyIsEnglish === english.has(variant2) || /^en\b/i.test(ownLang));
        let category = "other";
        try {
          category = new Intl.PluralRules([lang, "en"]).select(Number(params[counted]));
        } catch {
        }
        const variant = [`${key}_${category}`, `${key}_other`].find(sameSource);
        if (variant) text2 = translations2[variant] ?? text2;
      }
      if (params) {
        for (const [param, value] of Object.entries(params)) {
          text2 = text2.replace(new RegExp(`{${param}}`, "g"), () => String(value));
        }
      }
      return text2.replace(/\{\{icon:([a-zA-Z]+)\}\}/g, (match, iconName) => {
        const iconKey = iconName.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase();
        const iconConstant = scope()?.IconName?.[iconKey];
        const iconResult = iconConstant && scope()?.icon?.(iconConstant);
        return iconResult && !iconResult.startsWith("{{ICON_PENDING:") ? iconResult : match;
      });
    };
  }

  // client/src/bootstrap/loader/namespace.ts
  var emptyUserConfig = () => ({
    settings: {},
    shortcuts: { Shortcuts: [] },
    bookmark: { bookmarks: {} },
    elsewhere: {},
    hiddenContent: { items: {}, settings: {} }
  });
  function createNamespace() {
    return installNamespace({
      // Populated by js/core/*.js (navigation, lifecycle, dom, api, ui).
      core: {},
      pluginConfig: {},
      userConfig: emptyUserConfig(),
      translations: {},
      pluginVersion: "unknown",
      activeStreamsAllowed: false,
      // Every third-party static asset is served from the plugin's own route
      // (/JellyfinEnhanced/cdn/{source}/{path}), so the client never contacts an external CDN.
      cdn: {
        url(source, path) {
          const clean = String(path == null ? "" : path).replace(/^\/+/, "");
          return client().getUrl(`/JellyfinEnhanced/cdn/${source}/${clean}`);
        },
        selfhst(file) {
          return this.url("selfhst", file);
        },
        flagPng(code, size = "w20") {
          return this.url("flagcdn", `${size}/${String(code).toLowerCase()}.png`);
        },
        flagSvg(code) {
          return this.url("flag-icons", `flags/4x3/${String(code).toLowerCase()}.svg`);
        },
        // Bundled and served immutable, so the plugin version keys the cache.
        font(name) {
          return client().getUrl(`/JellyfinEnhanced/fonts/${name}?v=${getScriptVersion()}`);
        }
      },
      // Until icons.js loads, keep the token so t() can keep its placeholder.
      icon: (name) => name ? `{{ICON_PENDING:${name}}}` : "",
      IconName: {},
      state: {
        activeShortcuts: {},
        // { itemId, surface, ts } captured on a menu trigger so the action-sheet
        // observer knows which Remove button (if any) to add.
        removeContext: null
      },
      // Unified cache manager for tag systems.
      _cacheManager: {
        callbacks: /* @__PURE__ */ new Set(),
        dirty: false,
        scheduleId: null,
        register(saveCallback) {
          this.callbacks.add(saveCallback);
        },
        unregister(saveCallback) {
          this.callbacks.delete(saveCallback);
        },
        markDirty() {
          this.dirty = true;
          if (!this.scheduleId) {
            this.scheduleId = typeof requestIdleCallback !== "undefined" ? requestIdleCallback(() => this._flush(), { timeout: 5e3 }) : setTimeout(() => this._flush(), 1e3);
          }
        },
        _flush() {
          if (this.dirty) {
            this.callbacks.forEach((callback) => {
              try {
                callback();
              } catch (error) {
                console.error("Cache save error:", error);
              }
            });
            this.dirty = false;
          }
          this.scheduleId = null;
        },
        forceSave() {
          this.dirty = true;
          this._flush();
        }
      },
      escapeHtml,
      t: createTranslator(liveNamespace),
      loadSettings: () => {
        console.warn("🪼 Jellyfin Enhanced: loadSettings called before config.js loaded");
        return {};
      },
      initializeShortcuts: () => {
        console.warn("🪼 Jellyfin Enhanced: initializeShortcuts called before config.js loaded");
      },
      saveUserSettings: async (fileName) => {
        console.warn(`🪼 Jellyfin Enhanced: saveUserSettings(${fileName}) called before config.js loaded`);
      },
      toPascalCase,
      toCamelCase,
      takePrefetched: () => void 0
    });
  }

  // client/src/core/bookmark-document.ts
  var isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
  var BOOKMARK_FIELDS = ["itemId", "tmdbId", "tvdbId", "mediaType", "name", "timestamp", "label", "createdAt", "updatedAt", "syncedFrom", "seasonNumber", "episodeNumber", "progress"];
  function decodeBookmarkDocument(text2) {
    const document2 = JSON.parse(text2);
    const fields = isObject(document2) ? document2 : {};
    const records = Object.entries(fields).find(([key]) => key.toLowerCase() === "bookmarks")?.[1] ?? {};
    if (!isObject(records)) throw new Error("Invalid bookmarks");
    return {
      ...fields,
      bookmarks: Object.fromEntries(Object.entries(records).map(([id, record]) => [id, isObject(record) ? Object.fromEntries(Object.entries(record).map(([key, value]) => [
        BOOKMARK_FIELDS.find((f) => f.toLowerCase() === key.toLowerCase() && (key.slice(1) === f.slice(1) || !(f in record || f.charAt(0).toUpperCase() + f.slice(1) in record))) ?? key,
        value
      ])) : record]))
    };
  }

  // client/src/bootstrap/loader/user-config.ts
  var USER_CONFIG_DOCUMENTS = {
    settings: "settings-document",
    shortcuts: "shortcuts.json",
    bookmark: "bookmark-document",
    elsewhere: "elsewhere.json",
    hiddenContent: "hidden-content.json"
  };
  var DOCUMENT_NAMES = Object.keys(USER_CONFIG_DOCUMENTS);
  var CAMEL_CASED = /* @__PURE__ */ new Set(["settings", "bookmark", "hiddenContent"]);
  function buildUserConfig(documents) {
    const userConfig = emptyUserConfig();
    for (const name of DOCUMENT_NAMES) {
      const value = documents[name];
      if (value === null && (name === "hiddenContent" || name === "shortcuts")) userConfig[name] = null;
      if (!isRecord(value)) continue;
      const converted = CAMEL_CASED.has(name) ? toCamelCase(value) : value;
      if (name === "settings") userConfig.settings = isRecord(converted) ? converted : {};
      else userConfig[name] = converted;
    }
    return userConfig;
  }
  function bookmarkSnapshotView(snapshot, api) {
    if (!snapshot) return { bookmark: { bookmarks: {} }, bookmarkRevision: null };
    return {
      bookmark: decodeBookmarkDocument(snapshot.Document),
      bookmarkRevision: snapshot.Revision,
      bookmarkBinding: { client: api, userId: api.getCurrentUserId?.(), token: api.accessToken?.(), baseUrl: api.getUrl("/") }
    };
  }
  function buildUserConfigFromBootstrap(documents, api = client()) {
    return Object.assign(buildUserConfig({
      settings: documents.Settings,
      shortcuts: documents.Shortcuts,
      elsewhere: documents.Elsewhere,
      hiddenContent: documents.HiddenContent
    }), { settingsRevision: documents.SettingsRevision || null }, bookmarkSnapshotView(documents.BookmarkSnapshot, api));
  }
  async function fetchUserScopedConfig(userId, contracts, identity) {
    const api = client();
    const started = identity.key(api);
    const documents = {};
    let settingsRevision = null;
    let bookmarkSnapshot = null;
    await Promise.all(DOCUMENT_NAMES.map(
      (name) => read(`/JellyfinEnhanced/user-settings/${userId}/${USER_CONFIG_DOCUMENTS[name]}?_=${Date.now()}`, api).then(async (data) => {
        if (name === "settings") {
          const [contract, hostUser] = await Promise.all([contracts.loadBootstrapContract(), api.getCurrentUser?.()]);
          const snapshot = contract.parseSettingsDocument(data, hostAdministrator(hostUser, userId, "Settings identity changed"));
          documents[name] = snapshot.Settings;
          settingsRevision = snapshot.Revision;
        } else if (name === "bookmark") {
          bookmarkSnapshot = (await contracts.loadBootstrapContract()).parseBookmarkDocument(data);
        } else documents[name] = data;
      }).catch(() => {
        documents[name] = null;
      })
    ));
    if (!sessionUnchanged(api, identity, started)) return null;
    return Object.assign(buildUserConfig(documents), { settingsRevision }, bookmarkSnapshotView(bookmarkSnapshot, api));
  }

  // client/src/bootstrap/loader/config-loader.ts
  var USER_SCOPED_PUBLIC_KEYS = ["TagLookItemOverrides", "JellyseerrBaseUrl", "JellyseerrUrlMappings"];
  var CUSTOM_TAB_FLAGS = [
    "BookmarksUseCustomTabs",
    "CalendarUseCustomTabs",
    "HiddenContentUseCustomTabs",
    "DownloadsUseCustomTabs",
    "RecommendationsUseCustomTabs",
    "ActivityFeedUseCustomTabs",
    "CatchUpUseCustomTabs",
    "LeavingSoonPageUseCustomTabs"
  ];
  var PLUGIN_PAGE_FLAGS = ["BookmarksUsePluginPages", "HiddenContentUsePluginPages", "DownloadsUsePluginPages", "CalendarUsePluginPages"];
  var NOT_RUNNING = ["Disabled", "NotSupported", "Malfunctioned"];
  function createConfigLoader(JE, contracts, identity) {
    let privateConfigKeys = [];
    let pluginPagesInstalled = null;
    function stripPrivateConfig() {
      for (const key of privateConfigKeys) delete JE.pluginConfig[key];
      privateConfigKeys = [];
    }
    function applyPrivateConfig(privateConfig) {
      stripPrivateConfig();
      const value = isRecord(privateConfig) ? privateConfig : {};
      privateConfigKeys = Object.keys(value);
      Object.assign(JE.pluginConfig, value);
    }
    function applyUserPublicConfig(publicConfig2) {
      for (const key of USER_SCOPED_PUBLIC_KEYS) JE.pluginConfig[key] = isRecord(publicConfig2) ? publicConfig2[key] ?? null : null;
    }
    function resetUserScopedGlobals() {
      JE.userConfig = emptyUserConfig();
      JE.currentSettings = {};
      JE.state.activeShortcuts = {};
      stripPrivateConfig();
      applyUserPublicConfig(null);
      JE.activeStreamsAllowed = false;
      contracts.clearPrefetched();
      keptFor(JE.live, "");
    }
    async function loadUserPublicConfig(api, isCurrent2) {
      try {
        const config = await read(`/JellyfinEnhanced/public-config?_=${Date.now()}`, api);
        if (isCurrent2()) applyUserPublicConfig(config);
      } catch (error) {
        console.warn("🪼 Jellyfin Enhanced: Could not reload the per-user public configuration.", error);
      }
    }
    function applyDeliveryPluginFlags({ HasCustomTabs, HasPluginPages }) {
      JE.hasCustomTabs = HasCustomTabs;
      pluginPagesInstalled = HasPluginPages;
      if (!HasCustomTabs) for (const flag of CUSTOM_TAB_FLAGS) JE.pluginConfig[flag] = false;
      if (!HasPluginPages) for (const flag of PLUGIN_PAGE_FLAGS) JE.pluginConfig[flag] = false;
    }
    async function loadDeliveryPluginFlags() {
      try {
        const installed = await read("/Plugins");
        if (!Array.isArray(installed)) throw new Error("Unexpected /Plugins response");
        const running = (name) => installed.some((plugin) => isRecord(plugin) && plugin.Name === name && !NOT_RUNNING.includes(String(plugin.Status)));
        applyDeliveryPluginFlags({ HasCustomTabs: running("Custom Tabs"), HasPluginPages: running("Plugin Pages") });
      } catch (error) {
        console.warn("🪼 Jellyfin Enhanced: Could not verify installed plugins:", error);
      }
    }
    async function loadPrivateConfig() {
      const api = client();
      const started = identity.key(api);
      const requestEpoch = JE.session?.getEpoch() ?? 0;
      try {
        const privateConfig = await read("/JellyfinEnhanced/private-config", api);
        if (!sessionUnchanged(api, identity, started) || JE.session && !JE.session.isCurrent(requestEpoch)) return;
        applyPrivateConfig(privateConfig);
      } catch (error) {
        console.warn("🪼 Jellyfin Enhanced: Could not load private configuration:", error);
      }
    }
    function applyActiveStreamsAnswer(bootstrap) {
      JE.activeStreamsAllowed = bootstrap?.ActiveStreamsAllowed === true;
    }
    function applyAnswer(bootstrap) {
      stripPrivateConfig();
      for (const key of Object.keys(JE.pluginConfig)) if (!(key in bootstrap.PublicConfig)) delete JE.pluginConfig[key];
      Object.assign(JE.pluginConfig, bootstrap.PublicConfig);
      applyPrivateConfig(bootstrap.PrivateConfig);
      applyActiveStreamsAnswer(bootstrap);
      applyDeliveryPluginFlags(bootstrap);
    }
    async function reloadUserScopedData(userId, callerIsCurrent) {
      const api = client();
      const started = identity.key(api);
      const isCurrent2 = () => callerIsCurrent() && sessionUnchanged(api, identity, started);
      const bootstrap = await contracts.fetchBootstrap(userId).catch((error) => {
        console.warn("🪼 Jellyfin Enhanced: Bootstrap request failed, reloading user data per endpoint.", error);
        return null;
      });
      if (!isCurrent2()) return void 0;
      if (bootstrap) {
        JE.userConfig = buildUserConfigFromBootstrap(bootstrap.UserSettings);
        applyAnswer(bootstrap);
        return bootstrap;
      }
      applyActiveStreamsAnswer(null);
      const [userConfig] = await Promise.all([fetchUserScopedConfig(userId, contracts, identity), loadUserPublicConfig(api, isCurrent2)]);
      if (!isCurrent2() || !userConfig) return void 0;
      JE.userConfig = userConfig;
      await loadPrivateConfig();
      return isCurrent2() ? null : void 0;
    }
    return { applyAnswer, applyPrivateConfig, applyActiveStreamsAnswer, applyDeliveryPluginFlags, pluginPagesInstalled: () => pluginPagesInstalled, loadDeliveryPluginFlags, loadPrivateConfig, reloadUserScopedData, resetUserScopedGlobals };
  }

  // client/src/host/jellyfin-pages-host.ts
  var isClient = (value) => isRecord(value) && ["getQueryCache", "getQueryData", "setQueryData", "removeQueries", "refetchQueries"].every((name) => typeof value[name] === "function");
  function queryClient() {
    const root = document.getElementById("reactRoot");
    const key = root && Object.keys(root).find((name) => name.startsWith("__reactContainer$"));
    let fiber = key ? root[key] : null;
    for (let steps = 0; fiber && steps < 30; fiber = fiber.child, steps++) {
      const client2 = fiber.memoizedProps?.client;
      if (isClient(client2)) return client2;
    }
    return null;
  }
  function sayRefreshNeeded() {
    window.Events?.trigger?.(document, "REFRESH_NEEDED");
  }
  var itemRows = () => [...document.querySelectorAll(".itemsContainer")].filter((row) => typeof row.fetchData === "function" && typeof row.refreshItems === "function");
  var answers = /* @__PURE__ */ new WeakMap();
  function watchRows(pages, onAnswer) {
    for (const row of pages.querySelectorAll(".itemsContainer")) {
      const draw = row.getItemsHtml;
      if (row.childElementCount || answers.has(row) || typeof row.fetchData !== "function" || typeof draw !== "function") continue;
      const answer = { came: false };
      answers.set(row, answer);
      row.getItemsHtml = (...items) => {
        row.getItemsHtml = draw;
        answer.came = true;
        onAnswer();
        return Reflect.apply(draw, row, items);
      };
    }
  }
  function awaitsRows(pages) {
    for (const row of pages.querySelectorAll(".itemsContainer")) {
      if (!row.childElementCount) {
        if (answers.get(row)?.came === false) return true;
        continue;
      }
      const { bottom, height } = row.getBoundingClientRect();
      if (height > 0 && bottom >= innerHeight) break;
    }
    return false;
  }
  function drawRow(row, answer) {
    const { fetchData, paused } = row;
    row.fetchData = () => Promise.resolve(answer);
    row.paused = false;
    try {
      return row.refreshItems();
    } finally {
      row.fetchData = fetchData;
      if (paused !== void 0) row.paused = paused;
    }
  }
  var detailsViews = (shown) => [...document.querySelectorAll("#itemDetailPage")].filter((view) => view.classList.contains("hide") !== shown);
  function showFresh(view) {
    const params = Object.fromEntries(new URLSearchParams(window.location.hash.split("?")[1] ?? ""));
    const detail = { type: view.getAttribute("data-type"), isRestored: false, params };
    for (const type of ["viewbeforehide", "viewshow"]) view.dispatchEvent(new CustomEvent(type, { detail }));
  }

  // client/src/bootstrap/loader/first-pictures.ts
  var WITHOUT_PICTURE = ".cardImageContainer.lazy[data-src]";
  var HIDDEN = "lazy-hidden";
  function isOnScreen(element) {
    const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
    return width > 0 && height > 0 && right > 0 && bottom > 0 && left < innerWidth && top < innerHeight;
  }
  function hideStandIns(poster) {
    const box = poster.parentElement;
    if (!box) return;
    const hideBlur = () => {
      const blur = poster.previousElementSibling;
      if (blur?.localName !== "canvas") return false;
      if (!poster.dataset.src) blur.classList.add(HIDDEN);
      return true;
    };
    box.querySelector(".cardPadder")?.classList.add("lazy-hidden-children");
    if (!hideBlur() && poster.dataset.blurhash) new MutationObserver((_, watch) => {
      if (hideBlur()) watch.disconnect();
    }).observe(box, { childList: true });
  }
  function createFirstPictures(pages, onLoaded) {
    const known = /* @__PURE__ */ new WeakSet(), loading = /* @__PURE__ */ new Set();
    function load(poster, address) {
      const picture = new Image(), ours = !poster.classList.contains(HIDDEN);
      const done = (settle) => () => {
        if (ours) settle();
        loading.delete(poster);
        if (!loading.size) onLoaded();
      };
      known.add(poster);
      loading.add(poster);
      picture.onload = done(() => {
        hideStandIns(poster);
      });
      picture.onerror = done(() => {
        poster.style.backgroundImage = "";
        poster.dataset.src = address;
        poster.classList.add(HIDDEN);
      });
      picture.fetchPriority = "high";
      picture.src = address;
      if (!ours) return;
      poster.style.backgroundImage = `url('${address}')`;
      poster.removeAttribute("data-src");
    }
    return {
      /** Take in the posters drawn since. In a frame's callback the layout this reads is the one of that frame, and Jellyfin has not looked yet. */
      take() {
        const posters = [...pages.querySelectorAll(WITHOUT_PICTURE)].filter((poster) => !known.has(poster) && isOnScreen(poster));
        for (const poster of posters) load(poster, poster.dataset.src ?? "");
      },
      loading: () => loading.size > 0
    };
  }

  // client/src/features/shared/section-address.ts
  function hashParams(hash) {
    try {
      return new URLSearchParams((hash.split("?")[1] || "").split("#")[0]);
    } catch {
      return null;
    }
  }
  function parseListParam(hash, param) {
    if (!hash.includes("/list") || !hash.includes(`${param}=`)) return null;
    return hashParams(hash)?.get(param) ?? null;
  }
  function parseTagName(hash) {
    if (!hash.includes("/list") || !hash.includes("type=tag") || !hash.includes("tag=")) return null;
    const params = hashParams(hash);
    if (params?.get("type") !== "tag") return null;
    const tag = params.get("tag") || "";
    try {
      return decodeURIComponent(tag);
    } catch {
      return tag;
    }
  }

  // client/src/bootstrap/loader/route.ts
  function currentRoute(address = window.location.hash) {
    const hash = String(address || "").replace(/^#!?\/?/, "");
    const at = hash.search(/[?#]/);
    const path = (at < 0 ? hash : hash.slice(0, at)).toLowerCase().replace(/\.html$/, "").replace(/\/+$/, "");
    return { path, query: at < 0 ? "" : hash.slice(at + 1) };
  }
  function safeDecode(text2) {
    try {
      return decodeURIComponent(text2);
    } catch {
      return text2;
    }
  }
  var isHomeRoute = (route) => route.path === "" || route.path === "home";
  var isDetailsRoute = (route) => route.path === "details";
  var isVideoRoute = (route) => route.path === "video";
  var isDashboardRoute = (route) => /^(dashboard|configurationpage|settings)(\/|$)/.test(route.path);
  var isOwnConfigPage = (route) => route.path === "configurationpage" && /jellyfin[\s+_.-]*enhanced/i.test(safeDecode(route.query));
  var isSeerrRoute = (route) => isDetailsRoute(route) || route.path === "list" || route.path === "search";
  function isSeerrDiscoveryListPage(config) {
    const { hash } = window.location;
    return config.JellyseerrShowGenreDiscovery !== false && !!parseListParam(hash, "genreId") || !!config.JellyseerrShowNetworkDiscovery && !!parseListParam(hash, "studioId") || config.JellyseerrShowTagDiscovery !== false && !!parseTagName(hash);
  }

  // client/src/bootstrap/loader/first-view.ts
  var FIRST_VIEW_LIMIT_MS = 3e3;
  var POSTERS_LIMIT_MS = 1e3;
  var PICTURES_LIMIT_MS = 1e3;
  var ROWS_LIMIT_MS = 200;
  var PRESS_MS = 300;
  var PRESSES = ["pointerdown", "click", "pointercancel"];
  var isPosterRoute = (path) => /^(list|movies|tv|mixed|boxsets|homevideos|music|musicvideos|books|playlists|livetv)$/.test(path);
  function firstContent() {
    const route = currentRoute();
    if (isDetailsRoute(route)) return ".itemName";
    if (isHomeRoute(route) && Number(new URLSearchParams(route.query).get("tab")) > 1) return null;
    return isHomeRoute(route) || isPosterRoute(route.path) ? ".card" : null;
  }
  var routePath = (route = currentRoute()) => (route.path || "home") + (isDetailsRoute(route) ? new URLSearchParams(route.query).get("id") : "");
  var canWatch = () => typeof MessageChannel === "function";
  var showsPosters = () => canWatch() && isHomeRoute(currentRoute()) && firstContent() !== null;
  function afterThisFrame(run) {
    if (!canWatch()) {
      setTimeout(run);
      return;
    }
    const channel = new MessageChannel();
    channel.port1.onmessage = run;
    channel.port2.postMessage(null);
  }
  var pagesHost = () => document.querySelector("main") ?? document.querySelector(".mainAnimatedPages")?.parentElement ?? null;
  function watchFirstView() {
    let content = firstContent(), home = showsPosters(), path = routePath();
    const pages = home ? pagesHost() : document.querySelector("main");
    if (!content || !pages || !canWatch()) return null;
    let complete = false, shown = false, ended = false, frame = 0;
    let pressed2 = null;
    let allowed = () => false;
    let rows = null, rowsOver = false;
    let page = null, before = null, picturesTimed = false;
    let show = () => {
    };
    const next = () => new Promise((resolve) => {
      show = resolve;
    });
    let whenShown = next();
    const watch = () => {
      observer.observe(pages, { childList: true, subtree: true });
    };
    const hold = () => {
      if (!shown) return;
      shown = false;
      whenShown = next();
      watch();
    };
    const settle = () => {
      if (!complete || pressed2) return;
      shown = true;
      observer.disconnect();
      show();
    };
    let drawn = () => {
    };
    const posters = new Promise((resolve) => {
      drawn = resolve;
    });
    let due = () => {
    };
    const rowsDue = new Promise((resolve) => {
      due = resolve;
    });
    const headStart = setTimeout(drawn, home ? POSTERS_LIMIT_MS : 0);
    const goneOn = () => {
      if (routePath() === path) return false;
      hold();
      if (pressed2) clearTimeout(pressed2);
      pressed2 = null;
      complete = false;
      [path, content, home, before, page, picturesTimed] = [routePath(), firstContent(), showsPosters(), page, null, false];
      if (!home) {
        due();
        drawn();
      }
      clearTimeout(limit);
      cancelAnimationFrame(frame);
      frame = 0;
      limit = setTimeout(finish, FIRST_VIEW_LIMIT_MS);
      if (content) look();
      else finish();
      return true;
    };
    const finish = () => {
      if (goneOn() || complete) return;
      complete = true;
      clearTimeout(limit);
      clearTimeout(headStart);
      if (rows) clearTimeout(rows);
      due();
      drawn();
      settle();
    };
    const press = ({ type }) => {
      hold();
      if (pressed2) clearTimeout(pressed2);
      pressed2 = setTimeout(() => {
        pressed2 = null;
        if (!goneOn()) settle();
      }, type === "pointercancel" ? 0 : PRESS_MS);
    };
    const pictures = createFirstPictures(pages, () => {
      look();
    });
    const inFrame = () => {
      frame = 0;
      if (goneOn() || complete) return;
      const on = path;
      if (!home) {
        afterThisFrame(() => {
          if (on === path) finish();
        });
        return;
      }
      afterThisFrame(drawn);
      rows ?? (rows = setTimeout(() => {
        rowsOver = true;
        look();
      }, ROWS_LIMIT_MS));
      const rest = !rowsOver && awaitsRows(pages);
      if (!allowed()) return;
      pictures.take();
      if (!picturesTimed) {
        picturesTimed = true;
        clearTimeout(limit);
        limit = setTimeout(finish, PICTURES_LIMIT_MS);
      }
      afterThisFrame(() => {
        if (on === path && !frame && !rest && !pictures.loading()) finish();
      });
    };
    const look = () => {
      if (goneOn() || complete) return;
      if (home) {
        watchRows(pages, look);
        if (pages.querySelector(".itemsContainer")) due();
      }
      const first = !frame && content && [...pages.querySelectorAll(content)].find((element) => !before?.contains(element));
      if (!first) return;
      page = first.closest(".page") ?? first;
      frame = requestAnimationFrame(inFrame);
    };
    const observer = new MutationObserver(look);
    let limit = setTimeout(finish, FIRST_VIEW_LIMIT_MS);
    watch();
    for (const type of PRESSES) document.addEventListener(type, press, true);
    look();
    return {
      shown() {
        if (!ended) goneOn();
        return shown;
      },
      get whenShown() {
        return whenShown;
      },
      over() {
        ended = true;
        for (const type of PRESSES) document.removeEventListener(type, press, true);
      },
      posters,
      rowsDue,
      allowPictures(value) {
        allowed = value;
        look();
      }
    };
  }

  // client/src/bootstrap/loader/early-hiding.ts
  function hideEarly(JE, { PublicConfig, UserSettings }, current) {
    const { Items, Settings } = UserSettings.HiddenContent ?? {};
    const hidden = new Set(Object.values(Items ?? {}).map((item) => `${(item.HideScope || "global").toLowerCase()} ${plainId(item.ItemId)}`));
    const pages = pagesHost();
    if (!pages || !hidden.size || !PublicConfig.HiddenContentEnabled || !Settings?.Enabled) return;
    const looked = /* @__PURE__ */ new WeakSet();
    const hides = (card) => {
      const section = card.closest("[data-page]"), both2 = card.closest(section ? ".ContinueWatchingNextUp" : '[data-monitor*="playback"]');
      const row = section?.matches(".ContinueWatching") || both2 && card.dataset.positionticks ? "ContinueWatching" : both2 || section?.matches(".NextUp") ? "NextUp" : "Library";
      const has = (scope, element = card) => !!element && hidden.has(`${scope} ${plainId(element.dataset.id)}`);
      return Settings[`Filter${row}`] && (has("global") || has("global", card.querySelector('[data-type="Series"][data-id]')) || row !== "Library" && (has("homesections") || has(row.toLowerCase())));
    };
    const look = () => {
      if (JE.hiddenContent || !current()) {
        observer.disconnect();
        return;
      }
      if (/^(details|search|upcoming)$/.test(currentRoute().path)) return;
      for (const card of pages.querySelectorAll(".card[data-id], .listItem[data-id]")) {
        if (looked.has(card)) continue;
        looked.add(card);
        if (hides(card)) card.classList.add("je-hidden");
      }
      const lost = document.activeElement?.closest(".card.je-hidden");
      if (lost) [lost.parentElement, pages].some((place) => {
        const cards = [...place.querySelectorAll(".card")], before = cards.splice(0, cards.indexOf(lost)).reverse();
        return [...cards, ...before].some((card) => !card.matches(".je-hidden") && (card.focus(), card === document.activeElement));
      });
    };
    const observer = new MutationObserver(look);
    const id = "je-home-hidden-style";
    if (!document.getElementById(id)) document.head.appendChild(Object.assign(document.createElement("style"), { id, textContent: ".je-hidden{display:none!important}" }));
    observer.observe(pages, { childList: true, subtree: true });
    look();
  }

  // client/src/bootstrap/loader/features.ts
  var FEATURE_INITIALIZERS = [
    ["dashboard", "initializePluginRevisions"],
    ["core", "initializeEnhancedScript"],
    ["elsewhere", "initializeElsewhereScript", (c) => c.ElsewhereEnabled],
    ["seerr", "initializeJellyseerrScript", (c) => c.JellyseerrEnabled && c.JellyseerrShowSearchResults !== false],
    ["seerr", "jellyseerrIssueReporter.initialize", (c) => c.JellyseerrEnabled && c.JellyseerrShowReportButton],
    ["player", "initializePauseScreen"],
    ["bookmarks", "initializeBookmarks"],
    ["tags", "initializeQualityTags", (_c, s) => s.qualityTagsEnabled],
    ["tags", "initializeGenreTags", (_c, s) => s.genreTagsEnabled],
    ["tags", "initializeRatingTags", (_c, s) => s.ratingTagsEnabled],
    ["tags", "initializeAgeRatingTags", (_c, s) => s.ageRatingTagsEnabled],
    ["tags", "initializeStatusTags", (_c, s) => s.statusTagsEnabled],
    ["tags", "initializeAwardsTags", (c, s) => s.awardsTagsEnabled && c.AwardsTagsEnabled !== false],
    ["tags", "initializeCustomTags", (_c, s) => s.customTagsEnabled],
    ["tags", "initializeTagStyles", (c) => c.TagStyleWebActive],
    ["arr-links", "initializeArrLinksScript", (c) => c.ArrLinksEnabled],
    ["arr-tag-links", "initializeArrTagLinksScript", (c) => c.ArrTagsShowAsLinks],
    // Download ring and arrival pickup: its own gate also checks for an administrator.
    ["arr-progress", "initializeArrProgress", (c) => c.ArrProgressActive === true || c.ArrArrivalActive === true],
    ["seerr", "initializeSeerrDetailLinkScript", (c) => c.JellyseerrEnabled && c.JellyseerrShowDetailPageLink],
    ["letterboxd", "initializeLetterboxdLinksScript", (c) => c.LetterboxdEnabled],
    ["reviews", "initializeReviewsScript", (c) => c.ShowReviews || c.ShowUserReviews || c.ShowAnilistReviews],
    ["awards", "initializeAwardsScript", (c) => c.ShowAwards],
    ["content-warnings", "initializeDoesTheDogDieScript", (c) => c.DoesTheDogDieEnabled],
    ["mdblist", "initializeMdblistRatingsScript", (c) => c.MdblistRatingsEnabled && c.MdblistRatingsShowOnItemDetails],
    ["tags", "initializeLanguageTags", (_c, s) => s.languageTagsEnabled],
    ["tags", "initializeLogoTags", (_c, s) => s.logoTagsEnabled],
    ["tag-people", "initializePeopleTags", (_c, s) => s.peopleTagsEnabled],
    // The unified tag pipeline initializes after all tag renderers have registered.
    ["tags", "tagPipeline.initialize"],
    ["player", "initializeOsdRating"],
    ["player-badge", "initializePlaybackRatingBadge", (c) => c.ShowPlaybackRatingBadge],
    // Disabled server-wide, JE.hiddenContent stays undefined, safely disabling all downstream consumers.
    ["hidden-content", "initializeHiddenContent", (c) => c.HiddenContentEnabled],
    // Spoiler Guard loads its per-user enabled-series list once at startup.
    ["spoiler-guard", "spoilerBlur.init", (c) => c.SpoilerBlurEnabled],
    ["core", "initializeColoredRatings", (c) => c.ColoredRatingsEnabled],
    ["theme-selector", "initializeThemeSelector", (c) => c.ThemeSelectorEnabled],
    ["dashboard", "initializeActivityIcons", (c) => c.ColoredActivityIconsEnabled],
    ["dashboard", "initializePluginIcons", (c) => c.PluginIconsEnabled],
    ["active-streams", "activeStreams.initialize", (c) => c.ActiveStreamsEnabled],
    // A page delivered standalone loads when it is opened; until then its entry group adds the sidebar link and
    // takes over its address, at the moment the page's own start-up did. Each entry does nothing once its page
    // has loaded. (Bookmarks and Recommendations start from their own modules, as their pages do.)
    ["requests-page", "initializeDownloadsPage", (c) => c.DownloadsPageEnabled],
    ["requests-page-entry", "internals.requestsPage.initializeEntry", (c) => c.DownloadsPageEnabled],
    ["calendar-page", "initializeCalendarPage", (c) => c.CalendarPageEnabled],
    ["calendar-page-entry", "internals.calendarPage.initializeEntry", (c) => c.CalendarPageEnabled],
    ["hidden-content-page", "initializeHiddenContentPage", (c) => c.HiddenContentEnabled],
    ["hidden-content-page-entry", "internals.hiddenContentPage.initializeEntry", (c) => c.HiddenContentEnabled],
    // Seerr search used to make this check as it started, on every page: it caches the user's Seerr
    // status for the session and shows the one-time "not linked / unreachable" notice. Search now loads
    // on its own pages, so the check is made here, at the same moment as before.
    ["seerr-api", "jellyseerrAPI.checkUserStatus", (c) => c.JellyseerrEnabled && c.JellyseerrShowSearchResults !== false]
  ];
  var lazyGroupOf = (value) => typeof value === "function" && "jeLazyGroup" in value && typeof value.jeLazyGroup === "string" ? value.jeLazyGroup : void 0;
  function readExport(JE, path) {
    const parts = path.split(".");
    const name = parts.pop() ?? "";
    let owner = JE;
    for (const part of parts) owner = isRecord(owner) || typeof owner === "function" ? Reflect.get(owner, part) : void 0;
    return { owner, value: isRecord(owner) || typeof owner === "function" ? Reflect.get(owner, name) : void 0 };
  }
  function groupHasEnabledFeature(JE, id) {
    const config = JE.pluginConfig || {};
    const settings = JE.currentSettings || {};
    return FEATURE_INITIALIZERS.some(([group, , condition]) => group === id && (!condition || !!condition(config, settings)));
  }
  function startFeature(JE, path) {
    const { owner, value } = readExport(JE, path);
    try {
      if (typeof value === "function") Reflect.apply(value, owner, []);
    } catch (error) {
      console.error(`🪼 Jellyfin Enhanced: '${path}' threw while starting.`, error);
    }
  }
  function reinitializeUserTags(JE) {
    for (const [group, path, condition] of FEATURE_INITIALIZERS) {
      if (group === "tags" && path.endsWith("Tags") && condition?.(JE.pluginConfig || {}, JE.currentSettings || {})) startFeature(JE, path);
    }
  }
  function featureStarts(JE, ids, known, ran = /* @__PURE__ */ new Set(), onlyNew = false) {
    return FEATURE_INITIALIZERS.filter(([group]) => ids.includes(known(group) ? group : "core")).map(([, path, condition]) => () => {
      if (onlyNew && ran.has(path)) return;
      if (condition && !condition(JE.pluginConfig || {}, JE.currentSettings || {})) return;
      const { value } = readExport(JE, path);
      if (typeof value !== "function" || lazyGroupOf(value)) return;
      ran.add(path);
      startFeature(JE, path);
    });
  }

  // client/src/core/arr-instances.ts
  function hasEnabledArrInstance(list) {
    return Array.isArray(list) && list.some((entry) => {
      if (typeof entry !== "object" || entry === null) return false;
      const { Enabled, Url } = entry;
      return Enabled !== false && typeof Url === "string" && Url.trim() !== "";
    });
  }

  // client/src/bootstrap/loader/page-rules.ts
  var FEATURE_PAGES = [
    { group: "hidden-content-page", flag: "HiddenContentEnabled", delivery: "HiddenContent", cardless: true, tab: ["hidden-content", "hidden_content_manage_title", "Hidden Content", "remove_red_eye"], routes: ["hidden-content"], pluginPage: "hiddencontentpage", entry: "hidden-content-page-entry" },
    { group: "catchup", flag: "CatchUpEnabled", delivery: "CatchUp", cardless: true, tab: ["catchup", "catchup_title", "Catch Up", "style"], pluginPage: "catchuppage", prepare: "catchUpPage.prepare" },
    { group: "recommendations", flag: "RecommendationsPageEnabled", delivery: "Recommendations", besideTab: true, tab: ["recommendations", "recommendations_title", void 0, "auto_awesome"], routes: ["recommendations"], pluginPage: "recommendationspage", entry: "recommendations-entry" },
    { group: "requests-page", flag: "DownloadsPageEnabled", delivery: "Downloads", cardless: true, besideTab: true, tab: ["requests", "requests_requests", "Requests", "download"], routes: ["downloads"], pluginPage: "downloadspage", entry: "requests-page-entry", prepare: "downloadsPage.prepare" },
    { group: "calendar-page", flag: "CalendarPageEnabled", delivery: "Calendar", cardless: true, besideTab: true, tab: ["calendar", "calendar_title", "Calendar", "calendar_month"], routes: ["calendar"], pluginPage: "calendarpage", entry: "calendar-page-entry", prepare: "calendarPage.prepare" },
    { group: "activity-page", flag: "ActivityFeedEnabled", delivery: "ActivityFeed", cardless: true, tab: ["activity", "activity_title", "Activity", "history"], pluginPage: "activitypage", prepare: "activityPage.prepare" },
    { group: "leavingsoon-page", flag: "LeavingSoonPageEnabled", delivery: "LeavingSoonPage", tab: ["leavingsoon", "leavingsoon_title", "Leaving Soon", "auto_delete"], pluginPage: "leavingsoonpage", prepare: "leavingSoonPage.prepare" },
    // Last: the Bookmarks library registers its tab from a timer once its data is ready, after the others.
    { group: "bookmarks-library", flag: "BookmarksEnabled", delivery: "Bookmarks", tab: ["bookmarks", "bookmarks_library_title", "Bookmarks", "location_on"], marker: "sections bookmarks", routes: ["bookmarks"], pluginPage: "bookmarkspage", entry: "bookmarks-library-entry", anyPlaceholder: true }
  ].map((page) => ({ marker: `jellyfinenhanced ${page.tab[0]}`, ...page }));
  var namesTab = (page, route) => isHomeRoute(route) && new RegExp(`(^|[?&#])jeTab=${page.tab[0]}(&|#|$)`).test(safeDecode(route.query));
  var isAddressOf = (page, route) => !!page.routes?.includes(route.path) || namesTab(page, route) || route.path.startsWith("userpluginsettings") && safeDecode(route.query).toLowerCase().includes(`jellyfinenhanced/${page.pluginPage}`);
  var markerSelector = (page) => `.${page.marker.split(" ").join(".")}`;
  function createPageRules(JE, pluginPagesInstalled) {
    const config = () => JE.pluginConfig || {};
    const pagesOf = (group) => FEATURE_PAGES.filter((page) => page.group === group);
    const isTabbedPage = (page) => !!(config()[`${page.delivery}UseNativeTab`] || config()[`${page.delivery}UseCustomTabs`]);
    function isEntryDelivered(page) {
      if (!page.entry || !config()[page.flag] || isTabbedPage(page)) return false;
      if (page.group === "recommendations") return pluginPagesInstalled() === false;
      return !config()[`${page.delivery}UsePluginPages`];
    }
    const opensAtAddress = (page) => !!config()[page.flag] && (page.besideTab === true || !isTabbedPage(page)) && !(config()[`${page.delivery}UsePluginPages`] && pluginPagesInstalled());
    function hasActivePlaceholder(page, placeholders) {
      const isActive = JE.helpers?.isActiveTabContainer;
      if (typeof isActive !== "function") return false;
      const selector = markerSelector(page);
      return [...placeholders?.pages.includes(page) ? placeholders.elements : document.querySelectorAll(selector)].some((element) => element.matches(selector) && isActive(element));
    }
    const lookedAt = (page, route, placeholders) => isAddressOf(page, route) || isHomeRoute(route) && page.group === "recommendations" && /(^|[?&#])jeCategory=/.test(safeDecode(route.query)) || !route.path.startsWith("userpluginsettings") && hasActivePlaceholder(page, placeholders);
    function pageNeeded(page, route, placeholders) {
      if (!config()[page.flag]) return false;
      if (page.routes && !isTabbedPage(page) && !isEntryDelivered(page)) return true;
      if (lookedAt(page, route, placeholders)) return true;
      if (route.path.startsWith("userpluginsettings")) {
        return !safeDecode(route.query).toLowerCase().includes("jellyfinenhanced/") && !isEntryDelivered(page);
      }
      return false;
    }
    let bookmarkBackfill = null;
    function bookmarkBackfillWanted() {
      if (bookmarkBackfill === null) {
        const stored = JE.userConfig?.bookmark;
        const bookmarks = isRecord(stored) ? stored.bookmarks : null;
        bookmarkBackfill = pagesOf("bookmarks-library").some(isEntryDelivered) && isRecord(bookmarks) && Object.values(bookmarks).some((bookmark) => isRecord(bookmark) && bookmark.mediaType === "tv" && !!bookmark.itemId && (bookmark.episodeNumber === null || bookmark.episodeNumber === void 0));
      }
      return bookmarkBackfill;
    }
    return {
      isTabbedPage,
      isEntryDelivered,
      opensAtAddress,
      hasActivePlaceholder,
      bookmarkBackfillWanted,
      /** The user changed while the boot ran: the next plan decides the Bookmarks fix-up for the user signed in now. */
      forgetBookmarkPlan() {
        bookmarkBackfill = null;
      },
      /** Whether somebody looks at the place of a group's page. */
      lookedAt: (group, route, placeholders) => pagesOf(group).some((page) => lookedAt(page, route, placeholders)),
      /** A page group's rule. */
      pageRule: (group) => (route, placeholders) => pagesOf(group).some((page) => pageNeeded(page, route, placeholders)),
      /** A page's entry group: needed while the page is delivered standalone (its page group loads it too, by "after"). */
      entryRule: (group) => () => pagesOf(group).some(isEntryDelivered)
    };
  }

  // client/src/bootstrap/loader/group-rules.ts
  var POSTER_TAG_SETTINGS = [
    "qualityTagsEnabled",
    "genreTagsEnabled",
    "ratingTagsEnabled",
    "ageRatingTagsEnabled",
    "statusTagsEnabled",
    "awardsTagsEnabled",
    "customTagsEnabled",
    "languageTagsEnabled",
    "logoTagsEnabled"
  ];
  var ON_DETAILS = ["elsewhere", "reviews", "awards", "mdblist", "content-warnings", "letterboxd", "arr-tag-links"];
  var PAGED_WITH_ENTRY = ["bookmarks-library", "hidden-content-page", "recommendations", "requests-page", "calendar-page"];
  var PAGED_ONLY = ["catchup", "activity-page", "leavingsoon-page"];
  function createGroupRules(JE, pluginPagesInstalled) {
    const config = () => JE.pluginConfig || {};
    const pages = createPageRules(JE, pluginPagesInstalled);
    const { pageRule, entryRule } = pages;
    let videoSeen = false;
    function userSetting(key) {
      const current = JE.currentSettings;
      if (current && Object.prototype.hasOwnProperty.call(current, key)) return current[key] === true;
      const saved = JE.userConfig?.settings?.[key];
      if (typeof saved === "boolean") return saved;
      const settings = config();
      return (settings[key] ?? settings[key[0].toUpperCase() + key.slice(1)]) === true;
    }
    const posterTagsOn = () => POSTER_TAG_SETTINGS.some(userSetting);
    const playerWanted = (route) => videoSeen || isVideoRoute(route);
    const onDetails = (group) => (route) => isDetailsRoute(route) && groupHasEnabledFeature(JE, group);
    const removalOffered = () => config().MaintainerrActionsAvailable === true || config().RemovalRequestsAvailable === true;
    const FEATURE_GROUPS = {
      // Poster tags are on every card surface, so they load at boot, but only when the user has a tag type
      // on. The settings panel's Media Tags section ("settings-media-tags") is "after" every tag group, so
      // switching a type on there finds its code loaded. This tree's js/tags/tag-item-menu.js (in this group) also carries upstream's removal-menu
      // module (Maintainerr / removal-request rows, whose item-menu hook has to see the first menu that opens,
      // so with removal rows it loads at boot): the group loads wherever upstream loads either of the two.
      "tags": { needed: () => posterTagsOn() || removalOffered() },
      "tag-direct-play": { needed: () => posterTagsOn() && userSetting("statusTagsEnabled") && userSetting("statusTagsDirectPlay") },
      "tag-poster-colours": { needed: () => posterTagsOn() && !!config().TagStyleWebActive },
      // Asked for by tags/statustags.js when the first status tag is drawn (JE.loader.ensure), never at boot.
      "tag-status-backdrop": { needed: () => false },
      // The item menu's Media Tags row asks for it as it is pressed (tags/tag-item-menu.js).
      "tag-item-editor": { needed: () => false },
      "tag-people": { needed: (route) => isDetailsRoute(route) && userSetting("peopleTagsEnabled") },
      // Both act before content paints, so they are never deferred.
      "spoiler-guard": { needed: () => !!config().SpoilerBlurEnabled },
      "hidden-content": { needed: () => !!config().HiddenContentEnabled },
      "details": { needed: isDetailsRoute },
      "player": {
        needed: playerWanted,
        // The player shortcuts (enhanced/events.js): one pressed while the group is still arriving is
        // carried out when it has.
        exports: [
          "cycleAspect",
          "togglePlaybackInfo",
          "cycleSubtitleTrack",
          "turnSubtitlesOff",
          "cycleAudioTrack",
          "openTrackMenu",
          "resetPlaybackSpeed",
          "adjustPlaybackSpeed",
          "skipIntroOutro",
          "frameStep",
          "adjustSubtitleOffset",
          "jumpToLastPosition",
          "jumpToPercentage",
          "toggleSubtitleSync",
          "toggleEpisodePreview"
        ]
      },
      // The settings panel is after it (js/component-groups.json).
      "subtitles": { needed: playerWanted },
      // Listens for the first "playing" event, which can come before the video page.
      "player-badge": { needed: () => !!config().ShowPlaybackRatingBadge },
      "bookmarks": { needed: (route) => !!config().BookmarksEnabled && (playerWanted(route) || pages.bookmarkBackfillWanted()) },
      ...Object.fromEntries(PAGED_WITH_ENTRY.flatMap((name) => [[`${name}-entry`, { needed: entryRule(name) }], [name, { needed: pageRule(name) }]])),
      ...Object.fromEntries(PAGED_ONLY.map((name) => [name, { needed: pageRule(name) }])),
      "settings": {
        // The admin page loads the whole panel: its Media Tags tab draws with the panel's preview and
        // editors ("settings-media-tags" below).
        needed: isOwnConfigPage,
        // The panel's "Manage hidden content" asks the page, synchronously, whether it can show itself.
        with: () => config().HiddenContentEnabled ? ["hidden-content-page"] : [],
        exports: ["showEnhancedPanel"]
      },
      // The panel's Media Tags section and the tag code it drives. The open panel asks for it itself
      // (settings-panel/ui-panel.ts), so the panel shows without waiting for the tags unless it opens on that
      // section; the item tag editor asks for it for its preview.
      "settings-media-tags": { needed: isOwnConfigPage },
      ...Object.fromEntries(ON_DETAILS.map((group) => [group, { needed: onDetails(group) }])),
      // Administrators only (its start-up checks), and it reports a broken Sonarr/Radarr setup as it
      // starts, so it keeps starting at boot.
      "arr-links": { needed: () => !!config().ArrLinksEnabled && userSetting("isAdmin") },
      // Administrators only: rings on cards and an open details page can be on any page, so it starts at boot.
      "arr-progress": { needed: () => userSetting("isAdmin") && (config().ArrProgressActive === true || config().ArrArrivalActive === true) },
      // Administrators only, with an enabled Sonarr or Radarr instance (the lists are in their private config).
      // Its item-menu hook has to see the first menu that opens.
      "arr-search": {
        needed: () => config().ArrSearchEnabled === true && userSetting("isAdmin") && (hasEnabledArrInstance(config().SonarrInstances) || hasEnabledArrInstance(config().RadarrInstances))
      },
      // Opened from the item menu (JE.loader.ensure), never by a page.
      "arr-search-dialogs": { needed: () => false },
      "seerr-api": { needed: () => !!config().JellyseerrEnabled },
      // Seerr's own stylesheets also style the Requests page's download rows and Spoiler Guard's More Info
      // toggle, by load order. A standalone Recommendations page booted the Seerr group, so they came before
      // every sheet injected from stage 6 on; it now loads on demand, and these two still load at boot then
      // (with Seerr otherwise).
      "seerr-styles": { needed: entryRule("recommendations") },
      "seerr": {
        needed: (route) => !!config().JellyseerrEnabled && isSeerrRoute(route),
        // Opened from outside its own pages: Home Screen Sections' discover cards and Hidden Content
        // lists (More Info), the Requests page (issues, approving with options).
        exports: ["jellyseerrMoreInfo.open", "jellyseerrIssueReporter.showReportModal", "jellyseerrModal.ensureLoaded"],
        // More Info's own modules come in the same request, as when they were part of this group.
        exportGroups: { "jellyseerrMoreInfo.open": ["seerr-more-info"] }
      },
      // The modal itself: moreinfo/more-info-entry.js (seerr) loads it in idle time once the page has settled,
      // or at once for a call made before that.
      "seerr-more-info": { needed: () => false },
      // Person and BoxSet pages ask for it themselves (discovery/discovery-entry.js) once the item is known;
      // from then on the page counts as needing it, so a load of which nothing arrived is retried there after
      // the pause, as on a list page.
      "seerr-discovery": {
        needed: () => !!config().JellyseerrEnabled && (isSeerrDiscoveryListPage(config()) || JE.discoveryEntry?.isSectionPage?.() === true)
      },
      // Counts waiting or changed requests on the Home tabs before the Requests tab is opened, so it loads at boot,
      // and only while the administrator has turned either on for a Requests tab that exists.
      "requests-tab-badge": {
        needed: () => config().DownloadsPageEnabled === true && (config().DownloadsTabBadgeEnabled === true || config().DownloadsStatusBadgeEnabled === true) && (config().DownloadsUseNativeTab === true || config().DownloadsUseCustomTabs === true)
      },
      // No flag: plugin revision lists always start, and the configuration page's "Test custom links"
      // uses the plugin-icons module either way. The menus of other plugins are drawn anew by it on any page (plugin-menus.ts).
      "dashboard": { needed: isDashboardRoute, exports: ["redrawPluginMenus"] },
      "theme-selector": { needed: () => !!config().ThemeSelectorEnabled },
      "active-streams": { needed: () => !!config().ActiveStreamsEnabled }
    };
    return {
      FEATURE_GROUPS,
      pages,
      /** The groups a group's rule asks to load along with it. */
      companions(id) {
        try {
          return FEATURE_GROUPS[id]?.with?.() ?? [];
        } catch {
          return [];
        }
      },
      /** Which of the given groups (in order) the current page, or the one at `address`, needs with the present config and user. */
      needed(order, placeholders, address) {
        const route = currentRoute(address);
        return order.filter((id) => {
          if (id === "core") return true;
          const rule = FEATURE_GROUPS[id];
          if (!rule) return true;
          try {
            return !!rule.needed?.(route, placeholders);
          } catch (error) {
            console.error(`🪼 Jellyfin Enhanced: Could not decide whether component group '${id}' is needed; loading it.`, error);
            return true;
          }
        });
      },
      /** A <video> has started loading or playing. */
      sawVideo() {
        videoSeen = true;
      }
    };
  }

  // client/src/bootstrap/loader/component-loader.ts
  var BUNDLE_RUN_BUDGET_MS = 10;
  var AFTER_VIEW_BUDGET_MS = 50;
  var BUNDLE_IDLE_TIMEOUT_MS = 100;
  var BUNDLE_RUN_LIMIT_MS = 300;
  function filterComponentManifest(manifest) {
    if (!Array.isArray(manifest)) return null;
    const scripts = manifest.filter((entry) => typeof entry === "string").map((entry) => entry.trim()).filter((entry) => entry && !entry.startsWith("//"));
    return scripts.length ? scripts : null;
  }
  var MANIFEST_ATTEMPTS = 2;
  var MANIFEST_RETRY_DELAY_MS = 1e3;
  async function getComponentScriptList(fromBootstrap) {
    const fromPayload = filterComponentManifest(fromBootstrap);
    if (fromPayload) return fromPayload;
    let lastError;
    for (let attempt = 1; attempt <= MANIFEST_ATTEMPTS; attempt++) {
      if (attempt > 1) await new Promise((resolve) => setTimeout(resolve, MANIFEST_RETRY_DELAY_MS));
      try {
        const manifest = await read(addressOf("component-scripts.json"));
        const scripts = filterComponentManifest(manifest);
        if (scripts) return scripts;
        lastError = new Error("Manifest is empty or malformed");
      } catch (error) {
        lastError = error;
      }
      if (attempt < MANIFEST_ATTEMPTS) console.warn("🪼 Jellyfin Enhanced: Could not load the component-script manifest; retrying.", lastError);
    }
    const status = isRecord(lastError) ? lastError.status : void 0;
    const reason = lastError instanceof Error ? lastError.message : typeof status === "number" ? `HTTP ${status}` : String(lastError);
    throw new Error(`Could not load the component-script manifest: ${reason}`);
  }
  var yieldToEventLoop = () => new Promise((resolve) => {
    afterThisFrame(() => {
      resolve(null);
    });
  });
  function waitForIdle(timeoutMs) {
    if (typeof requestIdleCallback === "function") {
      return new Promise((resolve) => {
        requestIdleCallback(resolve, { timeout: timeoutMs });
      });
    }
    return yieldToEventLoop();
  }
  function waitForSpareTime(view) {
    if (view.shown()) return yieldToEventLoop();
    const shown = view.whenShown.then(() => null);
    return typeof requestIdleCallback === "function" ? Promise.race([shown, new Promise((resolve) => {
      requestIdleCallback(resolve);
    })]) : shown;
  }
  async function runPaced(steps, { next, budgetMs = () => BUNDLE_RUN_BUDGET_MS, limitMs = Infinity }) {
    const runStart = performance.now();
    let deadline = await next();
    let sliceStart = performance.now();
    for (const [index, run] of steps.entries()) {
      run();
      if (index + 1 >= steps.length) break;
      const budgetSpent = performance.now() - sliceStart >= budgetMs();
      const idleOver = !!deadline && !deadline.didTimeout && deadline.timeRemaining() < 1;
      if ((budgetSpent || idleOver) && performance.now() - runStart < limitMs) {
        deadline = await next();
        sliceStart = performance.now();
      }
    }
  }
  var runBesideView = (steps, view) => runPaced(steps, { next: () => waitForSpareTime(view), budgetMs: () => view.shown() ? AFTER_VIEW_BUDGET_MS : BUNDLE_RUN_BUDGET_MS });
  function runBundleModules(steps, idle, view) {
    const runs = steps.map((step, index) => () => {
      try {
        step.run();
      } catch (error) {
        console.error(`🪼 Jellyfin Enhanced: Module '${step.name || `#${index + 1}`}' threw while loading; continuing with the next module.`, error);
        setTimeout(() => {
          throw error;
        }, 0);
      }
      if (!step.loaderStep) countBundleModule();
    });
    if (view) return runBesideView(runs, view);
    return runPaced(runs, { next: () => idle() ? waitForIdle(BUNDLE_IDLE_TIMEOUT_MS) : yieldToEventLoop(), limitMs: BUNDLE_RUN_LIMIT_MS });
  }

  // client/src/bootstrap/loader/group-loader.ts
  var CORE_GROUP = "core";
  var GROUP_ID_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;
  var GROUP_RETRY_DELAY_MS = 5e3;
  var GROUP_RETRY_MAX_DELAY_MS = 6e4;
  var WAITED_RETRIES = 24;
  var WAITED_RETRY_DELAY_MS = 3e4;
  function resolveComponentGroups(scripts, rawGroups) {
    if (!Array.isArray(rawGroups)) return null;
    const position = new Map(scripts.map((path, index) => [path, index]));
    const owner = /* @__PURE__ */ new Set();
    const order = [CORE_GROUP];
    const byId = /* @__PURE__ */ Object.create(null);
    byId[CORE_GROUP] = { id: CORE_GROUP, after: [], scripts: [] };
    for (const entry of rawGroups) {
      const id = isRecord(entry) && typeof entry.id === "string" ? entry.id : "";
      if (!isRecord(entry) || !GROUP_ID_PATTERN.test(id) || byId[id]) return null;
      const after2 = [];
      if (entry.after !== void 0) {
        if (!Array.isArray(entry.after)) return null;
        for (const name of entry.after) {
          if (typeof name !== "string" || name === id || !byId[name]) return null;
          if (name !== CORE_GROUP && !after2.includes(name)) after2.push(name);
        }
      }
      if (!Array.isArray(entry.modules) || entry.modules.length === 0) return null;
      const own = [];
      for (const module of entry.modules) {
        const path = typeof module === "string" ? module.trim() : "";
        if (!position.has(path) || owner.has(path)) return null;
        owner.add(path);
        own.push(path);
      }
      own.sort((a, b) => (position.get(a) ?? 0) - (position.get(b) ?? 0));
      byId[id] = { id, after: after2, scripts: own };
      order.push(id);
    }
    byId[CORE_GROUP] = { id: CORE_GROUP, after: [], scripts: scripts.filter((path) => !owner.has(path)) };
    return { order, byId, whole: false };
  }
  function wholeManifest(scripts) {
    const byId = /* @__PURE__ */ Object.create(null);
    byId[CORE_GROUP] = { id: CORE_GROUP, after: [], scripts };
    return { order: [CORE_GROUP], byId, whole: true };
  }
  var isModuleList = (value) => Array.isArray(value) && value.length > 0 && value.every((entry) => typeof entry === "function");
  var CORE_UNAVAILABLE = new Error("JE did not arrive");
  function createGroupLoader(hooks) {
    let groups = null;
    let manifestError = null;
    const states = /* @__PURE__ */ Object.create(null);
    let queue = Promise.resolve();
    const prefetches = /* @__PURE__ */ new Map();
    const runs = /* @__PURE__ */ Object.create(null);
    const prepared = /* @__PURE__ */ new Map();
    let takePrefetched = null;
    let wholeAnswered = false;
    const urgent = /* @__PURE__ */ new Set();
    const retryAfter = /* @__PURE__ */ Object.create(null);
    const retryCount = /* @__PURE__ */ Object.create(null);
    async function setGroups(bootstrap) {
      let scripts = [];
      try {
        scripts = await getComponentScriptList(bootstrap ? bootstrap.ComponentScripts : null);
      } catch (error) {
        if (isDevMode()) throw error;
        manifestError = error;
      }
      let rawGroups = bootstrap ? bootstrap.ComponentGroups : null;
      if (!Array.isArray(rawGroups) && !bootstrap && scripts.length) {
        try {
          const file = await read(addressOf("component-groups.json"));
          rawGroups = isRecord(file) ? file.groups : null;
        } catch (error) {
          console.warn("🪼 Jellyfin Enhanced: Could not load the component-group file — loading every component script.", error);
        }
      }
      const resolved = scripts.length ? resolveComponentGroups(scripts, rawGroups) : null;
      if (!resolved && Array.isArray(rawGroups)) {
        console.warn("🪼 Jellyfin Enhanced: The component-group file is not usable — loading every component script.");
      }
      groups = resolved ?? wholeManifest(scripts);
    }
    function withRequired(current, ids, companions = hooks.companions) {
      const wanted = /* @__PURE__ */ new Set([CORE_GROUP]);
      const add = (id) => {
        const group = current.byId[id];
        if (!group || wanted.has(id)) return;
        wanted.add(id);
        group.after.forEach(add);
        companions(id).forEach(add);
      };
      ids.forEach(add);
      return current.order.filter((id) => wanted.has(id));
    }
    const bundleUrl = (api, current, ids) => api.getUrl(`/JellyfinEnhanced/bundle.js?${current.whole ? "" : `g=${ids.join(",")}&`}v=${getScriptVersion()}${false ? "&old=1" : ""}`);
    async function fetchBundle(api, current, ids, priority) {
      if (current.whole) resetBundleGlobals();
      const arrived = priority === "high" ? hooks.awaitsPage?.() : void 0;
      let bundles = {};
      const ran = await scriptRan(bundleUrl(api, current, ids), () => {
        const whole = takeBundle();
        bundles = current.whole ? { [CORE_GROUP]: whole } : takeGroupBundles(ids);
        if (!current.whole && ids.includes(CORE_GROUP) && !bundles[CORE_GROUP] && isModuleList(whole.modules)) {
          bundles[CORE_GROUP] = { ...whole, whole: true };
          wholeAnswered = true;
        }
        return ids.some((id) => isModuleList(bundles[id]?.modules));
      }, (script) => {
        if (priority !== "auto") script.setAttribute("fetchpriority", priority);
      });
      arrived?.();
      return ran ? bundles : null;
    }
    function prepare(api, bootstrap, rules, had = true) {
      const current = resolveComponentGroups(filterComponentManifest(bootstrap.ComponentScripts) ?? [], bootstrap.ComponentGroups);
      if (!current || isDevMode()) return null;
      takePrefetched?.();
      const planned = withRequired(current, rules.needed(current.order), rules.companions);
      const ids = wholeAnswered ? [] : planned.filter((id) => !prepared.has(id));
      if (!ids.length) return planned;
      const ask = () => {
        takePrefetched = null;
        const request = fetchBundle(api, current, ids, "low");
        for (const id of ids) prepared.set(id, request);
      };
      if (had) {
        ask();
        return planned;
      }
      takePrefetched = ask;
      document.head.append(Object.assign(document.createElement("link"), { rel: "prefetch", as: "script", href: bundleUrl(api, current, ids), onload: () => takePrefetched?.() }));
      return planned;
    }
    async function requestBundle(current, ids, priority) {
      if (isDevMode()) return null;
      const bundles = {};
      for (const id of ids) {
        const request = prepared.get(id);
        prepared.delete(id);
        if (!current.whole) Object.assign(bundles, await request);
      }
      const missing = ids.filter((id) => !bundles[id]);
      if (!missing.length || bundles[CORE_GROUP]?.whole) return bundles;
      if (priority === "low") await waitForIdle(BUNDLE_IDLE_TIMEOUT_MS);
      return { ...bundles, ...await fetchBundle(client(), current, missing, priority) };
    }
    const isComplete = (current, group, bundle) => !!bundle && isModuleList(bundle.modules) && bundle.modules.length === bundle.total && (current.whole || bundle.total === group.scripts.length);
    function filesOf(current, group) {
      if (current.whole && !group.scripts.length) {
        throw manifestError ?? new Error("Could not load the component-script manifest: it is empty");
      }
      return group.scripts;
    }
    const missed = /* @__PURE__ */ new Set();
    async function askForFiles(current, ids) {
      if (isDevMode()) return { toCome: /* @__PURE__ */ new Set() };
      const names = ids.flatMap((id) => current.byId[id]?.scripts ?? []);
      const fetched = broughtIntoOldPage() ? [] : await fetchScripts(names);
      const there = fetched.includes("here") && fetched.some((answer) => answer === "gone" || answer === "silent") && await serverAnswers();
      if (there) for (const [index, name] of names.entries()) {
        if (fetched[index] !== "silent" || !current.byId[CORE_GROUP]?.scripts.includes(name)) continue;
        missed.add(name);
        fetched.splice(index, 1, ...await fetchScripts([name]));
      }
      const replaced = names.filter((_, index) => fetched[index] === "replaced");
      if (replaced.length || broughtIntoOldPage()) return { toCome: /* @__PURE__ */ new Set(), replaced };
      const toCome = new Set(names.filter((name, index) => {
        const answer = fetched[index];
        if (answer === "here") {
          missed.delete(name);
          return false;
        }
        if (answer === "failed" || !there) return true;
        if (answer === "gone") return false;
        const again = missed.has(name);
        missed.add(name);
        return !again;
      }));
      return { toCome };
    }
    async function runBatch(current, ids, pending, idle, view) {
      const bundles = await pending;
      const whole = !current.whole && (groups?.whole || bundles?.[CORE_GROUP]?.whole);
      if (whole) {
        for (const id of ids) if (id !== CORE_GROUP) delete states[id];
        if (groups?.whole) return;
        current = groups = wholeManifest([]);
        ids = [CORE_GROUP];
      }
      const defined = (id) => {
        const group = current.byId[id];
        const bundle = bundles?.[id];
        return group && isComplete(current, group, bundle) ? bundle.modules : null;
      };
      if (!isDevMode() && !ids.every((id) => defined(id))) {
        console.warn("🪼 Jellyfin Enhanced: Component bundle did not define its modules — loading every component script.");
      }
      const left = /* @__PURE__ */ new Set();
      const stands = (group) => isDevMode() || group.after.every((id) => ids.includes(id) ? !left.has(id) : states[id] === "ready");
      const leave = (id) => {
        left.add(id);
        delete states[id];
        const failures = retryCount[id] = (retryCount[id] ?? 0) + 1;
        retryAfter[id] = Date.now() + (!ids.some((each) => hooks.waitedFor(each)) ? Math.min(GROUP_RETRY_MAX_DELAY_MS, GROUP_RETRY_DELAY_MS * 2 ** (failures - 1)) : failures <= WAITED_RETRIES ? GROUP_RETRY_DELAY_MS : WAITED_RETRY_DELAY_MS);
      };
      const passOver = (id) => {
        const group = current.byId[id];
        if (group) group.passedOver = true;
        states[id] = "ready";
      };
      let fileGroups = [];
      const flushFiles = async () => {
        if (!fileGroups.length) return;
        const loading = fileGroups;
        fileGroups = [];
        const { toCome, replaced } = await askForFiles(current, loading.map((group) => group.id));
        if (replaced) {
          await loadScripts(replaced);
          for (const { id } of loading) passOver(id);
          return;
        }
        const running = [];
        for (const group of loading) {
          if (group.id === CORE_GROUP && group.scripts.some((name) => toCome.has(name))) throw CORE_UNAVAILABLE;
          if (stands(group) && !group.scripts.some((name) => toCome.has(name))) running.push(group);
          else leave(group.id);
        }
        if (!running.length) return;
        const results = await loadScripts(running.flatMap((group) => group.scripts));
        const anyLoaded = results.some(Boolean);
        if (!anyLoaded && running[0]?.id === CORE_GROUP) throw CORE_UNAVAILABLE;
        for (const { id } of running) {
          if (anyLoaded) states[id] = "ready";
          else leave(id);
        }
      };
      let steps = [];
      let bundleGroups = [];
      const flushBundles = async () => {
        if (!bundleGroups.length) return;
        const running = bundleGroups;
        const list = steps;
        steps = [];
        bundleGroups = [];
        await runBundleModules(list, () => idle() && !ids.some((id) => urgent.has(id)), view);
        for (const id of running) states[id] = "ready";
      };
      for (const id of ids) {
        const group = current.byId[id];
        if (!group) continue;
        const needsTabs = id === CORE_GROUP && !current.whole;
        const modules = defined(id);
        if (modules) {
          await flushFiles();
          if (!stands(group)) {
            leave(id);
            continue;
          }
          if (group.after.some((base) => current.byId[base]?.passedOver)) {
            passOver(id);
            continue;
          }
          modules.forEach((run, index) => steps.push({ run, name: group.scripts[index] ?? "" }));
          bundleGroups.push(id);
          if (needsTabs) steps.push({ run: hooks.afterCore, name: "plugin.js (Home tab registration)", loaderStep: true });
        } else {
          await flushBundles();
          fileGroups.push({ ...group, scripts: filesOf(current, group) });
          if (needsTabs) {
            await flushFiles();
            hooks.afterCore();
          }
        }
      }
      await flushBundles();
      await flushFiles();
    }
    const prefetching = (ids) => [...new Map(ids.flatMap((id) => prefetches.get(id) ?? []).map((prefetch) => [prefetch.run, prefetch])).values()];
    function startBatch(current, missing, after2, paced, options) {
      for (const id of missing) states[id] = "loading";
      const someoneWaits = options.page || !paced.idle && !options.prefetch;
      const pending = requestBundle(current, missing, options.pace === "boot" ? "low" : someoneWaits ? "high" : "auto").catch(() => null);
      return Promise.all(after2).then(() => runBatch(current, missing, pending, () => paced.idle, options.view ?? null)).then(() => hooks.pagesReady?.(missing, options.page)).then(() => {
        if (options.boot) return;
        const loaded = missing.filter((id) => states[id] === "ready");
        for (const id of loaded) {
          delete retryAfter[id];
          delete retryCount[id];
        }
        if (loaded.length < missing.length) hooks.failed();
        if (loaded.length) hooks.loaded(loaded, !!options.prefetch);
      });
    }
    function ensure(ids, options = {}) {
      const current = groups;
      if (!current) return Promise.resolve();
      const wanted = withRequired(current, ids);
      const missing = wanted.filter((id) => !states[id]);
      const waited = options.pace !== "boot" && options.pace !== "background";
      if (missing.length) {
        const paced = { idle: !waited };
        const beside = options.prefetch || options.page;
        const after2 = options.page ? wanted.map((id) => runs[id]) : [queue, ...prefetching(wanted).map((prefetch) => prefetch.run)];
        const batch = startBatch(current, missing, after2, paced, options);
        const run = batch.catch((error) => {
          if (!options.boot) console.error("🪼 Jellyfin Enhanced: Failed to load component groups", missing, error);
          for (const id of missing) {
            if (states[id] !== "loading") continue;
            if (error === CORE_UNAVAILABLE) delete states[id];
            else states[id] = "ready";
          }
        });
        for (const id of missing) {
          runs[id] = run;
          if (beside) prefetches.set(id, { run, paced });
        }
        if (!beside) queue = run;
        void run.then(() => {
          for (const id of missing) {
            if (runs[id] !== run) continue;
            delete runs[id];
            prefetches.delete(id);
          }
        });
        if (options.boot) return batch;
      }
      const waitingFor = prefetching(wanted);
      if (!waitingFor.length && !options.page) return queue;
      if (!options.prefetch && waited) for (const prefetch of waitingFor) prefetch.paced.idle = false;
      return Promise.all(wanted.map((id) => runs[id])).then(() => void 0);
    }
    return {
      setGroups,
      prepare,
      ensure,
      groups: () => groups,
      state: (id) => states[id],
      states: () => ({ ...states }),
      ready: () => Object.keys(states).filter((id) => states[id] === "ready"),
      /** When a group whose last load failed may be asked for again on a page change (0: at once). */
      retryAt: (id) => retryAfter[id] ?? 0,
      /** The user has opened this group's page: earlier failures no longer hold it back. */
      askAgain(id) {
        delete retryAfter[id];
        delete retryCount[id];
      },
      /** While a page the user opened waits for a group, its modules run without waiting for idle time. */
      setUrgent(id, waiting2) {
        if (waiting2) urgent.add(id);
        else urgent.delete(id);
      },
      settled: () => Promise.all([queue, ...[...prefetches.values()].map((prefetch) => prefetch.run)]).then(() => void 0)
    };
  }

  // client/src/bootstrap/loader/page-frame.ts
  var FRAME = "je-page-frame";
  var ELSEWHERE = 'a[href]:not([href="#"]), .emby-tab-button, [role="tab"], .headerHomeButton, .headerBackButton, #je-native-tabs-group button';
  var SILENT_MS = 3e3;
  function pageTitle(JE, page) {
    const [, titleKey, fallbackTitle] = page.tab;
    return titleKey && JE.t(titleKey) || fallbackTitle || "";
  }
  var TO_COME = "je-page-wait";
  function pageToCome(JE, page) {
    const content = document.createElement("div"), heading = document.createElement("h1"), sentence = document.createElement("p"), title = pageTitle(JE, page);
    content.className = `${TO_COME} padded-left padded-right`;
    heading.textContent = title;
    sentence.setAttribute("role", "status");
    content.append(heading, sentence, JE.core.ui?.skeletonGrid?.(12, { label: title }) ?? "");
    const silent = () => {
      sentence.textContent = JE.t("page_waits_for_jellyfin");
    };
    let answers2 = false;
    window.setTimeout(async () => {
      answers2 = content.isConnected && await serverAnswers();
    }, SILENT_MS / 2);
    window.setTimeout(() => {
      if (!answers2) silent();
    }, SILENT_MS);
    return { content, silent };
  }
  function placeOfViews(views) {
    const { left, right } = views.getBoundingClientRect();
    const header = Math.max(0, ...[...document.querySelectorAll(".skinHeader, header")].map((bar) => bar.getBoundingClientRect().bottom));
    return `position: fixed; top: 0; bottom: 0; right: ${Math.max(0, document.documentElement.clientWidth - right)}px; left: ${Math.max(0, left)}px; overflow: auto; padding-top: ${Math.ceil(header)}px;`;
  }
  function writeAddress(method, { href, state }) {
    Reflect.apply(History.prototype[method], window.history, [state, "", href]);
  }
  var navigated = () => {
    window.dispatchEvent(new Event("je:navigate"));
  };
  var isAt = (page) => !!page.routes?.includes(currentRoute().path);
  function createPageFrame(JE, left) {
    let frame = null;
    let standing = new AbortController();
    let address = "";
    let under = null;
    let unseen = false;
    let present = window.location.href;
    let previous = "";
    let before = "";
    function close() {
      standing.abort();
      frame?.remove();
      frame = null;
    }
    const pushed = () => !!under && window.location.href === address;
    function enter(page, waited = false) {
      const instead = pushed(), [route] = page.routes ?? [];
      if (!instead) [under, unseen] = [null, waited];
      if (route && !isAt(page)) {
        under ?? (under = { href: window.location.href, state: window.history.state });
        writeAddress(instead ? "replaceState" : "pushState", { href: `#/${route}`, state: { page: route } });
      }
      address = window.location.href;
    }
    function giveBack(view = under) {
      const entry = view ?? (before && !document.querySelector("#fallbackPage:not(.hide)") ? { href: before, state: null } : under);
      under = null;
      if (!entry) return;
      writeAddress("replaceState", entry);
      if (present !== window.location.href) navigated();
    }
    function moved() {
      const { href } = window.location;
      if (frame && href !== address) {
        close();
        under = null;
        left();
      }
      if (href !== present) [previous, present] = [present, href];
    }
    function arrived() {
      close();
      if (pushed()) navigated();
      under = null;
    }
    return {
      moved,
      arrived,
      /** The page pressed has its code already. While another one is still coming, it takes that one's place. */
      instead(group) {
        const page = pushed() && FEATURE_PAGES.find((candidate) => candidate.group === group);
        if (page) enter(page);
        arrived();
      },
      /** The page could not be had: the view underneath is back, and with it its entry. */
      failed() {
        close();
        if (!pushed()) return;
        giveBack();
        window.history.back();
      },
      /** Shows the frame of a group's page; for a group without one, nothing. */
      open(group) {
        const waited = !!frame;
        if (!waited) before = present === window.location.href ? previous : present;
        close();
        const page = FEATURE_PAGES.find((candidate) => candidate.group === group);
        if (!page) return;
        enter(page, waited);
        const views = document.querySelector(".mainAnimatedPages") ?? document.body;
        frame = document.createElement("div");
        frame.className = FRAME;
        frame.style.cssText = placeOfViews(views);
        const style = document.createElement("style");
        style.textContent = ".mainAnimatedPage, #displayPreferencesPage { visibility: hidden !important; opacity: 0 !important; }";
        frame.append(style, pageToCome(JE, page).content);
        views.append(frame);
        standing = new AbortController();
        const { signal } = standing;
        for (const type of ["popstate", "hashchange"]) window.addEventListener(type, moved, { signal });
        document.addEventListener("viewshow", moved, { signal });
        document.addEventListener("click", (event) => {
          if (signal.aborted) return;
          if (!(event.target instanceof Element) || !event.target.closest(ELSEWHERE) || event.ctrlKey || event.metaKey || event.shiftKey) return;
          close();
          if (window.location.href === address && isAt(page)) giveBack(unseen ? null : under);
          left();
        }, { capture: true, signal });
      }
    };
  }

  // client/src/bootstrap/loader/page-opener.ts
  function createPageOpener(JE, loader, isOpen) {
    let latest = 0;
    const frame = createPageFrame(JE, () => {
      latest++;
    });
    const shown = /* @__PURE__ */ new Set();
    function makeWay(id, loading) {
      const opened = FEATURE_PAGES.find((page) => page.group === id);
      let ready = !loading || loader.state(id) === "ready";
      if (!opened || ready && !opened.cardless) return;
      const done = () => {
        ready = true;
      };
      if (!ready) void loading?.then(done, done);
      JE.core.api?.pageOpens?.(() => !ready ? "loading" : opened.cardless && isOpen(id) ? "shown" : "left");
    }
    return {
      /** To be called when the address has changed. */
      moved: frame.moved,
      /**
       * Opens a page as its sidebar link or its address asked for it: calls the page's own show function at
       * once when the page has loaded, otherwise loads its group first and then calls it, unless the user
       * has moved on meanwhile (another page was opened this way since, or the address changed from the page's). A load
       * already under way (a prefetch, the address rule) stops waiting for idle time: someone is waiting
       * for it. Until then the page's frame stands on the screen (page-frame.ts). `resolveShow` returns the page's show
       * function once its modules have run.
       * @returns Whether the page was asked to show; null when the user has moved on.
       */
      async openPage(id, resolveShow) {
        const turn = ++latest;
        shown.add(id);
        const ready = resolveShow();
        if (typeof ready === "function") {
          makeWay(id, null);
          frame.instead(id);
          ready();
          return true;
        }
        loader.setUrgent(id, true);
        frame.open(id);
        const address = window.location.href;
        try {
          const loading = loader.ensure([id], { page: true });
          makeWay(id, loading);
          await loading;
          if (turn !== latest || window.location.href !== address) return null;
          const show = resolveShow();
          if (typeof show !== "function") {
            console.warn(`🪼 Jellyfin Enhanced: The page in component group '${id}' could not be loaded.`);
            return false;
          }
          frame.arrived();
          show();
          return true;
        } catch (error) {
          console.error(`🪼 Jellyfin Enhanced: Could not open the page in component group '${id}'.`, error);
          return turn === latest ? false : null;
        } finally {
          if (turn === latest) frame.failed();
          loader.setUrgent(id, false);
        }
      },
      /**
       * Gets a page the user is likely to open ready (the pointer or focus reached its link): loads its group
       * in idle time, unless its last load failed and the retry pause has not passed (so an unreachable server
       * is not asked again on every hover), and then has the page start reading what it shows. `opened`: its link
       * was pressed, so the modules no longer wait for idle time; the page reads its data as it is shown.
       */
      prefetch(id, opened = false) {
        if (!loader.groups() || !loader.state(id) && loader.retryAt(id) > Date.now()) return;
        if (opened) {
          shown.add(id);
          loader.setUrgent(id, true);
        } else shown.delete(id);
        const loading = loader.ensure([id], { pace: "background", page: true });
        if (opened) makeWay(id, loading);
        void loading.then(() => {
          if (opened) loader.setUrgent(id, false);
          if (shown.has(id)) return;
          const path = FEATURE_PAGES.find((page) => page.group === id)?.prepare;
          const { owner, value } = readExport(JE, path ?? "");
          if (typeof value === "function") Reflect.apply(value, owner, []);
        });
      }
    };
  }

  // client/src/core/unsaved.ts
  var UNSAVED_QUESTION = "je:unsaved";
  var questionTheyKnow = () => window.jeAnswersUnsaved ? UNSAVED_QUESTION : "beforeunload";

  // client/src/bootstrap/loader/page-update.ts
  var UNKNOWN_BUILD = "none";
  var RELOADED_FOR = "je-live-build";
  var FETCH_MS = 2e3;
  var PRESS_MS2 = 1e3;
  var HIDDEN_FOR_MS = 3e4;
  function createPageUpdate(around) {
    let build2 = "";
    let cancel = null;
    function load(leaving) {
      if (!build2 || around.tried() === build2) return true;
      if (around.inUse(leaving)) return false;
      if (around.remember(build2)) around.reload(build2);
      return true;
    }
    function hidden() {
      cancel?.();
      cancel = null;
      if (!build2 || around.visible()) return;
      cancel = around.after(HIDDEN_FOR_MS, () => {
        cancel = null;
        if (!around.visible() && !load(false)) hidden();
      });
    }
    return {
      otherBuild(now) {
        if (build2 === now) return;
        build2 = now;
        hidden();
      },
      /** The address has changed: the page that was shown is gone either way. */
      navigated: () => {
        load(true);
      },
      /** What the page needs next cannot come: at once, unless somebody would notice. */
      needed: () => {
        load(false);
      },
      visibilityChanged: hidden,
      /** Whether another build is known to run on the server. */
      due: () => build2 !== ""
    };
  }
  var after = (ms, callback) => {
    const timer = window.setTimeout(callback, ms);
    return () => {
      window.clearTimeout(timer);
    };
  };
  var visible = () => document.visibilityState !== "hidden";
  var pressed = () => liveNamespace()?.core?.answerFirst?.busy() === true;
  var browserPage = (inUse, leave) => ({
    after,
    visible,
    inUse,
    tried() {
      try {
        return sessionStorage.getItem(RELOADED_FOR);
      } catch {
        return null;
      }
    },
    remember(build2) {
      try {
        sessionStorage.setItem(RELOADED_FOR, build2);
        return true;
      } catch {
        return false;
      }
    },
    reload(build2) {
      leave?.();
      if (build2 === UNKNOWN_BUILD) {
        location.reload();
        return;
      }
      let gone = false, waited = false;
      const again = () => {
        if (gone) return;
        if (waited ? inUse(false) : pressed()) {
          waited = true;
          after(PRESS_MS2, again);
          return;
        }
        gone = true;
        location.reload();
      };
      after(FETCH_MS, again);
      fetch(scriptAddress(), { cache: "reload" }).then(again, again);
    }
  });
  function renewPage(build2) {
    const listening2 = new AbortController();
    const page = createPageUpdate(browserPage((leaving) => pageInUse(leaving, questionTheyKnow()), () => {
      listening2.abort();
    }));
    page.otherBuild(build2);
    document.addEventListener("visibilitychange", page.visibilityChanged, { signal: listening2.signal });
    liveNamespace()?.core?.navigation?.onNavigate?.(page.navigated);
    const ask = () => {
      if (listening2.signal.aborted || window.scrollY >= window.innerHeight / 2) return;
      const later = pressed();
      page.needed();
      if (later) after(PRESS_MS2, ask);
    };
    ask();
  }
  var isShown = (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
  var visibleOne = (selector) => [...document.querySelectorAll(selector)].some(isShown);
  var OWN_FORMS = "#JellyfinEnhancedPage, #JellyfinEnhancedMediaTagsPage";
  function pageInUse(leaving, question = UNSAVED_QUESTION) {
    if (pressed()) return true;
    if (/^#\/?video/.test(location.hash) || document.querySelector("video, audio[src]")) return true;
    if (visibleOne('.dialog.opened, dialog[open], .MuiDialog-root, .MuiPopover-root, [aria-modal="true"], #jellyfin-enhanced-panel')) return true;
    if ((document.querySelector(OWN_FORMS) || settingsWait()) && !window.dispatchEvent(new Event(question, { cancelable: true }))) return true;
    if (leaving) return false;
    const active = document.activeElement;
    if (active instanceof HTMLElement && (active.isContentEditable || active.matches("input, textarea, select"))) return true;
    return [...document.querySelectorAll('textarea, input:not([type="hidden"])')].some((field) => isShown(field) && field.value !== field.defaultValue && !field.closest(OWN_FORMS) && !(field instanceof HTMLInputElement && /^(checkbox|radio|range|button|submit)$/.test(field.type)));
  }

  // client/src/bootstrap/loader/page-wait.ts
  var NOT_FOUND = "fallbackPage";
  function createPageWait(JE, loader, opensAtAddress) {
    function addressed() {
      const { path } = currentRoute();
      return FEATURE_PAGES.find((page) => page.routes?.includes(path) && opensAtAddress(page));
    }
    function waited() {
      const page = addressed();
      return page && loader.groups()?.byId[page.group] && !(begun && loader.state(page.group) === "ready") ? page : void 0;
    }
    let ownTitle = "";
    let silent = () => {
    };
    let begun = false;
    const cover = document.createElement("style");
    cover.textContent = `#${NOT_FOUND}>:not(.${TO_COME}){display:none}`;
    function shown(event) {
      if (event.target instanceof Element && event.target.id === NOT_FOUND) update();
    }
    const announce = (view) => {
      view.dispatchEvent(new CustomEvent("pageshow", { bubbles: true, detail: { type: "custom", isRestored: true, options: {} } }));
    };
    function update(started) {
      begun || (begun = !!started);
      const page = waited();
      if (page) {
        document.addEventListener("viewshow", shown, true);
        document.head.append(cover);
      } else {
        document.removeEventListener("viewshow", shown, true);
        cover.remove();
      }
      const view = document.getElementById(NOT_FOUND);
      if (!view) return;
      const hidden = view.classList.contains("hide");
      let note = view.querySelector(`.${TO_COME}`);
      if (!page || hidden) {
        if (!note) return;
        note.remove();
        view.setAttribute("data-title", ownTitle);
        if (!hidden && !addressed()) announce(view);
        return;
      }
      if (!note) {
        ownTitle = view.getAttribute("data-title") ?? "";
        ({ content: note, silent } = pageToCome(JE, page));
        view.append(note);
      }
      const [heading] = note.children;
      const title = pageTitle(JE, page);
      if (heading) heading.textContent = title;
      if (loader.retryAt(page.group)) silent();
      if (view.getAttribute("data-title") === title) return;
      view.setAttribute("data-title", title);
      announce(view);
    }
    return {
      update,
      /** The group of the page whose address the user is at and which has not loaded. */
      group: () => waited()?.group
    };
  }

  // client/src/bootstrap/loader/plugin-menus.ts
  var linkOf = (page) => `[data-plugin-pages][href$="/JellyfinEnhanced/${page.pluginPage}"${false ? "" : " i"}]`;
  function showHomeTab() {
    document.querySelector('.emby-tabs-slider .emby-tab-button[data-index="0"]')?.click();
    if (/^#!?\/home(\.html)?\?/.test(window.location.hash)) window.location.replace(window.location.href.replace(/#.*/, "#/home"));
  }
  function followPluginMenus(JE, pluginPagesInstalled, outdated) {
    let style;
    const delivery = (page) => JE.pluginConfig[`${page.delivery}UsePluginPages`];
    const told = (page) => delivery(page) !== void 0;
    function hideLinks() {
      if (!pluginPagesInstalled()) return;
      style ?? (style = document.head.appendChild(document.createElement("style")));
      style.textContent = `${FEATURE_PAGES.filter((page) => !JE.pluginConfig[page.flag] || delivery(page) === false).map(linkOf).join()} { display: none !important; }`;
    }
    hideLinks();
    JE.live?.feature({
      name: "plugin-menus",
      answers: true,
      config: [
        "ActivityFeedEnabled",
        "ActivityFeedUse*",
        "BookmarksEnabled",
        "BookmarksUse*",
        "CalendarPageEnabled",
        "CalendarUse*",
        "CatchUpEnabled",
        "CatchUpUse*",
        "DownloadsPageEnabled",
        "DownloadsUse*",
        "HiddenContentEnabled",
        "HiddenContentUse*",
        "LeavingSoonPageEnabled",
        "LeavingSoonPageUse*",
        "RecommendationsPageEnabled",
        "RecommendationsUse*"
      ],
      apply({ config, answers: answers2, user }) {
        hideLinks();
        if (user || outdated()) return;
        const links = !!pluginPagesInstalled() && (config.size > 0 || !!answers2 && FEATURE_PAGES.some((page) => JE.pluginConfig[page.flag] && !told(page)));
        const tabs = JE.hasCustomTabs ? { placed: FEATURE_PAGES.some((page) => JE.pluginConfig[`${page.delivery}UseCustomTabs`]), leave: showHomeTab } : null;
        if (links || tabs) JE.redrawPluginMenus?.(tabs, links);
      }
    });
  }

  // client/src/bootstrap/loader/group-triggers.ts
  var VIDEO_EVENTS = ["loadstart", "play", "playing"];
  function createComponentGroups(JE, pluginPagesInstalled) {
    const rules = createGroupRules(JE, pluginPagesInstalled);
    const startedWith = /* @__PURE__ */ new WeakMap();
    const ran = /* @__PURE__ */ new Set();
    const tabs = /* @__PURE__ */ new Set();
    let retryTimer = 0;
    let retryDueAt = 0;
    let firstView = null;
    let starting = null, allStarted = () => {
    };
    const loader = createGroupLoader({
      companions: (id) => rules.companions(id),
      afterCore: registerPageTabs,
      loaded(ids, prefetched) {
        for (const start2 of takeFeatureStarts(ids)) start2();
        wait.update();
        if (!prefetched) nudgeObservers();
      },
      failed() {
        wait.update();
        scheduleRetry();
      },
      waitedFor: (id) => wait.group() === id,
      pagesReady: (ids, opened) => ids.some((id) => opened || rules.pages.lookedAt(id, currentRoute())) && JE.live?.kept.known?.ready,
      awaitsPage: () => JE.core.api?.pageAwaits?.()
    });
    const opener = createPageOpener(JE, loader, (id) => neededGroups().includes(id));
    const wait = createPageWait(JE, loader, rules.pages.opensAtAddress);
    const isGroup = (id) => !!loader.groups()?.byId[id];
    const neededGroups = (placeholders, address) => rules.needed(loader.groups()?.order ?? [], placeholders, address);
    function takeFeatureStarts(ids) {
      const settings = JE.currentSettings;
      if (settings) {
        const started = startedWith.get(settings) ?? /* @__PURE__ */ new Set();
        for (const id of ids) started.add(id);
        startedWith.set(settings, started);
      }
      return featureStarts(JE, ids, isGroup, ran);
    }
    async function startLoadedFeatures(view) {
      const starts = takeFeatureStarts(loader.ready());
      if (!view) {
        allStarted();
        for (const start2 of starts) start2();
        return;
      }
      firstView = view;
      await runBesideView(starts, view).finally(allStarted);
      document.body.getBoundingClientRect();
    }
    function registerPageTabs() {
      const config = JE.pluginConfig || {};
      if (typeof JE.nativeTabs?.register !== "function") return;
      for (const page of FEATURE_PAGES) {
        const [id, titleKey, fallbackTitle, icon] = page.tab;
        if (!config[page.flag] || !config[`${page.delivery}UseNativeTab`]) {
          if (tabs.delete(id)) closeTab(id, page);
          else if (namesTab(page, currentRoute()) && !document.querySelector(".tabContent.is-active")) showHomeTab();
          continue;
        }
        tabs.add(id);
        const title = titleKey ? JE.t(titleKey) || fallbackTitle : fallbackTitle;
        JE.nativeTabs.register(id, title ?? "", (panel) => {
          const marker = document.createElement("div");
          marker.className = page.marker;
          panel.appendChild(marker);
        }, icon, (opened) => {
          opener.prefetch(page.group, opened);
        });
      }
    }
    function closeTab(id, page) {
      if (rules.pages.hasActivePlaceholder(page)) showHomeTab();
      JE.nativeTabs?.unregister?.(id);
    }
    function nudgeObservers() {
      if (!document.body) return;
      const marker = document.createElement("span");
      marker.hidden = true;
      document.body.appendChild(marker);
      marker.remove();
    }
    function loadNeeded(placeholders) {
      const now = Date.now();
      const due = neededGroups(placeholders).filter((id) => loader.state(id) || loader.retryAt(id) <= now);
      for (const id of due) if (!loader.state(id) && rules.pages.lookedAt(id, currentRoute(), placeholders)) opener.prefetch(id, true);
      const loading = loader.ensure(due, { pace: "background" });
      scheduleRetry(placeholders);
      return loading;
    }
    function scheduleRetry(placeholders) {
      const now = Date.now();
      const waiting2 = neededGroups(placeholders).filter((id) => !loader.state(id) && loader.retryAt(id) > now).map((id) => loader.retryAt(id));
      if (!waiting2.length) return;
      const dueAt = Math.min(...waiting2);
      if (retryTimer && retryDueAt <= dueAt) return;
      window.clearTimeout(retryTimer);
      retryDueAt = dueAt;
      retryTimer = window.setTimeout(() => {
        retryTimer = 0;
        if (visible()) void loadNeeded();
        else document.addEventListener("visibilitychange", () => {
          void loadNeeded();
        }, { once: true });
      }, dueAt - now + 50);
    }
    function installLazyExports() {
      for (const [id, rule] of Object.entries(rules.FEATURE_GROUPS)) {
        if (!rule.exports || !isGroup(id) || loader.state(id)) continue;
        for (const path of rule.exports) {
          const loads = [id, ...rule.exportGroups?.[path] ?? []];
          const parts = path.split(".");
          const name = parts.pop() ?? "";
          let owner = JE;
          for (const part of parts) {
            let next = Reflect.get(owner, part);
            if (next === void 0 || next === null) Reflect.set(owner, part, next = {});
            if (!isRecord(next) && typeof next !== "function") break;
            owner = next;
          }
          if (Reflect.get(owner, name) !== void 0) continue;
          const standIn = Object.assign(function(...args) {
            return loader.ensure(loads).then(() => {
              const real = readExport(JE, path);
              if (typeof real.value === "function" && real.value !== standIn) return Reflect.apply(real.value, real.owner, args);
              console.error(`🪼 Jellyfin Enhanced: '${path}' is not available (component group '${id}' did not load).`);
              return void 0;
            });
          }, { jeLazyGroup: id });
          Reflect.set(owner, name, standIn);
        }
      }
    }
    function watchPlaceholders() {
      const observe = JE.helpers?.observeTabContainers;
      if (typeof observe !== "function") return;
      const config = JE.pluginConfig || {};
      const selectorOf = (pages) => pages.map(markerSelector).join(", ");
      const allAskedFor = (pages) => pages.every((page) => loader.state(page.group));
      const tabbed = FEATURE_PAGES.filter((page) => isGroup(page.group) && config[page.flag] && rules.pages.isTabbedPage(page));
      if (tabbed.length) {
        const watcher = observe("je-component-groups", selectorOf(tabbed), (matches) => {
          if (allAskedFor(tabbed)) watcher?.teardown();
          else void loadNeeded(matches ? { pages: tabbed, elements: matches } : null);
        }, { passMatches: true });
      }
      const anywhere = FEATURE_PAGES.filter((page) => isGroup(page.group) && page.anyPlaceholder && rules.pages.isEntryDelivered(page));
      if (anywhere.length) {
        const watcher = observe("je-component-groups-placeholders", selectorOf(anywhere), () => {
          if (allAskedFor(anywhere)) watcher?.teardown();
          else if (anywhere.some((page) => !loader.state(page.group) && rules.pages.hasActivePlaceholder(page))) void loadNeeded();
        });
      }
    }
    function watchTriggers() {
      const onNavigate = JE.core.navigation?.onNavigate;
      const navigated2 = () => {
        opener.moved();
        const opened = wait.group();
        if (opened) loader.askAgain(opened);
        void loadNeeded();
        wait.update();
      };
      if (typeof onNavigate === "function") onNavigate(navigated2);
      else window.addEventListener("hashchange", navigated2);
      opener.moved();
      wait.update(true);
      watchPlaceholders();
      if (isGroup("player") && !loader.state("player")) {
        const onVideo = (event) => {
          if (!(event.target instanceof Node) || event.target.nodeName !== "VIDEO") return;
          rules.sawVideo();
          for (const type of VIDEO_EVENTS) document.removeEventListener(type, onVideo, true);
          void loadNeeded();
        };
        for (const type of VIDEO_EVENTS) document.addEventListener(type, onVideo, true);
      }
      return loadNeeded();
    }
    const api = {
      ensure: (ids, options) => loader.ensure([ids].flat(), options),
      state: () => loader.states(),
      needed: (address) => neededGroups(null, address),
      settled: () => loader.settled(),
      openPage: async (id, resolveShow) => {
        const shown = await opener.openPage(id, resolveShow);
        if (shown === false) wait.update();
        return shown;
      },
      prefetch: opener.prefetch,
      firstView: () => firstView?.shown() === false ? firstView.whenShown : null,
      starting: () => starting,
      catalog: () => ({ groups: rules.FEATURE_GROUPS, initializers: FEATURE_INITIALIZERS, pages: FEATURE_PAGES })
    };
    JE.loader = api;
    return {
      setGroups: loader.setGroups,
      prepare: loader.prepare,
      /**
       * Stage 3: the groups this page needs, run beside its first view. Rejects when nothing can be loaded. What the address has
       * added since they were `planned` and downloaded follows once they have started (watchTriggers): Hidden Content and
       * Spoiler Guard never wait for a second download.
       */
      loadBootGroups(planned, view) {
        if (view) starting ?? (starting = new Promise((resolve) => {
          allStarted = () => {
            starting = null;
            resolve();
          };
        }));
        wait.update();
        return loader.ensure(neededGroups().filter((id) => !planned || planned.includes(id)), { pace: "boot", boot: true, view });
      },
      startLoadedFeatures,
      installLazyExports,
      watchTriggers,
      loadNeeded: () => loadNeeded(),
      /**
       * The configuration or the settings changed while the page is open: its Home tabs, the groups it needs now, and the
       * features of loaded groups that are on for the first time. What has run already is told by itself (live.ts).
       */
      async takeOver() {
        if (starting) await starting;
        registerPageTabs();
        watchPlaceholders();
        installLazyExports();
        await loadNeeded();
        wait.update();
        for (const start2 of featureStarts(JE, loader.ready(), isGroup, ran, true)) start2();
      },
      forgetBookmarkPlan: rules.pages.forgetBookmarkPlan,
      /** Whether a group's stage 6 last ran with exactly these settings (it has only just started for this user). */
      startedWith: (id, settings) => !!settings && isGroup(id) && id !== CORE_GROUP && !!startedWith.get(settings)?.has(id)
    };
  }

  // client/src/host/live-host.ts
  var OPEN = 1;
  var socketClient = () => window.ApiClient;
  var socketOpen = () => socketClient()?._sdk?.webSocket?.socket?.readyState === OPEN;
  var listening = /* @__PURE__ */ new WeakSet();
  function onSocket(message, connected) {
    const api = socketClient();
    if (!api?.subscribe || listening.has(api)) return;
    listening.add(api);
    try {
      api.subscribe(["KeepAlive"], (received) => {
        const data = received?.Data;
        if (isRecord(data) && "JeLive" in data) message(data.JeLive);
      });
      api._sdk?.webSocket?.onStatusChange?.((status) => {
        if (status === OPEN) connected();
      });
    } catch (error) {
      console.warn("🪼 Jellyfin Enhanced: no messages from the server; changes are looked for now and then:", error);
    }
  }
  function liveChannel(receive) {
    if (typeof BroadcastChannel !== "function") return null;
    try {
      const channel = new BroadcastChannel("je-live");
      channel.onmessage = (event) => {
        const data = event.data;
        if (isRecord(data) && typeof data.session === "string" && typeof data.stamp === "string")
          receive({ session: data.session, stamp: data.stamp });
      };
      return { send(message) {
        channel.postMessage(message);
      } };
    } catch {
      return null;
    }
  }

  // client/src/core/ui/keep-place.ts
  var DIALOGS = '.dialogContainer .dialog, .dialog.opened, [role="dialog"], [aria-modal="true"], .actionSheet, #jellyfin-enhanced-panel';
  var MOVES = ["wheel", "touchmove", "keydown", "mousedown"];
  var FOCUS_ONLY = ["pointerdown", "touchstart", "pointermove", "mousemove", "pointerover", "mouseover"];
  var FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
  var ROW = "[data-id], [data-index]";
  var roleOf = (element) => JSON.stringify([element.tagName, element.getAttribute("data-action"), element.classList[0] ?? ""]);
  var alike = (root, tag, role) => [...root.querySelectorAll(tag)].filter((element) => roleOf(element) === role);
  function rowOf(view, element) {
    const row = element.closest(ROW);
    if (!row || !view.contains(row)) return null;
    const containers = [];
    for (let node = row.parentElement; node && node !== view; node = node.parentElement) containers.push(node);
    return { row, containers };
  }
  function rememberControl(view, control) {
    const tag = control.tagName;
    const role = roleOf(control);
    const place = alike(view, tag, role).indexOf(control);
    const held = rowOf(view, control);
    const id = held?.row.getAttribute("data-id") ?? null;
    const index = held?.row.getAttribute("data-index") ?? null;
    function findRow(containers) {
      const rows = [...view.querySelectorAll(ROW)].filter((row) => id !== null ? row.getAttribute("data-id") === id : !row.hasAttribute("data-id") && row.getAttribute("data-index") === index);
      const kept = containers.find((node) => node.isConnected && view.contains(node));
      const inList = kept ? rows.filter((row) => kept.contains(row)) : rows;
      return inList.find((row) => row.getAttribute("data-index") === index) ?? inList[0] ?? null;
    }
    return () => {
      if (control.isConnected && view.contains(control)) return control;
      if (!held) return alike(view, tag, role)[place] ?? null;
      const row = findRow(held.containers);
      if (!row || held.row === control) return row;
      return alike(row, tag, role)[0] ?? (row.matches(FOCUSABLE) ? row : row.querySelector(FOCUSABLE));
    };
  }
  function keepPlace(view, signal) {
    const scroller = document.scrollingElement ?? document.documentElement;
    const top = scroller.scrollTop;
    const focused = document.activeElement;
    const control = focused instanceof HTMLElement && focused !== document.body && view.contains(focused) ? rememberControl(view, focused) : null;
    let moved = false;
    let acted = false;
    const options = { capture: true, passive: true, signal };
    for (const type of MOVES) window.addEventListener(type, () => {
      moved = acted = true;
    }, options);
    for (const type of FOCUS_ONLY) window.addEventListener(type, () => {
      acted = true;
    }, options);
    return () => {
      if (!moved && scroller.scrollTop !== top) scroller.scrollTop = top;
      const target = control?.();
      const active = document.activeElement;
      if (!target || target === active) return;
      const lost = !active || active === document.body;
      if (lost || !acted && !active.closest(DIALOGS)) target.focus({ preventScroll: true });
    };
  }

  // client/src/bootstrap/loader/open-pages.ts
  var PICTURES = ".cardImageContainer, .listItemImage";
  var plain = (text2) => String(text2 ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  function shows(card, item) {
    const text2 = plain(card.textContent), all = JSON.stringify(item);
    return card.dataset.id === item?.Id && (!text2 || text2.includes(plain(item?.Name))) && [...card.querySelectorAll(PICTURES)].every((picture) => [...`${picture.dataset.src ?? ""} ${picture.getAttribute("style") ?? ""}`.matchAll(/[?&]tag=([^&"')\s]+)/g)].every(([, tag = ""]) => all.includes(JSON.stringify(decodeURIComponent(tag)))));
  }
  function isCurrent(row, items) {
    const shown = [], hidden = /* @__PURE__ */ new Set();
    for (const card of row.querySelectorAll(".card[data-id], .listItem[data-id]")) {
      if (getComputedStyle(card).display === "none") hidden.add(card.dataset.id);
      else shown.push(card);
    }
    const wanted = items.filter((item) => !hidden.has(item?.Id));
    return (hidden.size ? shown.length <= wanted.length : shown.length === wanted.length) && shown.every((card, index) => shows(card, wanted[index]));
  }
  async function refreshRow(row) {
    if (!row.childElementCount && row.paused !== false) {
      row.needsRefresh = true;
      return;
    }
    const answer = await row.fetchData();
    const items = answer?.Items ?? answer;
    const top = scrollY;
    if (Array.isArray(items) && row.isConnected && !isCurrent(row, items)) await drawRow(row, answer);
    else row.afterRefresh?.(answer);
    if (row.afterRefresh) scrollTo(0, top);
  }
  var isTyping = (view) => {
    const active = document.activeElement;
    return active instanceof HTMLElement && view.contains(active) && (active.isContentEditable || active.matches('textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"])'));
  };
  function createOpenPages(JE) {
    const SETTLED_MS = 4e3;
    const TYPING_MS = 1e3;
    const LEFT_MS = 2e3;
    const old = /* @__PURE__ */ new WeakSet();
    let rowsLater;
    function drawAgain(view, cover) {
      const lifetime = new AbortController(), putBack = keepPlace(view, lifetime.signal);
      const drawn = /* @__PURE__ */ new Set(), covered = /* @__PURE__ */ new Set();
      const unseen = (part) => {
        part.style.opacity = "0";
        covered.add(part);
      };
      const seen = (part) => {
        if (covered.delete(part)) part.style.removeProperty("opacity");
      };
      const title = view.querySelector(".nameContainer");
      let titled = false;
      const observer = new MutationObserver((records) => {
        for (const { target } of records) drawn.add(target);
        for (const part of covered) if (drawn.has(part)) seen(part);
        if (titled || !title || !drawn.has(title)) return;
        titled = true;
        if (cover) {
          for (const list of view.querySelectorAll(".itemsContainer")) if (list.childElementCount && !drawn.has(list)) unseen(list);
          seen(view);
        }
        JE.core.navigation?.replayViewShow?.(view);
        putBack();
      });
      observer.observe(view, { childList: true, subtree: true });
      if (cover) unseen(view);
      showFresh(view);
      after(SETTLED_MS, () => {
        observer.disconnect();
        for (const part of covered) seen(part);
        if (!view.classList.contains("hide")) putBack();
        lifetime.abort();
      });
    }
    function redrawDetails(concerned) {
      for (const view of detailsViews(true)) {
        if (concerned && !concerned(view)) continue;
        if (isTyping(view)) after(TYPING_MS, () => {
          redrawDetails(concerned);
        });
        else drawAgain(view, false);
      }
      if (concerned) markOld(concerned);
    }
    function markOld(concerned) {
      for (const view of detailsViews(false)) {
        if (old.has(view) || concerned && !concerned(view)) continue;
        old.add(view);
        view.addEventListener("viewshow", (event) => {
          old.delete(view);
          if (event.detail?.isRestored) drawAgain(view, true);
        }, { once: true });
      }
    }
    function askRows(onlyEmpty) {
      rowsLater = onlyEmpty;
      for (const row of itemRows()) if (!onlyEmpty || !row.childElementCount) refreshRow(row).catch(() => void 0);
    }
    return {
      /**
       * `onceLeft`: what the rows hold too much is hidden on the page, so they can wait until somebody goes elsewhere. Not one without cards: it may
       * wait for a request that was given up for a new one, and Jellyfin's library tells it of that only once (`drop`).
       */
      askAgain(onceLeft) {
        askRows(onceLeft);
        markOld();
      },
      left() {
        if (rowsLater) after(LEFT_MS, () => {
          if (rowsLater) askRows();
        });
      },
      redrawDetails
    };
  }

  // client/src/bootstrap/loader/kept-answers.ts
  var NOT_TITLES = /* @__PURE__ */ new Set(["CollectionFolder", "UserView", "Genre", "MusicGenre", "Studio", "Person", "Year"]);
  function holdsTitles(value, depth = 0) {
    if (Array.isArray(value)) return value.length ? depth < 6 && value.some((each) => holdsTitles(each, depth + 1)) : depth === 0;
    if (!isRecord(value)) return false;
    if (typeof value.Id === "string" && typeof value.Type === "string") return !NOT_TITLES.has(value.Type);
    if (Array.isArray(value.Items) && !value.Items.length) return true;
    return depth < 6 && Object.values(value).some((each) => typeof each === "object" && holdsTitles(each, depth + 1));
  }
  function mixed(text2) {
    let high = 3735928559, low = 1103547991;
    for (let index = 0; index < text2.length; index++) {
      const code = text2.charCodeAt(index);
      high = Math.imul(high ^ code, 2654435761);
      low = Math.imul(low ^ code, 1597334677);
    }
    return [high, low];
  }
  var written = (high, low) => `${(high >>> 0).toString(36)}.${(low >>> 0).toString(36)}`;
  var fieldOf = (from, name) => from[name] ?? from[name.charAt(0).toLowerCase() + name.slice(1)];
  function hiddenOf(list, switches) {
    const items = isRecord(list) ? Object.entries(fieldOf(list, "Items") ?? {}) : [];
    if (!isRecord(list) || !items.length) return "";
    let [high, low] = mixed(switches + JSON.stringify(Object.entries(fieldOf(list, "Settings") ?? {}).map(([name, value]) => name.toLowerCase() + String(value)).sort()));
    for (const [key, item] of items) {
      const [one, two] = isRecord(item) ? mixed(`${plainId(key)} ${plainId(fieldOf(item, "ItemId"))} ${String(fieldOf(item, "HideScope") ?? "")}`) : [0, 0];
      high = high + one | 0;
      low = low + two | 0;
    }
    return written(high, low);
  }
  function rulesOf({ Live, PublicConfig, Prefetched, UserSettings }) {
    const counts = Live.Answers.split("."), guard = Prefetched?.SpoilerBlurSeries;
    const guards = guard && [guard.Series, guard.Movies, guard.Collections].some((list) => Object.keys(list ?? {}).length > 0);
    const guarded = guards ? written(...mixed(JSON.stringify([guard, counts.slice(0, 2), Object.entries(PublicConfig).filter(([name]) => name.startsWith("Spoiler")).sort()]))) : "";
    const switches = `${PublicConfig.HiddenContentEnabled} ${PublicConfig.RemoveContinueWatchingEnabled || UserSettings.Settings?.RemoveContinueWatchingEnabled} `;
    return { start: counts[0], account: counts[counts.length - 1], guarded, hidden: hiddenOf(UserSettings.HiddenContent, switches), switches };
  }
  var titlesOf = ({ guarded, hidden }) => guarded || hidden ? `${guarded}-${hidden}` : "";
  var textOf = (rules) => [rules.start, rules.account, titlesOf(rules)].join("|");
  var onlyRestarted = (before, { account }) => typeof before === "string" && before.endsWith(`|${account ?? ""}|`);
  function createKeptAnswers(JE) {
    const STORE_MS = 1e4;
    const pages = createOpenPages(JE);
    let from = null;
    let user = "";
    const onPage = /* @__PURE__ */ new Set();
    let stopWatching = null;
    const isKept = (query) => holdsTitles(query.state.data);
    const forget = (client2) => {
      client2.removeQueries({ predicate: (query) => !query.isActive() && query.state.fetchStatus === "idle" && isKept(query) });
    };
    function drop(client2) {
      forget(client2);
      void client2.refetchQueries({ predicate: isKept });
      forgetOnPage();
    }
    function forgetOnPage() {
      onPage.clear();
      stopWatching?.();
      stopWatching = null;
    }
    function askOnceLeft(client2, noteRules) {
      forget(client2);
      void client2.refetchQueries({ predicate: (query) => !query.isActive() && isKept(query) });
      for (const query of client2.getQueryCache().getAll()) if (query.isActive() && isKept(query)) onPage.add(query);
      const look = () => {
        for (const query of [...onPage]) {
          if (query.isActive()) continue;
          onPage.delete(query);
          void client2.refetchQueries({ predicate: (each) => each === query });
        }
        if (onPage.size) return;
        forgetOnPage();
        noteRules();
      };
      stopWatching?.();
      stopWatching = client2.getQueryCache().subscribe(() => {
        attempt(look);
      });
      look();
    }
    function askUnderWayAgain(client2) {
      for (const query of client2.getQueryCache().getAll()) {
        if (query.state.fetchStatus !== "fetching" || query.state.data !== void 0) continue;
        const again = () => {
          if (isKept(query)) void client2.refetchQueries({ predicate: (each) => each === query });
        };
        query.promise?.then(again, () => void 0);
      }
    }
    const place = (user2) => ["User", user2, "JellyfinEnhanced", "rules"];
    function attempt(what) {
      try {
        what();
      } catch (error) {
        console.warn("🪼 Jellyfin Enhanced: Jellyfin could not be asked again for what it keeps:", error);
      }
    }
    return {
      /**
       * Jellyfin has signed in and may draw now. Nothing to do once the server has said which rules count. Until then: where these answers were kept with something
       * hidden or guarded, there may be more of it by now: Jellyfin asks the server instead, which leaves it out. What it asks for already it does not draw from here.
       */
      awaited(userId) {
        if (user !== userId) attempt(() => {
          const client2 = queryClient(), rules = client2?.getQueryData(place(userId));
          if (client2 && typeof rules === "string" && !rules.endsWith("|")) forget(client2);
        });
      },
      /** This page starts, or another user is there, with this answer. */
      started(answer) {
        keptFor(JE.live, answer.Live.Kept);
        attempt(() => {
          const client2 = queryClient();
          from = rulesOf(answer);
          user = answer.UserId;
          forgetOnPage();
          if (!client2) return;
          const before = client2.getQueryData(place(answer.UserId)), now = textOf(from);
          client2.setQueryData(place(answer.UserId), now);
          if (before === now || !titlesOf(from) && (before === void 0 || onlyRestarted(before, from))) return;
          drop(client2);
          if (before !== void 0) return;
          let due = false;
          const stop = client2.getQueryCache().subscribe(({ type, query }) => {
            const at = query?.state?.dataUpdatedAt;
            if (due || type !== "added" || !query || !at || at >= performance.timeOrigin || !isKept(query)) return;
            due = true;
            after(0, () => {
              due = false;
              attempt(() => {
                drop(client2);
              });
            });
          });
          after(STORE_MS, stop);
        });
      },
      /** The server's newer answer for the same user, once the features for privacy have it. */
      changed(answer) {
        attempt(() => {
          const before = from, now = from = rulesOf(answer), client2 = queryClient();
          if (before && textOf(before) === textOf(now)) return;
          client2?.setQueryData(place(answer.UserId), textOf(now));
          if (before && before.start !== now.start && before.account === now.account && titlesOf(before) === titlesOf(now)) return;
          if (client2) {
            drop(client2);
            askUnderWayAgain(client2);
          } else sayRefreshNeeded();
          pages.askAgain();
        });
      },
      /**
       * A save made here has stored this hidden list, and the page shows it. When that only hides more, every card of it is
       * off the page already: lists and rows are asked for again after somebody has left them, and nothing is drawn now.
       */
      hidden(list, onlyHides) {
        keptFor(JE.live);
        attempt(() => {
          const before = from, client2 = queryClient();
          if (!before) return;
          const now = from = { ...before, hidden: hiddenOf(list, before.switches) };
          if (textOf(before) === textOf(now)) return;
          if (!client2) sayRefreshNeeded();
          else {
            const noteRules = () => {
              client2.setQueryData(place(user), textOf(now));
            };
            if (onlyHides) askOnceLeft(client2, noteRules);
            else {
              noteRules();
              drop(client2);
            }
            askUnderWayAgain(client2);
          }
          pages.askAgain(onlyHides);
        });
      },
      /** Somebody goes on to another page. */
      left: pages.left,
      redrawDetails: pages.redrawDetails
    };
  }

  // client/src/bootstrap/loader/live-update.ts
  var DOCUMENTS = ["shortcuts", "bookmark", "elsewhere", "hiddenContent"];
  var SOURCES = { shortcuts: "Shortcuts", bookmark: "BookmarkSnapshot", elsewhere: "Elsewhere", hiddenContent: "HiddenContent" };
  var text = (value) => JSON.stringify(value) ?? "undefined";
  function isSame(left, right) {
    if (Object.is(left, right)) return true;
    if (!isRecord(left) || !isRecord(right) || Array.isArray(left) !== Array.isArray(right)) return false;
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every((key) => key in right && isSame(left[key], right[key]));
  }
  function changedKeys(before, now) {
    const changed = /* @__PURE__ */ new Set();
    for (const key of /* @__PURE__ */ new Set([...Object.keys(before), ...Object.keys(now)])) if (key === "hiddenContent" ? !isSame(before[key], now[key]) : text(before[key]) !== text(now[key])) changed.add(key);
    return changed;
  }
  function replaceContent(target, source) {
    for (const key of Object.keys(target)) if (!(key in source)) delete target[key];
    Object.assign(target, source);
  }
  function createLiveUpdate({ JE, features, applyConfig, readDocuments, updateWords: updateWords2, startNew, kept }) {
    let answers2 = "";
    let stored = {};
    let unread = new Set(DOCUMENTS);
    let left = null;
    const settings = () => JE.currentSettings ?? {};
    const documentsHere = () => ({ ...stored, ...Object.fromEntries(DOCUMENTS.filter((name) => !features.owns(name)).map((name) => [name, JE.userConfig?.[name]])) });
    const hold = () => ({ config: { ...JE.pluginConfig }, settings: { ...settings() }, answers: answers2, documents: documentsHere() });
    function remember(answer, documents = JE.userConfig, read2 = DOCUMENTS) {
      answers2 = answer?.Live.Answers ?? "";
      stored = { ...stored, spoilerGuard: answer?.Prefetched?.SpoilerBlurSeries };
      unread = new Set(answer ? DOCUMENTS.filter((name) => !answer.UserSettings[SOURCES[name]]) : DOCUMENTS);
      for (const name of read2) stored[name] = name === "hiddenContent" ? documents?.[name] : structuredClone(documents?.[name]);
    }
    const announce = (before, user) => tell({
      config: changedKeys(before.config, JE.pluginConfig),
      settings: changedKeys(before.settings, settings()),
      user,
      answers: before.answers !== answers2,
      stored,
      documents: changedKeys(before.documents, documentsHere())
    });
    async function tell(change) {
      const { config, settings: changed, user } = change;
      if (!config.size && !changed.size && !change.documents.size && !change.answers && !user) return;
      const told = (words3) => ({ ...change, words: words3 });
      if (change.answers || config.size) JE.core.api?.manager.clearCache();
      features.announce(told(false), true);
      const words2 = await updateWords2(change);
      await startNew();
      features.announce(told(words2), false);
    }
    return {
      remember,
      /** Whether the page was given this document with the last answer. */
      has: (document2) => !unread.has(document2),
      /** A feature has stored its document itself. */
      wrote(document2, written2) {
        stored = { ...stored, [document2]: written2 };
      },
      /** The user leaves: what the next one's page is compared with. Before anything of theirs is taken away. */
      leaving() {
        left ?? (left = hold());
      },
      /** Settings somebody else put in place here: a save that met what another device saved. */
      changed: (settings2) => tell({ config: /* @__PURE__ */ new Set(), settings: settings2, documents: /* @__PURE__ */ new Set(), stored, answers: false, user: false }),
      /** After a switch: the new user's configuration and documents are in place. */
      async arrived(answer) {
        const before = left ?? hold();
        left = null;
        remember(answer);
        if (answer) kept.started(answer);
        await announce(before, true);
      },
      /** Everything the answer holds, for the same user. */
      async take(answer) {
        const before = hold();
        applyConfig(answer);
        const documents = readDocuments(answer);
        const mine = JE.userConfig;
        const read2 = DOCUMENTS.filter((name) => answer.UserSettings[SOURCES[name]]), marked = mine.bookmarkRevision;
        for (const name of read2) if (!features.owns(name)) mine[name] = documents[name];
        if (read2.includes("bookmark") && !features.owns("bookmark")) {
          mine.bookmarkRevision = documents.bookmarkRevision ?? null;
          if (documents.bookmarkBinding) mine.bookmarkBinding = documents.bookmarkBinding;
        }
        remember(answer, documents, read2);
        const { settings: settings2, settingsRevision } = documents;
        JE.adoptSettings?.(settingsRevision ? { settings: settings2, settingsRevision } : void 0);
        replaceContent(JE.state.activeShortcuts, {});
        JE.initializeShortcuts();
        const told = announce(before, false);
        kept.changed(answer);
        if (mine.bookmarkRevision !== marked) document.dispatchEvent(new CustomEvent("je-bookmarks-updated", { detail: { reason: "elsewhere" } }));
        await told;
      }
    };
  }

  // client/src/bootstrap/loader/live-stamp.ts
  function readStamp(value) {
    const parts = typeof value === "string" ? value.split(",") : [];
    const [build2, config, user] = parts;
    return parts.length === 3 && build2 && config && user ? { build: build2, config, user } : null;
  }
  var stampText = ({ build: build2, config, user }) => `${build2},${config},${user}`;
  function isNext(part, than) {
    const [start2, count] = part.split("."), [shownStart, shownCount] = than.split(".");
    return start2 === shownStart && Number(count) === Number(shownCount) + 1;
  }
  function isNewer(part, than) {
    const [start2, count] = part.split("."), [shownStart, shownCount] = than.split(".");
    return start2 !== shownStart || Number(count) > Number(shownCount);
  }

  // client/src/bootstrap/loader/live-watch.ts
  var LOOK_PAUSE_MS = 1e4;
  var LOOK_PAUSE_CONNECTED_MS = 5 * 6e4;
  var SLOW_LOOK_MS = 6e4;
  var SPREAD_MS = 1500;
  var RETRY_MS = 5e3;
  var RETRY_MAX_MS = 6e4;
  function createLiveWatch(around, target) {
    let shown = null;
    let latest = null;
    let latestText = "";
    let latestFor = "";
    let lastHeard = -Infinity;
    let lookDue = false;
    let looking = false;
    let refreshing = false;
    let failures = 0;
    let cancelRefresh = null;
    let lookedFor = "";
    let slowLook = null;
    let lookAgain = null;
    let looksFailed = 0;
    const retryPause2 = (failed) => Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** failed);
    const behind = () => !!shown && !!latest && (isNewer(latest.config, shown.config) || isNewer(latest.user, shown.user));
    function plan(ms) {
      if (cancelRefresh && ms > 0) return;
      cancelRefresh?.();
      cancelRefresh = around.after(ms, () => {
        cancelRefresh = null;
        void refresh();
      });
    }
    async function refresh() {
      if (!behind()) return;
      if (refreshing) {
        plan(RETRY_MS);
        return;
      }
      refreshing = true;
      const session = around.session(), heard = latest;
      const done = await target.refresh().catch(() => null);
      refreshing = false;
      if (session !== around.session()) return;
      const now = readStamp(done);
      if (now) {
        shown = now;
        failures = 0;
        if (latest === heard) {
          latest = now;
          latestText = done ?? "";
          latestFor = session;
        }
      } else failures++;
      if (behind()) plan(now ? 0 : retryPause2(failures - 1));
    }
    function learn(text2, relayed = false) {
      const stamp = readStamp(text2);
      if (!stamp || typeof text2 !== "string") return;
      lastHeard = around.now();
      const session = around.session();
      if (latest && !isNewer(stamp.config, latest.config) && latestFor === session && !isNewer(stamp.user, latest.user) && stamp.build === latest.build) return;
      latest = stamp;
      latestText = text2;
      latestFor = session;
      if (!relayed) around.relay({ session, stamp: text2 });
      if (!shown) return;
      if (stamp.build !== shown.build) target.otherBuild(stamp.build);
      if (behind()) plan(isNewer(stamp.user, shown.user) ? 0 : around.random() * SPREAD_MS);
    }
    async function look() {
      if (!shown || looking || !around.session()) {
        lookDue = true;
        return;
      }
      looking = true;
      lookDue = false;
      lastHeard = around.now();
      lookAgain?.();
      lookAgain = null;
      try {
        learn(await around.look());
        looksFailed = 0;
      } catch {
        lookAgain = around.after(retryPause2(looksFailed++), () => {
          void look();
        });
      } finally {
        looking = false;
      }
      if (lookDue) void look();
    }
    function occasion() {
      if (around.now() - lastHeard >= (around.connected() ? LOOK_PAUSE_CONNECTED_MS : LOOK_PAUSE_MS)) void look();
    }
    function keepLooking() {
      slowLook = around.after(SLOW_LOOK_MS, () => {
        if (around.visible() && !around.connected()) void look();
        keepLooking();
      });
    }
    return {
      /** The page shows what the answer with this stamp said (null: it had to start without one). */
      start(stamp, build2) {
        const now = readStamp(stamp);
        shown = { config: now?.config ?? "", user: now?.user ?? "", build: build2 };
        if (!latest) {
          latest = now;
          latestFor = around.session();
        }
        if (latest && latest.build !== build2) target.otherBuild(latest.build);
        if (behind()) plan(0);
        else if (lookDue || !now) void look();
        if (!slowLook) keepLooking();
      },
      /** A user switch has put everything in place that this stamp stands for. */
      switched(stamp) {
        const now = readStamp(stamp);
        if (!shown) return;
        shown = { build: shown.build, config: now?.config ?? "", user: now?.user ?? "" };
        const heard = latest, session = around.session(), own = latestFor === session;
        latest = now;
        latestFor = session;
        failures = 0;
        if (!now) {
          void look();
          return;
        }
        if (heard) latest = {
          build: heard.build,
          config: isNewer(heard.config, now.config) ? heard.config : now.config,
          user: own && isNewer(heard.user, now.user) ? heard.user : now.user
        };
        if (behind()) plan(0);
      },
      learn: (stamp) => {
        learn(stamp);
      },
      /** From another tab: the configuration is everybody's, the rest only the same user's. */
      relayed(message) {
        if (message.session === around.session()) learn(message.stamp, true);
        else if (shown) occasion();
      },
      /** What an answer carried can be an old one from the browser's cache, so it is only a reason to look. */
      carried(text2) {
        const stamp = readStamp(text2);
        if (!text2 || !stamp || !shown || text2 === lookedFor || text2 === latestText) return;
        if (stamp.build === shown.build && !isNewer(stamp.config, latest?.config ?? shown.config) && !isNewer(stamp.user, latest?.user ?? shown.user)) {
          lastHeard = around.now();
          return;
        }
        lookedFor = text2;
        void look();
      },
      /**
       * What the answer to a save of this page carried; the page shows what that wrote. When it is the only change of the
       * user's own data since, the page is up to date with it. Else it is news as any other.
       */
      own(text2) {
        const stamp = readStamp(text2);
        if (!shown || !stamp || !text2 || stamp.build !== shown.build || !isNext(stamp.user, shown.user)) {
          learn(text2);
          return false;
        }
        shown = { ...shown, user: stamp.user };
        learn(text2);
        if (!behind()) {
          cancelRefresh?.();
          cancelRefresh = null;
        }
        return true;
      },
      /** Whether the page shows the user's own data as this stamp has it. */
      shows: (text2) => {
        const stamp = readStamp(text2);
        return !!shown && !!stamp && !behind() && stamp.user === shown.user;
      },
      /** The stamp of what the page shows. */
      shown: () => shown && stampText(shown),
      /** The connection is back: what was said meanwhile was not heard. The first one, as the page starts, is no news. */
      reconnected: () => {
        if (shown) void look();
      },
      occasion,
      /** Whether something newer is known than what the page shows. */
      behind,
      stop() {
        cancelRefresh?.();
        slowLook?.();
        lookAgain?.();
        slowLook = null;
        cancelRefresh = null;
        lookAgain = null;
      }
    };
  }

  // client/src/bootstrap/loader/live.ts
  var BUSY_MS = 3e3;
  function createLiveLoader({ JE, contracts, config, groups, identity, updateWords: updateWords2 }) {
    const features = createLiveFeatures((name, error) => {
      console.error(`🪼 Jellyfin Enhanced: ${name} could not take over a change:`, error);
    });
    let saves = 0, saving = 0;
    let settled = [];
    let started = false;
    let answeredFor = "";
    let channel = null;
    let busy = null;
    const listening2 = new AbortController();
    const kept = createKeptAnswers(JE);
    const update = createLiveUpdate({
      JE,
      features,
      updateWords: updateWords2,
      kept,
      applyConfig: config.applyAnswer,
      readDocuments: (answer) => buildUserConfigFromBootstrap(answer.UserSettings),
      startNew: groups.takeOver
    });
    const page = createPageUpdate(browserPage((leaving) => saving > 0 || pageInUse(leaving), () => {
      listening2.abort();
    }));
    const otherBuild = (build2) => {
      if (!isDevMode()) page.otherBuild(build2);
    };
    const session = () => {
      const api = optionalClient();
      const user = api ? currentUserId(api) : null;
      return api && user ? `${api.getUrl("/")}|${user}` : "";
    };
    function askAgain() {
      features.retry();
      busy?.();
      busy = features.waiting() ? after(BUSY_MS, askAgain) : null;
    }
    const ask = (path, dataType) => read(`${path}?_=${Date.now()}`, void 0, dataType);
    const notKnown = (error) => {
      if (isRecord(error) && error.status === 404) return null;
      throw error;
    };
    async function look() {
      const stamp = () => ask("/JellyfinEnhanced/live", "text").catch(notKnown);
      const said = await stamp();
      if (said !== null) return said;
      const info = await ask("/System/Info/Public", "json");
      if (!isRecord(info) || typeof info.Version !== "string") throw new Error("No answer from Jellyfin");
      const again = await stamp();
      if (again === null) {
        useOtherAddresses();
        otherBuild(UNKNOWN_BUILD);
      }
      return again;
    }
    const watch = createLiveWatch({
      now: () => Date.now(),
      random: Math.random,
      after,
      visible,
      connected: socketOpen,
      session,
      look,
      relay: (message) => {
        channel?.send(message);
      }
    }, {
      otherBuild,
      async refresh() {
        for (; ; ) {
          if (saving) await new Promise((resolve) => {
            settled.push(resolve);
          });
          if (!watch.behind()) return watch.shown();
          const api = client(), user = currentUserId(api), key = identity.key(api), before = saves;
          if (!user) return null;
          const answer = await contracts.fetchBootstrap(user);
          if (key !== identity.key(client())) return null;
          if (saves !== before) continue;
          contracts.clearPrefetched();
          keptFor(JE.live, answer.Live.Kept);
          const build2 = readStamp(answer.Live.Stamp)?.build;
          if (build2 && build2 !== String(getScriptVersion())) otherBuild(build2);
          await update.take(answer);
          askAgain();
          return !answer.UserSettings.SettingsRevision && JE.userConfig.settingsRevision ? null : answer.Live.Stamp;
        }
      }
    });
    JE.live = {
      feature: features.feature,
      switched: features.switched,
      wrote(save) {
        saves++;
        saving++;
        const done = () => {
          saves++;
          if (--saving) return;
          const waiting2 = settled;
          settled = [];
          for (const resolve of waiting2) resolve();
        };
        save.then(done, done);
        return save;
      },
      async unchanged(document2) {
        if (watch.behind() || !update.has(document2)) return false;
        const whose = session(), said = await ask("/JellyfinEnhanced/live", "text").catch(() => null);
        if (whose !== session()) return false;
        watch.learn(said);
        return watch.shows(said);
      },
      stamp: watch.shown,
      saved({ document: document2, written: written2, stamp, onlyHides }) {
        if (!watch.own(stamp)) return;
        contracts.clearPrefetched();
        update.wrote(document2, written2);
        if (document2 === "hiddenContent") kept.hidden(written2, onlyHides);
      },
      savedSettings(stamp) {
        const alone = watch.own(stamp);
        if (alone) contracts.clearPrefetched();
        return alone;
      },
      changed: (settings) => update.changed(settings).then(askAgain),
      seen: watch.carried,
      redrawDetails: kept.redrawDetails,
      kept: { owner: "", since: 0 }
    };
    return {
      /** Ends as the page goes: nothing is asked for any more. */
      signal: listening2.signal,
      awaited: kept.awaited,
      /** The answer this page starts with is there, before anything of it is used. */
      answered(answer) {
        answeredFor = session();
        kept.started(answer);
      },
      /** As soon as Jellyfin's client is there: what its socket and the other tabs say from now on counts. (Again with each try to start.) */
      listen() {
        channel ?? (channel = liveChannel(watch.relayed));
        onSocket((message) => {
          watch.learn(message);
        }, watch.reconnected);
      },
      /** The page has started with this answer (null: without one). Meanwhile another user can have come: then it is not theirs. */
      start(first) {
        if (started) return;
        started = true;
        const answer = answeredFor === session() ? first : null;
        update.remember(answer);
        onHostLanguage(() => {
          void JE.live?.changed(/* @__PURE__ */ new Set(["displayLanguage"]));
        });
        const save = JE.saveUserSettings;
        JE.saveUserSettings = (...args) => JE.live?.wrote(save.apply(JE, args)) ?? save.apply(JE, args);
        document.addEventListener("visibilitychange", () => {
          page.visibilityChanged();
          if (visible()) watch.occasion();
        }, { signal: listening2.signal });
        window.addEventListener("online", watch.reconnected, { signal: listening2.signal });
        JE.core.navigation?.onNavigate?.(() => {
          page.navigated();
          kept.left();
          onSocket((message) => {
            watch.learn(message);
          }, watch.reconnected);
          watch.occasion();
          if (busy) askAgain();
        });
        watch.start(answer?.Live.Stamp ?? null, String(getScriptVersion()));
      },
      leaving: update.leaving,
      /** Whether the server is known to run another build than this page: a script asked for now would have the page load itself again at once. */
      outdated: page.due,
      async arrived(answer) {
        watch.switched(answer?.Live.Stamp ?? null);
        await update.arrived(answer);
        askAgain();
      }
    };
  }

  // client/src/bootstrap/loader/maintenance.ts
  var DEFAULT_MESSAGE = "This server is currently undergoing maintenance. Please try again later.";
  function formatMaintenanceCountdown(msRemaining) {
    const totalMinutes = Math.ceil(msRemaining / 6e4);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return hours > 0 ? `${hours}h ${String(minutes).padStart(2, "0")}m` : `${minutes}m`;
  }
  function formatMaintenanceText(message, endsAt) {
    const countdown = endsAt ? formatMaintenanceCountdown(endsAt.getTime() - Date.now()) : "";
    let text2 = message.trim() || DEFAULT_MESSAGE;
    if (endsAt && !/\{countdown\}/i.test(text2)) text2 += " Time remaining: {countdown}.";
    return text2.replace(/\{countdown\}/gi, () => countdown).replace(/\{ends_at\}/gi, () => endsAt?.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) ?? "").trim();
  }
  var offsetRules = (height) => [
    `body { padding-top: ${height}px !important; }`,
    `.skinHeader { top: ${height}px !important; }`,
    `.mainDrawer { top: ${height}px !important; }`,
    // Jellyfin 12 Modern Layout: MUI app bar and side drawers are fixed at top:0 too.
    `.MuiAppBar-positionFixed { top: ${height}px !important; }`,
    `.MuiDrawer-paperAnchorLeft, .MuiDrawer-paperAnchorRight { top: ${height}px !important; height: calc(100% - ${height}px) !important; }`,
    ".videoOsdBottom { bottom: 0 !important; }"
  ].join("\n");
  var removeBanner = null;
  var followed = "";
  function followMaintenance(config) {
    const { MaintenanceModeEnabled: on, MaintenanceModeMessage: message, MaintenanceModeEndsAt: endsAt } = config;
    const now = JSON.stringify([on === true, message, endsAt]);
    if (now === followed) return;
    followed = now;
    removeBanner?.();
    if (on === true) injectMaintenanceBanner(typeof message === "string" ? message : "", typeof endsAt === "string" && endsAt ? endsAt : null);
  }
  function injectMaintenanceBanner(message, endsAtIso) {
    if (document.getElementById("je-maintenance-banner")) return;
    const endsAt = endsAtIso && !isNaN(Date.parse(endsAtIso)) ? new Date(endsAtIso) : null;
    if (endsAt && endsAt.getTime() <= Date.now()) return;
    const banner = document.createElement("div");
    banner.id = "je-maintenance-banner";
    banner.style.cssText = [
      "position:fixed",
      "top:0",
      "left:0",
      "right:0",
      "z-index:9990",
      "background:#b71c1c",
      "color:#fff",
      "text-align:center",
      "padding:10px 48px",
      "font-size:14px",
      "font-weight:600",
      "letter-spacing:0.02em",
      "box-shadow:0 2px 8px rgba(0,0,0,0.4)",
      "font-family:inherit"
    ].join(";");
    const label = document.createTextNode(formatMaintenanceText(message, endsAt));
    banner.append(label);
    let appliedHeight = -1;
    const applyOffset = () => {
      const height = banner.isConnected ? banner.offsetHeight : 0;
      if (height === appliedHeight) return;
      appliedHeight = height;
      const id = "je-maintenance-banner-style", existing = document.getElementById(id);
      if (height <= 0) {
        existing?.remove();
        return;
      }
      const style = existing ?? document.head.appendChild(Object.assign(document.createElement("style"), { id }));
      style.textContent = offsetRules(height);
    };
    const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(applyOffset) : null;
    const remove = removeBanner = () => {
      removeBanner = null;
      banner.remove();
      resizeObserver?.disconnect();
      applyOffset();
    };
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.textContent = "×";
    const closeLabel = liveNamespace()?.t?.("awards_close") ?? "";
    closeButton.setAttribute("aria-label", closeLabel && closeLabel !== "awards_close" ? closeLabel : "Close");
    closeButton.style.cssText = "position:absolute;top:0;right:12px;height:100%;background:none;border:0;color:#fff;font-size:22px;cursor:pointer;padding:0 8px;opacity:0.85";
    closeButton.addEventListener("click", remove);
    document.body.appendChild(banner);
    requestAnimationFrame(applyOffset);
    resizeObserver?.observe(banner);
    banner.appendChild(closeButton);
    if (!endsAt) return;
    const tick = setInterval(() => {
      if (!document.body.contains(banner)) {
        clearInterval(tick);
        return;
      }
      if (endsAt.getTime() <= Date.now()) {
        clearInterval(tick);
        remove();
        return;
      }
      label.nodeValue = formatMaintenanceText(message, endsAt);
    }, 15e3);
  }

  // client/src/bootstrap/loader/sign-in-page.ts
  var LOOK_MS = 6e4;
  var LOOK_PAUSE_MS2 = 1e4;
  var publicConfig = (api) => read("/JellyfinEnhanced/public-config", api);
  var imageWanted = false;
  var imageAsked = false;
  function followLoginImage(JE, wanted) {
    if (wanted === imageWanted) return;
    imageWanted = wanted;
    if (imageAsked) {
      if (wanted) JE.initializeLoginImage?.();
      else JE.stopLoginImage?.();
      return;
    }
    imageAsked = true;
    appendScript(client().getUrl(addressOf("extras/login-image.js")), void 0, () => {
      if (!imageWanted) JE.stopLoginImage?.();
    }, () => {
      imageAsked = imageWanted = false;
      console.error("🪼 Jellyfin Enhanced: Failed to load login image script.");
    });
  }
  function followSignInPage(JE, config) {
    followMaintenance(config);
    followLoginImage(JE, config.EnableLoginImage === true);
  }
  function watchSignInPage(JE, signal) {
    let asked3 = Date.now();
    const look = (pause) => {
      const api = client(), server = api.getUrl("/");
      if (!visible() || currentUserId(api) || Date.now() - asked3 < pause) return;
      asked3 = Date.now();
      publicConfig(api).then((config) => {
        if (isRecord(config) && !currentUserId(client()) && server === client().getUrl("/")) followSignInPage(JE, config);
      }).catch(() => {
      });
    };
    const shown = () => {
      if (document.querySelector("#loginPage:not(.hide)") && !currentUserId(client())) keptFor(JE.live, "");
      look(LOOK_PAUSE_MS2);
    };
    shown();
    document.addEventListener("viewshow", shown, { signal });
    document.addEventListener("visibilitychange", () => {
      look(LOOK_PAUSE_MS2);
    }, { signal });
    const timer = setInterval(() => {
      look(LOOK_MS / 2);
    }, LOOK_MS);
    signal.addEventListener("abort", () => {
      clearInterval(timer);
    });
  }

  // client/src/bootstrap/loader/splash.ts
  var HOST_POLL_MS = 50;
  var HOST_POLLS = 1200;
  var asked2 = false;
  function loadSplashScreen(JE, api) {
    if (asked2) return;
    asked2 = true;
    void scriptRan(api.getUrl(addressOf("others/splashscreen.js")), () => !!JE.initializeSplashScreen).then((ran) => {
      if (ran) {
        if (!JE.initialized) JE.initializeSplashScreen?.();
        return;
      }
      asked2 = false;
      console.error("🪼 Jellyfin Enhanced: Failed to load splash screen script.");
    });
  }
  function loadSplashScreenEarly(JE, polls = 0) {
    if (splashIsOff()) return;
    const api = optionalClient();
    if (!api) {
      if (polls < HOST_POLLS) setTimeout(() => loadSplashScreenEarly(JE, polls + 1), HOST_POLL_MS);
      return;
    }
    loadSplashScreen(JE, api);
  }
  function followSplashSetting(JE) {
    if (asked2 || !JE.pluginConfig.EnableCustomSplashScreen || cameLate() && !JE.initialized) return;
    const api = optionalClient();
    if (api) loadSplashScreen(JE, api);
  }

  // client/src/bootstrap/loader/language.ts
  function normalized(language) {
    const wanted = typeof language === "string" ? language.trim() : "", parts = wanted.split("-");
    return parts.length === 1 ? wanted.toLowerCase() : parts.length === 2 ? `${(parts[0] ?? "").toLowerCase()}-${(parts[1] ?? "").toUpperCase()}` : wanted;
  }
  function followDisplayLanguage(JE, userId) {
    const key = `${userId}-language`, seenKey = `JE_language_seen_${userId}`;
    const wanted = normalized(JE.currentSettings?.displayLanguage);
    try {
      const here = localStorage.getItem(key), seen = localStorage.getItem(seenKey);
      const known = !!JE.userConfig.settingsRevision;
      if (known && seen !== wanted) localStorage.setItem(seenKey, wanted);
      if (here === null ? !wanted : here === wanted || !known || seen === null || seen === wanted || here !== seen && wanted === normalized(JE.pluginConfig.DefaultLanguage)) return false;
      localStorage.setItem(key, wanted);
      return true;
    } catch {
      return false;
    }
  }

  // client/src/bootstrap/loader/session-integration.ts
  async function loadTranslations(JE) {
    return await JE.loadTranslations?.() ?? {};
  }
  async function rebootstrapUser({ JE, config, groups, live }, userId, epoch, detail) {
    const session = JE.session;
    if (!session?.isCurrent(epoch)) return;
    try {
      const answer = await config.reloadUserScopedData(userId, () => session.isCurrent(epoch));
      if (answer === void 0) return;
      JE.currentSettings = JE.loadSettings();
      JE.initializeShortcuts();
      if (followDisplayLanguage(JE, userId)) switchHostLanguage();
      await groups.loadNeeded();
      if (!session.isCurrent(epoch)) return;
      if (!groups.startedWith("tags", JE.currentSettings)) reinitializeUserTags(JE);
      if (!groups.startedWith("player", JE.currentSettings)) startFeature(JE, "initializePauseScreen");
      await live.arrived(answer);
      if (!session.isCurrent(epoch)) return;
      followSignInPage(JE, JE.pluginConfig);
      document.dispatchEvent(new CustomEvent("je:user-data-loaded", { detail }));
      console.log("🪼 Jellyfin Enhanced: User switched.");
    } catch (error) {
      console.error("🪼 Jellyfin Enhanced: User switch failed:", error);
    }
  }
  function registerSessionIntegration(dependencies) {
    const { JE, config, live } = dependencies;
    if (!JE.session) {
      console.error("🪼 Jellyfin Enhanced: no session.js, no user switch.");
      return;
    }
    JE.session.onUserChange("plugin-globals", () => {
      live.leaving();
      config.resetUserScopedGlobals();
    });
    document.addEventListener("je:user-changed", (event) => {
      const detail = event instanceof CustomEvent ? event.detail : null;
      if (!isRecord(detail)) return;
      const { userId, epoch } = detail;
      if (typeof userId !== "string" || !userId || typeof epoch !== "number") return;
      setTimeout(() => {
        void rebootstrapUser(dependencies, userId, epoch, detail);
      }, 0);
    });
    JE.session.booted?.();
  }

  // client/src/bootstrap/loader/boot.ts
  var INIT_POLL_INTERVAL_MS = 50;
  var SIGN_IN_POLL_INTERVAL_MS = 10;
  var MAX_MISMATCH_RETRIES = 600;
  var retryPause = (attempt) => Math.min(6e4, 1e3 * 2 ** attempt);
  function hasServerIdMismatch() {
    try {
      const api = optionalClient();
      if (!api) return false;
      const credentials = localStorage.getItem("jellyfin_credentials");
      if (!credentials) return false;
      const parsed = JSON.parse(credentials);
      const servers = isRecord(parsed) ? parsed.Servers : null;
      if (!Array.isArray(servers) || servers.length === 0) return false;
      const currentServerId = api._serverInfo?.Id || (typeof api.serverId === "function" ? api.serverId() : api.serverId);
      if (!currentServerId) return false;
      return !servers.some((server) => isRecord(server) && (server.Id === currentServerId || server.ServerId === currentServerId));
    } catch {
      return false;
    }
  }
  var translationsModule = null;
  function loadTranslationsModule(JE, api = client()) {
    if (!JE.pluginVersion || JE.pluginVersion === "unknown") JE.pluginVersion = scriptTagVersion() || "unknown";
    return translationsModule ?? (translationsModule = scriptRan(api.getUrl(addressOf("enhanced/translations.js")), () => !!JE.loadTranslations).then((ran) => {
      if (ran) return;
      console.error("🪼 Jellyfin Enhanced: Failed to load translations module");
      translationsModule = null;
    }));
  }
  var words = (JE) => loadTranslationsModule(JE).then(() => loadTranslations(JE));
  function prepareComponents({ JE, contracts, identity, groups }, api, bootstrap, had = true) {
    const planned = { ...JE, pluginConfig: { ...bootstrap.PublicConfig }, userConfig: buildUserConfigFromBootstrap(bootstrap.UserSettings, api) };
    const config = createConfigLoader(planned, contracts, identity);
    config.applyPrivateConfig(bootstrap.PrivateConfig);
    config.applyDeliveryPluginFlags(bootstrap);
    return groups.prepare(api, bootstrap, createGroupRules(planned, config.pluginPagesInstalled), had || protectsTitles(bootstrap.PublicConfig, bootstrap.UserSettings.HiddenContent, bootstrap));
  }
  var postersComeFirst = (answer) => showsPosters() && !answer.PublicConfig.EnableCustomSplashScreen && !protectsTitles(answer.PublicConfig, answer.UserSettings.HiddenContent, answer);
  function loadPluginData() {
    const configPromise = publicConfig(client()).catch((error) => {
      console.error("🪼 Jellyfin Enhanced: Failed to fetch public config", error);
      return null;
    });
    const versionPromise = read("/JellyfinEnhanced/version", void 0, "text").catch((error) => {
      console.error("🪼 Jellyfin Enhanced: Failed to fetch version", error);
      return "unknown";
    });
    return Promise.all([configPromise, versionPromise]);
  }
  function injectMetadataIcons(JE, enabled) {
    const link = document.getElementById("metadataIconsCss") ?? Object.assign(document.createElement("link"), { id: "metadataIconsCss", rel: "stylesheet", href: JE.cdn.url("icon-metadata", "public-icon.css") });
    document.documentElement.toggleAttribute("data-je-metadata-icons", enabled);
    if (!enabled) link.remove();
    else if (!link.isConnected) document.head.appendChild(link);
  }
  var TRANSLATIONS_CLEARED_KEY = "JE_translations_cleared_ts";
  async function applyTranslationCacheClear(JE) {
    const serverClear = Number(JE.pluginConfig.ClearTranslationCacheTimestamp) || 0;
    let removedAny = false;
    try {
      if (serverClear <= parseInt(localStorage.getItem(TRANSLATIONS_CLEARED_KEY) || "0", 10)) return;
      console.log(`🪼 Jellyfin Enhanced: Server-triggered translation cache clear (${new Date(serverClear).toISOString()})`);
      for (let index = localStorage.length - 1; index >= 0; index--) {
        const key = localStorage.key(index);
        if (!key || !key.startsWith("JE_translation_")) continue;
        const timestampKey = key.startsWith("JE_translation_ts_") ? key : `JE_translation_ts_${key.slice("JE_translation_".length)}`;
        if (parseInt(localStorage.getItem(timestampKey) || "0", 10) > serverClear) continue;
        localStorage.removeItem(key);
        removedAny = true;
      }
      localStorage.setItem(TRANSLATIONS_CLEARED_KEY, serverClear.toString());
    } catch {
    }
    if (removedAny) JE.translations = await loadTranslations(JE) || {};
  }
  async function loadWords(JE) {
    const words2 = await loadTranslations(JE);
    if (Object.keys(words2).length) JE.translations = words2;
  }
  async function updateWords(JE, { config, settings, user }) {
    const chosen = settings.has("displayLanguage"), language = user || chosen;
    const icons = config.has("UseIcons") || config.has("IconStyle");
    if (!language && !config.has("ClearTranslationCacheTimestamp")) return icons;
    const before = JE.translationsFor + JSON.stringify(JE.translations), userId = currentUserId(client());
    await applyTranslationCacheClear(JE);
    if (language && userId && (followDisplayLanguage(JE, userId) || chosen)) switchHostLanguage();
    await loadWords(JE);
    return icons || JE.translationsFor + JSON.stringify(JE.translations) !== before;
  }
  function createBootDependencies(JE) {
    const identity = createIdentityScope(document);
    const contracts = createBootstrapClient(JE, identity);
    const config = createConfigLoader(JE, contracts, identity);
    const groups = createComponentGroups(JE, config.pluginPagesInstalled);
    return { JE, identity, contracts, config, groups, live: createLiveLoader({ JE, contracts, config, groups, identity, updateWords: (change) => updateWords(JE, change) }) };
  }
  async function recoverSessionChangedDuringBoot(dependencies) {
    const { JE, config } = dependencies;
    const liveUserId = currentUserId(client());
    console.warn("🪼 Jellyfin Enhanced: User changed during boot — reloading user-scoped data.");
    config.resetUserScopedGlobals();
    if (!liveUserId) return null;
    const recoveryEpoch = JE.session?.getEpoch() ?? 0;
    await config.reloadUserScopedData(liveUserId, () => !JE.session || JE.session.isCurrent(recoveryEpoch));
    return liveUserId;
  }
  async function loadBootGroups({ JE, groups }, planned, view) {
    for (let attempt = 0; ; attempt++) {
      try {
        const wordless = () => !Object.keys(JE.translations).length;
        if (wordless()) JE.translations = await words(JE);
        if (wordless() && !await serverAnswers()) throw CORE_UNAVAILABLE;
        return await groups.loadBootGroups(planned, view);
      } catch (error) {
        if (error !== CORE_UNAVAILABLE) throw error;
      }
      JE.hideSplashScreen?.();
      console.warn("🪼 Jellyfin Enhanced: The server does not answer; retrying.");
      await new Promise((resolve) => {
        setTimeout(resolve, retryPause(attempt));
      });
    }
  }
  function protectsTitles(config, hidden, bootstrap) {
    const some = (list) => isRecord(list) && Object.keys(list).length > 0;
    const guarded = bootstrap?.Prefetched.SpoilerBlurSeries;
    return !!config.HiddenContentEnabled && isRecord(hidden) && (some(hidden.Items) || some(hidden.items)) || !!config.SpoilerBlurEnabled && (!guarded || [guarded.Series, guarded.Movies, guarded.Collections, guarded.PendingTmdb].some(some));
  }
  function createInitializer(dependencies) {
    const { JE, identity, contracts, config, groups, live } = dependencies;
    let mismatchRetryCount = 0;
    let configRetryCount = 0;
    const retry = () => {
      setTimeout(() => {
        void initialize();
      }, INIT_POLL_INTERVAL_MS);
    };
    async function initialize() {
      if (hasServerIdMismatch()) {
        mismatchRetryCount++;
        if (mismatchRetryCount >= MAX_MISMATCH_RETRIES) {
          console.warn("🪼 Jellyfin Enhanced: Server ID mismatch detected - stopping to allow re-authentication");
          JE.hideSplashScreen?.();
          return;
        }
        retry();
        return;
      }
      const api = optionalClient();
      let userId = api ? currentUserId(api) : null;
      if (!api || !userId) {
        if (contracts.awaitsSignIn()) setTimeout(() => {
          void initialize();
        }, SIGN_IN_POLL_INTERVAL_MS);
        else retry();
        return;
      }
      mismatchRetryCount = 0;
      live.listen();
      const firstView = watchFirstView();
      try {
        const bootIdentity = identity.key(api);
        const unchanged = () => bootIdentity === identity.key(client());
        let planned = null;
        const wording = words(JE);
        const drawing = () => {
          if (userId && unchanged()) live.awaited(userId);
        };
        if (firstView && showsPosters()) void firstView.rowsDue.then(drawing);
        else setTimeout(drawing);
        const bootstrap = await contracts.getBootstrap(userId).then(async (answer) => {
          if (unchanged()) {
            live.answered(answer);
            hideEarly(JE, answer, unchanged);
            if (firstView && postersComeFirst(answer)) {
              firstView.allowPictures(unchanged);
              await firstView.posters;
            }
          }
          if (unchanged()) planned = prepareComponents(dependencies, api, answer);
          return answer;
        }).catch((error) => {
          console.warn("🪼 Jellyfin Enhanced: Bootstrap request failed, falling back to individual requests.", error);
          return null;
        });
        const translations2 = await wording;
        if (!unchanged()) {
          retry();
          return;
        }
        if (bootstrap) {
          JE.pluginConfig = { ...bootstrap.PublicConfig };
          JE.pluginVersion = bootstrap.Version || "unknown";
        } else {
          const [publicConfig2, version] = await loadPluginData();
          if (!unchanged()) {
            retry();
            return;
          }
          if (!isRecord(publicConfig2)) {
            setTimeout(() => {
              void initialize();
            }, retryPause(configRetryCount++));
            return;
          }
          JE.pluginConfig = publicConfig2;
          JE.pluginVersion = typeof version === "string" && version ? version : "unknown";
        }
        config.applyActiveStreamsAnswer(bootstrap);
        JE.translations = translations2;
        if (bootstrap) config.applyPrivateConfig(bootstrap.PrivateConfig);
        else await config.loadPrivateConfig();
        if (bootstrap) config.applyDeliveryPluginFlags(bootstrap);
        else await config.loadDeliveryPluginFlags();
        await applyTranslationCacheClear(JE);
        const metadataIcons = () => {
          injectMetadataIcons(JE, !!JE.pluginConfig.MetadataIconsEnabled);
        };
        metadataIcons();
        JE.live?.feature({ name: "metadata-icons", config: ["MetadataIconsEnabled"], apply: metadataIcons });
        const signInPage = () => {
          followSignInPage(JE, JE.pluginConfig);
        };
        signInPage();
        JE.live?.feature({ name: "sign-in-page", config: ["EnableLoginImage", "MaintenanceMode*"], apply: signInPage });
        followPluginMenus(JE, config.pluginPagesInstalled, live.outdated);
        if (!unchanged()) {
          retry();
          return;
        }
        const loadedUserConfig = bootstrap ? buildUserConfigFromBootstrap(bootstrap.UserSettings) : await fetchUserScopedConfig(userId, contracts, identity);
        if (!loadedUserConfig || !unchanged()) {
          retry();
          return;
        }
        JE.userConfig = loadedUserConfig;
        JE.initializeSplashScreen?.();
        followSplashSetting(JE);
        JE.live?.feature({ name: "splash-script", config: ["EnableCustomSplashScreen"], apply: () => {
          followSplashSetting(JE);
        } });
        let view = protectsTitles(JE.pluginConfig, JE.userConfig.hiddenContent, bootstrap) ? null : firstView;
        view?.allowPictures(unchanged);
        await groups.setGroups(bootstrap);
        await loadBootGroups(dependencies, planned, view);
        console.log("🪼 Jellyfin Enhanced: Component scripts loaded.");
        if (JE.pluginConfig.BookmarksEnabled) aliasNamespace(JE);
        registerSessionIntegration(dependencies);
        if (!unchanged()) {
          userId = await recoverSessionChangedDuringBoot(dependencies);
          view = null;
          firstView?.allowPictures(() => false);
          groups.forgetBookmarkPlan();
        }
        JE.currentSettings = JE.loadSettings();
        JE.initializeShortcuts();
        if (userId && followDisplayLanguage(JE, userId)) {
          switchHostLanguage();
          await loadWords(JE);
        }
        groups.installLazyExports();
        startFeature(JE, "themer.init");
        window.addEventListener("beforeunload", () => {
          JE._cacheManager.forceSave();
        });
        await groups.startLoadedFeatures(view);
        firstView?.over();
        await groups.watchTriggers();
        console.log("🪼 Jellyfin Enhanced: All components initialized successfully.");
        JE.initialized = true;
        JE.hideSplashScreen?.();
        followSplashSetting(JE);
        live.start(bootstrap);
      } catch (error) {
        console.error("🪼 Jellyfin Enhanced: CRITICAL INITIALIZATION FAILURE:", error);
        JE.hideSplashScreen?.();
      } finally {
        firstView?.over();
      }
    }
    return initialize;
  }

  // client/src/host/tab-bar-host.ts
  function elementUpgrades() {
    const host = window;
    return host.CustomElements;
  }

  // client/src/bootstrap/loader/early.ts
  var HOST_POLL_MS2 = 50;
  function registerWholePixelProperties() {
    if (navigator.vendor !== "Google Inc.") return;
    for (const name of ["--je-snap-x", "--je-snap-y", "--je-band-left"]) {
      try {
        CSS.registerProperty({ name, syntax: "*", inherits: false });
      } catch {
      }
    }
  }
  function letLaterTabsWait() {
    const elements = elementUpgrades();
    const upgrade = elements?.upgradeSubtree;
    if (!elements || !upgrade) return;
    elements.upgradeSubtree = (root, attached) => {
      upgrade.call(elements, root, attached);
      const bar = root.querySelector('[is="emby-tabs"]');
      const select = bar?.selectedIndex;
      if (!bar || !select) return;
      elements.upgradeSubtree = upgrade;
      const bars = Object.getPrototypeOf(bar);
      bars.selectedIndex = function(index, ...rest) {
        if (index == null || this.querySelectorAll(".emby-tab-button")[index]) return select.call(this, index, ...rest);
        this.selectedTabIndex = index;
        return void 0;
      };
    };
  }
  async function prepareForSignIn({ JE, contracts, groups }, publicConfig2) {
    const api = client();
    void contracts.loadBootstrapContract().catch(() => {
    });
    prefetchTranslations(JE, api);
    const [ComponentScripts, file] = await Promise.all(["component-scripts", "component-groups"].map((name) => read(addressOf(`${name}.json`), api)));
    if (currentUserId(api) || !isRecord(file)) return;
    groups.prepare(api, { ComponentScripts, ComponentGroups: file.groups }, createGroupRules({ ...JE, pluginConfig: publicConfig2 }, () => null));
  }
  function prefetchTranslations(JE, api) {
    void loadTranslationsModule(JE, api).then(() => {
      JE.loadTranslations?.prefetch?.(api);
    });
  }
  function loadLoginImageEarly(dependencies, early) {
    const { JE, contracts, live } = dependencies;
    const api = optionalClient();
    if (!api) {
      setTimeout(() => loadLoginImageEarly(dependencies, early), HOST_POLL_MS2);
      return;
    }
    const fetchPublicConfig = async () => {
      const config = await publicConfig(api);
      if (isRecord(config) && !currentUserId(client())) prepareForSignIn(dependencies, config).catch(() => {
      });
      return config;
    };
    const userId = currentUserId(api);
    const server = api.getUrl("/");
    const bootstrap = userId && !hasServerIdMismatch() ? contracts.getBootstrap(userId) : early;
    const configPromise = bootstrap?.then((answer) => answer.PublicConfig).catch(() => fetchPublicConfig()) ?? fetchPublicConfig();
    configPromise.then((config) => {
      if (server !== client().getUrl("/") || !isRecord(config)) return;
      followSignInPage(JE, config);
    }).catch(() => {
      console.warn("🪼 Jellyfin Enhanced: Failed to fetch public config");
    });
    watchSignInPage(JE, live.signal);
  }

  // client/src/bootstrap/loader/ask-ahead.ts
  var KEEP_MS2 = 1e4;
  var FIRST_QUESTION = "/System/Info/Public";
  function askAhead(base, userId, token, onlyAddress) {
    const { fetch: ask, setTimeout: wait } = window, since = Date.now();
    const headers = { Accept: "application/json", Authorization: `MediaBrowser Token="${encodeURIComponent(token)}"` };
    const answers2 = new Map([FIRST_QUESTION, "/System/Info", `/Users/${userId}`].map((path) => [base + path, ask(base + path, { headers })]));
    answers2.forEach((answer) => {
      answer.catch(() => {
      });
    });
    const user = answers2.get(`${base}/Users/${userId}`).then((answer) => answer.clone());
    const give = (input, init) => {
      const url = String(input), answer = answers2.get(url), asks = () => ask.call(window, input, init);
      const open = url.endsWith(FIRST_QUESTION);
      if (!answer || Date.now() - since > KEEP_MS2 || (init?.method ?? "GET") !== "GET" || !(open || [new Headers(init?.headers).get("Authorization"), localStorage.getItem("jellyfin_credentials")].every((has) => has?.includes(token)))) return asks();
      if (!open) answers2.delete(url);
      return answer.then((good) => good.ok && good.headers.get("Content-Type")?.includes("json") ? good.clone() : asks(), asks);
    };
    const start2 = ((run, ms, ...rest) => {
      if (ms === 100 && String(run).includes(FIRST_QUESTION)) {
        ms = 0;
        if (window.setTimeout === start2) window.setTimeout = wait;
      }
      return wait(run, ms, ...rest);
    });
    window.fetch = give;
    if (onlyAddress) window.setTimeout = start2;
    wait(() => {
      answers2.clear();
      if (window.fetch === give) window.fetch = ask;
      if (window.setTimeout === start2) window.setTimeout = wait;
    }, KEEP_MS2);
    return user;
  }

  // client/src/bootstrap/loader/stored-session.ts
  function storedSessionClient() {
    try {
      const base = scriptServerUrl();
      if (!base || localStorage.getItem("enableAutoLogin") === "false") return null;
      const saved = JSON.parse(localStorage.getItem("jellyfin_credentials") || "null");
      const servers = isRecord(saved) && Array.isArray(saved.Servers) ? saved.Servers : [];
      const [server] = servers.filter(isRecord).filter((entry) => entry.ManualAddress === base || entry.LocalAddress === base).sort((a, b) => (Number(b.DateLastAccessed) || 0) - (Number(a.DateLastAccessed) || 0));
      const { Id: serverId, UserId: userId, AccessToken: token } = server ?? {};
      if (typeof serverId !== "string" || typeof userId !== "string" || typeof token !== "string" || !serverId || !userId || !token) return null;
      const getUrl = (path) => base + path;
      const ajax = async ({ url, dataType }) => {
        const response = await fetch(url, { headers: { Accept: "application/json", Authorization: `MediaBrowser Token="${encodeURIComponent(token)}"` } });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return dataType === "json" ? response.json() : response.text();
      };
      const user = askAhead(base, userId, token, server?.manualAddressOnly === true);
      return {
        ajax,
        getUrl,
        serverId,
        getCurrentUserId: () => userId,
        accessToken: () => token,
        getCurrentUser: async () => {
          const answer = await user;
          if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
          return answer.clone().json();
        }
      };
    } catch {
      return null;
    }
  }

  // client/src/bootstrap/loader/entry.ts
  var build = broughtIntoOldPage();
  if (build) renewPage(build);
  else start();
  function start() {
    installReplaceChildren();
    letLaterTabsWait();
    const dependencies = createBootDependencies(createNamespace());
    const stored = storedSessionClient();
    const early = stored && dependencies.contracts.requestEarly(stored);
    registerWholePixelProperties();
    if (!cameLate()) loadSplashScreenEarly(dependencies.JE);
    loadLoginImageEarly(dependencies, early);
    if (stored && early) {
      prefetchTranslations(dependencies.JE, stored);
      early.then((bootstrap) => {
        prepareComponents(dependencies, stored, bootstrap, scriptWasCached());
      }).catch(() => {
      });
    }
    void createInitializer(dependencies)();
  }
})();
})();
//# sourceMappingURL=plugin.js.map
