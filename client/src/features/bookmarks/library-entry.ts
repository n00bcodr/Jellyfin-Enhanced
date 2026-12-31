import { liveFeature } from '../shared/live-feature';
import { createPageEntry } from '../shared/standalone-page';
import { bookmarksHost, type BookmarkHost } from './host';
import { libraryStandalone } from './library-standalone';
// /js/enhanced/bookmarks/bookmarks-library-entry.js
// The Bookmarks library's sidebar link and its address: from boot while the page is behind its own address, and with the
// library in every delivery. Using either loads the library (and the bookmark store it needs) and shows it.
const READY_CHECK_MS = 100;

function install(JE: BookmarkHost, own: ReturnType<typeof bookmarksHost>['ctx']['own']): void {
  const start = liveFeature(JE, {
    name: 'bookmarks-address', config: ['BookmarksEnabled', 'BookmarksUseCustomTabs', 'BookmarksUseNativeTab', 'BookmarksUsePluginPages'],
    ...createPageEntry(JE, libraryStandalone(JE), () => own.bookmarksLibrary?.showPage)
  });

  /** One readiness check. Whether the link and the address are there, or have to wait for a change. */
  function check(): boolean {
    if (!JE.userConfig) return false;
    start();
    return true;
  }
  /** Whether the Recommendations page has only its entry too: its link goes in as that loads, so this one follows it at once. */
  function recommendationsDeferred(): boolean {
    const state = JE.loader?.state() ?? {};
    return !!state['recommendations-entry'] && !state.recommendations;
  }
  function init(): void {
    if (recommendationsDeferred() && check()) return;
    const timer = window.setInterval(() => { if (check()) window.clearInterval(timer); }, READY_CHECK_MS);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
}

const { ctx } = bookmarksHost();
install(ctx.core, ctx.own);
