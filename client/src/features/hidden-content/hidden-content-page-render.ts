import { installOnce, selectionLease } from './host';
import { newestFirst, normalizeId, type ListedItem } from './model';
import { drawnCards, growList } from '../shared/grow-list';
import { errorStateHtml, pageHeader } from '../shared/page-chrome';
import { damagedNotice } from '../shared/damaged-list';
import { asGuardedNow, offeredUsers, type Group, type PageState, type PageSurface } from './page-model';
import { host, registry } from './host';
/**
 * @file Hidden Content Page — full page render: header, toolbar (search,
 * scoped filter, admin controls), section rendering, and the read-only
 * strip of unhide controls.
 * Split from hidden-content-page.js (code motion; bodies verbatim).
 */
(function () {
    if(!installOnce(host.JellyfinEnhanced,'hidden-content-page-render'))return;
  "use strict";

  const JE = host.JellyfinEnhanced;
  const internal = registry(JE, 'hiddenContentPage');
  const hiddenList = registry(JE, 'hiddenContent');

  const { state, scopeBadgeText, showUnhideConfirmation,
    handleUnhide, handleUnhideMany, maybeInitAdminFilter, onAdminUserChange,
    toOpaqueColor, applyAdminThemeVars, isCssColor, createAdminViewingBadge,
    openAdminAddModal, createGroupCard, setGroupOpen, createSection } = internal;
  // Late-bound cross-module reference (defined in hidden-content-page-nav.js).
  const createPageContainer = (...args: Parameters<PageSurface["createPageContainer"]>) => internal.createPageContainer(...args);

  /**
   * Creates the toolbar with search, scoped filter toggle, and unhide-all button.
   * @returns {{ element: HTMLElement, searchInput: HTMLInputElement, scopedToggle: HTMLButtonElement, unhideAllBtn: HTMLButtonElement }}
   */
  function createToolbar() {
    const toolbar = document.createElement("div");
    toolbar.className = "je-hidden-content-toolbar";

    const searchInput = document.createElement("input");
    searchInput.type = "text";
    searchInput.className = "je-hidden-content-page-search";
    searchInput.placeholder = JE.t('hidden_content_manage_search') || 'Search hidden items...';
    searchInput.value = state.searchQuery;
    toolbar.appendChild(searchInput);

    const scopedToggle = document.createElement("button");
    scopedToggle.className = 'je-hidden-scoped-filter' + (state.scopedOnly ? ' active' : '');
    scopedToggle.setAttribute('aria-pressed', String(state.scopedOnly));
    scopedToggle.textContent = JE.t('hidden_content_scope_filter_button');
    toolbar.appendChild(scopedToggle);

    const unhideAllBtn = document.createElement("button");
    unhideAllBtn.className = "je-hidden-content-page-unhide-all";
    unhideAllBtn.textContent = JE.t('hidden_content_clear_all');
    toolbar.appendChild(unhideAllBtn);
    placeAdminControls(toolbar);

    return { element: toolbar, searchInput, scopedToggle, unhideAllBtn };
  }

  /**
   * Admin-only user filter: pick another user to view (and, in edit mode, edit) their hidden content. Only there once admin
   * status is confirmed and there is at least one other user with hidden items; the server still gates the underlying data.
   */
  function placeAdminControls(toolbar: Element) {
    toolbar.querySelectorAll('.je-hidden-admin-user-filter, .je-hidden-admin-edit-toggle, .je-hidden-admin-add-btn').forEach(control => { control.remove(); });
    if (JE.pluginConfig?.HiddenContentAdmin === false || state.adminIsAdmin !== true || !offeredUsers(state).length) return;
    const selection = selectionLease(JE), controls: HTMLElement[] = [];
    // A plain native <select> styled to match the page's own toolbar controls (search / scoped
    // toggle), so it follows the dark theme instead of the browser default.
    const users = document.createElement("select");
    users.className = "je-hidden-admin-user-filter";
    users.setAttribute('aria-label', JE.t('hidden_content_admin_select_user'));
    users.replaceChildren(...userOptions());
    // IMPORTANT (Android): onAdminUserChange() re-renders, which rebuilds the toolbar and removes
    // this very <select>. Doing that synchronously inside the 'change' handler — while the native
    // picker is still dismissing — crashes the Jellyfin Android app's webview. Blur the control and
    // defer to the next tick so the native picker fully tears down before the element is replaced.
    users.addEventListener('change', () => {
      const { value } = users;
      try { users.blur(); } catch (_) {}
      setTimeout(() => { if (selection.current()) onAdminUserChange(value); }, 0);
    });
    controls.push(users);

    // Edit toggle: only while viewing another user (admin access is already allowed at this point).
    if (state.selectedAdminUserId) {
      const edit = document.createElement("button");
      edit.className = 'je-hidden-admin-edit-toggle' + (state.adminEditMode ? ' active' : '');
      edit.textContent = JE.t(state.adminEditMode ? 'hidden_content_admin_done' : 'hidden_content_admin_edit');
      edit.addEventListener('click', () => {
        state.adminEditMode = !state.adminEditMode;
        renderPage();
      });
      controls.push(edit);
      // Add-items button — only while actively editing this user's hidden content: opens the library-search modal.
      if (state.adminEditMode) {
        const add = document.createElement("button");
        add.className = 'je-hidden-admin-add-btn';
        add.textContent = JE.t('hidden_content_admin_add');
        add.addEventListener('click', () => openAdminAddModal());
        controls.push(add);
      }
    }
    toolbar.querySelector('.je-hidden-content-page-unhide-all')?.before(...controls);
  }

  /** The option pop-up is themed too: options must be OPAQUE, because a translucent colour lets the OS white show through. */
  function userOptions(): HTMLOptionElement[] {
    const tv = JE.themer?.getThemeVariables() ?? {};
    const color = isCssColor(tv.textColor) ? tv.textColor : '#ffffff', background = toOpaqueColor(tv.secondaryBg) || toOpaqueColor(tv.panelBg) || '#1f1f23';
    const option = (value: string, text: string) => {
      const made = document.createElement("option");
      made.value = value;
      made.textContent = text;
      made.selected = value === (state.selectedAdminUserId ?? '');
      Object.assign(made.style, { backgroundColor: background, color });
      return made;
    };
    return [option('', JE.t('hidden_content_admin_view_own')),
      ...offeredUsers(state).map(user => option(user.userId, `${user.userName} (${user.unreadable ? '?' : user.count})`))];
  }

  function offerUsers() {
    const container = shown?.container;
    // Not on the page as it is now (a redraw is due, or another user's list): that is drawn as a whole.
    if (!shown || !container?.isConnected || state.selectedAdminUserId || shown.list !== ownList()) { renderPage(); return; }
    shown.users = state.adminUsers;
    const toolbar = container.querySelector('.je-hidden-content-toolbar'), users = toolbar?.querySelector<HTMLSelectElement>('.je-hidden-admin-user-filter');
    // (Somebody is choosing: the list they have open stays as it is.)
    if (!toolbar || users && document.activeElement === users) return;
    if (!users || !offeredUsers(state).length) { placeAdminControls(toolbar); return; }
    const said = [...users.options].map(each => each.text).join('\n'), now = userOptions();
    if (now.map(each => each.text).join('\n') !== said) users.replaceChildren(...now);
  }

  /**
   * Partitions filtered items into movies, series-related, and scoped-movies arrays.
   * @param {Array} filtered Array of filtered hidden items.
   * @returns {{ movies: Array, seriesRelated: Array, scopedMovies: Array }}
   */
  function partitionItems(filtered: ListedItem[]) {
    const movies = [];
    const seriesRelated = [];
    const scopedMovies = [];
    const castActors = [];

    for (const item of filtered) {
      if (item.type === 'Person') {
        castActors.push(item);
      } else if (item.type === 'Series' || item.type === 'Episode' || item.type === 'Season') {
        seriesRelated.push(item);
      } else if (item.hideScope && item.hideScope !== 'global') {
        scopedMovies.push(item);
      } else {
        movies.push(item);
      }
    }

    return { movies, seriesRelated, scopedMovies, castActors };
  }

  /**
   * The list as it is drawn: its cards stay when the search or the list changes, so what is still listed keeps its
   * element and picture. They belong to one view: `view` names whose list it is, whether it may be edited, and since when
   * the Spoiler Guard is as it is (the pictures of before may be clear).
   */
  let cards = { view: '', made: new Map<string, HTMLElement>() };
  /** Ends the drawing of further cards as the user scrolls down. */
  let stopGrids: (() => void)[] = [];
  const isReadOnly = () => !!state.selectedAdminUserId && !state.adminEditMode;

  /**
   * The card for a key that holds everything it shows: the one there is, or a new one.
   * Read-only invariant: while viewing another user WITHOUT edit mode, no surface
   * may expose an unhide control. Movie/cast cards and the series group cards each build their
   * own buttons — strip every known variant here as the single enforced backstop. In edit mode
   * the buttons stay and route through handleUnhide() to the admin endpoint.
   */
  function cardFor(key: string, make: () => HTMLElement): HTMLElement {
    let card = cards.made.get(key);
    if (!card) {
      card = make();
      if (isReadOnly()) stripUnhideControls(card);
      if (state.guardChangedAt) for (const poster of card.querySelectorAll<HTMLImageElement>('img[src*="/Items/"]')) poster.src = asGuardedNow(poster.src, state.guardChangedAt);
      cards.made.set(key, card);
    }
    // It was fading out, itself or an entry in it, and is still listed: it could not be unhidden.
    card.classList.remove('je-hidden-item-removing');
    for (const part of [card, ...card.querySelectorAll<HTMLElement>('.je-hidden-group-item')]) part.style.opacity = '';
    return card;
  }
  const itemKey = (item: ListedItem) => JSON.stringify(item);

  /** Adds a section with a card for each entry; only those near the screen are made (grow-list.ts). */
  function addSection<T>(list: HTMLElement, name: string, entries: T[], make: (entry: T) => HTMLElement, atLeast: number,
    expandAll?: Parameters<PageSurface['createSection']>[2]) {
    if (entries.length === 0) return;
    const grid = document.createElement('div');
    grid.className = 'je-hidden-content-page-grid';
    const section = createSection(name, grid, expandAll);
    section.dataset.section = name;
    // Below a screen full of cards nobody sees more than its first ones yet.
    const above = list.querySelectorAll('.je-hidden-content-page-grid > :not([aria-hidden="true"])').length;
    list.appendChild(section);
    stopGrids.push(growList(grid, entries, make, { step: 24, first: above < 24 ? 24 : 6, atLeast }));
  }

  /** A card of the movies section (global + scoped combined, scoped get badges). */
  function createMovieCard(item: ListedItem) {
      const card = JE.hiddenContent.createItemCard(item);
      if (item.hideScope && item.hideScope !== 'global') {
        const infoDiv = card.querySelector('.je-hidden-item-meta');
        if (infoDiv) {
          const badge = document.createElement('span');
          badge.className = 'je-hidden-scoped-badge';
          badge.style.marginLeft = '6px';
          badge.textContent = scopeBadgeText(item.hideScope);
          infoDiv.appendChild(badge);
        }
      }
      attachUnhideHandler(card, item);
      return card;
  }

  /**
   * Which entries belong to one show: by the show's Jellyfin id in either spelling, else by its TMDB id, else by name.
   */
  function showKey(item: ListedItem): string {
    const isSeries = item.type === 'Series';
    const id = normalizeId(isSeries ? item.itemId : item.seriesId);
    if (id) return `id:${id}`;
    if (isSeries && item.tmdbId) return `tmdb:${item.tmdbId}`;
    return `name:${(isSeries ? '' : item.seriesName) || item.name || ''}`;
  }

  /** Groups the entries of each show, in the order of its first one. */
  function groupByShow(seriesRelated: ListedItem[]): [string, Group][] {
    const showGroups = new Map<string, Group>();
    for (const item of seriesRelated) {
      const key = showKey(item), isSeries = item.type === 'Series';
      let group = showGroups.get(key);
      if (!group) {
        group = { seriesName: (isSeries ? '' : item.seriesName) || item.name || JE.t('hidden_content_unknown_show'),
          seriesId: (isSeries ? item.itemId : item.seriesId) || '', items: [] };
        showGroups.set(key, group);
      }
      group.items.push(item);
    }

    return [...showGroups];
  }

  /** Adds the shows, whose cards list their entries on demand. */
  function addShows(list: HTMLElement, seriesRelated: ListedItem[], atLeast: number) {
    const isOpen = (key: string) => state.openGroups.get(key) ?? state.groupsOpen;
    const drawn = new Map<string, HTMLElement>();
    addSection(list, 'hidden_content_group_series', groupByShow(seriesRelated), ([key, group]) => {
      const card = cardFor(JSON.stringify(group), () => createGroupCard(group, {
        open: isOpen(key),
        onToggle: open => { state.openGroups.set(key, open); },
        finish: rows => { if (isReadOnly()) stripUnhideControls(rows); },
      }));
      setGroupOpen(card, isOpen(key));
      drawn.set(key, card);
      return card;
    }, atLeast, {
      open: state.groupsOpen,
      toggle: open => {
        state.groupsOpen = open;
        state.openGroups.clear();
        for (const card of drawn.values()) setGroupOpen(card, open);
      },
    });
  }

  /** What a container shows of the user's own list: everything a card of it depends on. Each change of the list makes a new one. */
  let shown: { container: HTMLElement; list: object; users: PageState['adminUsers']; token: number } | null = null;
  const ownList = () => hiddenList.getHiddenData().items;

  function showsNow(container: HTMLElement): boolean {
    return !!JE.hiddenContent && !!shown && shown.container === container && container.firstChild !== null && !state.selectedAdminUserId
      && JE.hiddenContent.isLoadOk() && shown.users === state.adminUsers && shown.token === state.adminLoadToken && shown.list === ownList();
  }

  /** The read of the user's list under way: showing the page twice asks once. */
  let asking: Promise<boolean> | null = null;
  /**
   * The user's list did not come with the start-up answers (a server that was busy or away): asks for it now. When it
   * comes the page draws itself (je-hidden-content-changed); when it does not, the page says so and a press asks again. A
   * damaged list never comes: the page lets its owner start it anew.
   */
  function loadList(container: HTMLElement): void {
    const selection = selectionLease(JE);
    container.replaceChildren(JE.core.ui.skeletonGrid(4, { minWidth: '100%', height: '3em', label: JE.t('hidden_content_admin_loading') }));
    asking ??= JE.hiddenContent.refresh().finally(() => { asking = null; });
    void asking.then(() => {
      if (!selection.current() || JE.hiddenContent.isLoadOk()) return;
      if (hiddenList.isDamaged()) { container.replaceChildren(damagedNotice(JE, JE.t('hidden_content_damaged'), hiddenList.startAnew)); return; }
      container.innerHTML = errorStateHtml(JE.t('hidden_content_admin_load_error'), JE.t('discovery_retry'));
      container.querySelector('button')?.addEventListener('click', () => { loadList(container); });
    });
  }

  /**
   * Renders the full management page with grouped display.
   * Called on page show and whenever hidden content changes.
   * @param {HTMLElement} [targetContainer] - Optional container to render into
   *   (used by custom-tab mode to avoid duplicate-ID conflicts).
   */
  function renderPage(targetContainer?: HTMLElement) {
    let container: HTMLElement | null;
    if (targetContainer) {
      state._customTabContainer = targetContainer;
      container = targetContainer;
    } else if (state._customTabContainer && document.contains(state._customTabContainer)
      && window.location.hash.indexOf('userpluginsettings') === -1) {
      // Re-use stored custom tab container, but not on Plugin Pages route
      container = state._customTabContainer;
    } else {
      state._customTabContainer = null;
      const page = createPageContainer();
      container = document.getElementById("je-hidden-content-container");
      if (!page || !container) return;
    }

    shown = null;
    // The administrator switched Hidden Content off: there is no list.
    if (!JE.hiddenContent) { container.replaceChildren(); return; }
    if(!state.selectedAdminUserId && !JE.hiddenContent.isLoadOk()){loadList(container);return;}

    // Publish theme colours so the admin controls follow the active theme (Purple Haze, etc.).
    applyAdminThemeVars(container);

    // Resolve admin status / load the user list on first render (fire-and-forget; repaints once ready).
    maybeInitAdminFilter();

    // If the selected user dropped out of the (possibly refreshed) list — e.g. they unhid
    // everything — fall back to the admin's own list instead of stranding on an empty grid.
    if (state.selectedAdminUserId && Array.isArray(state.adminUsers)
        && !state.adminUsers.some((u) => u.userId === state.selectedAdminUserId)) {
      if(state.selectedAdminUserId) state.adminLoadToken++;
      state.selectedAdminUserId = null;
      state.adminEditMode = false;
      state.adminItems = null;
      state.adminItemsUserId = null;
      state.adminUserName = '';
    }

    // If admin cross-user access was disabled in config, drop the selected user and edit mode so the
    // page returns to the admin's own list (the server also refuses the admin endpoints when off).
    if (JE.pluginConfig && JE.pluginConfig.HiddenContentAdmin === false) {
      state.adminEditMode = false;
      if(state.selectedAdminUserId) state.adminLoadToken++;
      state.selectedAdminUserId = null;
      state.adminItems = null;
      state.adminItemsUserId = null;
      state.adminUserName = '';
      state.adminLoadError = false;
    }

    // When an admin has selected another user, render that user's items (read-only) instead of own.
    const viewingOther = !!state.selectedAdminUserId;
    // Only surface fetched items once they belong to the currently-selected user, so an in-flight
    // switch never briefly shows the previous user's items under the new user's name/badge.
    const adminReady = viewingOther && state.adminItemsUserId === state.selectedAdminUserId;
    const allItems = viewingOther
      ? (adminReady ? (state.adminItems || []) : [])
      : JE.hiddenContent.getAllHiddenItems();
    const newest = newestFirst([...allItems]);
    const view = JSON.stringify([JE.session?.getEpoch(), state.selectedAdminUserId, state.adminEditMode, state.adminLoadToken, state.guardChangedAt]);
    if (cards.view !== view) cards = { view, made: new Map() };

    // The redraw replaces the search box: someone typing in it keeps the focus and the cursor, and nobody else gets them.
    const typing = container.querySelector<HTMLInputElement>('.je-hidden-content-page-search');
    const selected = typing && document.activeElement === typing ? [typing.selectionStart, typing.selectionEnd] as const : null;

    // Someone on another control keeps their place: the same control, or what stands there now that a card has gone.
    const CONTROLS = 'button, a[href]', place = [...container.querySelectorAll(CONTROLS)].findIndex(control => control === document.activeElement);

    // As many cards as there were, so the page keeps its height and the user their place.
    const had = new Map([...container.querySelectorAll<HTMLElement>('[data-section]')]
      .map(section => [section.dataset.section, drawnCards(section.querySelector('.je-hidden-content-page-grid'))]));
    container.replaceChildren();

    // Whose list is displayed is a chip INSIDE the title row (not a separate banner), so toggling
    // admin view doesn't push the toolbar/grid up and down — the title row is always present.
    container.appendChild(pageHeader({ title: JE.t('hidden_content_manage_title'), icon: 'visibility_off', count: allItems.length },
      ...(viewingOther ? [createAdminViewingBadge()] : [])));

    const toolbar = createToolbar();
    container.appendChild(toolbar.element);

    const list = document.createElement('div');
    container.appendChild(list);

    let listed: ListedItem[] | null = null;
    /** Draws the entries that match the search and the scoped filter; the rest of the page stays. */
    const drawList = (atLeast: ReadonlyMap<string | undefined, number> = new Map()) => {
      const searchQuery = state.searchQuery.toLowerCase();
      const filtered = newest.filter(i =>
        (!searchQuery || i.name?.toLowerCase().includes(searchQuery) || i.seriesName?.toLowerCase().includes(searchQuery))
        // Scoped filter — only show items hidden from Next Up / CW
        && (!state.scopedOnly || i.hideScope && i.hideScope !== 'global'));
      // Another letter of the same name: what matches is on the page.
      if (listed?.length === filtered.length && filtered.every((item, index) => item === listed?.[index])) return;
      listed = filtered;
      stopGrids.forEach(stop => stop());
      stopGrids = [];
      list.replaceChildren();

      if (filtered.length > 0) {
        const { movies, seriesRelated, scopedMovies, castActors } = partitionItems(filtered);
        const room = (name: string) => atLeast.get(name) ?? 0;
        addSection(list, 'hidden_content_group_movies', [...movies, ...scopedMovies], item => cardFor(itemKey(item), () => createMovieCard(item)), room('hidden_content_group_movies'));
        addShows(list, seriesRelated, room('hidden_content_group_series'));
        addSection(list, 'hidden_content_group_cast', castActors, item => cardFor(itemKey(item), () => {
          const card = JE.hiddenContent.createItemCard(item);
          attachUnhideHandler(card, item);
          return card;
        }), room('hidden_content_group_cast'));
        return;
      }
      if (viewingOther && state.adminLoadError) {
        // Load failed — show a retry affordance rather than a misleading "empty".
        list.innerHTML = errorStateHtml(JE.t('hidden_content_admin_load_error'), JE.t('discovery_retry'));
        list.querySelector('button')?.addEventListener('click', () => onAdminUserChange(state.selectedAdminUserId));
        return;
      }
      const emptyDiv = document.createElement("div");
      emptyDiv.className = "je-hidden-content-page-empty";
      if (viewingOther && !adminReady) {
        // Another user's items are still loading — show a loading hint rather than "empty".
        emptyDiv.append(JE.core.ui.skeletonGrid(4, { minWidth: '100%', height: '3em', label: JE.t('hidden_content_admin_loading') }));
      } else {
        emptyDiv.textContent = JE.t('hidden_content_manage_empty');
      }
      list.appendChild(emptyDiv);
    };
    drawList(had);

    // Attach search handler
    let typed = 0;
    toolbar.searchInput.addEventListener('input', () => {
      state.searchQuery = toolbar.searchInput.value;
      // The letter itself is painted first. A list for letters that are followed by others already is not drawn.
      const letter = ++typed, draw = () => { if (letter === typed && list.isConnected) drawList(); };
      if (JE.core.dom) JE.core.dom.afterNextPaint(draw); else draw();
    });

    // Restore focus after re-render
    if (selected) {
      toolbar.searchInput.focus();
      toolbar.searchInput.setSelectionRange(...selected);
    } else if (place >= 0) {
      const controls = container.querySelectorAll<HTMLElement>(CONTROLS);
      controls[Math.min(place, controls.length - 1)]?.focus({ preventScroll: true });
    }

    // Attach scoped filter toggle
    toolbar.scopedToggle.addEventListener('click', () => {
      state.scopedOnly = !state.scopedOnly;
      toolbar.scopedToggle.classList.toggle('active', state.scopedOnly);
      toolbar.scopedToggle.setAttribute('aria-pressed', String(state.scopedOnly));
      // What is hidden from some rows only is mostly episodes: they are listed.
      state.groupsOpen = state.scopedOnly;
      state.openGroups.clear();
      listed = null;
      drawList();
    });

    // Unhide-all handler. Own list → clear own; admin edit mode → clear the viewed user's list via
    // the admin endpoint; read-only admin view → button hidden.
    if (viewingOther && !state.adminEditMode) {
      toolbar.unhideAllBtn.style.display = 'none';
    } else {
      toolbar.unhideAllBtn.addEventListener('click', () => {
        showUnhideConfirmation(JE.t('hidden_content_clear_confirm') || 'Unhide all items?', () => {
          if (viewingOther) {
            handleUnhideMany((state.adminItems || []).map((it) => it._key || it.itemId || ""));
          } else {
            JE.hiddenContent.unhideAll();
          }
        });
      });
    }
    if (!viewingOther) shown = { container, list: ownList(), users: state.adminUsers, token: state.adminLoadToken };
  }

  /**
   * Removes every unhide control from a rendered container, enforcing the read-only contract
   * while an admin views another user's hidden content. Movie/cast cards use
   * `.je-hidden-item-unhide`; series group cards use `.je-hidden-group-unhide`,
   * `.je-hidden-group-item-unhide`, and `.je-hidden-group-unhide-all`. Clicking any of these would
   * call JE.hiddenContent.unhideItem(), which writes to the CURRENT (admin) user's store — so they
   * must never be operable while inspecting another user.
   * @param {HTMLElement} container The rendered content container.
   */
  function stripUnhideControls(container: HTMLElement) {
    container.querySelectorAll(
      '.je-hidden-item-unhide, .je-hidden-group-unhide, .je-hidden-group-item-unhide, .je-hidden-group-unhide-all'
    ).forEach((btn) => btn.remove());
  }

  /**
   * Attaches an unhide click handler to a standard item card.
   * Shows a styled confirmation dialog before unhiding.
   * @param {HTMLElement} card The card element.
   * @param {Object} item The hidden item data.
   */
  function attachUnhideHandler(card: HTMLElement, item: ListedItem) {
    const selection=selectionLease(JE);
    const unhideBtn = card.querySelector('.je-hidden-item-unhide');
    if (unhideBtn) {
      unhideBtn.addEventListener('click', () => {
        showUnhideConfirmation(JE.t('hidden_content_unhide_confirm') || 'Unhide this item?', () => {
          if (!selection.current())return;
          card.classList.add('je-hidden-item-removing');
          handleUnhide(item._key || item.itemId || "");
        }, item.name || JE.t('hidden_content_item'));
      });
    }
  }

  /** Another language: whatever holds the page is drawn anew, seen or not. The cards are too, they have words and dates. */
  function sayAgain(container: HTMLElement | null) {
    cards = { view: '', made: new Map() };
    if (container?.hasChildNodes()) renderPage(container);
  }

  Object.assign(internal, { renderPage, offerUsers, showsNow, sayAgain });

})();
