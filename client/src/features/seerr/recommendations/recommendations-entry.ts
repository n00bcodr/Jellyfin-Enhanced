import { liveFeature } from '../../shared/live-feature';
import { createPageEntry } from '../../shared/standalone-page';
import { recommendationsHost } from './stage';
import { recommendationsStandalone } from './standalone';
// /js/jellyseerr/recommendations/recommendations-entry.js
// The Recommendations page's sidebar link, added as this module loads. Using it loads the page, and the Seerr group it
// needs, and shows it. It loads with the page in every delivery.
const { JE } = recommendationsHost();
const start = liveFeature(JE, {
    name: 'recommendations-address',
    config: ['RecommendationsPageEnabled', 'RecommendationsUseCustomTabs', 'RecommendationsUseNativeTab', 'RecommendationsUsePluginPages'],
    ...createPageEntry(JE, recommendationsStandalone(JE), () => JE.recommendationsPage?.showPage)
});
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else start();
