import type { BookmarkDocumentResponse, BootstrapUserDocuments } from '../../contracts/generated';
import { client, read, type LoaderClient, type UserConfigView } from '../../host/bootstrap-pages-host';
import { decodeBookmarkDocument } from '../../core/bookmark-document';
import type { BootstrapClient } from './bootstrap-client';
import { sessionUnchanged } from './bootstrap-client';
import { hostAdministrator, requireObject, type IdentityScope } from './identity';
import { isRecord, toCamelCase } from './keys';
import { emptyUserConfig } from './namespace';

// Per-user document name → its route. Object order is the userConfig key order.
const USER_CONFIG_DOCUMENTS = {
    settings: 'settings-document', shortcuts: 'shortcuts.json', bookmark: 'bookmark-document',
    elsewhere: 'elsewhere.json', hiddenContent: 'hidden-content.json'
} as const;
type DocumentName = keyof typeof USER_CONFIG_DOCUMENTS;
const DOCUMENT_NAMES = Object.keys(USER_CONFIG_DOCUMENTS) as DocumentName[];
const CAMEL_CASED: ReadonlySet<DocumentName> = new Set(['settings', 'bookmark', 'hiddenContent']);

/**
 * A missing or failed document keeps its default; three are converted to camelCase. A failed
 * hidden list or shortcut list stays null: both are saved whole, so an empty stand-in would let
 * the next edit replace the stored one.
 */
function buildUserConfig(documents: Partial<Record<DocumentName, unknown>>): UserConfigView {
    const userConfig: UserConfigView = emptyUserConfig();
    for (const name of DOCUMENT_NAMES) {
        const value = documents[name];
        if (value === null && (name === 'hiddenContent' || name === 'shortcuts')) userConfig[name] = null;
        if (!isRecord(value)) continue;
        const converted = CAMEL_CASED.has(name) ? toCamelCase(value) : value;
        if (name === 'settings') userConfig.settings = requireObject(converted) ?? {};
        else userConfig[name] = converted;
    }
    return userConfig;
}

/** The bookmark part of userConfig: the decoded document, its revision and the host session that read it. */
function bookmarkSnapshotView(snapshot: BookmarkDocumentResponse | null | undefined, api: LoaderClient): Pick<UserConfigView, 'bookmark' | 'bookmarkRevision' | 'bookmarkBinding'> {
    if (!snapshot) return { bookmark: { bookmarks: {} }, bookmarkRevision: null };
    return {
        bookmark: decodeBookmarkDocument(snapshot.Document),
        bookmarkRevision: snapshot.Revision,
        bookmarkBinding: { client: api, userId: api.getCurrentUserId?.(), token: api.accessToken?.(), baseUrl: api.getUrl('/') }
    };
}

/** Build userConfig from the same five documents the standalone endpoints return. */
export function buildUserConfigFromBootstrap(documents: BootstrapUserDocuments, api: LoaderClient = client()): UserConfigView {
    return Object.assign(buildUserConfig({
        settings: documents.Settings, shortcuts: documents.Shortcuts,
        elsewhere: documents.Elsewhere, hiddenContent: documents.HiddenContent
    }), { settingsRevision: documents.SettingsRevision || null }, bookmarkSnapshotView(documents.BookmarkSnapshot, api));
}

/** Fallback when bootstrap is unavailable. Null when the session changed during the requests. */
export async function fetchUserScopedConfig(userId: string, contracts: BootstrapClient, identity: IdentityScope): Promise<UserConfigView | null> {
    const api = client();
    const started = identity.key(api);
    const documents: Partial<Record<DocumentName, unknown>> = {};
    let settingsRevision: string | null = null;
    let bookmarkSnapshot: BookmarkDocumentResponse | null = null;
    // Every fetch settles; a failure leaves that document at its default.
    await Promise.all(DOCUMENT_NAMES.map(name =>
        read(`/JellyfinEnhanced/user-settings/${userId}/${USER_CONFIG_DOCUMENTS[name]}?_=${Date.now()}`, api)
            .then(async data => {
                if (name === 'settings') {
                    const [contract, hostUser] = await Promise.all([contracts.loadBootstrapContract(), api.getCurrentUser?.()]);
                    const snapshot = contract.parseSettingsDocument(data, hostAdministrator(hostUser, userId, 'Settings identity changed'));
                    documents[name] = snapshot.Settings;
                    settingsRevision = snapshot.Revision;
                } else if (name === 'bookmark') {
                    bookmarkSnapshot = (await contracts.loadBootstrapContract()).parseBookmarkDocument(data);
                } else documents[name] = data;
            })
            .catch(() => { documents[name] = null; })
    ));
    if (!sessionUnchanged(api, identity, started)) return null;
    return Object.assign(buildUserConfig(documents), { settingsRevision }, bookmarkSnapshotView(bookmarkSnapshot, api));
}
