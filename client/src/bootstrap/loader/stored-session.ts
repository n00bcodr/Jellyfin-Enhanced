import type { LoaderClient } from '../../host/bootstrap-pages-host';
import { askAhead } from './ask-ahead';
import { isRecord } from './keys';
import { scriptServerUrl } from './script-tag';

/**
 * A client for the session Jellyfin is about to restore. At a page load the host first checks the saved server (ask-ahead.ts)
 * and only then signs its own client in, although who that will be is in the saved
 * credentials from the start. What JE asks for through this client is therefore under way meanwhile. It is only a guess:
 * nothing it answers is used before the host has signed in as the same user, on the same server and address, with the
 * same token (identity.ts `key`), and another session drops it.
 *
 * Null when there is no saved sign-in for the server this page came from, or the user asked not to stay signed in.
 */
export function storedSessionClient(): LoaderClient | null {
    try {
        const base = scriptServerUrl();
        if (!base || localStorage.getItem('enableAutoLogin') === 'false') return null;
        const saved: unknown = JSON.parse(localStorage.getItem('jellyfin_credentials') || 'null');
        const servers: unknown[] = isRecord(saved) && Array.isArray(saved.Servers) ? saved.Servers : [];
        // The token goes to the address it was saved for and nowhere else. The host takes the server used last.
        const [server] = servers.filter(isRecord)
            .filter(entry => entry.ManualAddress === base || entry.LocalAddress === base)
            .sort((a, b) => (Number(b.DateLastAccessed) || 0) - (Number(a.DateLastAccessed) || 0));
        const { Id: serverId, UserId: userId, AccessToken: token } = server ?? {};
        if (typeof serverId !== 'string' || typeof userId !== 'string' || typeof token !== 'string' || !serverId || !userId || !token) return null;
        const getUrl = (path: string): string => base + path;
        const ajax: LoaderClient['ajax'] = async ({ url, dataType }) => {
            const response = await fetch(url, { headers: { Accept: 'application/json', Authorization: `MediaBrowser Token="${encodeURIComponent(token)}"` } });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return dataType === 'json' ? response.json() : response.text();
        };
        const user = askAhead(base, userId, token, server?.manualAddressOnly === true);
        return {
            ajax, getUrl, serverId, getCurrentUserId: () => userId, accessToken: () => token,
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
