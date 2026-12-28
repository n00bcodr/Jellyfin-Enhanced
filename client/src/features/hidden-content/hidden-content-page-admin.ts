import { getApi } from './host';
import { installOnce, lease, onDispose, selectionLease } from './host';
import { pageLease } from './host';
import { record, decodeLibraryItem, decodeSeerrSearch, isGlobalHide, isSameItem, isSameTmdbTitle, kindText, tmdbKey, type HiddenItem } from './model';
import { asGuardedNow, offeredUsers, type SearchResult, type PageSurface } from './page-model';
import { hiddenContentContext, host, registry, seerrPeers } from './host';
import { isIdle, setIdle } from '../shared/idle-control';
import { holdFocus } from '../shared/modal-focus';
import { tmdbImage } from '../../core/tmdb-image';
import { escapeHtml } from '../../core/ui/escape-html';
/**
 * @file Hidden Content Page — admin cross-user view: user resolution, the
 * user filter, theming helpers, unhide routing, and the add-items modal.
 * Split from hidden-content-page.js (code motion; bodies verbatim).
 */
(function () {
    if(!installOnce(host.JellyfinEnhanced,'hidden-content-page-admin'))return;
  "use strict";

  const JE = host.JellyfinEnhanced;
  const internal = registry(JE, 'hiddenContentPage');
  const seerr = seerrPeers(JE, hiddenContentContext(JE));

  const { state, POSTER_MAX_WIDTH } = internal;
  // Late-bound cross-module reference (defined in hidden-content-page-render.js).
  const renderPage = (...args: Parameters<PageSurface["renderPage"]>) => internal.renderPage(...args);

  const logPrefix = '🪼 Jellyfin Enhanced: Hidden Content Page:';

  // ============================================================
  // Admin cross-user view
  // ============================================================

  /**
   * Resolves whether the current user is an administrator, mirroring the
   * shared JE.helpers.isAdmin() into this page's own state.adminIsAdmin
   * (read synchronously elsewhere in this module: init.js, render.js).
   * @returns {boolean}
   */
  function resolveIsAdmin() {
    if (state.adminIsAdmin === null) {
      state.adminIsAdmin = JE.helpers.isAdmin();
    }
    return state.adminIsAdmin;
  }

  /**
   * Lazily loads the admin user-filter: resolves admin status and, for admins, the list
   * of users who have hidden content. Re-renders once the dropdown becomes available.
   * Safe to call on every render — it no-ops once the list is cached and re-fetches only
   * after the cache is invalidated (state.adminUsers reset to null). Never throws.
   */
  async function maybeInitAdminFilter() {
    const view=pageLease(JE);
    // Respect the admin config toggle: when cross-user access is disabled, never build the filter
    // (and never call the admin endpoints, which the server also refuses).
    if (JE.pluginConfig && JE.pluginConfig.HiddenContentAdmin === false) return;
    if (state.adminUsers !== null || state.adminUsersLoading) return;
    // If the page is left mid-fetch (hidePage forgets this read), a late completion must NOT repopulate
    // adminUsers — that would defeat the fresh re-init on re-open. Choosing a user meanwhile changes nothing for it.
    const reading = state.adminUsersLoading = {};
    try {
      const isAdmin = resolveIsAdmin();
      if (!isAdmin) return;
      const list = await JE.hiddenContent.fetchHiddenContentUsers();
      // null = transient failure: leave adminUsers null so a later render retries, and do NOT
      // re-render here (re-rendering would re-enter this function and spin a fetch/render loop).
      if (list === null) return;
      if (!view.current() || state.adminUsersLoading !== reading) return; // page left during the fetch — discard stale result
      state.adminUsers = state.knownAdminUsers = list;
      internal.offerUsers();
    } catch (e) {
      console.warn(`${logPrefix} admin filter init failed`, e);
    } finally {
      if (state.adminUsersLoading === reading) state.adminUsersLoading = null;
    }
  }

  /**
   * Handles a change of the admin user-filter dropdown. Empty value returns to the
   * admin's own list; any other value loads that user's hidden content read-only.
   * A monotonically increasing token discards stale responses if the admin switches
   * users quickly, and search/scoped filters reset so they don't leak across views.
   * @param {string} value Selected user id (N format) or '' for own list.
   */
  async function onAdminUserChange(value: string | null) {
    const view=pageLease(JE);
    const token = ++state.adminLoadToken;
    state.searchQuery = '';
    state.scopedOnly = false;
    state.adminEditMode = false; // always start a freshly-selected user in read-only view
    state.adminLoadError = false;

    if (!value) {
      state.selectedAdminUserId = null;
      state.adminItems = null;
      state.adminItemsUserId = null;
      state.adminUserName = '';
      renderPage();
      return;
    }

    state.selectedAdminUserId = value;
    const match = offeredUsers(state).find((u) => u.userId === value);
    state.adminUserName = match ? match.userName : value;
    // Clear any prior user's items and repaint to a loading state until the fetch resolves.
    state.adminItems = null;
    state.adminItemsUserId = null;
    renderPage();

    const items = await JE.hiddenContent.fetchUserHiddenItemsForAdmin(value);
    if (token !== state.adminLoadToken) return; // a newer selection superseded this one
    if (!view.current()) {
      // The page was left before the list came: it opens on the own list again, not on a wait nobody ends.
      state.selectedAdminUserId = null;
      state.adminUserName = '';
      return;
    }
    if (items === null) {
      // Load failed — surface an error (with retry) rather than a misleading empty grid. Leaving
      // adminItemsUserId null keeps adminReady false so the error branch renders.
      state.adminLoadError = true;
    } else {
      state.adminItems = items;
      state.adminItemsUserId = value;
    }
    renderPage();
  }

  /**
   * Converts a colour to an opaque form (drops any alpha) so it is safe as a native <option>
   * background — a translucent colour would let the OS-default white show through. Returns null
   * for gradients / unparseable values so callers fall back to a solid default.
   * @param {string} c A CSS colour (rgb/rgba/hex).
   * @returns {string|null}
   */
  function toOpaqueColor(c: unknown) {
    if (typeof c !== 'string') return null;
    const s = c.trim();
    const m = s.match(/^rgba?\(([^)]+)\)$/i);
    if (m) {
      const parts = m[1]?.split(/[,\s/]+/).filter(Boolean) || [];
      if (parts.length >= 3) return `rgb(${parts[0]}, ${parts[1]}, ${parts[2]})`;
    }
    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s)) return s;       // opaque hex
    if (/^#([0-9a-f]{8})$/i.test(s)) return '#' + s.slice(1, 7); // hex8 → drop alpha
    return null;
  }

  /**
   * Publishes the active theme's accent / text / surface colours as CSS custom properties on the
   * page container so the admin controls (dropdown, edit toggle, badges) follow the user's theme
   * (e.g. Purple Haze) instead of hard-coded colours. The CSS carries sensible fallbacks, so this
   * is best-effort — missing theme variables simply leave the defaults in place.
   * @param {HTMLElement} container The rendered content container.
   */
  function applyAdminThemeVars(container: HTMLElement) {
    if (!container || !(JE.themer && JE.themer.getThemeVariables)) return;
    let tv;
    try { tv = JE.themer.getThemeVariables() || {}; } catch (e) { return; }
    // Only publish VALID CSS colours. A malformed theme value written to the property would make
    // color-mix() invalid AND defeat the CSS var() fallback (which only applies when the property is
    // unset), so we leave the property unset on anything the browser doesn't accept as a colour.
    if (isCssColor(tv.primaryAccent)) container.style.setProperty('--je-hc-accent', tv.primaryAccent);
    // Without a theme JE knows it is a guess, and Jellyfin's own (the sheet's fallback) is dark in light themes.
    if (JE.themer.activeTheme?.key !== 'default' && isCssColor(tv.textColor)) container.style.setProperty('--je-hc-text', tv.textColor);
  }

  /**
   * Returns true if `v` is a colour the browser accepts (so it's safe inside color-mix() / var()).
   * Falls back to a permissive check where the CSS API is unavailable.
   * @param {*} v
   * @returns {boolean}
   */
  function isCssColor(v: unknown): v is string {
    if (typeof v !== 'string' || v.trim() === '') return false;
    if (typeof CSS === 'undefined' || typeof CSS.supports !== 'function') return true;
    return CSS.supports('color', v.trim());
  }

  /**
   * Builds the "Viewing: <user> · read-only" badge shown above the grid while an
   * admin is inspecting another user's hidden content.
   * @returns {HTMLElement}
   */
  function createAdminViewingBadge() {
    const editing = state.adminEditMode;
    // A compact chip that lives INSIDE the always-present page header (right of the title), so
    // entering/leaving admin view never inserts a block that shifts the page down.
    const chip = document.createElement('div');
    chip.className = 'je-hidden-admin-viewing-badge' + (editing ? ' je-hidden-admin-editing' : '');
    // Read-only nuance lives in the eye icon + tooltip (and the Edit button); keeps the chip short.
    if (!editing) chip.title = JE.t('hidden_content_admin_readonly_note');

    const icon = document.createElement('span');
    icon.className = 'material-icons je-hidden-admin-viewing-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = editing ? 'edit' : 'visibility';
    chip.appendChild(icon);

    const who = document.createElement('span');
    who.className = 'je-hidden-admin-viewing-user';
    const displayName = state.adminUserName || state.selectedAdminUserId || '';
    who.textContent = JE.t(editing ? 'hidden_content_admin_editing_user' : 'hidden_content_admin_viewing_user', { userName: displayName });
    chip.appendChild(who);

    return chip;
  }

  /**
   * Routes a single-item unhide to the correct store: the admin endpoint when editing another
   * user, otherwise the current user's own store. No-op in read-only admin view.
   * @param {string} key Item key (item._key || item.itemId).
   */
  function handleUnhide(key: string) {
    if (state.selectedAdminUserId) {
      if (state.adminEditMode) adminUnhide([key]);
      return; // read-only view: ignore (the control should already be stripped)
    }
    JE.hiddenContent.unhideItem(key);
  }

  /**
   * Routes a bulk unhide (whole show / unhide-all) the same way as {@link handleUnhide}.
   * @param {string[]} keys Item keys to unhide.
   */
  function handleUnhideMany(keys: string[]) {
    if (!Array.isArray(keys) || keys.length === 0) return;
    if (state.selectedAdminUserId) {
      if (state.adminEditMode) adminUnhide(keys);
      return;
    }
    keys.forEach((k) => JE.hiddenContent.unhideItem(k));
  }

  /**
   * After a request about another user's list that failed or was not answered in time: the server may have done it all the
   * same, so the list is read again. When that fails too, or something else was hidden or unhidden meanwhile, the page
   * keeps what it has.
   */
  async function readListAgain(uid: string, token: { current(): boolean }) {
    const before = state.adminItems;
    const items = await JE.hiddenContent.fetchUserHiddenItemsForAdmin(uid);
    if (!items || !token.current() || state.adminItems !== before) return;
    state.adminItems = items;
    if (Array.isArray(state.adminUsers)) state.adminUsers = state.adminUsers.map((x) => (x.userId === uid ? { ...x, count: items.length } : x));
    renderPage();
  }

  /** Says what failed for another user, above "Add items" and this page's questions: those lie over JE's other messages. */
  function sayFailed(key: string, userName: string) {
    const said = JE.toast?.(JE.t(key, { userName: escapeHtml(userName) }), 5000, { failed: true });
    if (said) said.style.zIndex = '100002';
  }

  /**
   * Performs an admin-side unhide for the currently-viewed user, then prunes the local cache and
   * repaints. Keeps the dropdown count roughly in sync without a full refetch.
   * @param {string[]} keys Item keys to unhide for state.selectedAdminUserId.
   */
  async function adminUnhide(keys: string[]) {
    const token=selectionLease(JE,false), account=lease(JE);
    const uid = state.selectedAdminUserId;
    if (!uid) return;
    const userName = state.adminUserName || uid;
    const ok = await JE.hiddenContent.adminUnhideForUser(uid, keys);
    // Said wherever the administrator is by now, with the user's name: it can take half a minute.
    if (!ok && account.current()) sayFailed('hidden_content_admin_unhide_failed', userName);
    if (!token.current()) return;
    if (!ok) {
      renderPage(); // So that nothing stays faded out.
      await readListAgain(uid, token);
      return;
    }
    const removed = new Set(keys);
    if (Array.isArray(state.adminItems)) {
      state.adminItems = state.adminItems.filter((it) => !removed.has(it._key));
    }
    if (Array.isArray(state.adminUsers)) {
      // Immutable update: replace the entry rather than mutating the cached object in place.
      state.adminUsers = state.adminUsers.map((x) =>
        x.userId === uid ? { ...x, count: Math.max(0, (x.count || 0) - removed.size) } : x);
    }
    renderPage();
  }

  // The administrator's switch for this view: another user's list leaves the page in the same moment, with what is open over
  // it; the choice of users comes and goes on the page as it is.
  JE.live?.feature({
    name: 'hidden-content-admin', config: ['HiddenContentAdmin'], first: true,
    apply() {
      document.querySelector<HTMLElement>('.je-hidden-admin-add-overlay .je-hidden-management-close')?.click();
      state.adminUsers = state.knownAdminUsers = null;
      const container = state._customTabContainer || document.getElementById('je-hidden-content-container');
      if (container?.isConnected && (state.selectedAdminUserId || !container.closest('.hide, .tabContent:not(.is-active)'))) {
        renderPage(container);
        return;
      }
      // Nobody sees the page: what it shows counts as old, so it is drawn when it is shown.
      state.adminLoadToken++;
      state.adminUsersLoading = null;
    }
  });

  /** Whether an entry stands for a search result: by the item id for a library title, else by the TMDB title. */
  const standsFor = (item: HiddenItem, result: SearchResult): boolean =>
    result.itemId ? isSameItem(item, result.itemId) : isSameTmdbTitle(item, result.tmdbId, result.type);

  /**
   * Builds a hidden-content item from a Jellyfin search result and hides it for the viewed user
   * (admin adding). Updates the local cache + dropdown count and repaints.
   * @param {string} targetUserId The user to hide the item for.
   * @param {Object} result A normalized search result (library or Seerr).
   * @returns 'already' when the user had it hidden everywhere, false when it was not hidden.
   */
  async function adminAddItem(targetUserId: string, result: SearchResult): Promise<'added' | 'already' | false> {
    const token=selectionLease(JE,false), account=lease(JE);
    if(state.selectedAdminUserId!==targetUserId || !state.adminEditMode)return false;
    const userName = state.adminUserName || targetUserId;
    const item = {
      itemId: result.itemId || '',
      name: result.name || '',
      type: result.type || '',
      tmdbId: result.tmdbId ? String(result.tmdbId) : '',
      // Store the TMDB poster path for Seerr-sourced items (not in the library) so the hidden card
      // can render a poster; library items render from their Jellyfin image, so leave it blank.
      posterPath: result.source === 'seerr' ? (result.posterPath || '') : '',
      seriesId: '',
      seriesName: '',
      seasonNumber: null,
      episodeNumber: null,
      hideScope: 'global',
      hiddenAt: new Date().toISOString(),
    };
    const added = await JE.hiddenContent.adminHideForUser(targetUserId, [item]);
    if (added === false && account.current()) sayFailed('hidden_content_admin_hide_failed', userName);
    if (!added) {
      void readListAgain(targetUserId, token);
      return added === 0 ? 'already' : false;
    }
    if (!token.current()) return 'added';
    const listed = state.adminItems || [];
    if (listed.some((stored) => standsFor(stored, result))) {
      // Hidden in a home row before: the server widened that entry instead of adding one.
      state.adminItems = listed.map((stored) => (standsFor(stored, result) ? { ...stored, hideScope: 'global' } : stored));
    } else {
      const key = item.itemId || tmdbKey(Object.fromEntries(listed.map((stored) => [stored._key, stored])), item.tmdbId, item.type);
      state.adminItems = listed.concat([{ ...item, _key: key }]);
      // Immutable update: replace the entry rather than mutating the cached object in place.
      if (Array.isArray(state.adminUsers)) state.adminUsers = state.adminUsers.map((x) =>
        x.userId === targetUserId ? { ...x, count: (x.count || 0) + 1 } : x);
    }
    renderPage();
    return 'added';
  }

  /**
   * Opens a modal to ADD items to the viewed user's hidden content: searches the Jellyfin library,
   * and hiding a result adds it to that user's hidden list (admin adding). Reuses the
   * management-panel styling.
   */
  function openAdminAddModal() {
    const selection=selectionLease(JE);
    const uid = state.selectedAdminUserId;
    if (!uid) return;
    const userName = state.adminUserName || uid;

    // The open overlay normally blocks re-opening, but if a stale one is somehow present, note it so
    // we don't later "restore" the page overflow to its already-locked 'hidden' value (a perma-lock).
    const hadStaleOverlay = !!document.querySelector('.je-hidden-admin-add-overlay');
    document.querySelector('.je-hidden-admin-add-overlay')?.remove();
    const overlay = document.createElement('div');
    overlay.className = 'je-hidden-management-overlay je-hidden-admin-add-overlay';
    const panel = document.createElement('div');
    panel.className = 'je-hidden-management-panel';

    const header = document.createElement('div');
    header.className = 'je-hidden-management-header';
    const h2 = document.createElement('h2');
    h2.textContent = JE.t('hidden_content_admin_add_title', { userName });
    const closeBtn = document.createElement('button');
    closeBtn.className = 'je-hidden-management-close';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', JE.t('awards_close'));
    header.appendChild(h2);
    header.appendChild(closeBtn);
    panel.appendChild(header);

    const toolbar = document.createElement('div');
    toolbar.className = 'je-hidden-management-toolbar';
    const searchInput = document.createElement('input');
    searchInput.type = 'text';
    searchInput.className = 'je-hidden-management-search';
    searchInput.placeholder = JE.t('hidden_content_admin_add_search');
    toolbar.appendChild(searchInput);
    panel.appendChild(toolbar);

    const grid = document.createElement('div');
    grid.className = 'je-hidden-management-grid';
    const hint = document.createElement('div');
    hint.className = 'je-hidden-management-empty';
    hint.textContent = JE.t('hidden_content_admin_add_hint');
    grid.appendChild(hint);
    panel.appendChild(grid);

    overlay.appendChild(panel);

    // Lock the background scroll so scrolling the modal doesn't move the page behind it (mobile).
    // If a stale modal was already locking it, treat the pre-modal value as default ('') so closing
    // can never re-save and re-apply a 'hidden' that permanently locks the page.
    const prevBodyOverflow = hadStaleOverlay ? '' : document.body.style.overflow;
    const prevHtmlOverflow = hadStaleOverlay ? '' : document.documentElement.style.overflow;
    const close = () => {
      release();
      if(searchTimer)clearTimeout(searchTimer);searchToken++;
      overlay.remove();
      releaseFocus();
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
    };
    closeBtn.addEventListener('click', close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

    const buildResultCard = (n: SearchResult) => {
      const alreadyHidden = (state.adminItems || []).some((i) => isGlobalHide(i) && standsFor(i, n));
      const card = document.createElement('div');
      card.className = 'je-hidden-item-card';

      const posterWrap = document.createElement('div');
      posterWrap.className = 'je-hidden-item-poster-link';
      const img = document.createElement('img');
      img.referrerPolicy = 'no-referrer';
      img.className = 'je-hidden-item-poster';
      img.loading = 'lazy';
      img.alt = '';
      const tmdbPoster = tmdbImage(`w${POSTER_MAX_WIDTH}`, n.posterPath);
      if (n.itemId) {
        // Library item → Jellyfin image, falling back to the TMDB poster if available.
        img.src = asGuardedNow(getApi().getUrl('/Items/' + n.itemId + '/Images/Primary', { maxWidth: POSTER_MAX_WIDTH }), state.guardChangedAt);
        img.onerror = tmdbPoster
          ? function () { img.onerror = function () { img.style.display = 'none'; }; img.src = tmdbPoster; }
          : function () { img.style.display = 'none'; };
      } else if (tmdbPoster) {
        // Seerr-only item → TMDB poster.
        img.src = tmdbPoster;
        img.onerror = function () { img.style.display = 'none'; };
      } else {
        img.style.display = 'none';
      }
      posterWrap.appendChild(img);
      card.appendChild(posterWrap);

      const info = document.createElement('div');
      info.className = 'je-hidden-item-info';
      const name = document.createElement('div');
      name.className = 'je-hidden-item-name';
      name.title = n.name || '';
      name.textContent = n.name || JE.t('requests_unknown');
      const meta = document.createElement('div');
      meta.className = 'je-hidden-item-meta';
      const sourceLabel = n.source === 'seerr'
        ? JE.t('hidden_content_admin_add_source_seerr')
        : JE.t('hidden_content_admin_add_source_library');
      meta.textContent = [kindText(JE.t, n.type), n.year, sourceLabel].filter(Boolean).join(' · ');
      const btn = document.createElement('button');
      btn.className = 'je-hidden-item-unhide';
      if (alreadyHidden) {
        btn.textContent = JE.t('hidden_content_admin_add_already');
        btn.disabled = true;
      } else {
        btn.textContent = JE.t('hidden_content_admin_add_hide');
        btn.addEventListener('click', async () => {
          if (isIdle(btn)) return;
          setIdle(btn, true);
          btn.textContent = JE.t('hidden_content_admin_add_hiding');
          if (!selection.current() || !overlay.isConnected)return;
          const outcome = await adminAddItem(uid, n);
          if (!selection.current() || !overlay.isConnected)return;
          btn.textContent = JE.t(outcome ? `hidden_content_admin_add_${outcome}` : 'hidden_content_admin_add_hide');
          if (!outcome) setIdle(btn, false);
        });
      }
      info.appendChild(name);
      info.appendChild(meta);
      info.appendChild(btn);
      card.appendChild(info);
      return card;
    };

    let searchTimer: ReturnType<typeof setTimeout> | null = null;
    let searchToken = 0;
    const showMessage = (text: string) => {
      const m = document.createElement('div');
      m.className = 'je-hidden-management-empty';
      m.textContent = text;
      grid.replaceChildren(m);
    };
    const doSearch = async (q: string) => {
      const token = ++searchToken;
      const term = (q || '').trim();
      if (term.length < 2) { grid.replaceChildren(hint); return; }
      showMessage(JE.t('hidden_content_admin_add_searching'));

      // Search the Jellyfin library AND Seerr (when the integration is on) in parallel, so the admin can
      // hide items that aren't in the library too.
      // Routed through the core fetch layer (auth + JSON parse identical to the
      // former getApi().ajax call). A failed search resolves to null, so it is reported, not shown as "no matches".
      const searchFailed = (source: string) => (error: unknown) => { console.warn(`${logPrefix} Admin add search (${source}) failed:`, error); return null; };
      const libP = JE.core.api.fetch(getApi().getUrl('/Items', {
        userId: getApi().getCurrentUserId(), searchTerm: term, IncludeItemTypes: 'Movie,Series',
        Recursive: true, Limit: 24, EnableTotalRecordCount: false, Fields: 'ProviderIds', ImageTypeLimit: 1, EnableImageTypes: 'Primary',
      })).then(res => {const items=record(res).Items;if(!Array.isArray(items))throw new Error('Invalid item list');return items.map(decodeLibraryItem);}).catch(searchFailed('library'));
      const seerrApi = seerr.api;
      const seerrP = (seerrApi && seerrApi.search)
        ? seerrApi.search(term, 1, { throwOnError: true }).then(decodeSeerrSearch).then(res => res.results).catch(searchFailed('Seerr'))
        : Promise.resolve([]);

      const libResult = await libP;
      if (token !== searchToken || !selection.current() || !overlay.isConnected) return;
      const libItems = libResult ?? [];

      const normalized: SearchResult[] = [];
      const listed = (itemId: string) => normalized.some((n) => isSameItem(n, itemId));
      for (const r of libItems) {
        const tmdb = (r.ProviderIds && (r.ProviderIds.Tmdb || r.ProviderIds.tmdb)) || '';
        normalized.push({ source: 'library', itemId: r.Id || '', name: r.Name || '', type: r.Type || '',
          tmdbId: tmdb ? String(tmdb) : '', posterPath: '', year: r.ProductionYear || '' });
      }
      // The admin's own hidden list also filters this library search (Filter Search), so what it took out comes back here.
      for (const own of JE.hiddenContent.getAllHiddenItems()) {
        const { itemId = '', name = '', type = '' } = own;
        if (!itemId || !['movie', 'series'].includes(type.toLowerCase()) || !name.toLowerCase().includes(term.toLowerCase()) || listed(itemId)) continue;
        normalized.push({ source: 'library', itemId, name, type, tmdbId: String(own.tmdbId ?? ''), posterPath: '', year: '' });
      }
      const failure = (text: string) => Object.assign(document.createElement('div'), { className: 'je-hidden-management-empty', textContent: text });
      const missing = libResult ? [] : [failure(JE.t('hidden_content_admin_add_failed'))];
      // The library's titles are there now; Seerr can take a second, or half a minute when it is down. Its own are added below.
      const fromLibrary = normalized.length;
      if (missing.length || fromLibrary) grid.replaceChildren(...missing, ...normalized.map(buildResultCard));
      const seerrResult = await seerrP;
      if (token !== searchToken || !selection.current() || !overlay.isConnected) return;
      if (!seerrResult) missing.push(failure(JE.t('hidden_content_admin_add_seerr_failed')));
      for (const r of seerrResult ?? []) {
        if (r.mediaType !== 'movie' && r.mediaType !== 'tv') continue; // skip people
        const tmdbId = String(r.id), type = r.mediaType === 'tv' ? 'Series' : 'Movie';
        // In the library even when the library search failed or did not list it: the library hides by item id, so
        // hiding only the TMDB id would leave the title visible.
        const itemId = r.jellyfinMediaId || '';
        // Without the library's answer a title Seerr has not linked may still be in it (its scan can be behind).
        if (!libResult && !itemId) continue;
        if (listed(itemId) || normalized.some((n) => isSameTmdbTitle(n, tmdbId, type))) continue; // already shown
        normalized.push({ source: itemId ? 'library' : 'seerr', itemId, name: r.title || r.name || '', type, tmdbId,
          posterPath: r.posterPath || r.poster_path || '',
          year: ((r.releaseDate || r.firstAirDate || '') + '').slice(0, 4) });
      }

      if (!normalized.length) { showMessage(missing.length ? missing.map(each => each.textContent).join(' ') : JE.t('hidden_content_admin_add_none')); return; }
      if (!fromLibrary) grid.replaceChildren(...missing);
      // (Below the titles that are there: nothing somebody is about to press moves.)
      else if (!seerrResult) grid.append(...missing.slice(-1));
      grid.append(...normalized.slice(fromLibrary).map(buildResultCard));
    };

    searchInput.addEventListener('input', () => {
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(() => doSearch(searchInput.value), 300);
    });

    const release=onDispose(JE,close);
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    document.body.appendChild(overlay);
    const releaseFocus = holdFocus(JE, panel, close);
    searchInput.focus();
  }

  Object.assign(internal, {
    maybeInitAdminFilter,
    onAdminUserChange,
    toOpaqueColor,
    applyAdminThemeVars,
    isCssColor,
    createAdminViewingBadge,
    handleUnhide,
    handleUnhideMany,
    openAdminAddModal,
  });

})();
