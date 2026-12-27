import type { SettingsSaveReceipt } from '../../contracts/generated';
import { readSaved } from '../shared/saved-answer';
import { settingsDocumentContract } from '../shared/settings-contract';
import type { StillSaving } from '../../core/answer-first';
import type { JellyfinActions, SettingsBridge, SettingsClient, SettingsContext, SettingsDocument } from './host';
import { withInheritance } from './inheritance';
import { createNewer, type NewerSettings } from './newer';
/** How long a save waits for a newer document: a server that does not answer must not keep a change from being saved. */
const HOLD_LIMIT_MS = 5000;
/** How long a sign-out waits at most for what is being saved, how often it looks at the clock, and how long a message stands that goes with it. */
const SIGN_OUT_LIMIT_MS = 5000, LOOK_MS = 250, READ_MS = 4000;
/** How often one save takes over what another tab or device saved meanwhile. Each time somebody else's save went through. */
const CONFLICT_LIMIT = 5;
/** By hand: the generated schema is as large as everything else that Home needs of the settings, and this is all it says. */
const isReceipt = (value: unknown): value is SettingsSaveReceipt => value !== null && typeof value === 'object'
    && 'Revision' in value && typeof value.Revision === 'string' && Object.keys(value).length === 1;
/** The server's answer, when the error is one. Object() takes whatever was thrown. */
const statusOf = (error: unknown): unknown => Object(error).status;
export function installSave(JE: SettingsBridge, getClient: () => SettingsClient | undefined, ctx: SettingsContext, actions?: JellyfinActions): void {
const acknowledgedSettings = new WeakMap<SettingsDocument, { json: string | null; revision: string; identity: string; origin: SettingsBridge['userConfig'] }>();
const _saveChain: Record<string, Promise<void>> = {};
let epoch = 0;
const loaded = new WeakMap<object, { identity: string; origin: SettingsBridge['userConfig'] }>();
const identityOf = () => {
    const client = getClient();
    return `${client?.getUrl('/')}|${client?.getCurrentUserId()}|${client?.accessToken?.() || ''}|${typeof client?.serverId === 'function' ? client.serverId() : client?.serverId}|${epoch}`;
};
const newer = createNewer(JE);
/** What is being saved and has no answer yet, with what calls it off. */
const saving = new Map<Promise<void>, (() => void) | undefined>();
/** Whose sign-out waits, and how many have begun. */
let leaving = '', signOuts = 0;
/** What failed while it waited, with the error. Settings that stay changed on the page go along with their next save: then nothing was lost. */
const lost = new Map<object, object>();
const stillSaving: StillSaving = callOff => {
    let over: () => void = () => {};
    const save = new Promise<void>(resolve => { over = resolve; });
    saving.set(save, callOff);
    watchButton();
    return error => {
        if (error && leaving && saving.has(save)) lost.set(save, error);
        saving.delete(save);
        watchButton();
        over();
    };
};
JE.stillSaving = stillSaving;
/**
 * Says that something was not saved. As somebody signs out, with a mark: this message, always one of two fixed sentences, may stand over the
 * sign-in page until its time is up or somebody signs in (host/session-host.ts). A second one right after it takes its place.
 */
const tell = (error: unknown, stays = !!document.querySelector('.je-after-sign-out')): void => {
    const key = statusOf(error) === 413 ? 'save_too_large' : 'toast_settings_save_failed', translated = JE.t?.(key);
    const box = JE.toast?.(translated && translated !== key ? translated : 'Your settings could not be saved. Please try again.', stays ? READ_MS : undefined, { failed: true });
    if (stays) box?.classList.add('je-after-sign-out');
};
/** What is only shown must never keep anybody signed in. */
const attempt = (show: () => void): void => { try { show(); } catch (error) { console.error('🪼 Jellyfin Enhanced: Sign-out:', error); } };
/**
 * Signing out begins when the saves are through: from then on the server takes none of them, and the next person must not get them. Here and
 * not at the client, because Jellyfin tells the server in two ways at once. Pressed again meanwhile, it is the same sign-out.
 */
const signOut = actions?.logout;
if (actions && signOut) actions.logout = () => {
    let waits = false;
    attempt(() => { waits = wait(actions, signOut); });
    if (!waits) signOut.call(actions);
};
/** Whether there is something to wait for. If so, the sign-out comes once, at the end of it. */
function wait(actions: JellyfinActions, signOut: () => void): boolean {
    const who = identityOf(), until = Date.now() + SIGN_OUT_LIMIT_MS;
    if (leaving === who || !saving.size) return leaving === who;
    let looks = 0, clock: ReturnType<typeof setTimeout>;
    const end = (): void => {
        clearTimeout(clock);
        window.removeEventListener('pagehide', ending);
        document.removeEventListener('visibilitychange', ending);
        if (leaving !== who) return; // Ended already, or somebody else signs out by now and this is their wait.
        leaving = '';
        if (identityOf() !== who) {
            attempt(watchButton);
            attempt(() => actions.hideLoadingMsg?.());
            return;
        }
        // Whoever changed it may have told nobody (its panel is closed), or in a message that goes with the person.
        if (saving.size || lost.size) attempt(() => { tell([...lost.values()].pop(), true); });
        // From here on nothing of it is sent any more, however long the server takes over the sign-out. The loading sign stays that long:
        // Jellyfin's sign-in page and its list of servers take it away.
        signOuts++;
        for (const callOff of saving.values()) attempt(() => { callOff?.(); });
        saving.clear();
        attempt(watchButton);
        signOut.call(actions);
    };
    /** By the time and by the count: a computer that slept, or a tab that was put to sleep, signs out as soon as it wakes. */
    const look = (): void => {
        clock = setTimeout(look, LOOK_MS);
        if (identityOf() !== who || Date.now() >= until || looks++ * LOOK_MS >= SIGN_OUT_LIMIT_MS) end();
    };
    /**
     * If the page ends meanwhile, the server hears of it all the same. A phone or television whose app is put away may only say that the page is
     * out of sight; on a computer (the desktop layout and a mouse) it goes on behind another tab. (Jellyfin sends a pagehide of its own for each
     * view it leaves.)
     */
    const ending = (event: Event): void => {
        const client = getClient();
        const over = event.type === 'pagehide' ? event.target === document : document.visibilityState === 'hidden'
            && !(document.documentElement.classList.contains('layout-desktop') && window.matchMedia?.('(pointer: fine)').matches);
        if (client && over && identityOf() === who) fetch(client.getUrl('/Sessions/Logout'), { method: 'POST', keepalive: true,
            headers: { Authorization: `MediaBrowser Token="${client.accessToken?.()}"` } }).catch(() => { /* nobody is there any more */ });
        if (Date.now() >= until) end();
    };
    leaving = who;
    lost.clear();
    look();
    window.addEventListener('pagehide', ending);
    document.addEventListener('visibilitychange', ending);
    /** A moment after the last answer: by then everybody has said what they say about their own save, and what the end says comes on top. */
    const saved = async (): Promise<void> => {
        while (saving.size && leaving === who) {
            await Promise.all(saving.keys());
            await new Promise(resolve => { setTimeout(resolve); });
        }
        end();
    };
    void saved();
    attempt(() => actions.showLoadingMsg?.());
    return true;
}
/** The button on Jellyfin's own settings page keeps the function it had when the page was drawn, which can be before JE began. */
const pressed = (event: Event): void => {
    if (!(event.target instanceof Element && event.target.closest('#myPreferencesMenuPage .btnLogout'))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    actions?.logout?.();
};
/** Only while something is being saved. */
function watchButton(): void {
    if (signOut && (saving.size || leaving)) document.addEventListener('click', pressed, true);
    else if (signOut) document.removeEventListener('click', pressed, true);
}
const load = JE.loadSettings;
JE.loadSettings = () => {
    const settings = load();
    newer.remember(settings);
    if (JE.userConfig?.settings) newer.rememberOnce(JE.userConfig.settings);
    const binding = { identity: identityOf(), origin: JE.userConfig };
    loaded.set(settings, binding);
    for (const doc of [JE.userConfig?.shortcuts, JE.userConfig?.bookmark, JE.userConfig?.elsewhere, JE.userConfig?.hiddenContent]) {
        if (doc) loaded.set(doc, binding);
    }
    return settings;
};
JE.adoptSettings = newer.adopt;
/** The settings as the server has them now, for the same user and authority as the loaded ones. */
async function readNewer(client: SettingsClient, userId: string): Promise<NewerSettings> {
    const answer = await client.ajax({ type: 'GET', url: client.getUrl(`/JellyfinEnhanced/user-settings/${userId}/settings-document?_=${Date.now()}`), dataType: 'json' });
    const contract = settingsDocumentContract();
    if (!contract) throw new Error('Settings validator unavailable');
    const document = contract.parseSettingsDocument(answer, JE.userConfig?.settings?.isAdmin === true);
    return { settings: JE.toCamelCase(document.Settings), settingsRevision: document.Revision };
}
if (typeof document !== 'undefined') document.addEventListener('je:user-changed', () => { epoch++; saving.clear(); watchButton(); });
    const saveUserSettings: SettingsBridge['saveUserSettings'] = async (fileName, settings, options = {}) => {
        const isCurrentSettings = settings === JE.currentSettings;
        const throwOnError = options?.throwOnError === true, before = signOuts;
        /** Whether a failure is told from here. Of the other documents, whoever asks for the error says it. */
        const tells = fileName === 'settings.json' || !throwOnError;
        let failureCurrent = () => !options.isCurrent || options.isCurrent();
        /** Finish failure handling before releasing this document's save queue. */
        const handleError = async (e: unknown) => {
            if (!failureCurrent()) {
                if (throwOnError) throw e;
                return;
            }
            await options.onError?.(e);
            // While their sign-out waits, the end of it says so.
            if (tells && leaving !== identityOf() && failureCurrent() && (!options.notifyOnError || options.notifyOnError())) tell(e);
            if (throwOnError) throw e;
            console.error(`🪼 Jellyfin Enhanced: Failed to save ${fileName}:`, e);
        };
        try {
            const ApiClient = getClient();
            if (!ApiClient) {
                throw new Error('ApiClient not available');
            }
            const userId = ApiClient.getCurrentUserId();
            if (!userId) {
                throw new Error('User ID not available');
            }

            const identity = identityOf();
            const origin = JE.userConfig;
            const binding = loaded.get(settings);
            if (binding && (binding.identity !== identity || binding.origin !== origin)) return;
            const current = () => before === signOuts && getClient() === ApiClient && identity === identityOf() && origin === JE.userConfig && (!options.isCurrent || options.isCurrent());
            failureCurrent = current;
            /** Build a document only after earlier saves and rollbacks have finished. */
            const serialize = () => {
                // Capture browser date context at this save's turn, after queued changes/rollbacks.
                let source = settings;
                const getStatusDateContext = fileName === 'settings.json' && isCurrentSettings && settings.statusTagsEnabled
                    ? ctx.peer('getStatusDateContext') : undefined;
                if (typeof getStatusDateContext === 'function') {
                    const context = getStatusDateContext();
                    source = { ...settings, nativePosterDateLocale: context.locale, nativePosterTimeZone: context.timeZone };
                }
                // Convert data back to PascalCase for server C# deserialization
                let dataToSave = source;
                // currentSettings carries the resolved native-poster value (on). Leave it
                // unset on disk until the user explicitly switches it in the panel.
                if (fileName === 'settings.json' && isCurrentSettings
                    && JE.userConfig?.settings?.useNativePosterTags == null) {
                    dataToSave = { ...source, useNativePosterTags: null };
                }
                if (fileName === 'settings.json') dataToSave = withInheritance(settings, dataToSave);
                if ((fileName === 'bookmark.json' || fileName === 'settings.json') && typeof JE.toPascalCase === 'function') {
                    dataToSave = JE.toPascalCase(dataToSave);
                }
                return JSON.stringify(dataToSave);
            };
            const snapshot = fileName === 'settings.json' ? null : serialize();
            const cacheKey = `${identity}:${fileName}`;

            /** Send the document once. False: refused, because another tab or device saved since; what it saved is in place now. */
            const send = async (last: boolean): Promise<boolean> => {
                const serialized = fileName === 'settings.json' ? serialize() : snapshot;
                const revision = origin?.settingsRevision;
                const held = newer.hold(settings), stored = origin?.settings, storedHeld = stored && newer.hold(stored);
                if (fileName === 'settings.json') {
                    if (!revision) throw new Error('Settings were not loaded with a revision. Opening the settings panel loads them.');
                    // Acknowledgement belongs to this loaded document and revision.
                    // An authoritative refresh invalidates content-only deduplication.
                    const saved = acknowledgedSettings.get(settings);
                    if (saved && saved.json === serialized && saved.revision === revision
                        && saved.identity === identity && saved.origin === origin) return true;
                }
                // The other documents have no revision: the same content as last time says nothing about what is stored now.
                let response: unknown, stamp: string | null = null;
                try {
                    response = await ApiClient.ajax({
                        type: 'POST',
                        url: ApiClient.getUrl(`/JellyfinEnhanced/user-settings/${userId}/${fileName === 'settings.json' ? 'settings-document' : fileName}`),
                        data: fileName === 'settings.json' ? JSON.stringify({ Revision: revision, Settings: JSON.parse(serialized || '{}') }) : serialized || '{}',
                        contentType: 'application/json',
                        ...options.madeFrom && { headers: { 'X-JE-Live': options.madeFrom } }
                    });
                    if (fileName === 'settings.json') ({ body: response, stamp } = await readSaved(response));
                } catch (error) {
                    if (fileName !== 'settings.json' || last || statusOf(error) !== 409 || !current()) throw error;
                    const document = await readNewer(ApiClient, userId);
                    if (!current()) throw error;
                    // The features show what the other one saved, and this change goes on top of it.
                    const changed = newer.adopt(document, settings);
                    void JE.live?.changed(changed);
                    return false;
                }

                if (!current()) return true;
                if (fileName === 'settings.json') {
                    if (!isReceipt(response) || !response.Revision)
                        throw new Error('Invalid settings save response');
                    if (origin) origin.settingsRevision = response.Revision;
                    acknowledgedSettings.set(settings, { json: serialized, revision: response.Revision, identity, origin });
                    newer.remember(settings, held);
                    if (stored) newer.remember(stored, storedHeld);
                    // Nothing else happened: what was sent is taken over as if it had been fetched. Loading makes more of some
                    // values (a subtitle style brings its colours), and `stored` still has those from before.
                    if (JE.live?.savedSettings(stamp)) {
                        const sent = { ...stored, ...JE.toCamelCase(JSON.parse(serialized || '{}')), isAdmin: stored?.isAdmin };
                        const changed = newer.adopt({ settings: sent, settingsRevision: response.Revision }, settings);
                        if (changed.size) void JE.live.changed(changed);
                    }
                }
                return true;
            };
            const post = async () => {
                if (before !== signOuts) throw new Error('Signed out before it was saved');
                if (!current()) return;
                options.beforeSave?.();
                for (let refused = 0; current(); refused++) if (await send(refused === CONFLICT_LIMIT)) { lost.delete(settings); return; }
            };
            const save = (_saveChain[cacheKey] || Promise.resolve()).then(post).catch(e => {
                // (What is taken back is not in the next save.)
                if (tells && leaving === identity) lost.set(options.onError ? {} : settings, Object(e));
                if (current()) return handleError(e);
                // A stale failure must not run callbacks for the incoming account,
                // but callers opting into errors still need the actual write outcome.
                if (throwOnError) throw e;
            });
            _saveChain[cacheKey] = save.catch(() => {});
            return save;
        } catch (e) {
            return handleError(e);
        }
    };

    // Refresh cannot replace a document while any save from it is queued or in flight.
    // Per-object state keeps an old account's hung write from blocking a new document.
    const saveStates = new WeakMap<SettingsDocument, { version: number; pending: number }>();
    JE.getSettingsSaveState = () => {
        const settings = JE.currentSettings;
        const state = settings && saveStates.get(settings);
        const binding = settings && loaded.get(settings);
        // Whether they were loaded for the server, user and token there are now, from the documents still in use.
        const current = !!binding && binding.identity === identityOf() && binding.origin === JE.userConfig;
        return { version: state?.version ?? 0, pending: state?.pending ?? 0, current };
    };
    JE.holdSettingsSaves = until => {
        const key = `${identityOf()}:settings.json`;
        let held = true;
        const wait = () => new Promise<void>(resolve => {
            const release = () => { held = false; clearTimeout(timer); resolve(); };
            const timer = setTimeout(release, HOLD_LIMIT_MS);
            until.then(release, release);
        });
        _saveChain[key] = (_saveChain[key] || Promise.resolve()).then(wait);
        return () => held;
    };
    const saveCounted: SettingsBridge['saveUserSettings'] = async (fileName, settings, options) => {
        if (fileName !== 'settings.json') return saveUserSettings(fileName, settings, options);
        let state = saveStates.get(settings);
        if (!state) { state = { version: 0, pending: 0 }; saveStates.set(settings, state); }
        state.version++;
        state.pending++;
        try { await saveUserSettings(fileName, settings, options); }
        finally { state.pending--; }
    };
    JE.saveUserSettings = (fileName, settings, options) => {
        const save = saveCounted(fileName, settings, options), saved = stillSaving(), done = () => { saved(); };
        save.then(done, done);
        return save;
    };
}
