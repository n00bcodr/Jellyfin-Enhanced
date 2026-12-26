import { liveFeature } from '../shared/live-feature';
import { createPageEntry } from '../shared/standalone-page';
import { host, installOnce, registry } from './host';
import { hiddenContentStandalone } from './standalone';
/**
 * @file /js/enhanced/hiddencontent/hidden-content-page-entry.js: the Hidden Content page's CSS, its sidebar link and its
 * address: from stage 6 while the page is behind its own address, and with the page's modules in every delivery. Using
 * the link or the address loads the page and shows it.
 */
(function () {
  if (!installOnce(host.JellyfinEnhanced, 'hidden-content-page-entry')) return;
  const JE = host.JellyfinEnhanced;
  const surface = registry(JE, 'hiddenContentPage');
  const page = hiddenContentStandalone(JE);
  const start = liveFeature(JE, {
    name: 'hidden-content-address', config: ['HiddenContentEnabled', 'HiddenContentUseCustomTabs', 'HiddenContentUseNativeTab', 'HiddenContentUsePluginPages'],
    ...createPageEntry(JE, page, () => JE.hiddenContentPage?.showPage)
  });

  surface.initializeEntry = () => {
    if (!page.enabled()) return;
    surface.injectStyles();
    start();
  };
})();
