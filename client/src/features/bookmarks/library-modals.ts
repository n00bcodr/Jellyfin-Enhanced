import { bookmarksHost, type BookmarkHost } from './host';
import { drawParsed, type Drawn } from '../shared/patch-html';
import { ask } from '../shared/question';
import { formatTimestamp } from './domain';
import { findDuplicateBookmarks, groupName, itemState, orderVersions, recordsToMerge, type DuplicateGroup, type ItemState } from './duplicates';
import { parsed, required } from './dom';
import { askForItems, type Info } from './item-answers';
import { createLifetime } from './lifetime';
import type { BookmarkMap, Details, Group } from './types';
const { ctx, getApi } = bookmarksHost();
/**
 * Bookmarks Library View — offset-adjustment and duplicate-merge modals. Both open and close in the task of the press.
 * Typed entry retaining the established library DOM and public bridge.
 */
function install(JE: BookmarkHost) {
  const lifetime = createLifetime(ctx, 'library-modals');

  
  const internal = ctx.own.bookmarksLibrary = ctx.own.bookmarksLibrary || {};

  if (!JE?.pluginConfig?.BookmarksEnabled) return;

  const escapeHtml = JE.escapeHtml;

  /**
   * Show modal to adjust time offset for synced bookmarks
   * @param typed The offset that stands in it: what was typed, when it comes back because the save failed.
   */
  function showOffsetAdjustmentModal(group: Pick<Group, "bookmarks"> & {details: Partial<Details>}, typed = '0') {
    const isCurrent = lifetime.current();
    const syncedBookmarks = group.bookmarks.filter(bm => bm.syncedFrom);
    if (syncedBookmarks.length === 0) {
      if (isCurrent()) JE.toast(JE.t('bookmark_no_synced'), 2000);
      return;
    }

    const modal = document.createElement('div');
    modal.className = 'je-bm-library-modal-overlay';
    modal.innerHTML = `
      <div class="je-bm-library-modal-container" style="max-width: 550px;">
        <button class="je-bm-library-modal-close" aria-label="${JE.escapeHtml(JE.t('awards_close'))}">×</button>
        <div class="je-bm-library-modal-content">
          <div class="je-bookmarks-modal-header">
            <span class="material-icons" aria-hidden="true" style="font-size: 48px; color: #2196f3; flex-shrink: 0;">schedule</span>
            <div style="flex: 1;">
              <h2 class="je-modal-title">${JE.t('bookmark_adjust_offset')}</h2>
              <p class="je-modal-subtitle">${JE.t('bookmark_synced_count').replace('{count}', String(syncedBookmarks.length))} ${JE.t('bookmark_for_item').replace('{name}', () => escapeHtml(group.details.name || JE.t('requests_unknown')))}</p>
            </div>
          </div>

          <div class="je-modal-info-box">
            <div class="je-modal-info-title"><span class="material-icons" aria-hidden="true" style="font-size: 14px; vertical-align: middle;">info</span> ${JE.t('bookmark_synced_info_title')}</div>
            <div class="je-modal-info-text">${JE.t('bookmark_synced_info_body')}</div>
          </div>

          <div style="margin-bottom: 24px;">
            <label for="offset-adjustment-input" class="je-modal-label"><span class="material-icons" aria-hidden="true" style="font-size: 14px; vertical-align: middle;">schedule</span> ${JE.t('bookmark_offset_label')}</label>
            <input type="number" id="offset-adjustment-input" value="${escapeHtml(typed)}" step="0.1" placeholder="0" class="je-modal-input">
            <div class="je-modal-help-text">${JE.t('bookmark_offset_help')}</div>
          </div>

          <div class="je-modal-list-container">
            <div class="je-modal-list-title">${JE.t('bookmark_offset_affected')}</div>
            ${syncedBookmarks.map(bm => `
              <div class="je-modal-list-item">
                <div class="je-modal-list-item-title">${escapeHtml(bm.label || JE.t('bookmark_unlabeled'))}</div>
                <div class="je-modal-list-item-meta">${formatTimestamp(bm.timestamp)} • ${JE.t('bookmark_from').replace('{source}', () => escapeHtml(bm.syncedFrom || ''))}</div>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="je-bookmark-modal-actions">
          <button class="je-bookmark-btn-cancel">
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">close</span>
            <span>${JE.escapeHtml(JE.t('remove_confirm_cancel'))}</span>
          </button>
          <button class="btnApplyOffset je-modal-btn-primary">
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">check</span>
            <span>${JE.t('bookmark_apply_offset')}</span>
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    const closeDialog = lifetime.modal(modal);

    required<HTMLElement>(modal, '.je-bm-library-modal-close').addEventListener('click', closeDialog);
    required<HTMLButtonElement>(modal, '.je-bookmark-btn-cancel').addEventListener('click', closeDialog);

    required<HTMLButtonElement>(modal, '.btnApplyOffset').addEventListener('click', () => {
      if (isCurrent()) void apply(required<HTMLInputElement>(modal, '#offset-adjustment-input').value);
    });
    /** The bookmarks behind the window show their new times as it closes. */
    async function apply(value: string) {
      const offset = parseFloat(value) || 0, page = window.location.href;
      closeDialog();
      try {
        const count = Number(await ctx.own.bookmarks.adjustOffsets(syncedBookmarks, offset));
        if (!isCurrent()) return;
        if (!count) JE.toast(JE.t('bookmark_update_failed'), 3000, { failed: true });
        else JE.toast(offset === 0 ? JE.t('bookmark_offset_cleared').replace('{count}', String(count))
          : JE.t('bookmark_offset_applied').replace('{count}', String(count)).replace('{offset}', `${offset > 0 ? '+' : ''}${offset}s`), 3000);
      } catch (e) {
        console.error('Failed to apply offset:', e);
        // It was said, and the old times are back: whoever is still here can try again without typing it anew.
        if (isCurrent() && window.location.href === page && !document.querySelector('.je-bm-library-modal-overlay')) showOffsetAdjustmentModal(group, value);
      }
    }
  }

  const stateOf = (info: Info): ItemState => info.orphaned ? 'missing' : info.loadFailed ? 'unknown' : 'present';

  /**
   * Show modal to sync duplicate bookmarks: copy them onto a file that is still in the library. Which files are still there
   * the window says as far as they were on screen, and for all of them when the server has answered.
   */
  async function showDuplicatesSyncModal(bookmarks: BookmarkMap) {
    const isCurrent = lifetime.current();
    const duplicates = findDuplicateBookmarks(bookmarks);

    if (duplicates.length === 0) {
      if (isCurrent()) JE.toast(JE.t('bookmark_no_duplicates'), 3000);
      return;
    }

    const itemIds = [...new Set(duplicates.flatMap(dup => Object.keys(dup.itemGroups)))];
    const states = new Map<string, ItemState>(), names = new Map<string, string>();
    /** What Jellyfin says of an item; a question that failed does not take back an answer. */
    const note = (id: string, info: Info): void => {
      if (info.loadFailed && states.has(id)) return;
      states.set(id, stateOf(info));
      names.set(id, info.item?.Name ?? '');
    };
    for (const id of itemIds) {
      const known = internal.knownItem?.(id);
      if (known) note(id, known);
    }
    const versionLabel = {
      primary: 'bookmark_primary_version', missing: 'bookmark_old_version',
      present: 'bookmark_other_version', unknown: 'bookmark_item_load_failed'
    };
    /** Until each version of a title has been asked for it is not known which is the primary one. */
    const versionsOf = duplicates.map(dup => orderVersions(Object.keys(dup.itemGroups), new Map()));
    const listHtml = () => `<div style="margin-top: 20px;">
            ${duplicates.map((dup, idx) => {
              const isKnown = Object.keys(dup.itemGroups).every(id => states.has(id));
              const { itemIds, primaryItemId } = versionsOf[idx] = orderVersions(Object.keys(dup.itemGroups), isKnown ? states : new Map());
              return `
                <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px; padding: 16px; margin-bottom: 16px;">
                  <div style="font-weight: 600; margin-bottom: 12px; color: #ff9800;">${escapeHtml(groupName(dup, names, states) || (isKnown ? JE.t('requests_unknown') : '…'))}</div>
                  <div style="font-size: 12px; color: #888; margin-bottom: 12px;">
                    ${JE.t('bookmark_split_versions')
                      .replace('{count}', String(Number(dup.totalBookmarks)))
                      .replace('{versions}', String(itemIds.length))}
                  </div>
                  <div>${itemIds.map(itemId => {
                    const bms = dup.itemGroups[itemId] ?? [];
                    const state = itemState(itemId, primaryItemId, states);
                    const color = !isKnown ? '#aaa' : state === 'primary' || state === 'present' ? '#4caf50' : '#ff9800';
                    return `<div data-row="${escapeHtml(itemId)}" data-version="${escapeHtml(itemId)}" data-state="${isKnown ? escapeHtml(state) : ''}" style="background: rgba(255,255,255,0.02); border-left: 3px solid ${color}; padding: 8px 12px; margin-bottom: 8px; border-radius: 4px;">
                        <div style="font-size: 11px; color: ${color}; font-weight: 600; margin-bottom: 4px;">
                          ${isKnown ? JE.t(versionLabel[state]) : '…'}
                        </div>
                        <div style="font-size: 12px; color: #ccc; margin-bottom: 6px;">
                          ${JE.t('bookmark_item_id')}: <code style="background: rgba(0,0,0,0.3); padding: 2px 6px; border-radius: 3px; font-size: 11px;">${escapeHtml(itemId.substring(0, 16))}...</code>
                        </div>
                        <div style="font-size: 12px; color: #aaa; margin-bottom: 8px;">
                          ${JE.t('bookmark_bookmark_count').replace('{count}', String(bms.length))} ${bms.map(b => formatTimestamp(b.timestamp)).join(', ')}
                        </div>
                        <button class="je-btn" data-sync-from="${escapeHtml(itemId)}" data-dup-index="${Number(idx)}" style="background: rgba(33, 150, 243, 0.15); border-color: #2196f3; color: #2196f3; font-size: 11px;">
                          <span class="material-icons" aria-hidden="true" style="font-size: 14px;">schedule</span>
                          <span>${JE.t('bookmark_adjust_offset')}</span>
                        </button>
                      </div>`;
                  }).join('')}</div>
                  ${primaryItemId === null ? '' : `<button class="je-btn" data-dup-index="${Number(idx)}" style="margin-top: 8px; background: rgba(255, 152, 0, 0.15); border-color: #ff9800; color: #ff9800;">
                    <span class="material-icons" aria-hidden="true" style="font-size: 16px;">merge</span>
                    <span>${JE.t('bookmark_merge_primary')}</span>
                  </button>`}
                </div>
              `;
            }).join('')}
          </div>`;

    const modal = document.createElement('div');
    modal.className = 'je-bm-library-modal-overlay';
    modal.innerHTML = `
      <div class="je-bm-library-modal-container" style="max-width: 700px; background: #181818; border-radius: 12px; padding: 24px; position: relative; box-shadow: 0 8px 32px rgba(0,0,0,0.8); max-height: 85vh; overflow-y: auto;">
        <button class="je-bm-library-modal-close" aria-label="${JE.escapeHtml(JE.t('awards_close'))}" style="position: absolute; top: 16px; right: 16px; background: transparent; border: none; color: #fff; font-size: 32px; cursor: pointer; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; transition: background 0.2s;">×</button>
        <div class="je-bm-library-modal-content">
          <div class="je-bookmarks-modal-header" style="display: flex; gap: 16px; align-items: flex-start; margin-bottom: 24px;">
            <span class="material-icons" aria-hidden="true" style="font-size: 48px; color: #ff9800; flex-shrink: 0;">merge</span>
            <div style="flex: 1;">
              <h2 style="margin: 0 0 8px 0; font-size: 24px; font-weight: 700; color: #fff;">${JE.t('bookmark_duplicate_title')}</h2>
              <p style="margin: 0; font-size: 13px; color: #aaa;">${JE.t('bookmark_duplicate_subtitle').replace('{count}', String(duplicates.length))}</p>
            </div>
          </div>
        </div>
        <div class="je-bookmark-modal-actions">
          <button class="je-bookmark-btn-cancel">
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">close</span>
            <span>${JE.escapeHtml(JE.t('awards_close'))}</span>
          </button>
        </div>
      </div>
    `;

    let drawn: Drawn | undefined;
    const draw = () => {
      const html = listHtml();
      drawn = drawParsed(html, parsed(html), drawn);
    };
    draw();
    if (drawn) required<HTMLElement>(modal, '.je-bm-library-modal-content').append(drawn.live);
    document.body.appendChild(modal);

    const closeDialog = lifetime.modal(modal);

    required<HTMLElement>(modal, '.je-bm-library-modal-close').addEventListener('click', closeDialog);
    required<HTMLButtonElement>(modal, '.je-bookmark-btn-cancel').addEventListener('click', closeDialog);
    modal.addEventListener('click', (e) => {
      const btn = e.target instanceof Element ? e.target.closest<HTMLButtonElement>('button[data-dup-index]') : null;
      if (!btn || !isCurrent()) return;
      const dupIndex = Number(btn.dataset.dupIndex), dup = duplicates[dupIndex];
      if (!dup) return;
      if (btn.dataset.syncFrom === undefined) { void merge(dup, versionsOf[dupIndex]?.primaryItemId); return; }
      closeDialog();
      showOffsetAdjustmentModal({ bookmarks: dup.itemGroups[btn.dataset.syncFrom] ?? [], details: { name: groupName(dup, names, states) } });
    });

    async function merge(dup: DuplicateGroup, primaryItemId: string | null | undefined) {
      const primary = primaryItemId && dup.itemGroups[primaryItemId]?.[0];
      if (!primary) return;
      const oldBookmarks = recordsToMerge(dup.itemGroups, primaryItemId);
      if (oldBookmarks.length === 0) {
        JE.toast(JE.t('bookmark_merge_nothing'), 3000);
        return;
      }
      if (!await ask(JE, {
        text: JE.t('bookmark_merge_confirm').replace('{count}', String(oldBookmarks.length)), accept: JE.t('bookmark_merge_primary')
      }, lifetime.modal) || !isCurrent()) return;
      closeDialog();
      try {
        // What the primary version's own bookmarks say about it.
        const synced = await ctx.own.bookmarks.syncBookmarks(oldBookmarks, {
          itemId: primaryItemId,
          tmdbId: primary.tmdbId,
          tvdbId: primary.tvdbId,
          mediaType: primary.mediaType,
          name: primary.name,
          seasonNumber: primary.seasonNumber ?? null,
          episodeNumber: primary.episodeNumber ?? null
        }, 0);
        if (isCurrent()) JE.toast(JE.t('bookmark_merge_success').replace('{count}', String(synced.length)), 3000);
      } catch (e) {
        console.error('Merge failed:', e); // The screen says so by now.
      }
    }

    const answers = await askForItems(JE, getApi(), itemIds);
    if (!isCurrent() || !modal.isConnected) return;
    for (const [id, info] of answers) note(id, info);
    draw();
  }

  Object.assign(internal, { showOffsetAdjustmentModal, showDuplicatesSyncModal });

}
install(ctx.core);
