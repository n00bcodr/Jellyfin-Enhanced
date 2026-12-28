import { getApi } from './host';
import { installOnce, selectionLease } from './host';
import { pageLease } from './host';
import { kindText, type HiddenItem, type ListedItem } from './model';
import type { Group, GroupCardOptions } from './page-model';
import { posterFallback } from './poster-fallback';
import { hiddenContentContext, host, registry, seerrPeers } from './host';
import { dateLocale } from '../shared/date-locale';
import { tmdbImage } from '../../core/tmdb-image';
/**
 * @file Hidden Content Page — grouped show cards: posters, episode lists,
 * expand/collapse, per-item unhide, and section containers.
 * Split from hidden-content-page.js (code motion; bodies verbatim).
 */
(function () {
    if(!installOnce(host.JellyfinEnhanced,'hidden-content-page-cards'))return;
  "use strict";

  const JE = host.JellyfinEnhanced;
  const internal = registry(JE, 'hiddenContentPage');
  const seerr = seerrPeers(JE, hiddenContentContext(JE));

  const { scopeBadgeText, scopeUnhideText, showUnhideConfirmation,
    handleUnhide, handleUnhideMany, POSTER_MAX_WIDTH } = internal;

  // ============================================================
  // Rendering Functions
  // ============================================================

  /**
   * Creates a formatted episode/season label.
   * @param {Object} item Hidden content item.
   * @returns {string} Formatted label like "S02E05 - Episode Title".
   */
  function formatEpisodeLabel(item: HiddenItem) {
    const parts = [];
    if (item.seasonNumber != null && item.episodeNumber != null) {
      const s = String(item.seasonNumber).padStart(2, '0');
      const e = String(item.episodeNumber).padStart(2, '0');
      parts.push(`S${s}E${e}`);
    } else if (item.seasonNumber != null) {
      parts.push(JE.t('hidden_content_season_label', { number: item.seasonNumber }));
    }
    if (item.name) parts.push(item.name);
    return parts.join(' \u2013 ') || item.name || JE.t('hidden_content_unknown_show');
  }

  /**
   * Creates the poster element for a group card.
   * @param {Object} group The show group data.
   * @param {string} tmdbId The show's TMDB ID for fallback poster lookup, empty when it is not known.
   * @returns {HTMLElement} The poster link element.
   */
  function createGroupPoster(group: Group, tmdbId: string) {
        const imageToken=pageLease(JE);
    const hasJellyfinId = !!group.seriesId;
    const hasTmdbId = !!tmdbId;

    const posterLink = document.createElement('a');
    posterLink.className = 'je-hidden-group-poster-link';
    if (hasJellyfinId) {
      posterLink.href = `#/details?id=${group.seriesId}`;
    } else if (hasTmdbId) {
      posterLink.href = '#';
    }

    const img = document.createElement('img');
    img.referrerPolicy = 'no-referrer';
    img.className = 'je-hidden-group-poster';
    const fallbackPosterPath = group.items[0]?.posterPath;
    if (hasJellyfinId) {
      img.src = `${getApi().getUrl('/Items/' + group.seriesId + '/Images/Primary', { maxWidth: POSTER_MAX_WIDTH })}`;
      img.onerror = () => posterFallback(imageToken, seerr, img, posterLink,
        { itemId: group.seriesId || '', tmdbId, mediaType: 'tv', posterPath: fallbackPosterPath, searchName: group.seriesName || '' }, POSTER_MAX_WIDTH);
    } else if (fallbackPosterPath) {
      img.src = tmdbImage(`w${POSTER_MAX_WIDTH}`, fallbackPosterPath);
      img.onerror = function() { img.style.display = 'none'; };
    } else if (group.items[0]?.itemId) {
      img.src = `${getApi().getUrl('/Items/' + group.items[0].itemId + '/Images/Primary', { maxWidth: POSTER_MAX_WIDTH })}`;
      img.onerror = function() { img.style.display = 'none'; };
    }
    img.alt = '';
    img.loading = 'lazy';
    posterLink.appendChild(img);
    return posterLink;
  }

  /**
   * Creates the info section (name + meta) for a group card.
   * @param {Object} group The show group data.
   * @param {Object} mainItem The primary item in the group.
   * @param {number} totalItems Total count of items in the group.
   * @param {boolean} hasEpisodes Whether the group contains episode items.
   * @param {string} tmdbId The TMDB ID for navigation.
   * @returns {HTMLElement} The info container element.
   */
  function createGroupInfo(group: Group, mainItem: ListedItem, totalItems: number, hasEpisodes: boolean, tmdbId: string) {
    const hasJellyfinId = !!group.seriesId;
    const hasTmdbId = !!tmdbId;

    const info = document.createElement('div');
    info.className = 'je-hidden-group-info';

    const nameEl = (hasJellyfinId || hasTmdbId)
      ? document.createElement('a')
      : document.createElement('div');
    nameEl.className = 'je-hidden-group-name';
    nameEl.textContent = group.seriesName || JE.t('hidden_content_unknown_show');
    nameEl.title = group.seriesName || '';
    if (hasJellyfinId) {
      (nameEl as HTMLAnchorElement).href = `#/details?id=${group.seriesId}`;
      nameEl.style.color = '#fff';
      nameEl.style.textDecoration = 'none';
    } else if (hasTmdbId) {
      (nameEl as HTMLAnchorElement).href = '#';
      nameEl.style.color = '#fff';
      nameEl.style.textDecoration = 'none';
    }
    info.appendChild(nameEl);

    const meta = document.createElement('div');
    meta.className = 'je-hidden-group-meta';
    if (totalItems === 1 && !hasEpisodes) {
      const hiddenDate = mainItem.hiddenAt ? new Date(mainItem.hiddenAt).toLocaleDateString(dateLocale()) : '';
      meta.textContent = [kindText(JE.t, 'Series'), hiddenDate].filter(Boolean).join(' \u00B7 ');
    } else if (totalItems === 1) {
      meta.textContent = JE.t('hidden_content_1_hidden_item');
    } else {
      meta.textContent = JE.t('hidden_content_n_hidden_items', { count: totalItems });
    }
    info.appendChild(meta);

    return { info, nameEl };
  }

  /**
   * Creates a single-item display (inline detail + unhide button) for a group card
   * that contains only one item.
   * @param {Object} group The show group data.
   * @param {Object} mainItem The single item in the group.
   * @param {boolean} hasEpisodes Whether the item is an episode/season.
   * @returns {HTMLElement} A document fragment with the detail and unhide button.
   */
  function createSingleItemDisplay(group: Group, mainItem: ListedItem, hasEpisodes: boolean) {
    const selection=selectionLease(JE);
    const fragment = document.createDocumentFragment();

    if (hasEpisodes) {
      const detailDiv = document.createElement('div');
      detailDiv.style.cssText = 'padding: 0 10px; font-size: 12px; color: rgba(255,255,255,0.7);';

      const label = document.createElement('a');
      label.className = 'je-hidden-group-item-label';
      label.textContent = formatEpisodeLabel(mainItem);
      label.title = mainItem.name || '';
      if (mainItem.itemId) {
        label.href = `#/details?id=${mainItem.itemId}`;
        label.style.color = 'inherit';
        label.style.textDecoration = 'none';
      }
      detailDiv.appendChild(label);

      if (mainItem.hideScope && mainItem.hideScope !== 'global') {
        const badge = document.createElement('span');
        badge.className = 'je-hidden-scoped-badge';
        badge.style.marginTop = '2px';
        badge.style.display = 'inline-block';
        badge.textContent = scopeBadgeText(mainItem.hideScope);
        detailDiv.appendChild(badge);
      }
      fragment.appendChild(detailDiv);
    }

    const unhideBtn = document.createElement('button');
    unhideBtn.className = 'je-hidden-group-unhide';
    unhideBtn.textContent = scopeUnhideText(mainItem.hideScope);
    unhideBtn.addEventListener('click', () => {
      const itemLabel = hasEpisodes
        ? (group.seriesName || '') + ' \u2013 ' + formatEpisodeLabel(mainItem)
        : (group.seriesName || mainItem.name || JE.t('hidden_content_item'));
      showUnhideConfirmation(JE.t('hidden_content_unhide_confirm') || 'Unhide this item?', () => {
        if (!selection.current())return;
        unhideBtn.closest<HTMLElement>('.je-hidden-group-card')!.style.opacity = '0.3';
        handleUnhide(mainItem._key || mainItem.itemId || "");
      }, itemLabel);
    });
    fragment.appendChild(unhideBtn);

    return fragment;
  }

  /**
   * Creates an expandable list of items with individual unhide buttons,
   * plus an "Unhide All" button for the entire group.
   * @param {Object} group The show group data.
   * @param {Array} displayItems Sorted array of items with `_label` attached.
   * @param {number} totalItems Total count for the expand button label.
   * @param options See GroupCardOptions.
   * @returns The expand button, items list, and unhide-all, and what opens or closes the list.
   */
  function createExpandableItemsList(group: Group, displayItems: () => (ListedItem & {_label:string})[], totalItems: number, options: GroupCardOptions) {
    const selection=selectionLease(JE);
    const fragment = document.createDocumentFragment();

    // Expand/collapse button
    const expandBtn = document.createElement('button');
    expandBtn.className = 'je-hidden-group-expand';
    expandBtn.setAttribute('aria-expanded', 'false');
    const expandLabel = document.createElement('span');
    expandLabel.textContent = totalItems === 1
      ? JE.t('hidden_content_1_hidden_item')
      : JE.t('hidden_content_n_hidden_items', { count: totalItems });
    const expandIcon = document.createElement('span');
    expandIcon.className = 'material-icons';
    expandIcon.setAttribute('aria-hidden', 'true');
    expandIcon.textContent = 'expand_more';
    expandBtn.appendChild(expandLabel);
    expandBtn.appendChild(expandIcon);
    fragment.appendChild(expandBtn);

    // Expandable items list (hidden by default)
    const itemsList = document.createElement('div');
    itemsList.className = 'je-hidden-group-items';

    /** The entries' rows. A show can have hundreds: they are made when the list is first opened. */
    const fillItemsList = () => { for (const item of displayItems()) {
      const row = document.createElement('div');
      row.className = 'je-hidden-group-item';

      const infoCol = document.createElement('div');
      infoCol.className = 'je-hidden-group-item-info';

      const label = document.createElement('a');
      label.className = 'je-hidden-group-item-label';
      label.textContent = item._label;
      label.title = item.name || '';
      if (item.itemId) {
        label.href = `#/details?id=${item.itemId}`;
        label.style.color = 'inherit';
        label.style.textDecoration = 'none';
      }
      infoCol.appendChild(label);

      if (item.hideScope && item.hideScope !== 'global') {
        const badge = document.createElement('span');
        badge.className = 'je-hidden-scoped-badge';
        badge.textContent = scopeBadgeText(item.hideScope);
        infoCol.appendChild(badge);
      }

      row.appendChild(infoCol);

      const unhideBtn = document.createElement('button');
      unhideBtn.className = 'je-hidden-group-item-unhide';
      unhideBtn.textContent = scopeUnhideText(item.hideScope);
      unhideBtn.addEventListener('click', (e) => {
        e.preventDefault();
        const rowLabel = (group.seriesName || '') + ' \u2013 ' + formatEpisodeLabel(item);
        showUnhideConfirmation(JE.t('hidden_content_unhide_confirm') || 'Unhide this item?', () => {
          if (!selection.current())return;
          row.style.opacity = '0.3';
          handleUnhide(item._key || item.itemId || "");
        }, rowLabel);
      });
      row.appendChild(unhideBtn);
      itemsList.appendChild(row);
    } options.finish(itemsList); };

    fragment.appendChild(itemsList);

    // "Unhide All" button (hidden until expanded)
    const unhideAllBtn = document.createElement('button');
    unhideAllBtn.className = 'je-hidden-group-unhide-all';
    unhideAllBtn.textContent = JE.t('hidden_content_unhide_all_show');
    unhideAllBtn.addEventListener('click', () => {
      showUnhideConfirmation(JE.t('hidden_content_unhide_all_confirm') || 'Unhide all items for this show?', () => {
        handleUnhideMany(group.items.map((item) => item._key || item.itemId || ""));
      }, group.seriesName || 'this show');
    });
    fragment.appendChild(unhideAllBtn);

    const setOpen = (open: boolean) => {
      if (open && !itemsList.firstChild) fillItemsList();
      for (const element of [itemsList, expandBtn, unhideAllBtn]) element.classList.toggle('expanded', open);
      expandBtn.setAttribute('aria-expanded', String(open));
    };
    // Toggle expand/collapse
    expandBtn.addEventListener('click', () => {
      const open = !itemsList.classList.contains('expanded');
      setOpen(open);
      options.onToggle(open);
    });

    return { fragment, setOpen };
  }

  /** What opens and closes a show's card that lists its entries. */
  const openers = new WeakMap<Element, (open: boolean) => void>();
  function setGroupOpen(card: Element, open: boolean) { openers.get(card)?.(open); }

  /**
   * Creates a grouped card for a show with hidden items (episodes, seasons, or the whole series).
   * @param {Object} group Object with `seriesName`, `seriesId`, and `items` array.
   * @param options See GroupCardOptions.
   * @returns {HTMLElement} The group card element.
   */
  function createGroupCard(group: Group, options: GroupCardOptions) {
    const card = document.createElement('div');
    card.className = 'je-hidden-group-card';

    const seriesItems = group.items.filter(i => i.type === 'Series');
    const episodeItems = group.items.filter(i => i.type !== 'Series');
    const hasEpisodes = episodeItems.length > 0;
    const mainItem = seriesItems[0] || group.items[0];
    const totalItems = group.items.length;
    if (!mainItem) return card;
    // An episode's or season's own TMDB id is some other title's: the show is then looked up by its name.
    const tmdbId = mainItem.type === 'Series' ? String(mainItem.tmdbId || '') : '';
    const hasJellyfinId = !!group.seriesId;
    const hasTmdbId = !!tmdbId;

    // Poster
    card.appendChild(createGroupPoster(group, tmdbId));

    // Info section
    const { info, nameEl } = createGroupInfo(group, mainItem, totalItems, hasEpisodes, tmdbId);
    card.appendChild(info);

    // Seerr navigation: open the more-info modal when the item has no Jellyfin page (no
    // Jellyfin id) or its Jellyfin media has been deleted. The TMDB id is either stored on the item,
    // or found by the show's name when its poster does not load (posterFallback).
    const posterLink = card.querySelector<HTMLElement>('.je-hidden-group-poster-link');
    const openJellyseerr = (e: Event) => {
      const id = tmdbId || (posterLink && posterLink.dataset.resolvedTmdbId);
      if (!id) return;
      if (e) e.preventDefault();
      seerr.moreInfo?.open(parseInt(id, 10), 'tv');
    };
    if (posterLink) {
      if (hasTmdbId && !hasJellyfinId) {
        // No Jellyfin page at all → always open Seerr.
        posterLink.addEventListener('click', openJellyseerr);
        if (nameEl) nameEl.addEventListener('click', openJellyseerr);
      } else {
        // Has a Jellyfin page (or an orphan episode) → divert to Seerr only once the Jellyfin
        // media is gone (posterFallback asks the library when the poster does not load).
        const guarded = (e: Event) => { if (posterLink.dataset.jellyfinRemoved === '1') openJellyseerr(e); };
        posterLink.addEventListener('click', guarded);
        if (nameEl) nameEl.addEventListener('click', guarded);
      }
    }

    // Single item: inline detail + unhide
    if (totalItems === 1) {
      card.appendChild(createSingleItemDisplay(group, mainItem, hasEpisodes));
      return card;
    }

    // Multi-item: expandable list
    const displayItems = () => {
    const sortedEpisodes = [...episodeItems].sort((a, b) => {
      const sa = a.seasonNumber ?? 999;
      const sb = b.seasonNumber ?? 999;
      if (sa !== sb) return sa - sb;
      return (a.episodeNumber ?? 999) - (b.episodeNumber ?? 999);
    });
    return [
      ...seriesItems.map(item => ({ ...item, _label: JE.t('hidden_content_entire_show') })),
      ...sortedEpisodes.map(item => ({ ...item, _label: formatEpisodeLabel(item) })),
    ];
    };

    const { fragment, setOpen } = createExpandableItemsList(group, displayItems, totalItems, options);
    card.appendChild(fragment);
    openers.set(card, setOpen);
    if (options.open) setOpen(true);

    return card;
  }

  /**
   * Creates a section container with a title and optional expand/collapse toggle.
   * @param {string} titleKey Translation key for the section title.
   * @param {HTMLElement} content Content element.
   * @param expandAll Adds an expand/collapse all button: whether all are open now, and what it does.
   * @returns {HTMLElement} The section element.
   */
  function createSection(titleKey: string, content: HTMLElement, expandAll?: {open:boolean;toggle(open:boolean):void}) {
    const section = document.createElement('div');
    section.className = 'je-hidden-group-section';

    if (expandAll) {
      const header = document.createElement('div');
      header.className = 'je-hidden-section-header';

      const titleEl = document.createElement('div');
      titleEl.className = 'je-hidden-section-header-title';
      titleEl.textContent = JE.t(titleKey);
      header.appendChild(titleEl);

      const toggleBtn = document.createElement('button');
      toggleBtn.className = 'je-hidden-expand-all-btn';
      let allExpanded = expandAll.open;
      const label = () => {
        toggleBtn.textContent = allExpanded
          ? JE.t('hidden_content_collapse_all')
          : JE.t('hidden_content_expand_all');
      };
      label();

      toggleBtn.addEventListener('click', () => {
        allExpanded = !allExpanded;
        label();
        expandAll.toggle(allExpanded);
      });
      header.appendChild(toggleBtn);
      section.appendChild(header);
    } else {
      const titleEl = document.createElement('div');
      titleEl.className = 'je-hidden-group-section-title';
      titleEl.textContent = JE.t(titleKey);
      section.appendChild(titleEl);
    }

    section.appendChild(content);
    return section;
  }

  Object.assign(internal, { createGroupCard, setGroupOpen, createSection });

})();
