/**
 * @file The player's window for bookmarks: a new one at this moment, or one to edit, over a list of those the item has.
 * It is there in the task of the press. What only the server knows about the item (its name, the bookmarks of a file that
 * was replaced) follows; the list is drawn from the bookmarks as they are at any moment.
 */
import { drawParsed, type Drawn } from '../shared/patch-html';
import { createPressGuard, required } from './dom';
import type { BookmarkHost } from './host';
import type { createLifetime } from './lifetime';
import { playerPositionSeconds, playerVideo, seekPlayer } from './player-surface';
import type { createBookmarkState } from './state';
import type { IdentifiedBookmark } from './types';
import dialogCss from './player-dialog.css';

/** The arrows from key code 37 on. */
const ARROWS = ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'];
/** What was typed into a window whose save failed. */
interface Draft { itemId: string; timestamp: number; label: string }

export function createPlayerDialog(JE: BookmarkHost, lifetime: ReturnType<typeof createLifetime>, state: ReturnType<typeof createBookmarkState>, playingItem: () => { itemId: string } | null) {
  const { escapeHtml } = JE, isOwnPress = createPressGuard();
  /** The window that is open: there is one at most. */
  let open: { element: HTMLElement; close(): void; edits: string | null } | null = null;

  /**
   * Opens the window; one that is open for the same thing gets the focus back, with what was typed.
   * @param mode `add` a new bookmark here, `edit` the given one, or only `view` them.
   */
  async function showBookmarkModal(mode = 'add', existingBookmark: IdentifiedBookmark | null = null): Promise<void> {
    show(mode, existingBookmark, null);
  }

  function show(mode: string, existingBookmark: IdentifiedBookmark | null, draft: Draft | null): void {
    const edited = mode === 'edit' ? existingBookmark : null;
    if (open?.element.isConnected) {
      if (open.edits === (edited?.id ?? null)) { required<HTMLInputElement>(open.element, '#bookmark-label').focus(); return; }
      open.close();
    }
    const isCurrent = lifetime.current();
    const video = playerVideo(), currentTime = draft?.timestamp ?? playerPositionSeconds(video);
    // Never save a bookmark at a position that could not be read.
    if (mode === 'add' && currentTime === null) { JE.toast(JE.t('toast_player_unsupported'), 3000); return; }
    const itemId = playingItem()?.itemId;
    if (!itemId) { JE.toast(JE.t('toast_bookmark_no_item'), 3000, { failed: true }); return; }
    const timestamp = edited ? edited.timestamp : currentTime ?? 0;
    const title = edited ? JE.t('bookmark_edit_title') : JE.t(mode === 'view' ? 'bookmark_existing_title' : 'bookmark_add_title');

    const modal = document.createElement('div');
    modal.className = 'je-bm-player-modal-overlay';
    modal.innerHTML = `
      <div class="je-bm-player-modal-container">
        <button class="je-bookmark-modal-close" aria-label="${escapeHtml(JE.t('awards_close'))}">×</button>
        <div class="je-bookmark-modal">
          <div class="je-bookmark-hero">
            <div class="je-bookmark-hero-title" role="heading" aria-level="2">
              <span>${escapeHtml(title)}</span>
            </div>
            <div class="je-bookmark-hero-subtitle"></div>
          </div>
          <div class="je-bookmark-form-grid">
            <div class="je-bookmark-input-group">
              <label for="bookmark-time">${JE.t('bookmark_time_label')}</label>
              <input
                type="text"
                id="bookmark-time"
                class="je-bookmark-input"
                value="${escapeHtml(state.formatTimestamp(timestamp))}"
                readonly>
            </div>
            <div class="je-bookmark-input-group">
              <label for="bookmark-label">${JE.t('bookmark_label_label')}</label>
              <input
                type="text"
                id="bookmark-label"
                class="je-bookmark-input"
                placeholder="${escapeHtml(JE.t('bookmark_label_placeholder'))}"
                value="${escapeHtml(draft?.label ?? edited?.label)}"
                maxlength="100">
            </div>
          </div>
        </div>
        <div class="je-bookmark-modal-actions">
          <button class="je-bookmark-btn-submit">${edited ? JE.t('bookmark_save') : JE.t('bookmark_add')}</button>
          <button class="je-bookmark-btn-cancel">
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">close</span>
            <span>${escapeHtml(JE.t('remove_confirm_cancel'))}</span>
          </button>
        </div>
      </div>
    `;
    modal.setAttribute('aria-label', title);
    const style = document.createElement('style');
    style.textContent = dialogCss;
    modal.prepend(style);

    // Prevent keyboard shortcuts and wheel events from affecting video player, and what Jellyfin makes of a remote's arrows
    for (const type of ['keydown', 'keyup', 'keypress', 'wheel', 'command']) modal.addEventListener(type, e => e.stopPropagation(), { passive: true });
    // Those arrows move the focus in here: Jellyfin does that, by position, and listens at the window, which the player does not.
    modal.addEventListener('keydown', e => {
      // By its code, as Jellyfin does: a gamepad's cross sends the same with names of its own.
      const key = ARROWS[e.keyCode - 37];
      if (!key || !JE.core?.ui?.isTvLayout?.()) return;
      const passed = new KeyboardEvent('keydown', { key, code: key, cancelable: true });
      window.dispatchEvent(passed);
      if (passed.defaultPrevented) e.preventDefault();
    });

    const body = required<HTMLElement>(modal, '.je-bookmark-modal'), labelInput = required<HTMLInputElement>(modal, '#bookmark-label');
    let shown: IdentifiedBookmark[] = [], drawn: Drawn | undefined;
    function draw(): void {
      const details = state.knownDetails(itemId ?? '');
      required<HTMLElement>(modal, '.je-bookmark-hero-subtitle').textContent = details ? details.name || JE.t('requests_unknown') : '';
      const { bookmarks } = details
        ? state.findBookmarksForItem(details.itemId, details.tmdbId, details.tvdbId, details.seasonNumber, details.episodeNumber, details.mediaType)
        : state.findBookmarksForItem(itemId ?? '');
      shown = bookmarks.sort((a, b) => a.timestamp - b.timestamp);
      const template = document.createElement('template'), html = listHtml(shown), hadFocus = modal.contains(document.activeElement);
      template.innerHTML = html;
      drawn = drawParsed(html, template.content, drawn);
      if (drawn.live.parentElement !== body) body.appendChild(drawn.live);
      // The button went with its row: a remote's arrows go on from in here, not behind the window.
      if (hadFocus && !modal.contains(document.activeElement)) labelInput.focus();
    }
    draw();
    document.body.appendChild(modal);

    // A bookmark deleted here or anywhere else is gone from the list at once, and back when that failed.
    const changed = (): void => {
      if (edited && !JE.userConfig?.bookmark?.bookmarks[edited.id]) { close(); return; }
      draw();
      complete();
    };
    document.addEventListener('je-bookmarks-updated', changed);
    const close = lifetime.modal(modal, () => {
      document.removeEventListener('je-bookmarks-updated', changed);
      if (open?.element === modal) open = null;
    });
    open = { element: modal, close, edits: edited?.id ?? null };
    const isOpen = (): boolean => isCurrent() && open?.element === modal;
    /** Asks what is not known of the item (yet, or any more: the Spoiler Guard changed). */
    const complete = (): void => {
      if (!state.knownDetails(itemId)) void state.fetchItemDetails(itemId).then(details => { if (details && isOpen()) draw(); });
    };
    labelInput.focus();
    complete();

    required<HTMLElement>(modal, '.je-bookmark-modal-close').addEventListener('click', close);
    required<HTMLButtonElement>(modal, '.je-bookmark-btn-cancel').addEventListener('click', close);

    required<HTMLButtonElement>(modal, '.je-bookmark-btn-submit').addEventListener('click', () => {
      if (!isOpen()) return;
      void save({ itemId, timestamp, label: labelInput.value.trim() });
    });
    async function save(draft: Draft): Promise<void> {
      close();
      const saved = await (edited ? state.updateBookmark(edited.id, { label: draft.label }) : state.addBookmark(draft.timestamp, draft.label, draft.itemId).catch(() => null));
      if (!isCurrent()) return;
      if (saved) { JE.toast(JE.t('toast_bookmark_updated'), 2000); return; }
      if (edited && (saved === null || !JE.userConfig?.bookmark?.bookmarks[edited.id])) { JE.toast(JE.t('bookmark_gone'), 4000, { failed: true }); return; }
      // It was said that it failed. What was typed comes back, unless the person has gone on to something else.
      if (!document.querySelector('[data-je-window]') && playingItem()?.itemId === draft.itemId) show(mode, existingBookmark, draft);
    }

    body.addEventListener('click', event => {
      const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.je-bookmark-btn[data-bookmark-id]') : null;
      const bookmark = button && shown.find(each => each.id === button.dataset.bookmarkId);
      if (!bookmark || !isOpen()) return;
      if (button.classList.contains('je-bookmark-btn-delete')) {
        // The next row stands where this one was: the second click of a double click is not for it.
        if (!isOwnPress()) return;
        void state.deleteBookmark(bookmark.id).then(deleted => { if (deleted && isCurrent()) JE.toast(JE.t('toast_bookmark_deleted'), 2000); });
      } else if (seekPlayer(playerVideo() || video, bookmark.timestamp)) {
        JE.toast(`${JE.t('toast_jumped_to_bookmark')}: ${escapeHtml(state.formatTimestamp(bookmark.timestamp))}`, 2000);
        close();
      }
    });
  }

  function listHtml(bookmarks: readonly IdentifiedBookmark[]): string {
    if (!bookmarks.length) return `<div class="je-bookmark-empty"><div>${JE.t('bookmark_none')}</div></div>`;
    return `<div class="je-bookmark-list">
      <div class="je-bookmark-list-header">
        <div class="je-bookmark-list-title">${JE.t('bookmark_existing_title')}</div>
        <div class="je-bookmark-list-count">${Number(bookmarks.length)}</div>
      </div>
      <div>${bookmarks.map(bm => `
        <div class="je-bookmark-item" data-row="${escapeHtml(bm.id)}">
          <div class="je-bookmark-item-marker"></div>
          <div class="je-bookmark-item-content">
            <div class="je-bookmark-item-time">${escapeHtml(state.formatTimestamp(bm.timestamp))}</div>
            ${bm.label ? `<div class="je-bookmark-item-label">${escapeHtml(bm.label)}</div>` : ''}
            ${!bm.exactMatch ? `<div class="je-bookmark-item-warning">${JE.t('bookmark_file_changed')}</div>` : ''}
          </div>
          <div class="je-bookmark-item-actions">
            <button class="je-bookmark-btn je-bookmark-btn-jump" data-bookmark-id="${escapeHtml(bm.id)}" title="${escapeHtml(JE.t('bookmark_jump'))}">
              <span class="material-icons" aria-hidden="true">forward</span>
            </button>
            <button class="je-bookmark-btn je-bookmark-btn-delete" data-bookmark-id="${escapeHtml(bm.id)}" title="${escapeHtml(JE.t('bookmark_delete_confirm'))}">
              <span class="material-icons" aria-hidden="true">delete</span>
            </button>
          </div>
        </div>`).join('')}</div>
    </div>`;
  }

  return showBookmarkModal;
}
