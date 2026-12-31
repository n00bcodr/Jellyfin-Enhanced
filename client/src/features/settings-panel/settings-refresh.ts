/**
 * @file Reads the user's settings document again when the panel opens, and puts it in place of the loaded one when
 * another tab or device changed it. What is changed here meanwhile waits to be saved, and is saved on top of it.
 */
import { settingsDocumentContract } from '../shared/settings-contract';
import { apiClient, type PanelBridge } from './host';
import { shouldApplyRefresh } from './panel-refresh';

type Deps = Pick<PanelBridge, 'userConfig' | 'currentSettings' | 'getSettingsSaveState' | 'holdSettingsSaves' | 'toCamelCase' | 'adoptSettings' | 'live'>;

/** How a refresh ended: the session it was asked for is over, the loaded settings stay, or they are now what another session saved. */
export type Refreshed = 'left' | 'kept' | 'newer';

/** The document's revision, for telling an unchanged one; everything else in it is read by the contract. */
const revisionOf = (document: unknown): unknown => document !== null && typeof document === 'object' ? Reflect.get(document, 'Revision') : undefined;

export function createSettingsRefresh(JE: Deps): (currentUserId: string, sameOpeningIdentity: () => boolean) => Promise<Refreshed> {
    /** Read policy from the host, a previously validated document, or authenticated Users/Me. */
    async function hostAdministrator(client: ReturnType<typeof apiClient>): Promise<boolean> {
        const flagOf = (user: unknown): boolean | undefined => {
            const policy: unknown = user !== null && typeof user === 'object' ? Reflect.get(user, 'Policy') : undefined;
            const flag: unknown = policy !== null && typeof policy === 'object' ? Reflect.get(policy, 'IsAdministrator') : undefined;
            return typeof flag === 'boolean' ? flag : undefined;
        };
        if (typeof client.getCurrentUser === 'function') {
            const flag = flagOf(await client.getCurrentUser());
            if (flag !== undefined) return flag;
        }
        const loadedFlag = JE.userConfig?.settings?.isAdmin;
        if (JE.userConfig?.settingsRevision && typeof loadedFlag === 'boolean') return loadedFlag;
        const flag = flagOf(await client.ajax({ type: 'GET', url: client.getUrl('/Users/Me'), dataType: 'json' }));
        if (flag === undefined) throw new Error('Current user policy unavailable. Please reopen settings to retry.');
        return flag;
    }

    /**
     * Fetch the user's settings document with its revision and replace the
     * loaded one when another session changed it (see shouldApplyRefresh).
     * The legacy unrevisioned GET of settings.json replaced the content but
     * kept the old revision, so the panel's next save failed as a conflict.
     * @param saving Whether a save from here is on its way to the server: it goes by the loaded settings and revision.
     */
    async function refresh(currentUserId: string, sameOpeningIdentity: () => boolean, saving: () => boolean): Promise<Refreshed> {
        const client = apiClient();
        const startRevision = JE.userConfig?.settingsRevision;
        const startedSettings = JE.currentSettings;
        const startedDocument = JE.userConfig;
        const response = await client.ajax({
            type: 'GET',
            url: client.getUrl(`/JellyfinEnhanced/user-settings/${currentUserId}/settings-document?_=${Date.now()}`),
            dataType: 'json'
        });
        if (!sameOpeningIdentity()) return 'left';
        // No document: nothing to refresh (the loaded one stays).
        if (!response) {
            if (!startRevision) throw new Error('Settings document unavailable. Please reopen settings to retry.');
            return 'kept';
        }
        // Nothing changed elsewhere: the loaded document stays, and nobody has to be asked whether it may.
        if (startRevision && revisionOf(response) === startRevision) return 'kept';
        const contract = settingsDocumentContract();
        if (!contract) throw new Error('Settings validator unavailable');
        // The document must carry the caller's authority: the host's own user policy, as
        // the loader checks it, else the flag of the document the page loaded with.
        const isAdmin = await hostAdministrator(client);
        if (!sameOpeningIdentity()) return 'left';
        const snapshot = contract.parseSettingsDocument(response, isAdmin);
        if (JE.currentSettings !== startedSettings || JE.userConfig !== startedDocument || saving()) return 'kept';
        if (!shouldApplyRefresh(startRevision, JE.userConfig?.settingsRevision, snapshot.Revision)) return 'kept';
        const settings = JE.toCamelCase(snapshot.Settings);
        if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) throw new TypeError('Settings document is not an object');
        JE.userConfig = JE.userConfig || { shortcuts: { Shortcuts: [] } };
        // The same object, as features and waiting saves hold it.
        const changed = JE.adoptSettings?.({ settings, settingsRevision: snapshot.Revision });
        if (changed) void JE.live?.changed(changed);
        return 'newer';
    }

    return async (currentUserId, sameOpeningIdentity) => {
        // What is being saved is newer than anything the server could answer now.
        if (JE.getSettingsSaveState?.().pending) return 'kept';
        const reading = refresh(currentUserId, sameOpeningIdentity, () => !held?.() && !!JE.getSettingsSaveState?.().pending);
        const held = JE.holdSettingsSaves?.(reading);
        return reading;
    };
}
