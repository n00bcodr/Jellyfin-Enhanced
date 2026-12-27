import { createSession } from '../core/session';
import { coreHost, identityId, readIdentity, type JellyfinClient } from './core-host';
import { storeSavedSettings } from './jellyfin-pages-host';

/**
 * What somebody looked up on a discovery page stays in the tab for a reload (features/seerr/discovery/session-cache.ts), not for the next user.
 * A message on screen, and its Undo, is the last user's too. With nobody signed in one kind stays its few seconds: that something was not
 * saved before they signed out (features/settings/save.ts).
 */
function forgetOthers(userId: string | null): void {
    for (const toast of document.querySelectorAll(`.jellyfin-enhanced-toast${userId ? '' : ':not(.je-after-sign-out)'}`)) toast.remove();
    try {
        for (const key of Object.keys(sessionStorage)) {
            if (key.startsWith('je-discovery-resolution') && !(userId && key.includes(`:${userId}:`))) sessionStorage.removeItem(key);
        }
    } catch { /* Storage unavailable: nothing was kept. */ }
}

/** Install the global bridge and Jellyfin's synchronous credential setter adapter. */
export function installSession(): void {
    const host = coreHost();
    const je = host.JellyfinEnhanced;
    if (je.session) return;
    const runtime = createSession({
        readIdentity: () => readIdentity(host.ApiClient),
        createAbortController: () => new AbortController(),
        forgetOthers,
        announce: change => document.dispatchEvent(new CustomEvent('je:user-changed', { detail: change })),
        report: (context, error) => console.error(`🪼 Jellyfin Enhanced: Session: ${context}:`, error)
    });
    const wrappers = new WeakSet<NonNullable<JellyfinClient['setAuthenticationInfo']>>();
    function installAuthHook(): void {
        try {
            const client = host.ApiClient;
            const original = client?.setAuthenticationInfo;
            if (!client || typeof original !== 'function' || wrappers.has(original)) return;
            const wrapped: NonNullable<JellyfinClient['setAuthenticationInfo']> = function(token, userId, ...rest) {
                if (this !== host.ApiClient) return original.call(this, token, userId, ...rest);
                const next = { userId: identityId(userId), serverId: readIdentity(this).serverId };
                return runtime.authenticate(next, () => {
                    // A reset may replace the active client. Do not install obsolete credentials.
                    if (this !== host.ApiClient) return undefined;
                    return original.call(this, token, userId, ...rest);
                });
            };
            // Shadow inherited methods without modifying secondary server clients' prototype.
            const descriptor = Object.getOwnPropertyDescriptor(client, 'setAuthenticationInfo');
            if (descriptor && !descriptor.configurable) client.setAuthenticationInfo = wrapped;
            else Object.defineProperty(client, 'setAuthenticationInfo', { value: wrapped, writable: true, configurable: true });
            wrappers.add(wrapped);
        } catch (error) { console.warn('🪼 Jellyfin Enhanced: Session: could not hook setAuthenticationInfo:', error); }
    }
    je.session = runtime.session;
    runtime.session.checkNow('startup');
    installAuthHook();
    storeSavedSettings(host.ApiClient);
    je.core?.navigation?.onNavigate(() => {
        installAuthHook();
        storeSavedSettings(host.ApiClient);
        runtime.session.checkNow('navigate');
    });
    window.setInterval(() => {
        installAuthHook();
        runtime.session.checkNow('reconcile');
    }, 5000);
}
