(() => {
"use strict";
(() => {
  // client/src/features/shared/locale-domain.ts
  function isTranslations(value) {
    for (const key of Object.keys(value)) {
      if (typeof Reflect.get(value, key) !== "string") throw new Error(`Invalid translation: ${key}`);
    }
    return true;
  }
  function decodeTranslations(value) {
    if (!value || typeof value !== "object" || Array.isArray(value) || !isTranslations(value)) throw new Error("Invalid locale dictionary");
    return value;
  }

  // client/src/features/shared/translations.ts
  function createTranslations(JE2, api) {
    function storageGet(key) {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    }
    const isLanguageTag = (code) => !!code && /^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/i.test(code);
    const CACHE_DURATION = 24 * 60 * 60 * 1e3;
    function filesFor(code) {
      const [language = ""] = code.split("-");
      if (language === "nb" || language === "nn") return ["no"];
      if (language === "en" && code !== "en-GB") return ["en"];
      if (language === "zh") return /-(?:hant|tw|hk|mo)(?:-|$)/i.test(code) ? ["zh-HK", "zh-CN"] : ["zh-CN", "zh-HK"];
      return [code, language];
    }
    function normalizeLangCode(code) {
      const [language = "", ...rest] = code.split(/[-_]/);
      return [language.toLowerCase(), ...rest.map((part) => rest.length > 1 ? part : part.toUpperCase())].join("-");
    }
    const buildLanguageChain = (language) => [.../* @__PURE__ */ new Set([...filesFor(normalizeLangCode(language)), "en"])].filter(Boolean);
    async function getPluginVersion() {
      let pluginVersion = JE2?.pluginVersion;
      if (pluginVersion && pluginVersion !== "unknown") return pluginVersion;
      try {
        const versionResponse = await fetch(api().getUrl("/JellyfinEnhanced/version"));
        if (versionResponse.ok) {
          pluginVersion = await versionResponse.text();
          return pluginVersion;
        }
      } catch (e) {
        console.warn("🪼 Jellyfin Enhanced: Failed to fetch plugin version", e);
      }
      return "unknown";
    }
    function cleanOldTranslationCache(pluginVersion) {
      try {
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const key = localStorage.key(i);
          if (key?.startsWith("JE_translation_") && !key.endsWith(`_${pluginVersion}`)) {
            localStorage.removeItem(key);
            console.log(`🪼 Jellyfin Enhanced: Removed old translation cache: ${key}`);
          }
        }
      } catch (e) {
        console.warn("🪼 Jellyfin Enhanced: Failed to clean up old translation caches", e);
      }
    }
    async function fetchLocale(code) {
      const url = api().getUrl(`/JellyfinEnhanced/locales/${code}.json`);
      let reason;
      try {
        const response = await fetch(url);
        if (response.status < 500 && !(response.ok && response.headers?.get("content-type")?.includes("html"))) return response;
        reason = response.status;
      } catch (error) {
        reason = error;
      }
      console.warn(`🪼 Jellyfin Enhanced: Translations for ${code} failed, trying once more:`, reason);
      return fetch(url, { cache: "reload" });
    }
    function fromCache(name, pluginVersion, decode) {
      const kept = storageGet(`JE_translation_${name}_${pluginVersion}`);
      const age = Date.now() - parseInt(storageGet(`JE_translation_ts_${name}_${pluginVersion}`) || "", 10);
      if (!kept || !(age >= 0 && age < CACHE_DURATION)) return null;
      console.log(`🪼 Jellyfin Enhanced: Using cached translations for ${name} (age: ${Math.round(age / 1e3 / 60)} minutes)`);
      try {
        return decode(JSON.parse(kept));
      } catch (e) {
        console.warn("🪼 Jellyfin Enhanced: Failed to parse cached translations", e);
        return null;
      }
    }
    function toCache(name, pluginVersion, strings) {
      try {
        localStorage.setItem(`JE_translation_${name}_${pluginVersion}`, JSON.stringify(strings));
        localStorage.setItem(`JE_translation_ts_${name}_${pluginVersion}`, Date.now().toString());
      } catch (storageError) {
        console.warn("🪼 Jellyfin Enhanced: Failed to cache translations (localStorage full?)", storageError);
      }
    }
    const completeName = (code) => `${code}+en`;
    function decodeComplete(kept) {
      const { usedLang, fromEnglish, translations } = Object(kept);
      if (typeof usedLang !== "string" || fromEnglish !== null && !Array.isArray(fromEnglish)) throw new Error("Invalid locale dictionary");
      return { usedLang, fromEnglish: fromEnglish && new Set(fromEnglish.map(String)), translations: decodeTranslations(translations) };
    }
    async function tryLoadSingleLanguage(code, pluginVersion, keep) {
      const cached = keep ? fromCache(code, pluginVersion, decodeTranslations) : null;
      if (cached) return { translations: cached, usedLang: code };
      console.log(`🪼 Jellyfin Enhanced: Loading translations for ${code}...`);
      const response = await fetchLocale(code);
      if (response.status === 404) {
        console.log(`🪼 Jellyfin Enhanced: There are no translations for ${code}`);
        return null;
      }
      if (!response.ok) throw new Error(`Translations for ${code} failed with status ${response.status}`);
      const translations = decodeTranslations(await response.json());
      if (keep) toCache(code, pluginVersion, translations);
      return { translations, usedLang: code };
    }
    async function withEnglishFallback(result, loading) {
      let fromEnglish = null;
      if (result.usedLang === "en") return { translations: result.translations, usedLang: result.usedLang, fromEnglish };
      try {
        const english = await loading;
        if (english && english.translations) {
          fromEnglish = new Set(Object.keys(english.translations).filter((key) => !Object.prototype.hasOwnProperty.call(result.translations, key)));
          return { translations: { ...english.translations, ...result.translations }, usedLang: result.usedLang, fromEnglish };
        }
      } catch (e) {
        console.warn("🪼 Jellyfin Enhanced: English fallback strings unavailable", e);
      }
      return { translations: result.translations, usedLang: result.usedLang, fromEnglish };
    }
    function languageOf(host) {
      const userId = host.getCurrentUserId();
      const storedLang = userId ? storageGet(`${userId}-language`) : null;
      const docLang = document.documentElement.lang;
      return isLanguageTag(storedLang) ? normalizeLangCode(storedLang) : isLanguageTag(docLang) ? normalizeLangCode(docLang) : "en";
    }
    const load = async function(host) {
      try {
        const pluginVersion = await getPluginVersion();
        const lang = languageOf(host);
        cleanOldTranslationCache(pluginVersion);
        const langCodes = buildLanguageChain(lang);
        const complete = langCodes[0] === "en" ? null : fromCache(completeName(lang), pluginVersion, decodeComplete);
        if (complete) return complete;
        const requests = /* @__PURE__ */ new Map();
        const ask = (code) => {
          const request = requests.get(code) ?? tryLoadSingleLanguage(code, pluginVersion, langCodes[0] === "en");
          request.catch(() => {
          });
          requests.set(code, request);
          return request;
        };
        if (langCodes[0]) void ask(langCodes[0]);
        void ask("en");
        let failed = false;
        for (const code of langCodes) {
          try {
            const result = await ask(code);
            if (result && result.translations) {
              const strings = await withEnglishFallback(result, ask("en"));
              if (langCodes[0] !== "en" && !failed && (strings.fromEnglish || strings.usedLang === "en")) {
                toCache(completeName(lang), pluginVersion, { ...strings, fromEnglish: strings.fromEnglish && [...strings.fromEnglish] });
              }
              return strings;
            }
          } catch (e) {
            failed = true;
            console.warn(`🪼 Jellyfin Enhanced: Failed to load translations for ${code}`, e);
          }
        }
        console.error("🪼 Jellyfin Enhanced: Failed to load translations from any source");
        return { translations: {}, usedLang: "en", fromEnglish: null };
      } catch (error) {
        console.error("🪼 Jellyfin Enhanced: Failed to load translations:", error);
        return { translations: {}, usedLang: "en", fromEnglish: null };
      }
    };
    let sequence = 0;
    let latest;
    let ahead = null;
    function identity(host = api()) {
      return JSON.stringify([host.getCurrentUserId(), typeof host.serverId === "function" ? host.serverId() : host.serverId, host.accessToken?.(), document.documentElement.lang]);
    }
    function prefetch(host) {
      ahead = { session: identity(host), preferences: languagePreferences(), strings: load(host) };
    }
    function loadTranslations() {
      const serial = ++sequence;
      const captured = identity();
      JE2.session?.checkNow?.("shared-translations");
      const lease = JE2.session?.createLease?.();
      const preferences = languagePreferences();
      const started = ahead?.session === captured && ahead.preferences === preferences ? ahead.strings : null;
      ahead = null;
      const strings = started?.then((result) => Object.keys(result.translations).length ? result : load(api())) ?? load(api());
      const pending = strings.then((result) => {
        if (serial !== sequence && latest) return latest;
        if (captured !== identity() || preferences !== languagePreferences() || lease && !lease.isCurrent()) return loadTranslations();
        JE2.translationsLang = result.usedLang;
        JE2.translationsFor = languageOf(api());
        JE2.translationsFromEnglish = result.fromEnglish;
        return result.translations;
      });
      latest = pending;
      return pending;
    }
    function languagePreferences() {
      try {
        const values = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key?.endsWith("-language")) values.push([key, storageGet(key)]);
        }
        return JSON.stringify(values.sort(([a], [b]) => a.localeCompare(b)));
      } catch {
        return "";
      }
    }
    return Object.assign(loadTranslations, { prefetch });
  }

  // client/src/features/shared/host.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize first");
    return host.JellyfinEnhanced;
  }
  function client() {
    const host = window;
    if (!host.ApiClient) throw new Error("Jellyfin ApiClient unavailable");
    return host.ApiClient;
  }

  // client/src/features/shared/translations-entry.ts
  var JE = bridge();
  if (!JE.loadTranslations) JE.loadTranslations = createTranslations(JE, client);
})();
})();
//# sourceMappingURL=translations.js.map
