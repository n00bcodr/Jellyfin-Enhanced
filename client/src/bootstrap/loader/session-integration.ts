import type { LoaderNamespace, Translations } from '../../host/bootstrap-pages-host';
import { switchHostLanguage } from '../../host/language-host';
import type { BootDependencies } from './boot';
import { reinitializeUserTags, startFeature } from './features';
import { isRecord } from './keys';
import { followDisplayLanguage } from './language';
import { followSignInPage } from './sign-in-page';

export async function loadTranslations(JE: LoaderNamespace): Promise<Translations> {
    // (Without its script, whose failure was reported, there are none.)
    return await JE.loadTranslations?.() ?? {};
}

/** Reload a signed-in user's scoped data, stopping as soon as another switch happens. */
async function rebootstrapUser({ JE, config, groups, live }: BootDependencies, userId: string, epoch: number, detail: unknown): Promise<void> {
    const session = JE.session;
    if (!session?.isCurrent(epoch)) return; // Switched again already.
    try {
        // The reset stripped the previous user's private config; the server omits it for non-admins.
        const answer = await config.reloadUserScopedData(userId, () => session.isCurrent(epoch));
        if (answer === undefined) return;
        JE.currentSettings = JE.loadSettings();
        JE.initializeShortcuts();
        if (followDisplayLanguage(JE, userId)) switchHostLanguage();
        // The incoming user may have features on that the previous one did not: load their groups (which
        // also runs their stage-6 initializers) before the re-initialization below.
        await groups.loadNeeded();
        if (!session.isCurrent(epoch)) return;
        // When the tags group has only just loaded, its stage 6 has already started these with this user's
        // settings; starting a renderer a second time a moment later restarts work it has just begun.
        // (Compared by settings object: a group that finished loading while an earlier switch's settings
        // were still cleared has not started anything for this user.)
        if (!groups.startedWith('tags', JE.currentSettings)) reinitializeUserTags(JE);
        // On, off and the delay of the pause screen are the user's own.
        if (!groups.startedWith('player', JE.currentSettings)) startFeature(JE, 'initializePauseScreen');
        // What else is different from the page the previous user left, the interface's words among it: the configuration is
        // no older than this answer now.
        await live.arrived(answer);
        if (!session.isCurrent(epoch)) return;
        // Its own look can be older than what this user brought.
        followSignInPage(JE, JE.pluginConfig);
        // The new user's data is live, so views (bookmarks, hidden content, …) can re-render from it.
        document.dispatchEvent(new CustomEvent('je:user-data-loaded', { detail }));
        console.log('🪼 Jellyfin Enhanced: User switched.');
    } catch (error) {
        console.error('🪼 Jellyfin Enhanced: User switch failed:', error);
    }
}

/**
 * Clear the boot-time per-user globals on any identity transition and reload them after
 * a switch: the SPA never reloads index.html on logout/login, so without this every
 * module keeps serving the previous user's data. Runs once, after js/core/session.js loads.
 */
export function registerSessionIntegration(dependencies: BootDependencies): void {
    const { JE, config, live } = dependencies;
    if (!JE.session) {
        console.error('🪼 Jellyfin Enhanced: no session.js, no user switch.');
        return;
    }
    // Synchronous, so nothing can read user A's data under user B.
    JE.session.onUserChange('plugin-globals', () => { live.leaving(); config.resetUserScopedGlobals(); });
    document.addEventListener('je:user-changed', event => {
        const detail: unknown = event instanceof CustomEvent ? event.detail : null;
        if (!isRecord(detail)) return;
        const { userId, epoch } = detail;
        if (typeof userId !== 'string' || !userId || typeof epoch !== 'number') return; // Logged out: stay reset.
        // One macrotask: the transition fires from inside the setAuthenticationInfo wrapper
        // BEFORE the host installs the new token, and the fetches need that token.
        setTimeout(() => { void rebootstrapUser(dependencies, userId, epoch, detail); }, 0);
    });
    // The user of the first scripts can have signed out before the session was watched: the next one gets their own data.
    // (The app of a TV can bring its own, older copy of the scripts, which does not know this.)
    JE.session.booted?.();
}
