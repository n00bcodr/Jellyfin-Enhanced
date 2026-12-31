import { bookmarksHost, loadBookmarks, type BookmarkHost } from './host';
import { errorStateHtml, pageHeaderHtml } from '../shared/page-chrome';
import { findActiveTabContainer } from '../shared/tab-container';
import { ask } from '../shared/question';
import { required } from './dom';
import { displayBookmarks, groupByItem, normalizeMediaType } from './domain';
import { createLifetime } from './lifetime';
import type { Group, Library, MediaTab } from './types';
const { ctx, getApi } = bookmarksHost();
/**
 * Bookmarks Library View — mount detection + main library rendering.
 * The page is drawn once; a change of the bookmarks changes what is on it in place, in the task of the press.
 * Typed entry retaining the established library DOM and public bridge.
 */
function install(JE: BookmarkHost) {
  const lifetime = createLifetime(ctx, 'library-render');

  
  const internal = ctx.own.bookmarksLibrary = ctx.own.bookmarksLibrary || {};

  if (!JE?.pluginConfig?.BookmarksEnabled) return;

  // Late-bound cross-module references (defined in bookmarks-library-items.js
  // and bookmarks-library-modals.js).
  const renderBookmarkItems = (...args: Parameters<Library["renderBookmarkItems"]>) => { const fn = internal.renderBookmarkItems; if (!fn) throw new Error("Missing bookmark module: renderBookmarkItems"); return fn(...args); };
  const showDuplicatesSyncModal = (...args: Parameters<Library["showDuplicatesSyncModal"]>) => { const fn = internal.showDuplicatesSyncModal; if (!fn) throw new Error("Missing bookmark module: showDuplicatesSyncModal"); return fn(...args); };

  const logPrefix = '🪼 Jellyfin Enhanced: Bookmarks Library:';
  /** The drawing under way. */
  let rendering: object | null = null;
  let lastMountedContainer: HTMLElement | null = null;
  /** When the library was drawn: coming back within REDRAW_MS shows it as it was left. */
  let drawnAt = 0;
  const REDRAW_MS = 60_000;

  // The mounted-container guard suppresses re-renders while the same DOM
  // node stays populated — which is exactly what happens across an SPA user
  // switch (the Custom Tabs panel survives logout/login), leaving user A's
  // rendered bookmarks visible to user B (upstream discussion about stale
  // bookmarks after switching accounts). Drop the guard on the transition,
  // then force a fresh render once the new user's bookmarks are loaded.
  // (What the one before still waits for holds nothing up.)
  lifetime.keep(JE.session?.onUserChange('bookmarks-library-render-state', () => { rendering = asking = null; forget(); }));
  /** The library as it is drawn. */
  interface View { readonly container: HTMLElement; readonly frame: Element; readonly search: HTMLInputElement; update(again?: boolean): Promise<void> }
  let view: View | null = null;
  /** The next visit draws it anew, from nothing. */
  function forget() {
    lastMountedContainer = null;
    view = null;
  }
  function redraw() {
    const typed = view?.search.value ?? '', container = view?.container;
    forget();
    renderIfSectionExists();
    // Only the words are other ones: the search somebody typed stays.
    const there = view as View | null;
    if (typed && there && there.container === container) {
      there.search.value = typed;
      void there.update();
    }
  }
  lifetime.listen(document, 'je:user-data-loaded', () => { forget(); renderIfSectionExists(); });
  lifetime.listen(document, 'je-bookmarks-updated', () => {
    if (isDrawn(view)) void view.update();
    else {
      lastMountedContainer = null;
      renderIfSectionExists();
    }
  });
  const isDrawn = (there: View | null): there is View => !!there && there.container.isConnected && there.container.contains(there.frame);
  /** The Spoiler Guard changed while the library was on screen: what it shows goes as soon as it is left. */
  let outdated = false;
  const emptyBut = (onScreen: HTMLElement | null) => {
    for (const section of document.querySelectorAll('.sections.bookmarks')) if (section !== onScreen) section.replaceChildren();
  };
  // The cards may name what the guard hides now: the next visit draws them anew. Its tab would show what is left in it for a
  // moment first, so nothing is. The library on screen stays, with the search and the form somebody is in: its cards are read
  // again where they stand (library-items.ts).
  lifetime.listen(window, 'je:spoiler-state-changed', () => {
    const onScreen = findActiveBookmarksContainer();
    if (!isDrawn(view) || view.container !== onScreen) forget();
    outdated = onScreen !== null;
    emptyBut(onScreen);
  });

  /**
   * Render when section exists or bookmarks updated
   */
  function renderIfSectionExists(matches?: NodeListOf<Element>) {
    // Prevent re-entrant renders triggered by our own DOM mutations
    if (rendering || !JE.pluginConfig?.BookmarksEnabled) return;

    const container = findActiveBookmarksContainer(matches);
    if (!container) {
      if (outdated) { outdated = false; emptyBut(null); }
      if (Date.now() - drawnAt >= REDRAW_MS) lastMountedContainer = null;
      return;
    }

    // Only render if container changed (new DOM node) or is empty
    const shouldRender = container !== lastMountedContainer
      || !container.hasChildNodes()
      || (lastMountedContainer && !document.contains(lastMountedContainer));

    if (shouldRender) {
      revealSection(container);
      const mine = rendering = {};
      outdated = false;
      lastMountedContainer = container;
      drawnAt = Date.now();
      let completed = false;
      renderBookmarksLibrary(container).then(() => {
        completed = true;
      }).catch(error => {
        console.error(`${logPrefix} Failed to render bookmarks:`, error);
      }).finally(() => {
        if (rendering !== mine) return;
        rendering = null;
        // A tab can be replaced or user data invalidated while poster requests
        // are pending. Reconcile once more; the populated-container guard
        // prevents our own DOM mutations from rendering it again.
        // Custom Tabs can also clear the same marker during a pending render.
        // Retry an emptied marker after success, but never spin on a failure.
        if (lastMountedContainer !== container || findActiveBookmarksContainer() !== container ||
            (completed && !container.hasChildNodes())) {
          renderIfSectionExists();
        }
      });
    }
  }

  /** The placeholder in the visible Home tab (`matches`: the tab watcher's query of them). */
  const findActiveBookmarksContainer = (matches?: NodeListOf<Element>) => findActiveTabContainer(JE.helpers, '.sections.bookmarks', matches);

  function clear() {
    forget();
    for (const name of ['library-items', 'library-modals', 'library-replacements', 'library-render']) ctx.own.bookmarkLifetimes?.[name]?.cancelPending?.();
    document.querySelectorAll('.sections.bookmarks').forEach(section => { section.replaceChildren(); });
  }

  /**
   * Bind to viewshow so CustomTabs triggers render
   */
  function hookViewEvents() {
    lifetime.keep(JE.core.navigation.onViewPage((_view, _element, _hash, _itemPromise, rawEvent) => {
      // Only real viewshow events carry the shown view element on
      // e.detail.view; router-internal notifications (rawEvent == null) were
      // never seen by the old document-level listener either.
      const e = rawEvent;
      if (!e) return;
      if (rendering) return;
      // Use the same active-container search as the mount observer. A cached,
      // hidden page may be the first match in a document-level view event.
      renderIfSectionExists();
    }));
  }

  /**
   * Remove hidden styles often set by CustomTabs placeholders
   */
  function revealSection(container: HTMLElement) {
    container.classList.remove('hide');
    container.style.removeProperty('display');
    container.style.removeProperty('visibility');
  }

  /** The read of the stored bookmarks under way: showing the page twice asks once. */
  let asking: Promise<boolean> | null = null;
  /**
   * The bookmarks did not come with the start-up answers (a server that was busy or away): asks for them now. When they do
   * not come either the page says so, rather than showing an empty library, and a press asks again.
   */
  async function loadStored(container: HTMLElement): Promise<void> {
    const isCurrent = lifetime.current();
    const mine = asking ??= loadBookmarks(JE, getApi).finally(() => { if (asking === mine) asking = null; });
    const loaded = await mine;
    if (!isCurrent()) return;
    if (loaded) return renderBookmarksLibrary(container);
    container.innerHTML = errorStateHtml(JE.t('page_load_failed'), JE.t('bookmark_item_retry'));
    container.querySelector('button')?.addEventListener('click', () => { void renderBookmarksLibrary(container); }, { once: true });
  }

  /**
   * Render bookmarks library content: all of it into a container that does not have it yet, otherwise what changed since,
   * and what Jellyfin says about the items on screen.
   */
  async function renderBookmarksLibrary(container: HTMLElement) {
    if (JE.userConfig?.bookmarkRevision === null) { await loadStored(container); return; }
    const isNew = !isDrawn(view) || view.container !== container;
    if (isNew) view = createView(container);
    await view?.update(!isNew);
  }

  /** Draws what stays: the search, the tabs and the buttons. */
  function createView(container: HTMLElement): View {
    const isCurrent = lifetime.current();
    const groupsNow = (): Record<string, Group> => groupByItem(displayBookmarks(JE.userConfig?.bookmark?.bookmarks));
    const has = (groups: Record<string, Group>, tab: MediaTab): boolean => Object.values(groups).some(group => group.type === tab);
    const first = groupsNow(), tabs: MediaTab[] = ['movie', 'tv', 'other'];
    let currentTab = normalizeMediaType(container.dataset.currentTab || 'movie');
    if (!has(first, currentTab)) currentTab = tabs.find(tab => has(first, tab)) ?? currentTab;
    const names: Record<MediaTab, string> = { movie: 'bookmarks_library_tab_movies', tv: 'bookmarks_library_tab_series', other: 'bookmarks_library_tab_others' };
    const button = (className: string, icon: string, words: string) => `
      <button class="${JE.escapeHtml(className)} je-btn-footer">
        <span class="material-icons" aria-hidden="true">${JE.escapeHtml(icon)}</span>
        <span>${JE.t(words)}</span>
      </button>`;

    container.innerHTML = `
      <div class="je-bookmarks-wrapper">
        ${pageHeaderHtml({ title: JE.t('bookmarks_library_title'), icon: 'bookmark', count: 0 })}
        <input type="search" class="je-bookmark-search je-input" aria-label="${JE.escapeHtml(JE.t('bookmark_search'))}" placeholder="${JE.escapeHtml(JE.t('bookmark_search'))}">
        <div class="je-bookmark-tabs">
          ${tabs.map(tab => `<button class="je-tab" data-tab="${JE.escapeHtml(tab)}">${JE.t(names[tab])}</button>`).join('')}
        </div>
        <div class="bookmarks-container">
          <div class="je-bookmarks-empty">
            <div class="je-bookmarks-empty-icon material-icons" aria-hidden="true">bookmark_border</div>
            <div class="je-bookmarks-empty-title">${JE.t('bookmarks_library_empty_title')}</div>
            <div class="je-bookmarks-empty-hint">${JE.t('bookmarks_library_empty_hint')}</div>
          </div>
          <div class="je-bookmarks-grid" id="bookmarks-items-container"></div>
          <div class="je-bookmark-actions-footer">
            ${button('btnFindDuplicates', 'merge', 'bookmarks_library_button_find_duplicates')}
            ${button('btnCleanupBookmarks', 'cleaning_services', 'bookmarks_library_button_cleanup')}
            ${button('btnDeleteAllBookmarks je-btn-footer-delete', 'delete', 'bookmarks_library_button_delete_all')}
          </div>
        </div>
      </div>
    `;
    const frame = required<HTMLElement>(container, '.je-bookmarks-wrapper'), search = required<HTMLInputElement>(frame, '.je-bookmark-search');
    const body = required<HTMLElement>(frame, '.bookmarks-container'), grid = required<HTMLElement>(body, '.je-bookmarks-grid');
    const count = required<HTMLElement>(frame, '.je-page-count');
    const empty = required<HTMLElement>(body, '.je-bookmarks-empty'), full = [grid, required<HTMLElement>(body, '.je-bookmark-actions-footer')];

    let groups = first, isEmpty: boolean | undefined;
    const drawItems = (again = false) => renderBookmarkItems(grid, groups, currentTab, { query: search.value, again });
    function drawTab(tab: MediaTab) {
      currentTab = container.dataset.currentTab = tab;
      for (const button of frame.querySelectorAll<HTMLElement>('.je-tab')) button.classList.toggle('active', button.dataset.tab === tab);
    }
    drawTab(currentTab);
    search.addEventListener('input', () => { if (isCurrent()) void drawItems(); });
    for (const button of frame.querySelectorAll<HTMLElement>('.je-tab')) button.addEventListener('click', () => {
      if (!isCurrent()) return;
      drawTab(normalizeMediaType(button.dataset.tab));
      void drawItems();
    });

    // Duplicate bookmark groups and the offer to merge them, from the records as they are now
    required<HTMLButtonElement>(frame, '.btnFindDuplicates').addEventListener('click', () => {
      if (isCurrent()) void showDuplicatesSyncModal(displayBookmarks(JE.userConfig?.bookmark?.bookmarks));
    });
    const cleanup = required<HTMLButtonElement>(frame, '.btnCleanupBookmarks');
    cleanup.addEventListener('click', () => { if (isCurrent()) void cleanUp(cleanup); });
    required<HTMLButtonElement>(frame, '.btnDeleteAllBookmarks').addEventListener('click', () => { if (isCurrent()) void deleteAll(); });

    return {
      container, frame, search,
      async update(again) {
        groups = groupsNow();
        count.textContent = String(Object.values(groups).reduce((sum, group) => sum + group.bookmarks.length, 0));
        const isEmptyNow = Object.keys(groups).length === 0;
        if (isEmptyNow !== isEmpty) body.replaceChildren(...(isEmptyNow ? [empty] : full));
        isEmpty = isEmptyNow;
        await drawItems(again);
      }
    };
  }

  /** Which items are gone only the server knows: the button turns until it has said so. */
  async function cleanUp(button: HTMLButtonElement) {
    const isCurrent = lifetime.current(), label = required<HTMLElement>(button, 'span:last-child'), words = label.textContent;
    button.disabled = true;
    label.innerHTML = '<span class="material-icons" aria-hidden="true" style="animation: spin 1s linear infinite;">refresh</span>';
    try {
      const { cleaned, errors, told } = await ctx.own.bookmarks.cleanupOrphaned();
      if (isCurrent() && !told) {
        const words = !errors ? 'bookmark_cleanup_complete' : cleaned ? 'bookmark_cleanup_partly' : 'bookmark_cleanup_failed';
        JE.toast(JE.t(words, { count: Number(cleaned) }), 4000, { failed: errors > 0 });
      }
    } catch (error) {
      console.error('Cleanup failed:', error);
      if (isCurrent()) JE.toast(JE.t('bookmark_cleanup_failed'), 3000, { failed: true });
    } finally {
      button.disabled = false;
      label.textContent = words;
    }
  }

  async function deleteAll() {
    const isCurrent = lifetime.current();
    if (!await ask(JE, { text: JE.t('bookmark_delete_all_confirm'), accept: JE.t('bookmarks_library_button_delete_all') }, lifetime.modal) || !isCurrent()) return;
    // Rejects when it was not saved: that was said, and they are all back.
    if (await ctx.own.bookmarks.deleteAll().catch(() => false) && isCurrent()) JE.toast(JE.t('bookmark_deleted_all'), 3000);
  }

  Object.assign(internal, {
    renderIfSectionExists,
    redraw,
    clear,
    hookViewEvents,
    renderBookmarksLibrary,
  });

}
install(ctx.core);
