/** The interface's language: chosen in JE's settings, kept by Jellyfin in this browser, and the same on each of the user's devices. */
import type { LoaderNamespace } from '../../host/bootstrap-pages-host';

function normalized(language: unknown): string {
    const wanted = typeof language === 'string' ? language.trim() : '', parts = wanted.split('-');
    return parts.length === 1 ? wanted.toLowerCase() : parts.length === 2 ? `${(parts[0] ?? '').toLowerCase()}-${(parts[1] ?? '').toUpperCase()}` : wanted;
}

/**
 * Take the language of the user's settings over into this browser, where Jellyfin and JE read it; whether it is another one
 * now. What was chosen last counts: a choice made since in Jellyfin's own settings here stays until the one in JE's settings
 * changes again, and it stays as well when only the administrator's default does.
 */
export function followDisplayLanguage(JE: LoaderNamespace, userId: string): boolean {
    const key = `${userId}-language`, seenKey = `JE_language_seen_${userId}`;
    const wanted = normalized(JE.currentSettings?.displayLanguage);
    try {
        const here = localStorage.getItem(key), seen = localStorage.getItem(seenKey);
        // Without the user's document (it could not be read, or is on its way) there is no choice to remember.
        const known = !!JE.userConfig.settingsRevision;
        if (known && seen !== wanted) localStorage.setItem(seenKey, wanted);
        if (here === null ? !wanted : here === wanted || !known || seen === null || seen === wanted
            || (here !== seen && wanted === normalized(JE.pluginConfig.DefaultLanguage))) return false;
        localStorage.setItem(key, wanted);
        return true;
    } catch { return false; } // No storage: Jellyfin keeps no language then either.
}
