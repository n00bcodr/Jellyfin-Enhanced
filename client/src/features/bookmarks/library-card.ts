/** @file The markup of a bookmarked item's card in the library. Every value in it is escaped here. */
import { formatTimestamp } from './domain';
import { bookmarkName } from './duplicates';
import type { BookmarkApiClient, BookmarkHost } from './host';
import type { Info } from './item-answers';
import type { Group, IdentifiedBookmark } from './types';

/** What a card calls its item: empty while only the server can say it. */
export const cardName = (group: Group, info: Info | undefined): string => bookmarkName(group.details, info?.item?.Name, info?.orphaned ?? false);

/** @param info What Jellyfin says about the item; undefined until it has answered. */
export function cardHtml(JE: BookmarkHost, api: BookmarkApiClient, key: string, group: Group, info: Info | undefined): string {
  const { escapeHtml } = JE, { item = null, orphaned = false, loadFailed = false } = info ?? {};
  const posterUrl = item ? api.getImageUrl(item.Id, { type: 'Primary', maxWidth: 260, tag: item.ImageTags?.Primary }) : '';

  const { itemId } = group.details;
  let title = escapeHtml(cardName(group, info) || (info ? JE.t('requests_unknown') : '…'));
  // For TV episodes, show series name and episode number/name
  if (group.type === 'tv' && item && item.Type === 'Episode' && item.SeriesName) {
    title = `${escapeHtml(item.SeriesName)}<br><small class="je-episode-title">${escapeHtml(`S${item.ParentIndexNumber ?? '?'}:E${item.IndexNumber ?? '?'} ${item.Name || ''}`)}</small>`;
  }
  const poster = posterUrl
    ? `<img src="${escapeHtml(posterUrl)}" loading="lazy" decoding="async" class="je-bookmark-item-poster" data-item-id="${escapeHtml(itemId)}">`
    : `<div class="je-bookmark-item-placeholder">${info ? '<span class="material-icons" aria-hidden="true" style="font-size: 48px; opacity: 0.3;">image_not_supported</span>' : ''}</div>`;
  const note = orphaned ? JE.t('bookmark_orphaned') : loadFailed ? JE.t('bookmark_item_load_failed') : '';
  const action = orphaned ? ['btnFindReplacement je-btn-find-replacement', 'bookmark_find_replacement', 'find_replace']
    : loadFailed ? ['btnRetryItem je-btn-find-replacement', 'bookmark_item_retry', 'refresh'] : null;
  const offset = !orphaned && group.bookmarks.some(bm => bm.syncedFrom) ? ['btnAdjustOffset je-offset-icon', 'bookmark_adjust_offset', 'schedule'] : null;
  const button = ([className = '', words = '', icon = '']: string[]): string =>
    `<button class="${escapeHtml(className)}" title="${escapeHtml(JE.t(words))}" aria-label="${escapeHtml(JE.t(words))}"><span class="material-icons" aria-hidden="true">${escapeHtml(icon)}</span></button>`;

  return `<div class="je-bookmark-item${orphaned ? ' je-bookmark-item-orphaned' : ''}" data-group-key="${escapeHtml(key)}">
    <div class="je-bookmark-item-header">
      ${poster}
      <div class="je-bookmark-item-info">
        <a href="#/details?id=${encodeURIComponent(itemId || '')}" class="je-bookmark-item-title">${title}</a>
        <div class="je-bookmark-item-meta">
          ${JE.t('bookmark_count').replace('{count}', String(Number(group.bookmarks.length)))}
          ${note && ` • <span style="color: #ff9800;">${note}</span>`}
        </div>
      </div>
      ${[action, offset].map(each => each ? button(each) : '').join('')}
    </div>
    <div class="je-bookmarks-list">${group.bookmarks.map(bm => rowHtml(JE, bm, orphaned)).join('')}</div>
  </div>`;
}

/** One bookmark: its label and time, and its buttons. The form that edits it is made when somebody wants it. */
function rowHtml({ escapeHtml, t }: BookmarkHost, bm: IdentifiedBookmark, orphaned: boolean): string {
  const button = (className: string, words: string, icon: string): string =>
    `<button class="${escapeHtml(className)}" title="${escapeHtml(t(words))}" aria-label="${escapeHtml(t(words))}" data-bookmark-id="${escapeHtml(bm.id)}"><span class="material-icons" aria-hidden="true">${escapeHtml(icon)}</span></button>`;
  return `<div class="je-bookmark-row" data-row="${escapeHtml(bm.id)}">
    <div class="je-bookmark-main">
      <div class="je-bookmark-bar"></div>
      <div class="je-bookmark-info">
        ${bm.label ? `<div class="je-bookmark-label">${escapeHtml(bm.label)}</div>` : ''}
        <div class="je-bm-time"><span>${bm.progress ? `${Number(bm.progress)}% • ` : ''}${escapeHtml(formatTimestamp(bm.timestamp))}</span></div>
      </div>
      <div class="je-bookmark-actions">
        ${orphaned ? '' : button('btnPlayBookmark je-btn', 'tv_clip_play', 'play_arrow') + button('btnEditBookmark je-btn', 'bookmark_edit_title', 'edit')}
        ${button('btnDeleteBookmark je-btn je-btn-delete', 'reviews_delete', 'delete')}
      </div>
    </div>
  </div>`;
}
