import { apiClient, type SeerrDetailsBridge } from '../../host-details';

const STORAGE_KEY = 'JE_tv_clip_auto_next';

/** The last users' choices since the page loaded, for a browser that refuses storage. */
const MAX_REMEMBERED = 20;
const chosen = new Map<string, boolean>();

/** Whether the next trailer plays by itself: on until the user turns it off, remembered per user on this device. */
export interface AutoNextPreference { get(): boolean; set(enabled: boolean): void }

export function autoNextPreference(JE: SeerrDetailsBridge): AutoNextPreference {
    const key = JE.session?.userScopedKey?.(STORAGE_KEY) ?? `${STORAGE_KEY}:${apiClient().getCurrentUserId() || 'anonymous'}`;
    return {
        get() {
            const known = chosen.get(key);
            if (known !== undefined) return known;
            try {
                return localStorage.getItem(key) !== 'false';
            } catch {
                return true;
            }
        },
        set(enabled) {
            if (chosen.size >= MAX_REMEMBERED) chosen.clear();
            chosen.set(key, enabled);
            try {
                localStorage.setItem(key, String(enabled));
            } catch { /* The choice still holds until the page reloads. */ }
        },
    };
}
