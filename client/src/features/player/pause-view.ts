import type { PlayerBridge } from './host';
import type { Item } from './wire';
import { dateLocale } from '../shared/date-locale';
type Translate = PlayerBridge['t'];
/** Draws the progress now, and again as long as the screen is open: its end moves on with the clock, and with the speed and the place somebody chooses meanwhile. Returns what stops it. */
export function followEnd(draw: () => void): () => void {
    draw();
    const timer = setInterval(draw, 30_000), choices = ['ratechange', 'seeked'];
    for (const choice of choices) document.addEventListener(choice, draw, true);
    return () => { clearInterval(timer); for (const choice of choices) document.removeEventListener(choice, draw, true); };
}
export function renderPauseProgress(progressBar: HTMLElement, progressMeta: HTMLElement, current: number, duration: number, speed: number, t: Translate) {
          const fill = progressBar.firstElementChild;
          const pct = duration > 0 ? Math.max(0, Math.min(100, (current / duration) * 100)) : 0;
          if (fill instanceof HTMLElement) fill.style.width = `${pct}%`;

          const timeEl = progressMeta.querySelector<HTMLElement>('.progress-time');
          const endsAtEl = progressMeta.querySelector<HTMLElement>('.progress-ends-at');
          const percentageEl = progressMeta.querySelector<HTMLElement>('.progress-percentage');

          if (timeEl) {
            timeEl.textContent = `${formatClock(current)} / ${formatClock(duration)}`;
          }

          if (percentageEl) {
            percentageEl.textContent = t('pausescreen_watched_percent', { percent: Math.round(pct) });
          }

          if (endsAtEl) {
            if (duration > 0 && current < duration) {
              const remainingSeconds = (duration - current) / (speed || 1);
              const endTime = new Date(Date.now() + remainingSeconds * 1000);
              const formattedEndTime = endTime.toLocaleTimeString(dateLocale(), { hour: 'numeric', minute: '2-digit' });
              endsAtEl.textContent = t('pausescreen_ends_at', { time: formattedEndTime });
            } else {
              endsAtEl.textContent = ''; // Clear it if video is over
            }
          }
        }
export function formatRuntime(runTimeTicks: number | undefined) {
          if (!runTimeTicks) return "";
          const totalMinutes = Math.floor(runTimeTicks / 600000000);
          const hours = Math.floor(totalMinutes / 60);
          const minutes = totalMinutes % 60;
          return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
        }

/** Whether asking again can help after this HTTP status: not when the server refuses the request itself. */
export const worthRetrying = (status: number) => status >= 500 || status === 408 || status === 429;

function formatClock(sec: number) {
          if (!isFinite(sec) || sec <= 0) return "0:00";
          const s = Math.floor(sec % 60).toString().padStart(2, '0');
          const m = Math.floor((sec / 60) % 60).toString().padStart(2, '0');
          const h = Math.floor(sec / 3600);
          return h > 0 ? `${h}:${m}:${s}` : `${Number(m)}:${s}`;
        }

/**
 * Whether a player-lifetime reset leaves `video`'s playback in place. jellyfin-web creates the <video> first and only
 * then changes the route to the player, so that navigation (which resets every player lifetime, lifetime.ts) belongs
 * to the playback the pause screen is already following: what it holds for that video is still about the item now
 * playing. Forgetting the video there made the next body mutation take it for a new one, clear the caches and request
 * the item and every image probe a second time. False for every other reset: leaving the player, no video, or a video
 * that is no longer in the page.
 */
export function continuesPlayback(JE: Pick<PlayerBridge, 'isVideoPage'>, video: HTMLVideoElement | null): boolean {
    return !!video?.isConnected && !!JE.isVideoPage?.();
}

/** Every window, sheet and menu that can lie over the player: Jellyfin's, the Enhanced panel and JE's own. */
const WINDOWS = '[data-je-own-keys], #jellyfin-enhanced-panel, .je-bm-player-modal-overlay, .dialogContainer .dialog, .dialog.opened, '
    + '.actionSheet, .MuiModal-root, [role="dialog"]:not(#pause-screen-overlay)';

/** Whether an element belongs to such a window: its keys are the window's, not the pause screen's. */
export const inWindow = (target: EventTarget | null): boolean => target instanceof Element && !!target.closest(WINDOWS);

/**
 * Whether a key is Enter or the space bar, on whatever keyboard: the numeric keypad's Enter has a code of its own, a remote's may
 * have none, and a gamepad's A comes with Enter's number only (Jellyfin's gamepadtokey.js).
 */
export const isPress = (event: KeyboardEvent): boolean => event.key === 'Enter' || event.key === ' ' || event.code === 'Space' || event.keyCode === 13;

/** Whether such a window is open. The pause screen waits for it: it would take the focus out of what is being typed or chosen. */
export const windowOpen = (): boolean => [...document.querySelectorAll(WINDOWS)].some(element => {
    const { display, visibility } = getComputedStyle(element);
    return display !== 'none' && visibility !== 'hidden' && !element.closest('.hide, [hidden], [aria-hidden="true"]');
});

/**
 * Where a title's picture of one kind is. The title says which of its own it has, and which logo and backdrop it takes
 * from its season or series: only those are asked for. It does not say whether those have a disc.
 */
export function pauseImageUrls(kind: 'Logo' | 'Disc' | 'Backdrop', item: Item, domain: string, itemId: string): string[] {
    const of = (id: string | undefined, tag?: string) => id ? [`${domain}/Items/${encodeURIComponent(id)}/Images/${kind}${tag ? `?tag=${encodeURIComponent(tag)}` : ''}`] : [];
    const own = kind === 'Backdrop' ? item.BackdropImageTags?.[0] : item.ImageTags?.[kind];
    if (own) return of(itemId, own);
    if (kind === 'Disc') return [...of(item.ParentId), ...of(item.SeriesId)];
    const [parent, tag] = kind === 'Logo' ? [item.ParentLogoItemId, item.ParentLogoImageTag] : [item.ParentBackdropItemId, item.ParentBackdropImageTags?.[0]];
    return tag ? of(parent, tag) : [];
}
