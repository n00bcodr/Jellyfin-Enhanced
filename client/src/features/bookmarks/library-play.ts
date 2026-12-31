/** @file Playing a bookmarked item from the bookmark's time. */
import { createHostPlayback } from '../shared/host-playback';
import { readSessions, type BookmarkApiClient, type BookmarkHost } from './host';

const TICKS = 10_000_000;

/** @returns Plays an item from `startTime` (seconds), and says why when it does not. */
export function createPlayer(JE: BookmarkHost, getApi: () => BookmarkApiClient, current: () => () => boolean): (itemId: string | undefined, startTime: number) => Promise<void> {
  const logPrefix = '🪼 Jellyfin Enhanced: Bookmarks Library:';
  const playback = createHostPlayback('je-bookmarks-play');

  /** With Jellyfin's own player, as its Play button does. Whether it could be reached. */
  async function playHere(api: BookmarkApiClient, itemId: string, startPositionTicks: number): Promise<boolean> {
    const manager = playback.manager(), serverId = api.serverId?.();
    if (!manager?.play || !serverId) return false;
    await manager.play({ ids: [itemId], startPositionTicks, serverId });
    return true;
  }
  /** Through the server, which tells this page's session to play it: two requests and a message. */
  async function playThroughServer(api: BookmarkApiClient, itemId: string, startPositionTicks: number): Promise<void> {
    const isCurrent = current(), deviceId = api._deviceId || api.deviceId();
    const sessions = readSessions(await api.ajax({ type: 'GET', url: api.getUrl('Sessions'), dataType: 'json' }));
    if (!isCurrent()) return;
    const session = sessions.find(({ DeviceId }) => DeviceId === deviceId);
    if (!session) {
      console.warn(`${logPrefix} Could not find current session`);
      JE.toast(JE.t('toast_session_not_found'), 3000, { failed: true });
      return;
    }
    await api.ajax({
      type: 'POST',
      url: api.getUrl(`Sessions/${session.Id}/Playing?playCommand=PlayNow&itemIds=${encodeURIComponent(itemId)}&startPositionTicks=${startPositionTicks}`)
    });
  }

  return async (itemId, startTime) => {
    if (!itemId || !Number.isFinite(startTime)) return;
    const isCurrent = current(), ticks = Math.floor(startTime * TICKS);
    JE.toast(JE.t('toast_playing'), 2000);
    try {
      const api = getApi();
      if (!await playHere(api, itemId, ticks)) await playThroughServer(api, itemId, ticks);
    } catch (error) {
      console.error(`${logPrefix} Failed to play item:`, error);
      if (isCurrent()) JE.toast(JE.t('toast_playback_failed').replace('{error}', () => JE.escapeHtml(error instanceof Error ? error.message : JE.t('unknown_error'))), 3000, { failed: true });
    }
  };
}
