/** The language of Jellyfin's own interface, for client/src/bootstrap/loader/language.ts. */
import { isRecord } from '../bootstrap/loader/keys';
import { createModuleFinder } from '../core/jellyfin-modules';

/** jellyfin-web's translations (lib/globalize). It keeps the chosen language in localStorage and reads it again when asked to. */
interface HostTranslations { updateCurrentCulture(): unknown }
/** jellyfin-web's requests (utils/query/queryClient). */
interface HostQueries { isFetching(): number; clear(): unknown }
interface HostWindow extends Window {
    Events?: { on(target: object, name: string, callback: () => void): void };
}
const isTranslations = (value: unknown): value is HostTranslations => isRecord(value) && typeof value['updateCurrentCulture'] === 'function';
const isQueries = (value: unknown): value is HostQueries => isRecord(value) && typeof value['isFetching'] === 'function' && typeof value['clear'] === 'function';

const hostModule = createModuleFinder('je-language');
const ASK_AGAIN_MS = 100;
/** A request that has no answer after a minute will not get one. */
const ASK_AT_MOST = 600;
let translations: HostTranslations | null | undefined;
let queries: HostQueries | null | undefined;
let waiting = false;
let asked = 0;
let switching = false;
/**
 * Everything Jellyfin draws from now on is in the language localStorage names. What it has drawn already stays, as after its
 * own picker. Jellyfin forgets all its requests with it, also those still on their way, and what waits for one of those would
 * stay empty: so not before they are answered.
 */
export function switchHostLanguage(): void {
    if (waiting) return;
    translations ??= hostModule('updateCurrentCulture:', isTranslations);
    queries ??= hostModule('networkMode:', isQueries);
    if (queries?.isFetching() && asked++ < ASK_AT_MOST) {
        waiting = true;
        setTimeout(() => { waiting = false; switchHostLanguage(); }, ASK_AGAIN_MS);
        return;
    }
    asked = 0;
    switching = true;
    try { translations?.updateCurrentCulture(); }
    catch (error) { console.warn('🪼 Jellyfin Enhanced: Jellyfin keeps its language until the page is loaded again:', error); }
    finally { switching = false; }
}
/** Somebody chose another language in Jellyfin's own settings. */
export function onHostLanguage(changed: () => void): void {
    (window as HostWindow).Events?.on(document, 'LANGUAGE_CHANGE', () => { if (!switching) changed(); });
}
