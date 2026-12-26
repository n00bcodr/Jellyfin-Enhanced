import type { StandalonePage } from '../../shared/standalone-page';
import { translate, type SeerrDiscoveryHost } from '../host-discovery';
import { isPageHash, LOG_PREFIX } from './stage';

/**
 * The Recommendations page behind its own address. Its addresses (its page, a category over Home) are not taken from
 * Jellyfin's router: they load the page through the component loader's rules, as for a Home tab.
 */
export function recommendationsStandalone(JE: SeerrDiscoveryHost): StandalonePage {
    return {
        group: 'recommendations', watcher: 'recommendations', logPrefix: LOG_PREFIX, pluginPage: 'RecommendationsPage',
        link: { className: 'je-nav-recommendations-item', icon: 'auto_awesome', title: () => translate(JE, 'recommendations_title') },
        enabled: () => !!JE.pluginConfig?.RecommendationsPageEnabled,
        tabbed: () => !!(JE.pluginConfig?.RecommendationsUseCustomTabs || JE.pluginConfig?.RecommendationsUseNativeTab),
        // (The server does not tell pages: that plugin's own list says so.)
        forPluginPages: () => JE.pluginConfig?.RecommendationsUsePluginPages !== false,
        opensBesideTab: true,
        ownsAddress: hash => isPageHash(hash)
    };
}
