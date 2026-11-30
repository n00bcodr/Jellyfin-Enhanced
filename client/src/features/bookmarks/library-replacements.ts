import { bookmarksHost, readItems, type BookmarkHost } from './host';
import { required } from './dom';
import { createLifetime } from './lifetime';
import type { Group, Item, Library } from './types';
const { ctx, host, getApi } = bookmarksHost();
/**
 * Bookmarks Library View — orphaned-bookmark replacement search + migration modals.
 * Typed entry retaining the established library DOM and public bridge.
 */
function install(JE: BookmarkHost) {
  const lifetime = createLifetime(ctx, 'library-replacements');
  lifetime.listen(document, 'viewshow', lifetime.cancelPending, true);
  const setTimeout = lifetime.timeout;

  
  const internal = ctx.own.bookmarksLibrary = ctx.own.bookmarksLibrary || {};

  if (!JE?.pluginConfig?.BookmarksEnabled) return;

  const renderBookmarksLibrary = (...args: Parameters<Library["renderBookmarksLibrary"]>) => { const fn = internal.renderBookmarksLibrary; if (!fn) throw new Error("Missing bookmark module: renderBookmarksLibrary"); return fn(...args); };

  const escapeHtml = JE.escapeHtml;

  const logPrefix = '🪼 Jellyfin Enhanced: Bookmarks Library:';

  /** Item types a user can pick by hand. A Series only opens its episode list. */
  const PICKABLE_TYPES = 'Movie,Series,Episode,Video,MusicVideo';
  const PAGE = 500;

  /** The placeholders Jellyfin lists for missing episodes are no replacement. */
  const isReal = (item: Item) => item.LocationType !== 'Virtual';

  /** One page of a Jellyfin list endpoint. */
  async function fetchItems(path: string, params: Record<string, string>): Promise<Item[]> {
    const apiClient = getApi();
    const query = new URLSearchParams({ userId: apiClient.getCurrentUserId() || '', ...params }).toString();
    return readItems(await JE.core.api.fetch(apiClient.getUrl(`${path}?${query}`)));
  }

  /**
   * Every library item the query matches, with provider IDs. Paged, so older items are not missed. The Items route:
   * its legacy Users/{id}/Items twin drops IndexNumber.
   */
  async function queryLibrary(params: Record<string, string>): Promise<Item[]> {
    const items: Item[] = [];
    const seen = new Set<string>();
    for (let start = 0; ; start += PAGE) {
      const batch = await fetchItems('Items', { Recursive: 'true', Fields: 'ProviderIds', SortBy: 'DateCreated', SortOrder: 'Descending', ...params, Limit: String(PAGE), StartIndex: String(start) });
      const unseen = batch.filter(item => !seen.has(item.Id));
      for (const item of unseen) { seen.add(item.Id); items.push(item); }
      if (batch.length < PAGE || unseen.length === 0) break;
    }
    return items.filter(isReal);
  }

  /** A show's episodes, with provider IDs. */
  const getEpisodes = async (seriesId: string) =>
    (await fetchItems(`Shows/${encodeURIComponent(seriesId)}/Episodes`, { Fields: 'ProviderIds' })).filter(isReal);

  /**
   * Search Jellyfin for items matching a bookmark's TMDB/TVDB ID. An episode bookmark stores its series' TMDB ID
   * (and its own TVDB ID), so its show is found first and the episode looked up in it.
   */
  async function searchForReplacementItem({ tmdbId, tvdbId, mediaType, seasonNumber = null, episodeNumber = null }: Group['details']): Promise<Item[]> {
    if (!tmdbId && !tvdbId) return [];

    const matchesIds = (item: Item) =>
      (!!tmdbId && item.ProviderIds?.Tmdb === String(tmdbId)) || (!!tvdbId && item.ProviderIds?.Tvdb === String(tvdbId));
    const search = async (types: string, params: Record<string, string> = {}) =>
      (await queryLibrary({ IncludeItemTypes: types, ...params })).filter(matchesIds);

    if (mediaType === 'movie') return search('Movie');
    // Other media (music videos, etc.) doesn't preserve the original Jellyfin type.
    if (mediaType !== 'tv') return search(PICKABLE_TYPES);

    const shows = await search('Series');
    if (episodeNumber == null) return shows;

    const isSameEpisode = (item: Item) => item.ParentIndexNumber === seasonNumber && item.IndexNumber === episodeNumber;
    const matches: Item[] = [];
    for (const show of shows) {
      matches.push(...(await getEpisodes(show.Id)).filter(isSameEpisode));
    }
    if (matches.length > 0 || !tvdbId) return matches;

    // The episode's own TVDB ID still finds it when the show's IDs have changed; the server lists only that position.
    const position: Record<string, string> = seasonNumber != null ? { ParentIndexNumber: String(seasonNumber), IndexNumber: String(episodeNumber) } : {};
    return (await search('Episode', position)).filter(isSameEpisode);
  }

  /**
   * Find replacements for an orphaned item and offer migration. The modal opens even without a match, so the user
   * can pick the item by hand; a failed search says so there.
   */
  async function findAndOfferReplacement(group: Group, triggerBtn: HTMLButtonElement) {
    const isCurrent = lifetime.current();
    triggerBtn.disabled = true;

    let matches: Item[] | null;
    try {
      matches = await searchForReplacementItem(group.details);
    } catch (e) {
      console.error(`${logPrefix} Failed to search for replacement:`, e);
      matches = null;
    }

    if (!isCurrent()) return;
    showReplacementSelectionModal(group, matches);
    triggerBtn.disabled = false;
  }

  /**
   * Show modal to select replacement item and migrate bookmarks. `matches` is null when the ID search failed.
   */
  function showReplacementSelectionModal(oldGroup: Group, matches: Item[] | null) {
    const currentView = lifetime.current();
    const apiClient = getApi();
    if (!apiClient) return;

    const modal = document.createElement('div');
    const isCurrent = () => currentView() && modal.isConnected;
    modal.className = 'je-bm-library-modal-overlay';
    modal.style.cssText = 'position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.9); z-index: 10000; display: flex; align-items: center; justify-content: center; opacity: 0; transition: opacity 0.2s;';
    modal.innerHTML = `
      <div class="je-bm-library-modal-container je-replacement-modal-container">
        <button class="je-bm-library-modal-close">×</button>
        <div class="je-bm-library-modal-content" style="padding: 28px;">
          <div class="je-bookmarks-modal-header">
            <span class="material-icons" aria-hidden="true" style="font-size: 48px; color: #4caf50; flex-shrink: 0;">find_replace</span>
            <div style="flex: 1;">
              <h2 class="je-modal-title">${JE.t('bookmark_find_replacement')}</h2>
              <p class="je-modal-subtitle">Migrate ${oldGroup.bookmarks.length} bookmark(s) from the old item to a new version</p>
            </div>
          </div>

          <div class="je-modal-warning-box">
            <div class="je-modal-warning-label">Old Item (Missing)</div>
            <div class="je-modal-item-name">${escapeHtml(oldGroup.details.name)}</div>
            <div class="je-modal-item-meta">TMDB: ${escapeHtml(oldGroup.details.tmdbId || 'N/A')} • Item ID: ${escapeHtml(oldGroup.details.itemId.substring(0,16))}...</div>
          </div>

          <form class="je-replacement-search">
            <input type="search" class="je-input" placeholder="${JE.t('bookmark_search_library')}" aria-label="${JE.t('bookmark_search_library')}">
            <button type="submit" class="je-btn-action" title="${JE.t('bookmark_search_library')}">
              <span class="material-icons" aria-hidden="true" style="font-size: 18px;">search</span>
            </button>
          </form>

          <div class="je-replacement-section-title">Select Replacement:</div>
          <div class="je-replacement-options"></div>
        </div>
        <div class="je-modal-actions-padded">
          <button class="je-modal-btn-cancel-alt je-bookmark-btn-cancel">
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">close</span>
            <span>Cancel</span>
          </button>
          <button class="je-modal-btn-submit je-bookmark-btn-submit" disabled>
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">swap_horiz</span>
            <span>${JE.t('bookmark_migrate')}</span>
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    const options = required<HTMLElement>(modal, '.je-replacement-options');
    const submitBtn = required<HTMLButtonElement>(modal, '.je-bookmark-btn-submit');
    const searchInput = required<HTMLInputElement>(modal, '.je-replacement-search input');
    searchInput.value = oldGroup.details.name || '';

    let shownItems: Item[] = [];
    let selectedItem: Item | null = null;
    // Only the newest search or episode list may fill the results.
    let latestRequest = 0;

    /** The choices, or what stands in for them: no match, or a failed lookup (null). */
    function renderOptions(items: Item[] | null) {
      shownItems = items ?? [];
      selectedItem = null;
      submitBtn.disabled = true;

      if (!items || items.length === 0) {
        options.innerHTML = `<div class="replacement-option-meta">${JE.t(items ? 'bookmark_no_replacement' : 'bookmark_search_failed')}</div>`;
        return;
      }

      options.innerHTML = items.map((item, idx) => {
        const posterUrl = apiClient.getImageUrl(item.Id, {
          type: 'Primary',
          maxWidth: 120,
          tag: item.ImageTags?.Primary
        });
        const episode = item.Type === 'Episode'
          ? `${item.SeriesName || ''} S${item.ParentIndexNumber ?? '?'}:E${item.IndexNumber ?? '?'}`
          : '';
        const meta = [episode, item.ProductionYear].filter(Boolean).join(' • ');
        return `
          <button type="button" class="replacement-option" data-item-index="${Number(idx)}">
            ${posterUrl ? `<img src="${escapeHtml(posterUrl)}" alt="">` : '<div class="replacement-option-placeholder"></div>'}
            <div class="replacement-option-info">
              <div class="replacement-option-name">${escapeHtml(item.Name)}</div>
              <div class="replacement-option-meta">${escapeHtml(meta)}</div>
              <div class="replacement-option-meta">Item ID: ${escapeHtml(item.Id.substring(0, 16))}...</div>
            </div>
            <span class="material-icons replacement-option-check" aria-hidden="true">${item.Type === 'Series' ? 'chevron_right' : 'check_circle'}</span>
          </button>
        `;
      }).join('');
    }

    async function showResults(load: () => Promise<Item[]>) {
      const request = ++latestRequest;
      renderOptions([]);
      options.textContent = '…';
      let items: Item[] | null;
      try {
        items = await load();
      } catch (e) {
        console.error(`${logPrefix} Failed to search the library:`, e);
        items = null;
      }
      if (request === latestRequest && isCurrent()) renderOptions(items);
    }

    renderOptions(matches);

    const closeDialog = lifetime.modal(modal);

    required<HTMLElement>(modal, '.je-bm-library-modal-close').addEventListener('click', closeDialog);
    required<HTMLButtonElement>(modal, '.je-bookmark-btn-cancel').addEventListener('click', closeDialog);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeDialog();
    });

    required<HTMLFormElement>(modal, '.je-replacement-search').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!isCurrent()) return;
      const term = searchInput.value.trim();
      if (!term) return;
      void showResults(async () => (await fetchItems('Items', { Recursive: 'true', SearchTerm: term, IncludeItemTypes: PICKABLE_TYPES, Limit: '50' })).filter(isReal));
    });

    // Selection handler
    options.addEventListener('click', (e) => {
      if (!isCurrent()) return;
      const option = e.target instanceof Element ? e.target.closest<HTMLElement>('.replacement-option') : null;
      if (!option) return;
      const item = shownItems[Number(option.dataset.itemIndex)];
      if (!item) return;

      if (item.Type === 'Series') {
        // Bookmarks belong to a playable file: list the episodes, the bookmarked one first.
        const { seasonNumber, episodeNumber } = oldGroup.details;
        const isSameEpisode = (ep: Item) => ep.ParentIndexNumber === seasonNumber && ep.IndexNumber === episodeNumber;
        void showResults(async () => (await getEpisodes(item.Id)).sort((a, b) => Number(isSameEpisode(b)) - Number(isSameEpisode(a))));
        return;
      }

      selectedItem = item;
      options.querySelectorAll<HTMLElement>('.replacement-option').forEach(opt => {
        opt.classList.toggle('selected', opt === option);
        opt.setAttribute('aria-pressed', String(opt === option));
      });
      submitBtn.disabled = false;
    });

    // Migrate handler
    submitBtn.addEventListener('click', async () => {
      if (!isCurrent()) return;
      if (!selectedItem) return;

      submitBtn.disabled = true;
      required<HTMLElement>(submitBtn, 'span:last-child').textContent = 'Migrating...';

      try {
        // The same item fields a new bookmark on that file would get.
        const details = await ctx.own.bookmarks.itemDetails(selectedItem.Id);
        if (!isCurrent()) return;
        if (!details) throw new Error('Could not load the selected item');

        const newDetails = {
          ...details,
          tmdbId: details.tmdbId || oldGroup.details.tmdbId || null,
          tvdbId: details.tvdbId || oldGroup.details.tvdbId || null
        };

        // Move the bookmarks to the new item (no offset). The old records are removed
        // in the same save, before the re-render it triggers, and come back if it fails.
        const synced = await ctx.own.bookmarks.syncBookmarks(oldGroup.bookmarks, newDetails, 0, { replaceOriginals: true });
        if (!isCurrent()) return;

        if (isCurrent()) JE.toast(JE.t('bookmark_migrated').replace('{count}', String(synced.length)).replace('{name}', () => escapeHtml(details.name || '')), 4000);

        closeDialog();

        // Refresh the library view
        const container = document.querySelector<HTMLElement>('.sections.bookmarks');
        if (container) {
          setTimeout(() => renderBookmarksLibrary(container), 500);
        }
      } catch (e) {
        console.error('Migration failed:', e);
        if (isCurrent()) JE.toast(JE.t('bookmark_migration_failed'), 3000);
        submitBtn.disabled = false;
        required<HTMLElement>(submitBtn, 'span:last-child').textContent = JE.t('bookmark_migrate');
      }
    });

    setTimeout(() => modal.style.opacity = '1', 10);
  }

  Object.assign(internal, { findAndOfferReplacement });

}
install(ctx.core);
