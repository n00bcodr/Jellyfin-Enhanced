import type { DiscoveryApiClient, DiscoveryConfig, SeerrDiscoveryHost } from '../host-discovery';
import { ASK_AGAIN, isAway } from '../../shared/last-shown';
import { parseDetailId } from '../../shared/section-address';
import { hasItemType } from './domain';
import type { DiscoveryConfigKey } from './types';

const SECTIONS_GROUP = 'seerr-discovery';

/** Whether a section is on. */
export function sectionEnabled(config: DiscoveryConfig | undefined, key: DiscoveryConfigKey, byDefault = true): boolean {
    if (config?.JellyseerrEnabled === false) return false;
    const value = config?.[key];
    return byDefault ? value !== false : !!value;
}

/**
 * Loads the discovery sections on the details pages they draw on. The loader's own rules load them on a genre's, a
 * studio's and a tag's list page; which details page is a Person's or a BoxSet's is only known from the item, looked
 * up as the person and collection sections do (the shared item cache, so it is the same request).
 */
export function createSectionLoader(JE: SeerrDiscoveryHost, client: () => DiscoveryApiClient | undefined) {
    let latestCheck = 0, askedAgain = 0;
    let againTimer: number | undefined;
    /** The details page last found to be one a section draws on. */
    let sectionPageId: string | null = null;
    const shownId = (): string | null => parseDetailId(window.location.hash);

    async function lookUp(id: string): Promise<unknown> {
        if (JE.helpers?.getItemCached) return JE.helpers.getItemCached(id);
        const api = client();
        return api?.getItem?.(api.getCurrentUserId(), id);
    }

    /** Nothing to do once the sections have loaded or are loading. A lookup without an answer is tried again on the next navigation or view, and by itself. */
    async function loadForDetailsPage(byItself = false): Promise<void> {
        clearTimeout(againTimer);
        askedAgain = byItself ? askedAgain + 1 : 0;
        const check = ++latestCheck;
        const loader = JE.loader;
        if (!loader || JE.discoveryBase || loader.state()[SECTIONS_GROUP]) return;
        const person = sectionEnabled(JE.pluginConfig, 'JellyseerrShowPersonDiscovery');
        const collection = sectionEnabled(JE.pluginConfig, 'JellyseerrShowCollectionDiscovery');
        const id = person || collection ? shownId() : null;
        if (!id) return;
        let item: unknown;
        try {
            item = await lookUp(id);
        } catch (error) {
            console.debug('🪼 Jellyfin Enhanced: Seerr Discovery: could not look up the item of this page', error);
            if (askedAgain < ASK_AGAIN.length && check === latestCheck && isAway(error)) {
                againTimer = window.setTimeout(() => { void loadForDetailsPage(true); }, ASK_AGAIN[askedAgain]);
            }
            return;
        }
        // A later page asks for itself.
        if (check !== latestCheck || shownId() !== id) return;
        if (!(person && hasItemType(item, 'Person')) && !(collection && hasItemType(item, 'BoxSet'))) return;
        sectionPageId = id;
        await loader.ensure([SECTIONS_GROUP], { pace: 'background' });
    }

    return {
        /**
         * Whether the address is that page. The loader's rule for the sections reads it, so a load of which nothing
         * arrived is asked for again after the pause, as on a list page.
         */
        isSectionPage: (): boolean => sectionPageId !== null && shownId() === sectionPageId,
        loadForDetailsPage: (): Promise<void> => loadForDetailsPage(),
    };
}
