/**
 * @file The playing item's bookmarks as markers on the position slider of jellyfin-web's video OSD.
 */
import type { BookmarkHost } from './host';
import { formatTimestamp } from './domain';
import type { createLifetime } from './lifetime';
import type { IdentifiedBookmark } from './types';
import { osdKey, playerDurationSeconds, playerVideo, playingItemId, seekPlayer } from './player-surface';
import { osdElement } from '../shared/osd-playback';

export const MARKER_RETRY_MS = 30000;

export const clearBookmarkMarkers = (): void => document.querySelectorAll('.je-bookmark-marker').forEach(el => el.remove());

function sliderContainer(): HTMLElement | null {
  const slider = osdElement('.videoOsdBottom')?.querySelector('.osdPositionSlider, .sliderBubble, .mdl-slider, input[type="range"]');
  return slider?.closest<HTMLElement>('.osdPositionSliderContainer, .sliderContainer') || slider?.parentElement || null;
}

/** The playing item's length in seconds; null while it is unknown or endless (live TV). */
function knownDuration(video: HTMLVideoElement | null): number | null {
  const duration = playerDurationSeconds(video);
  return duration && Number.isFinite(duration) ? duration : null;
}

export function createMarkers(JE: BookmarkHost, lifetime: ReturnType<typeof createLifetime>) {
  /**
   * Replaces the OSD's bookmark markers.
   * @param video The player's element, or null for a player without one (player-surface.ts).
   * @returns False when the OSD has no slider or no duration to place them on yet.
   */
  return function createBookmarkMarkers(video: HTMLVideoElement | null, bookmarksList: IdentifiedBookmark[]): boolean {
    const isCurrent = lifetime.current();
    const container = sliderContainer(), duration = knownDuration(video);
    if (!container || duration === null) return false;

    // Ensure markers position relative to the slider container
    if (window.getComputedStyle(container).position === 'static') container.style.position = 'relative';
    container.querySelectorAll('.je-bookmark-marker').forEach(el => el.remove());

    // Create markers for each bookmark
    bookmarksList.forEach(bookmark => {
      if (!Number.isFinite(bookmark.timestamp) || bookmark.timestamp < 0) return;
      const percent = (bookmark.timestamp / duration) * 100;
      const markerColor = bookmark.exactMatch ? '#00d4ff' : '#ffa500';

      const marker = document.createElement('div');
      marker.className = 'je-bookmark-marker';
      marker.style.cssText = `
        position: absolute;
        left: ${percent}%;
        bottom: 0%;
        transform: translate(-50%, -50%);
        z-index: 1000;
        pointer-events: all;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
      `;

      const icon = document.createElement('span');
      icon.className = 'material-icons';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = 'location_pin';
      icon.style.cssText = `
        font-size: 24px;
        color: ${markerColor};
        filter: drop-shadow(0 2px 4px rgba(0,0,0,0.8));
        pointer-events: none;
      `;

      marker.appendChild(icon);

      const labelText = bookmark.label || JE.t('bookmark_no_label');
      const versionNote = !bookmark.exactMatch ? ` ${JE.t('bookmark_file_changed')}` : '';
      marker.title = `${labelText} - ${formatTimestamp(bookmark.timestamp)}${versionNote}`;

      // Click to jump to bookmark
      marker.addEventListener('click', (e) => {
        if (!isCurrent() || (video && !video.isConnected)) return;
        e.stopPropagation();
        if (!seekPlayer(playerVideo() || video, bookmark.timestamp)) return;
        JE.toast(`${JE.t('toast_jumped_to_bookmark')}: ${formatTimestamp(bookmark.timestamp)}`, 2000);
      });

      container.appendChild(marker);
    });

    return true;
  };
}

/**
 * Draws the markers once per item, however late the OSD is ready. `inject` runs on every change of the page, so it asks
 * the server only when the markers can be drawn, and after a failure only every 30 s.
 * @param update Draws the playing item's markers; whether it did.
 * @param retryLater Runs `inject` again after MARKER_RETRY_MS: a video that just plays changes nothing on the page.
 */
export function createMarkerInjection(update: () => Promise<boolean>, retryLater: () => void) {
  let key: string | null = null, state: 'waiting' | 'drawing' | 'drawn' = 'waiting', retryAt = 0;
  const reset = () => { key = null; state = 'waiting'; retryAt = 0; };
  function inject(): void {
    const current = osdKey();
    if (current !== key) {
      // Another item: the markers on the slider are the previous one's.
      if (key !== null) clearBookmarkMarkers();
      reset();
      key = current;
    }
    if (key === null || state !== 'waiting' || performance.now() < retryAt) return;
    if (!playingItemId() || !sliderContainer() || knownDuration(playerVideo()) === null) return;
    state = 'drawing';
    const drawingKey = key;
    void update().catch(() => false).then(drawn => {
      if (key !== drawingKey || state !== 'drawing') return;
      state = drawn ? 'drawn' : 'waiting';
      if (drawn) return;
      retryAt = performance.now() + MARKER_RETRY_MS;
      retryLater();
    });
  }
  return { inject, reset };
}
