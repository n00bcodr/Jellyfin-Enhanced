import type { PlayerContext } from './context';
import { decodeSegments, type MediaSegment } from './wire';
import { normalizeItemId, parseItemIdFromVideosSrc } from './identity';
import { parseTranscodeOffsetTicksFromSrc } from '../shared/stream-url';
import { osdPlayback as osd, type OsdItem } from '../shared/osd-playback';
import { skipToast } from './skip-toast';
/**
 * @param sessionItemId The item this device's session plays, when its runtime matches the duration given
 *   (now-playing.ts; that script loads after this one, so it is looked up on each press).
 */
export function installSegmentControls(context: PlayerContext, sessionItemId: (shown: { duration: number }) => Promise<string | null>) {
 const { JE, ApiClient, lifetime, getVideo, getCurrentVideoItemId, group, playing } = context;
    // ── Segment-data skip (primary), skip-button click (fallback) ───────────
    //
    // The server's native Media Segments API (GET /MediaSegments/{itemId},
    // built into Jellyfin) gives the exact intro/outro boundaries,
    // so the shortcut can seek straight past the segment the position is inside
    // — no button, no DOM. The visible skip-button click remains the fallback
    // for items without segment data and for third-party skip-button plugins.

    /** Ticks per second in Jellyfin's timeline (1 tick = 100 ns). */
    const TICKS_PER_SECOND = 10000000;

    /** Item id (without dashes) -> its segments. */
    const segmentCache = new Map<string, { segments: MediaSegment[]; at: number }>();
    const asked = new Map<string, Promise<MediaSegment[] | null>>();
    /** After this long they are asked for again, behind the press that used them. */
    const SEGMENT_CACHE_MS = 10 * 60 * 1000;
    const keyOf = (itemId: string) => normalizeItemId(itemId) ?? itemId;

    function keepSegments(itemId: string, segments: MediaSegment[]): void {
        // One entry per item would otherwise accumulate across a long session.
        if (segmentCache.size > 50) segmentCache.clear();
        segmentCache.set(keyOf(itemId), { segments, at: performance.now() });
    }

    /** Asks the server; one question at a time for each item. Null when it could not say: the next press asks again. */
    function askForSegments(itemId: string): Promise<MediaSegment[] | null> {
        const key = keyOf(itemId), running = asked.get(key);
        if (running) return running;
        const lease = lifetime.lease();
        const question = ApiClient.ajax({ type: 'GET', url: ApiClient.getUrl(`/MediaSegments/${encodeURIComponent(itemId)}`), dataType: 'json' }).then(answer => {
            const segments = decodeSegments(answer);
            if (lease.current()) keepSegments(itemId, segments);
            return segments;
        }).catch((err: unknown) => {
            console.warn('🪼 Jellyfin Enhanced: media segments fetch failed', err);
            return null;
        }).finally(() => { if (asked.get(key) === question) asked.delete(key); });
        asked.set(key, question);
        return question;
    }

    /** The segments known already; null when the server has to be asked. */
    function segmentsAtHand(itemId: string): MediaSegment[] | null {
        const kept = segmentCache.get(keyOf(itemId));
        if (kept && performance.now() - kept.at >= SEGMENT_CACHE_MS) void askForSegments(itemId);
        return kept?.segments ?? null;
    }
    const fetchMediaSegments = async (itemId: string): Promise<MediaSegment[] | null> => segmentsAtHand(itemId) ?? askForSegments(itemId);

    /**
     * Clicks the visible native/third-party skip button, if any.
     * @returns {boolean} True when a button was clicked.
     */
    function clickSkipButton() {
        const skipButton = document.querySelector<HTMLElement>('button.skip-button.emby-button:not(.skip-button-hidden):not(.hide)');
        if (!skipButton) return false;
        const buttonText = skipButton.textContent || '';
        skipButton.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        skipButton.click();
        if (buttonText.includes('Skip Intro')) {
            JE.toast(JE.t('toast_skipped_intro'));
        } else if (buttonText.includes('Skip Outro')) {
            JE.toast(JE.t('toast_skipped_outro'));
        } else {
            JE.toast(JE.t('toast_skipped'));
        }
        return true;
    }

    /** @param segments Null when the server did not say which there are. */
    function orButton(segments: MediaSegment[] | null): void {
        if (!clickSkipButton()) JE.toast(JE.t(segments ? 'toast_no_skip_button' : 'toast_skip_no_answer'), undefined, { failed: !segments });
    }

    /**
     * Skips the current intro/outro. Primary path is data-driven: when the
     * position is inside a known media segment, seek past its exact end, in the
     * task of the press. Falls back to the visible skip button otherwise.
     */
    JE.skipIntroOutro = () => {
        const lease = lifetime.lease(getVideo());
        const video = getVideo();
        if (!video) {
            skipIntroOutroViaOsd();
            return;
        }
        const knownId = getCurrentVideoItemId()
            || parseItemIdFromVideosSrc(video.currentSrc || video.src || '') || playing(video)?.itemId;
        const pressSrc = video.currentSrc || video.src || '';
        const skipWith = (segments: MediaSegment[] | null) => {
            const offset = parseTranscodeOffsetTicksFromSrc(pressSrc);
            const nowTicks = video.currentTime * TICKS_PER_SECOND + offset;
            const seg = segments?.find(s => s
                && typeof s.StartTicks === 'number' && typeof s.EndTicks === 'number'
                && s.StartTicks <= nowTicks && s.EndTicks > nowTicks);
            if (seg && seg.EndTicks !== undefined) {
                const endSeconds = (seg.EndTicks - offset) / TICKS_PER_SECOND;
                const duration = Number.isFinite(video.duration) && video.duration > 0
                    ? video.duration : Infinity;
                const target = Math.min(endSeconds, duration);
                if (target > video.currentTime) {
                    if (!group.seek(video, target)) video.currentTime = target;
                    skipToast(JE, seg.Type, false);
                    return;
                }
            }
            orButton(segments);
        };
        const atHand = knownId ? segmentsAtHand(knownId) : null;
        if (atHand) return skipWith(atHand);
        // A visible skip button is of the current segment: it needs neither the item nor its segments.
        if (clickSkipButton()) return;
        // Neither the route, an hls.js source (blob:) nor the page's player names the item: this device's session does.
        const lookup = knownId ? Promise.resolve(knownId) : sessionItemId({ duration: video.duration });
        lookup.then(itemId => itemId && lease.current() ? fetchMediaSegments(itemId) : []).then(segments => {
            if (!lease.current()) return;
            // Bail to the button if the surface moved meanwhile.
            const v = getVideo();
            if (v !== video || (v.currentSrc || v.src || '') !== pressSrc) orButton([]);
            else skipWith(segments);
        }).catch(err => {
            if (!lease.current()) return;
            console.warn('🪼 Jellyfin Enhanced: segment skip failed', err);
            orButton(null);
        });
    };

    /**
     * Skip intro/outro for a player without a `<video>` (mpv in Jellyfin Desktop): the same segment data, with
     * the position read from and the seek sent through jellyfin-web's OSD. The skip button stays the fallback.
     * The item is the route's or this device's session's, and it must be the one the OSD names (its rating
     * button's id) when the OSD names one; a press whose item changed while the lookups ran does nothing.
     */
    function skipIntroOutroViaOsd() {
        const lease = lifetime.lease();
        const reading = (): OsdItem | null => {
            const key = osd.itemKey();
            const duration = osd.durationSeconds();
            return key === null || duration === null ? null : { key, duration };
        };
        const atPress = reading();
        if (atPress === null) {
            orButton([]);
            return;
        }
        const stillSame = () => lease.current() && (typeof JE.isVideoPage !== 'function' || JE.isVideoPage()) && !getVideo() && osd.sameItem(reading(), atPress);
        const routeId = getCurrentVideoItemId() || playing({ duration: atPress.duration })?.itemId;
        // The session's item, accepted only when its runtime matches the duration the OSD shows.
        const lookup = routeId ? Promise.resolve(routeId) : sessionItemId({ duration: atPress.duration });
        lookup.then(async itemId => {
            if (!stillSame()) return null;
            // Duration alone doesn't identify an item: it must agree with the OSD's item id.
            const usable = !!itemId && (!atPress.key || normalizeItemId(itemId) === normalizeItemId(atPress.key));
            return { segments: usable && itemId ? await fetchMediaSegments(itemId) : [] };
        }).then(result => {
            if (!result || !stillSame()) return; // another item now: this press is stale
            const now = osd.positionSeconds();
            const nowTicks = now === null ? null : now * TICKS_PER_SECOND;
            const seg = nowTicks === null ? undefined : result.segments?.find(s => s
                && typeof s.StartTicks === 'number' && typeof s.EndTicks === 'number'
                && s.StartTicks <= nowTicks && s.EndTicks > nowTicks);
            if (seg && seg.EndTicks !== undefined && now !== null) {
                const target = Math.min(seg.EndTicks / TICKS_PER_SECOND, osd.durationSeconds() || Infinity);
                if (target > now && osd.seekTo(target)) {
                    skipToast(JE, seg.Type, false);
                    return;
                }
            }
            orButton(result.segments);
        }).catch(err => {
            console.warn('🪼 Jellyfin Enhanced: segment skip failed', err);
            if (stillSame()) orButton(null);
        });
    }

lifetime.onReset(() => { segmentCache.clear(); asked.clear(); });
return {
    keepSegments,
    /** Has the segments of what `video` plays at hand before the key is pressed. */
    readAhead(video: HTMLVideoElement): void {
        const itemId = playing(video)?.itemId;
        if (itemId && !segmentsAtHand(itemId)) void askForSegments(itemId);
    }
};
}
