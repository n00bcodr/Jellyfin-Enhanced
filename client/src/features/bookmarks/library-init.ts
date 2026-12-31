import { bookmarksHost, findBridge, type BookmarkHost } from './host';
import { createLifetime } from './lifetime';
import { liveFeature } from '../shared/live-feature';
const { ctx, host } = bookmarksHost();
/**
 * Bookmarks Library View — initialization / boot.
 * Typed entry retaining the established library DOM and public bridge.
 * Loads last: wires navigation, lifecycle listeners, the CustomTabs body
 * observer, and the optional native tab, then triggers the first render.
 */
function install(JE: BookmarkHost) {
  const lifetime = createLifetime(ctx, 'library-init');
  const setInterval = lifetime.interval;

  
  const internal = ctx.own.bookmarksLibrary = ctx.own.bookmarksLibrary || {};

  if (!JE?.pluginConfig?.BookmarksEnabled) return;

  // All earlier-loaded module exports (this file loads last).
  const {
    hidePage,
    handleNavigation,
    handleViewShow,
    handleNavClick,
    renderIfSectionExists,
    redraw,
    clear,
    hookViewEvents,
  } = internal;

  if (!hidePage || !handleNavigation || !handleViewShow || !handleNavClick || !renderIfSectionExists || !redraw || !clear || !hookViewEvents) throw new Error('Bookmarks library entry order invalid');
  const logPrefix = '🪼 Jellyfin Enhanced: Bookmarks Library:';

  function getJE() {
    // This window's bridge, else a same-origin parent frame's (host.ts findBridge).
    return findBridge(host);
  }

  /** The library's page and tab, for as long as Bookmarks is on. */
  const start = liveFeature(JE, {
    name: 'bookmarks-library', config: ['BookmarksEnabled', 'BookmarksUseCustomTabs', 'BookmarksUseNativeTab'], words: true,
    enabled: () => !!JE.pluginConfig?.BookmarksEnabled,
    start(undo) {
      const run = createLifetime(ctx, 'library-run');
      undo(run.dispose);
      undo(clear);
      undo(hidePage);
      run.listen(document, 'click', handleNavClick);
      // handleViewShow inspects the raw viewshow event's target; rawEvent
      // is null for router-internal notifications, matching the old
      // document-level listener which only fired on real events.
      run.keep(JE.core.navigation.onViewPage((_view, _element, _hash, _itemPromise, rawEvent) => {
        if (rawEvent) handleViewShow(rawEvent);
      }));
      // Show/hide the standalone page on every nav path — hashchange,
      // popstate AND pushState transitions the raw listeners missed.
      run.keep(JE.core.navigation.onNavigate(handleNavigation));
      handleNavigation();

      // Native tab (self-contained, no external Custom Tabs plugin needed -
      // see enhanced/native-tabs.js). The existing Custom Tabs watcher below
      // (findActiveBookmarksContainer / renderIfSectionExists) already treats
      // any ".sections.bookmarks" wrapped in an ".is-active" tabContent as
      // valid, so it picks up our own panel unmodified. The loader takes the
      // tab away again (bootstrap/loader/group-triggers.ts).
      if (JE.pluginConfig?.BookmarksUseNativeTab) {
        JE.nativeTabs.register('bookmarks', JE.t('bookmarks_library_title'), (panel) => {
          const marker = document.createElement('div');
          marker.className = 'sections bookmarks';
          panel.appendChild(marker);
        }, 'location_on');
      }

      // Watch for section being injected by CustomTabs. Observe document.body
      // (not .mainAnimatedPages) because Jellyfin replaces .mainAnimatedPages
      // when navigating to the admin dashboard — an observer bound to the old
      // element would become orphaned after returning to home (issue 536).
      // Routes to the shared multiplexed body observer.
      run.keep(JE.helpers.observeTabContainers('bookmarks-library-custom-tab', '.sections.bookmarks', renderIfSectionExists, { passMatches: true }));

      // Try immediate render in case tab is already visible
      renderIfSectionExists();
      return change => { if (change.words) redraw(); };
    }
  });

  /**
   * Initialize
   */
  const init = () => {
    console.log(`${logPrefix} Initializing (build id: ${Date.now()})...`);

    let attempts = 0;
    let checkReady: number | undefined;
    const check = () => {
      attempts += 1;
      if (attempts > 300) { clearInterval(checkReady); return false; }
      const je = getJE();
      const ready = !!(je && je.userConfig && je.bookmarks);

      if (attempts % 10 === 0 || attempts <= 5) {
        console.log(`${logPrefix} ready check #${attempts} (JE=${!!je}, userConfig=${!!(je && je.userConfig)}, bookmarks=${!!(je && je.bookmarks)})`);
      }

      if (ready) {
        clearInterval(checkReady);
        // If JE is available only on parent/top, make it accessible locally for this script
        if (!host.JE && je) {
          host.JE = je;
        }
        hookViewEvents();

        start();
        console.log(`${logPrefix} ✓ Ready`);
        return true;
      }
      return false;
    };
    // Once the other pages' modules have run too, so that this page's tab stays the last one. Bookmarks and user data are
    // normally there by then: only a page that loads before them asks again.
    queueMicrotask(() => { if (!check()) checkReady = setInterval(check, 100); });
  }

  // Initialize
  if (document.readyState === 'loading') {
    lifetime.listen(document, 'DOMContentLoaded', init);
  } else {
    init();
  }

}
install(ctx.core);
