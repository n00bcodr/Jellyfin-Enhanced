import { bookmarksHost, type BookmarkHost } from './host';
import { createLifetime } from './lifetime';
import type { Library } from './types';
import { opensAtAddress, restoreView, shownView, viewBehind } from '../shared/standalone-page';
import { libraryStandalone } from './library-standalone';
const { ctx } = bookmarksHost();
/**
 * Bookmarks Library View — standalone page (library-entry.ts has the sidebar link and the address).
 * Typed entry retaining the established library DOM and public bridge.
 */
function install(JE: BookmarkHost) {
  const lifetime = createLifetime(ctx, 'library-page');
  const setInterval = lifetime.interval;

  
  const internal = ctx.own.bookmarksLibrary = ctx.own.bookmarksLibrary || {};

  if (!JE?.pluginConfig?.BookmarksEnabled) return;

  // Late-bound cross-module reference (defined in bookmarks-library-render.js).
  const renderIfSectionExists = (...args: Parameters<Library["renderIfSectionExists"]>) => { const fn = internal.renderIfSectionExists; if (!fn) throw new Error("Missing bookmark module: renderIfSectionExists"); return fn(...args); };

  // Sidebar navigation state
  /** Polling interval for detecting pushState navigations. */
  const LOCATION_WATCH_INTERVAL_MS = 150;

  const pageState: {pageVisible: boolean; previousPage: HTMLElement | null; locationSignature: string | null; locationTimer: number | null} = {
    pageVisible: false,
    previousPage: null,
    locationSignature: null,
    locationTimer: null,
  };

  const address = libraryStandalone(JE);

  // ============================================================
  // Standalone page (sidebar navigation, no Plugin Pages / Custom Tabs)
  // ============================================================

  /**
   * Creates or retrieves the bookmarks standalone page container.
   * @returns {HTMLElement}
   */
  function createPageContainer() {
    let page = document.getElementById('je-bookmarks-standalone-page');
    if (!page) {
      page = document.createElement('div');
      page.id = 'je-bookmarks-standalone-page';
      page.className = 'page type-interior mainAnimatedPage hide';
      page.setAttribute('data-title', JE.t('bookmarks_library_title'));
      page.setAttribute('data-backbutton', 'true');
      page.setAttribute('data-url', '#/bookmarks');
      page.setAttribute('data-type', 'custom');

      const contentWrapper = document.createElement('div');
      contentWrapper.setAttribute('data-role', 'content');

      const contentPrimary = document.createElement('div');
      contentPrimary.className = 'content-primary je-bookmarks-page';

      const container = document.createElement('div');
      container.className = 'sections bookmarks';

      contentPrimary.appendChild(container);
      contentWrapper.appendChild(contentPrimary);
      page.appendChild(contentWrapper);

      const mainContent = document.querySelector<HTMLElement>('.mainAnimatedPages');
      if (mainContent) {
        mainContent.appendChild(page);
      } else {
        document.body.appendChild(page);
      }
    }
    return page;
  }

  /**
   * Shows the standalone bookmarks page, hiding the currently active Jellyfin page.
   */
  function showPage() {
    if (pageState.pageVisible) return;
    if (!opensAtAddress(address)) return;

    pageState.pageVisible = true;
    startLocationWatcher();
    const page = createPageContainer();

    const expectedHash = '#/bookmarks';
    if (window.location.hash !== expectedHash) {
      history.pushState({ page: 'bookmarks' }, 'Bookmarks', expectedHash);
    }

    const activePage = shownView('je-bookmarks-standalone-page');
    if (activePage) {
      pageState.previousPage = viewBehind(page, activePage);
      activePage.classList.add('hide');
      activePage.dispatchEvent(
        new CustomEvent('viewhide', {
          bubbles: true,
          detail: { type: 'interior' },
        }),
      );
    }

    page.classList.remove('hide');

    page.dispatchEvent(
      new CustomEvent('viewshow', {
        bubbles: true,
        detail: {
          type: 'custom',
          isRestored: false,
          options: {},
        },
      }),
    );

    page.dispatchEvent(
      new CustomEvent('pageshow', {
        bubbles: true,
        detail: {},
      }),
    );

    // Trigger render into the standalone page's container
    renderIfSectionExists();
  }

  /**
   * Hides the standalone bookmarks page and restores the previous view.
   */
  function hidePage() {
    if (!pageState.pageVisible) return;

    const page = document.getElementById('je-bookmarks-standalone-page');
    if (page) {
      page.classList.add('hide');
      page.dispatchEvent(
        new CustomEvent('viewhide', {
          bubbles: true,
          detail: { type: 'custom' },
        }),
      );
    }

    if (pageState.previousPage && !shownView('je-bookmarks-standalone-page')) {
      restoreView(pageState.previousPage, page);
    }

    pageState.pageVisible = false;
    pageState.previousPage = null;
    stopLocationWatcher();
  }

  /**
   * Starts polling for pushState-based navigation changes.
   * Jellyfin's router uses pushState which doesn't fire popstate/hashchange.
   */
  function startLocationWatcher() {
    if (pageState.locationTimer) return;
    pageState.locationSignature = `${window.location.pathname}${window.location.hash}`;
    pageState.locationTimer = setInterval(() => {
      const signature = `${window.location.pathname}${window.location.hash}`;
      if (signature !== pageState.locationSignature) {
        pageState.locationSignature = signature;
        handleNavigation();
      }
    }, LOCATION_WATCH_INTERVAL_MS);
  }

  /**
   * Stops the location polling interval.
   */
  function stopLocationWatcher() {
    if (pageState.locationTimer) {
      clearInterval(pageState.locationTimer);
      pageState.locationTimer = null;
    }
  }

  /**
   * Handles navigation events -- shows or hides the page based on the URL.
   */
  function handleNavigation() {
    const hash = window.location.hash;
    const path = window.location.pathname;
    if (hash.startsWith('#/bookmarks') || path === '/bookmarks') {
      showPage();
    } else if (pageState.pageVisible) {
      hidePage();
    }
  }

  /**
   * Handles viewshow events from Jellyfin's page system.
   * Hides our page when Jellyfin shows a different page.
   * @param {CustomEvent} e The viewshow event.
   */
  function handleViewShow(e: Event) {
    const targetPage = e.target;
    if (!(targetPage instanceof Element) || targetPage.id === 'je-bookmarks-standalone-page') return;
    if (pageState.pageVisible) hidePage();
    // Jellyfin's router answers an in-app visit to our route with "Page not found"; once that has shown, show ours over it as a full load does.
    queueMicrotask(handleNavigation);
  }

  /**
   * Handles clicks on Jellyfin navigation elements.
   * Hides our page when the user clicks a nav button that isn't ours.
   * @param {MouseEvent} e The click event.
   */
  function handleNavClick(e: Event) {
    if (!(e.target instanceof Element)) return;
    if (!pageState.pageVisible) return;
    const btn = e.target.closest('.headerTabs button, .navMenuOption, .headerButton');
    if (btn && !btn.classList.contains('je-nav-bookmarks-item')) {
      hidePage();
    }
  }

  Object.assign(internal, {
    showPage,
    hidePage,
    handleNavigation,
    handleViewShow,
    handleNavClick,
  });

}
install(ctx.core);
