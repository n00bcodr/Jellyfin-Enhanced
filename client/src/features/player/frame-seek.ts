import { playerUnsupportedText, refusedInGroup, type PlayerContext } from './context';
import type { SeekHistory } from './osd-seek-history';
import { decodeItem, decodeStreams, type Stream } from './wire';
import { getActiveMediaSourceId, normalizeItemId, parseItemIdFromVideosSrc } from './identity';
import { osdElement, osdItemId } from '../shared/osd-playback';
/**
 * @param history The position Jump to Last Position returns to, shared with the OSD's history.
 * @param jumpToLastOsdPosition Jump to Last Position for a player without a `<video>` (osd-seek-history.ts).
 * @param resolveItemId The item a `<video>` plays (now-playing.ts; that script loads after this one, so it is looked up
 *   on each press).
 */
export function installFrameSeek(context: PlayerContext, history: SeekHistory, jumpToLastOsdPosition: () => void,
 resolveItemId: (video: HTMLVideoElement) => Promise<string | null>) {
 const { JE, ApiClient, lifetime, getVideo, tWithFallback, group, playing: playingHere } = context;
    // Frame Step (YouTube-style , / .). FPS cached per (itemId + media source) so series
    // auto-play swaps don't cross-pollute. Transient failures fall back to 24 without caching.
    const FRAME_STEP_FALLBACK_FPS = 24;
    const _fpsCache = new Map<string, number>();
    const _fpsInflight = new Map<string, Promise<number>>();
    let _frameOverlay: HTMLElement | null = null;
    let _frameOverlayHideTimer: number | null = null;
    let _frameOverlayFadeTimer: number | null = null;
    const _fallbackFpsWarned = new Set<string>();
    /** Source URL -> the item it plays: an HLS source names none, and the server is asked once, not on every press. */
    const _itemOfSource = new Map<string, Promise<string | null>>();

    function playingItemId(video: HTMLVideoElement): Promise<string | null> {
        const source = video.currentSrc || video.src;
        const known = _itemOfSource.get(source);
        if (known) return known;
        const lookup = resolveItemId(video).catch(() => null).then(itemId => {
            if (!itemId && _itemOfSource.get(source) === lookup) _itemOfSource.delete(source);
            return itemId;
        });
        if (source) _itemOfSource.set(source, lookup);
        return lookup;
    }

    function pickFps(stream: Stream | null | undefined) {
        if (!stream) return null;
        const candidates = [stream.ReferenceFrameRate, stream.RealFrameRate, stream.AverageFrameRate];
        for (const c of candidates) {
            const n = parseFloat(String(c));
            if (Number.isFinite(n) && n >= 1 && n < 1000) return n;
        }
        return null;
    }

    /** The rate Jellyfin's player in this page knows of what `video` shows. */
    const fpsInPage = (video: HTMLVideoElement) => pickFps(decodeStreams(playingHere(video)?.source).find(({ Type }) => Type === 'Video'));

    async function fetchFpsForItem(itemId: string, activeMediaSourceId: string | null) {
        if (!itemId || !ApiClient) return null;
        try {
            const userId = ApiClient.getCurrentUserId();
            const item = decodeItem(await ApiClient.getItem(userId, itemId));
            const sources = Array.isArray(item?.MediaSources) ? item.MediaSources : [];
            const ordered = activeMediaSourceId
                ? [...sources.filter(s => s.Id === activeMediaSourceId), ...sources.filter(s => s.Id !== activeMediaSourceId)]
                : sources;
            for (const source of ordered) {
                const vs = source.MediaStreams?.find(s => s.Type === 'Video');
                const fps = pickFps(vs);
                if (fps) return fps;
            }
        } catch (err) {
            console.warn('🪼 Jellyfin Enhanced: frame-step fps lookup failed', err);
        }
        return null;
    }

    function getFpsCacheKey(itemId: string | null, video: HTMLVideoElement) {
        if (!itemId) return null;
        const msId = getActiveMediaSourceId(video);
        if (msId) return `${itemId}|ms:${msId}`;
        const src = (video?.currentSrc || video?.src || '').split('?')[0];
        return `${itemId}|src:${src}`;
    }

    async function resolveFps(video: HTMLVideoElement) {
        const lease = lifetime.lease(video);
        const itemId = await playingItemId(video);
        if (!lease.current()) return FRAME_STEP_FALLBACK_FPS; // the press is stale: frameStep drops it
        const cacheKey = getFpsCacheKey(itemId, video);
        const cached = cacheKey ? _fpsCache.get(cacheKey) : undefined;
        if (cached !== undefined) return cached;
        // Inflight keyed by itemId so presses before/after currentSrc populates share one fetch.
        const inflight = itemId ? _fpsInflight.get(itemId) : undefined;
        if (inflight) return inflight;

        const activeMediaSourceId = getActiveMediaSourceId(video);
        const promise = (async () => {
            const fetched = itemId ? await fetchFpsForItem(itemId, activeMediaSourceId) : null;
            const isReal = fetched !== null && Number.isFinite(fetched) && fetched >= 1;
            const fps = isReal ? fetched : FRAME_STEP_FALLBACK_FPS;
            // Build write key from the source we fetched for, not getVideo() which may have swapped.
            const finalKey = itemId
                ? (activeMediaSourceId
                    ? `${itemId}|ms:${activeMediaSourceId}`
                    : `${itemId}|src:${(video?.currentSrc || video?.src || '').split('?')[0]}`)
                : null;
            if (lease.current() && finalKey && isReal) _fpsCache.set(finalKey, fps);
            const warnKey = itemId ?? (video.currentSrc || video.src);
            if (lease.current() && !isReal && !_fallbackFpsWarned.has(warnKey)) {
                try {
                    JE.toast(tWithFallback(
                        'toast_frame_step_fps_fallback',
                        'ℹ Frame step using fallback {fps} fps (actual rate unknown)',
                        { fps: FRAME_STEP_FALLBACK_FPS }
                    ));
                    _fallbackFpsWarned.add(warnKey);
                } catch (err) {
                    console.warn('🪼 Jellyfin Enhanced: frame-step fallback toast failed', err);
                }
            }
            return fps;
        })();
        if (itemId) _fpsInflight.set(itemId, promise);
        try { return await promise; }
        finally { if (itemId && _fpsInflight.get(itemId) === promise) _fpsInflight.delete(itemId); }
    }

    // JE.t returns the raw key on miss; tWithFallback substitutes an inline English default
    // until upstream en.json catches up. Mirrors elsewhere/reviews.js.



    function showFrameOverlay(text: string) {
        if (!_frameOverlay) {
            _frameOverlay = document.createElement('div');
            _frameOverlay.setAttribute('data-je-frame-overlay', 'true');
            _frameOverlay.style.cssText = `
                position: fixed; bottom: 18%; left: 50%; transform: translateX(-50%);
                background: rgba(0,0,0,0.78); color: #fff; padding: 6px 14px; border-radius: 6px;
                font-size: 0.95em; font-weight: 600; z-index: 999999;
                pointer-events: none; font-family: system-ui;
                opacity: 0; transition: opacity 0.15s ease-out; display: none;
                white-space: nowrap;
            `;
            document.body.appendChild(_frameOverlay);
        }
        _frameOverlay.textContent = text;
        _frameOverlay.style.display = 'block';
        requestAnimationFrame(() => {
            if (_frameOverlay) _frameOverlay.style.opacity = '1';
        });

        if (_frameOverlayHideTimer) { lifetime.cancel(_frameOverlayHideTimer); _frameOverlayHideTimer = null; }
        if (_frameOverlayFadeTimer) { lifetime.cancel(_frameOverlayFadeTimer); _frameOverlayFadeTimer = null; }
        _frameOverlayHideTimer = lifetime.timeout(() => {
            _frameOverlayHideTimer = null;
            if (!_frameOverlay) return;
            _frameOverlay.style.opacity = '0';
            _frameOverlayFadeTimer = lifetime.timeout(() => {
                _frameOverlayFadeTimer = null;
                if (_frameOverlay && _frameOverlay.style.opacity === '0') {
                    _frameOverlay.style.display = 'none';
                }
            }, 200);
        }, 900);
    }

    JE.frameStep = async (direction) => {
      const lease = lifetime.lease(getVideo());
      try {
        const video = getVideo();
        if (!video) {
            // jellyfin-web offers no frame step for other players (mpv in Jellyfin Desktop).
            JE.toast(playerUnsupportedText(context));
            return;
        }
        if (refusedInGroup(context)) return;
        if (!video.paused) {
            try {
                const r: unknown = video.pause();
                // pause() returns a Promise on Chromecast/MSE/PiP; swallow rejection.
                if (r instanceof Promise) {
                    r.catch(err => console.warn('🪼 Jellyfin Enhanced: video.pause() rejected', err));
                }
            } catch (err) {
                console.warn('🪼 Jellyfin Enhanced: video.pause() threw', err);
            }
        }

        const fps = fpsInPage(video) ?? await resolveFps(video);
        if (!lease.current() || video !== getVideo()) return;
        const frameDuration = 1 / fps;
        const delta = direction === 'forward' ? frameDuration : -frameDuration;
        const upper = Number.isFinite(video.duration) ? video.duration : Infinity;
        const newTime = Math.max(0, Math.min(upper, video.currentTime + delta));
        video.currentTime = newTime;

        const arrow = direction === 'forward' ? '▶' : '◀';
        const frameNum = Math.max(0, Math.round(newTime * fps));
        const fpsLabel = Number.isInteger(fps) ? String(fps) : fps.toFixed(3).replace(/\.?0+$/, '');
        const text = tWithFallback(
            'toast_frame_step',
            '{arrow} Frame {frame}  ·  {fps} fps',
            { arrow, frame: frameNum, fps: fpsLabel }
        );
        showFrameOverlay(text);
      } catch (err) {
        console.warn('🪼 Jellyfin Enhanced: frameStep failed', err);
      }
    };

    // --- Jump Back  ---
    // Track the last "stable" playback position via timeupdate (fires ~4x/sec
    // while playing). When a seek starts we snapshot that stable value — not
    // video.currentTime inside the seeking event
    // A guard flag prevents the jump-back action itself from overwriting the saved position.
    let _lastStablePosition: number | null = null;   // updated continuously during normal playback
    // history.position is snapshotted from it at seek start.
    let _jumpingBack = false;
    // While a restarted stream of the same item finds its place again: where playback was. Until then it plays from
    // its start for a moment, and the player seeks it, once or twice, to where the old stream was or the user went.
    let _restartedAt: number | null = null;
    const RESTART_SLACK_SECONDS = 3;
    /**
     * After every jump of a SyncPlay group Jellyfin puts each member exactly on the spot, once or twice. Those are no jumps
     * to go back from.
     */
    const GROUP_SLACK_SECONDS = 2;
    const putOnTheSpot = (from: number, to: number): boolean => Math.abs(to - from) < GROUP_SLACK_SECONDS && group.active();
    const seekTracked = new Map<HTMLVideoElement, () => void>();
    const streamedItem = (video: HTMLVideoElement): string | null => parseItemIdFromVideosSrc(video.currentSrc || video.src);
    /** Forgets the positions of the item before, once another one is known to play. */
    let _followItem = () => {};

    /**
     * Attaches timeupdate + seeking listeners to the given video element to track
     * the last known position before each seek. Safe to call multiple times — the
     * listeners are stored on the element and only attached once.
     * @param {HTMLVideoElement} video
     */
    JE.attachSeekTracker = (video) => {
        if (!video || seekTracked.has(video)) return;
        for (const release of seekTracked.values()) release();
        seekTracked.clear(); _lastStablePosition = _restartedAt = history.position = null; _jumpingBack = false;

        // Keep a rolling record of where we actually are during normal playback
        const timeupdate = () => {
            _followItem();
            if (_jumpingBack) return;
            if (!video.seeking && Number.isFinite(video.currentTime) && video.currentTime > (_restartedAt === null ? 0 : RESTART_SLACK_SECONDS)) {
                _restartedAt = null;
                _lastStablePosition = video.currentTime;
            }
        };

        const seeking = () => {
            _followItem();
            if (_jumpingBack) return;
            if (_restartedAt !== null) {
                if (Math.abs(video.currentTime - _restartedAt) > RESTART_SLACK_SECONDS) history.position = _restartedAt;
                _restartedAt = _lastStablePosition = video.currentTime;
            } else if (_lastStablePosition !== null && !putOnTheSpot(_lastStablePosition, video.currentTime)) {
                history.position = _lastStablePosition;
            }
        };
        // The next episode plays in the same element: a position of the previous one means nothing in it. A restart of
        // the same item's stream (another quality or audio track, a seek while transcoding) keeps the position.
        // An HLS stream names no item. The OSD does, but for the next episode only a moment after it started: until then
        // the position is kept as if it were a restart, and forgotten as soon as the OSD names another item.
        const itemNow = () => normalizeItemId(streamedItem(video) ?? osdItemId());
        // Live TV counts from zero in every new stream. Jellyfin marks the position slider of a stream without a length; the
        // running time beside it is no sign, because it grows with the stream when the guide has no programme.
        const endless = () => osdElement('.mdl-slider-background-lower-clear') !== null;
        let playing = itemNow();
        _followItem = () => {
            const now = itemNow();
            if (now === null || now === playing) return;
            if (playing !== null) _lastStablePosition = _restartedAt = history.position = null;
            playing = now;
        };
        const loadstart = () => {
            // A stream before this one that nothing named (no rating button in the controls) can have been another item.
            const unknown = playing === null;
            _followItem();
            if (unknown || itemNow() === null || endless()) playing = _lastStablePosition = history.position = null;
            _restartedAt = _lastStablePosition;
        };
        const listeners = { timeupdate, seeking, loadstart };
        for (const [type, listener] of Object.entries(listeners)) video.addEventListener(type, listener);
        seekTracked.set(video, () => { for (const [type, listener] of Object.entries(listeners)) video.removeEventListener(type, listener); });
    };

    /**
     * Jumps back to the position captured just before the last seek.
     */
    JE.jumpToLastPosition = () => {
        const video = getVideo();
        if (!video) {
            jumpToLastOsdPosition();
            return;
        }
        _followItem();
        // While a stream that names no item starts, it can be the next episode's: the position is not used, and not lost either.
        if (history.position === null || (_restartedAt !== null && streamedItem(video) === null)) {
            JE.toast(tWithFallback('toast_no_last_position', '{{icon:rewind}} No previous position saved'));
            return;
        }
        const targetTime = history.position;
        history.position = null; // consume it so repeated presses don't loop
        _jumpingBack = true;
        _lastStablePosition = null;    // reset so it re-accumulates after the jump
        const together = group.seek(video, targetTime);
        if (!together) video.currentTime = targetTime;
        // A group goes there once the server has told everybody.
        lifetime.timeout(() => { _jumpingBack = false; }, together ? 3000 : 500);

        const mins = Math.floor(targetTime / 60);
        const secs = Math.floor(targetTime % 60).toString().padStart(2, '0');
        JE.toast(tWithFallback('toast_jumped_back', '{{icon:rewind}} Jumped back to {time}', { time: `${mins}:${secs}` }));
    };


lifetime.onReset(() => {
 _frameOverlay?.remove(); _frameOverlay = null; _frameOverlayHideTimer = _frameOverlayFadeTimer = null;
 for (const release of seekTracked.values()) release(); seekTracked.clear(); _followItem = () => {};
 _lastStablePosition = history.position = null; _jumpingBack = false;
 _fpsCache.clear(); _fpsInflight.clear(); _itemOfSource.clear(); _fallbackFpsWarned.clear();
});
}
