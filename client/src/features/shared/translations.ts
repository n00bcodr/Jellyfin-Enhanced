import { decodeTranslations, type LocaleResult } from './locale-domain';
import type { TranslationsBridge, SharedClient } from './host';
export function createTranslations(JE: TranslationsBridge, api: () => SharedClient) {


    function storageGet(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
    // Firefox with no configured locale reports navigator.language "undefined", which jellyfin-web copies to <html lang>.
    const isLanguageTag = (code: string | null): code is string => !!code && /^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/i.test(code);
    const CACHE_DURATION = 24 * 60 * 60 * 1000; // 24 hours in milliseconds

    /**
     * The names of JE's files that speak a language, nearest first (the server's rule for words in posters: Shared/Text/LocaleFiles.cs).
     * Bokmål and Nynorsk share the one Norwegian file. Chinese goes by its script: Taiwan and Macau write as Hong Kong does.
     * en.json is written in American English and en-US.json, Weblate's copy of it, says nothing else (core-translations.test.mjs
     * watches that), so only British English asks for a file of its own beside it.
     */
    function filesFor(code: string): string[] {
        const [language = ''] = code.split('-');
        if (language === 'nb' || language === 'nn') return ['no'];
        if (language === 'en' && code !== 'en-GB') return ['en'];
        if (language === 'zh') return /-(?:hant|tw|hk|mo)(?:-|$)/i.test(code) ? ['zh-HK', 'zh-CN'] : ['zh-CN', 'zh-HK'];
        return [code, language];
    }

    /** en-gb is en-GB; a longer code only gets its language in small letters. */
    function normalizeLangCode(code: string): string {
        // Jellyfin's list has a few with an underscore (es_419).
        const [language = '', ...rest] = code.split(/[-_]/);
        return [language.toLowerCase(), ...rest.map(part => rest.length > 1 ? part : part.toUpperCase())].join('-');
    }

    const buildLanguageChain = (language: string): string[] => [...new Set([...filesFor(normalizeLangCode(language)), 'en'])].filter(Boolean);

    async function getPluginVersion() {
        let pluginVersion = JE?.pluginVersion;
        if (pluginVersion && pluginVersion !== 'unknown') return pluginVersion;

        try {
            const versionResponse = await fetch(api().getUrl('/JellyfinEnhanced/version'));
            if (versionResponse.ok) {
                pluginVersion = await versionResponse.text();
                
                return pluginVersion;
            }
        } catch (e) {
            console.warn('🪼 Jellyfin Enhanced: Failed to fetch plugin version', e);
        }

        return 'unknown';
    }

    function cleanOldTranslationCache(pluginVersion: string) {
        try {
            for (let i = localStorage.length - 1; i >= 0; i--) {
                const key = localStorage.key(i);
                if (key?.startsWith('JE_translation_') && !key.endsWith(`_${pluginVersion}`)) {
                    localStorage.removeItem(key);
                    console.log(`🪼 Jellyfin Enhanced: Removed old translation cache: ${key}`);
                }
            }
        } catch (e) {
            console.warn('🪼 Jellyfin Enhanced: Failed to clean up old translation caches', e);
        }
    }

    /** The plugin's own file for a language, asked for once more when the connection or the server failed, or a proxy sent its own page, which the browser may have kept. */
    async function fetchLocale(code: string): Promise<Response> {
        const url = api().getUrl(`/JellyfinEnhanced/locales/${code}.json`);
        let reason: unknown;
        try {
            const response = await fetch(url);
            if (response.status < 500 && !(response.ok && response.headers?.get('content-type')?.includes('html'))) return response;
            reason = response.status;
        } catch (error) {
            reason = error;
        }
        console.warn(`🪼 Jellyfin Enhanced: Translations for ${code} failed, trying once more:`, reason);
        return fetch(url, { cache: 'reload' });
    }

    /** What this browser keeps under a name for a day, read by `decode`; null when there is nothing, or nothing usable. */
    function fromCache<T>(name: string, pluginVersion: string, decode: (kept: unknown) => T): T | null {
        const kept = storageGet(`JE_translation_${name}_${pluginVersion}`);
        const age = Date.now() - parseInt(storageGet(`JE_translation_ts_${name}_${pluginVersion}`) || '', 10);
        if (!kept || !(age >= 0 && age < CACHE_DURATION)) return null;
        console.log(`🪼 Jellyfin Enhanced: Using cached translations for ${name} (age: ${Math.round(age / 1000 / 60)} minutes)`);
        try {
            return decode(JSON.parse(kept));
        } catch (e) {
            console.warn('🪼 Jellyfin Enhanced: Failed to parse cached translations', e);
            return null;
        }
    }

    function toCache(name: string, pluginVersion: string, strings: unknown): void {
        try {
            localStorage.setItem(`JE_translation_${name}_${pluginVersion}`, JSON.stringify(strings));
            localStorage.setItem(`JE_translation_ts_${name}_${pluginVersion}`, Date.now().toString());
        } catch (storageError) {
            console.warn('🪼 Jellyfin Enhanced: Failed to cache translations (localStorage full?)', storageError);
        }
    }

    /**
     * A language completed with the English strings, as pages use it. It is kept as one dictionary: reading two of some 2,000
     * strings and putting them together again stood in front of Jellyfin's first view on every page.
     */
    interface Complete extends LocaleResult { fromEnglish: Set<string> | null }
    const completeName = (code: string): string => `${code}+en`;
    function decodeComplete(kept: unknown): Complete {
        const { usedLang, fromEnglish, translations } = Object(kept) as Record<string, unknown>;
        if (typeof usedLang !== 'string' || (fromEnglish !== null && !Array.isArray(fromEnglish))) throw new Error('Invalid locale dictionary');
        return { usedLang, fromEnglish: fromEnglish && new Set(fromEnglish.map(String)), translations: decodeTranslations(translations) };
    }

    /** A language's strings from this browser's cache or the plugin; null when JE has no file for it. English is kept as it is, for pages in English only: completed under another language it would count as fresh again. */
    async function tryLoadSingleLanguage(code: string, pluginVersion: string, keep: boolean): Promise<LocaleResult | null> {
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

    /**
     * Fill the gaps of a non-English locale with the bundled English strings.
     * Weblate adds new keys to the other locales (en-GB included) only after a
     * release, so without this a key added in the same release shows up raw.
     * The locale's own strings always win; only missing keys come from English.
     * @param {{translations: Object, usedLang: string}} result - A loaded locale.
     * @param {Promise<{translations: Object, usedLang: string}|null>} loading - The English locale, on its way.
     * @returns {Promise<Object>} The merged translations.
     */
    async function withEnglishFallback(result: LocaleResult, loading: Promise<LocaleResult | null>): Promise<Complete> {
        // JE.t picks plural forms by the language a string is written in (see plugin.js).
        let fromEnglish: Set<string> | null = null;
        if (result.usedLang === 'en') return {translations: result.translations, usedLang: result.usedLang, fromEnglish};
        try {
            const english = await loading;
            if (english && english.translations) {
                fromEnglish = new Set(Object.keys(english.translations).filter((key) => !Object.prototype.hasOwnProperty.call(result.translations, key)));
                return {translations: {...english.translations, ...result.translations}, usedLang: result.usedLang, fromEnglish};
            }
        } catch (e) {
            console.warn('🪼 Jellyfin Enhanced: English fallback strings unavailable', e);
        }
        return {translations: result.translations, usedLang: result.usedLang, fromEnglish};
    }

    /** Jellyfin's language for the signed-in user of `host`. */
    function languageOf(host: SharedClient): string {
        const userId = host.getCurrentUserId();
        const storedLang = userId ? storageGet(`${userId}-language`) : null;
        // Fall back to the HTML lang attribute set by Jellyfin's web client.
        // This covers the login page, and the Android app and other clients where the
        // localStorage key may not exist but Jellyfin has already resolved the user's
        // preferred language from server-side settings.
        const docLang = document.documentElement.lang;
        return isLanguageTag(storedLang) ? normalizeLangCode(storedLang) : isLanguageTag(docLang) ? normalizeLangCode(docLang) : 'en';
    }

    /** The strings for the signed-in user of `host`, which is the live client except in prefetch. */
    const load = async function(host: SharedClient): Promise<Complete> {
        try {
            const pluginVersion = await getPluginVersion();

            const lang = languageOf(host);

            cleanOldTranslationCache(pluginVersion);

            const langCodes = buildLanguageChain(lang);
            const complete = langCodes[0] === 'en' ? null : fromCache(completeName(lang), pluginVersion, decodeComplete);
            if (complete) return complete;
            const requests = new Map<string, Promise<LocaleResult | null>>();
            const ask = (code: string): Promise<LocaleResult | null> => {
                const request = requests.get(code) ?? tryLoadSingleLanguage(code, pluginVersion, langCodes[0] === 'en');
                request.catch(() => { /* Reported when the strings are needed. */ });
                requests.set(code, request);
                return request;
            };
            // Every other locale is completed with the English strings, so both are asked for at once.
            if (langCodes[0]) void ask(langCodes[0]);
            void ask('en');
            let failed = false;
            for (const code of langCodes) {
                try {
                    const result = await ask(code);
                    if (result && result.translations) {
                        const strings = await withEnglishFallback(result, ask('en'));
                        // Not where one of the files only did not come this time: the next page asks for it again.
                        if (langCodes[0] !== 'en' && !failed && (strings.fromEnglish || strings.usedLang === 'en')) {
                            toCache(completeName(lang), pluginVersion, { ...strings, fromEnglish: strings.fromEnglish && [...strings.fromEnglish] });
                        }
                        return strings;
                    }
                } catch (e) {
                    failed = true;
                    console.warn(`🪼 Jellyfin Enhanced: Failed to load translations for ${code}`, e);
                }
            }

            console.error('🪼 Jellyfin Enhanced: Failed to load translations from any source');
            return {translations: {}, usedLang: 'en', fromEnglish: null};
        } catch (error) {
            console.error('🪼 Jellyfin Enhanced: Failed to load translations:', error);
            return {translations: {}, usedLang: 'en', fromEnglish: null};
        }
    };

let sequence = 0;
let latest: Promise<Record<string, string>> | undefined;
/** What was loaded ahead for the session the host was about to restore, and what that was decided from. */
let ahead: { session: string; preferences: string; strings: ReturnType<typeof load> } | null = null;
function identity(host = api()): string {
 return JSON.stringify([host.getCurrentUserId(), typeof host.serverId === 'function' ? host.serverId() : host.serverId, host.accessToken?.(), document.documentElement.lang]);
}
/** Load the strings of a session that is about to be restored; the next loadTranslations() takes them if it is that one. */
function prefetch(host: SharedClient): void {
 ahead = { session: identity(host), preferences: languagePreferences(), strings: load(host) };
}
function loadTranslations(): Promise<Record<string, string>> {
 const serial = ++sequence;
 const captured = identity();
 JE.session?.checkNow?.('shared-translations');
 const lease = JE.session?.createLease?.();
 const preferences = languagePreferences();
 const started = ahead?.session === captured && ahead.preferences === preferences ? ahead.strings : null;
 ahead = null;
 // Nothing loaded ahead (the server was away for a moment) is not an answer: ask again.
 const strings = started?.then(result => Object.keys(result.translations).length ? result : load(api())) ?? load(api());
 const pending = strings.then(result => {
  if (serial !== sequence && latest) return latest;
  if (captured !== identity() || preferences !== languagePreferences() || (lease && !lease.isCurrent())) return loadTranslations();
  JE.translationsLang = result.usedLang;
  JE.translationsFor = languageOf(api());
  JE.translationsFromEnglish = result.fromEnglish;
  return result.translations;
 });
 latest = pending;
 return pending;
}
function languagePreferences(): string {
 try {
  const values: [string,string | null][] = [];
  for (let i = 0; i < localStorage.length; i++) {
   const key = localStorage.key(i);
   if (key?.endsWith('-language')) values.push([key, storageGet(key)]);
  }
  return JSON.stringify(values.sort(([a],[b]) => a.localeCompare(b)));
 } catch { return ''; }
}
return Object.assign(loadTranslations, { prefetch });
}
