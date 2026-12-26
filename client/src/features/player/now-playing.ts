import { playerHost } from './host';
import { ownPlayingSession } from './wire';
import { createPlayerLifetime } from './lifetime';
const { JE, ApiClient, ctx } = playerHost();
const lifetime = createPlayerLifetime(JE, 'now-playing');
const logPrefix = '🪼 Jellyfin Enhanced: Now Playing:';
  function normalizeId(id: unknown) {
    return id ? String(id).replace(/-/g, '').toLowerCase() : null;
  }

  /** Item id from the stream URL; null for blob: sources. */
  function itemIdFromSource(video?: HTMLVideoElement | null) {
    const src = (video && (video.currentSrc || video.src)) || '';
    const match = src.match(/\/Videos\/([0-9a-f]{32}|[0-9a-f-]{36})\//i);
    return normalizeId(match && match[1]);
  }

  function itemIdFromRoute() {
    return normalizeId(ctx.own.player?.getCurrentVideoItemId?.());
  }

  /**
   * Item the server reports for this device; null unless one session matches and its runtime fits the video.
   * A player without an element (mpv) passes the duration its OSD shows instead.
   */
  async function itemIdFromSession(video?: HTMLVideoElement | { duration: number } | null) {
    const lease = lifetime.lease(video instanceof HTMLVideoElement ? video : null);
    try {
      const userId = ApiClient.getCurrentUserId?.();
      const deviceId = ApiClient.deviceId?.();
      if (!userId || !deviceId) return null;
      const sessions = await ApiClient.ajax({
        type: 'GET',
        // By the device: of the sessions somebody may control, one without an open socket is left out.
        url: ApiClient.getUrl('/Sessions', { DeviceId: deviceId }),
        dataType: 'json'
      });
      if (!lease.current()) return null;
      return normalizeId(ownPlayingSession(sessions, deviceId, video?.duration)?.NowPlayingItem.Id);
    } catch (e) {
      console.debug(`${logPrefix} Session probe failed`, e);
      return null;
    }
  }

  /**
   * Item Jellyfin's player in this page names; null unless it is what the video shows. Not on a TV: finding the player means
   * going through all of Jellyfin's modules, which a slow processor would do while the picture stops.
   */
  const itemIdFromPage = (video?: HTMLVideoElement | null) => video && !JE.core.ui.isTvLayout() ? ctx.own.player?.playing?.(video)?.itemId ?? null : null;

  /** Stream URL, then page route, then the page's own player, then server session; null if none identifies it. */
  async function resolveItemId(video?: HTMLVideoElement | null) {
    return itemIdFromSource(video) || itemIdFromRoute() || itemIdFromPage(video) || await itemIdFromSession(video);
  }

  ctx.own.nowPlaying = { normalizeId, itemIdFromSource, itemIdFromRoute, itemIdFromSession, resolveItemId };
