import { liveFeature } from '../shared/live-feature';
import { createPageEntry } from '../shared/standalone-page';
import { downloadsHost } from './host';
import { downloadsStandalone } from './standalone';
// /js/arr/requests/requests-page-entry.js
// The Requests page's CSS, its sidebar link and its address: from stage 6 while the page is behind its own address, and
// with the page's modules in every delivery. Using the link or the address loads the page and shows it.
const { JE, P, ctx } = downloadsHost();
const page = downloadsStandalone(JE);
const start = liveFeature(JE, {
  name: 'requests-address', config: ['DownloadsPageEnabled', 'DownloadsUseCustomTabs', 'DownloadsUseNativeTab', 'DownloadsUsePluginPages'],
  ...createPageEntry(JE, page, () => ctx.own.downloadsPage?.showPage)
});

P.initializeEntry = () => {
  if (!page.enabled()) return;
  P.injectStyles(false);
  start();
};
