import { playerHost } from './host';
import { decodeSegments, ownPlayingSession } from './wire';
import { normalizeItemId, parseItemIdFromVideosSrc } from './identity';
import type { SkipEngine } from './host';
import { createPlayerLifetime } from './lifetime';
const { JE, ApiClient, ctx } = playerHost();
const lifetime = createPlayerLifetime(JE, 'auto-skip');
import { TICKS_PER_SECOND, MIN_SEGMENT_TICKS, createSessionItemResolver, createAutoSkipEngine } from './auto-skip-engine';
import { parseTranscodeOffsetTicksFromSrc } from '../shared/stream-url';
import { installSubtitleSync } from './subtitle-sync/dialog';
import { skipToast } from './skip-toast';
    // ── DOM glue ─────────────────────────────────────────────────────────────

    /** The setting that turns auto-skip on for each segment type; any other type is never skipped on its own. */
    const SEGMENT_TYPE_SETTINGS: Record<string, 'autoSkipIntro' | 'autoSkipOutro' | 'autoSkipRecap' | 'autoSkipPreview' | 'autoSkipCommercial'> = {
        Intro: 'autoSkipIntro',
        Outro: 'autoSkipOutro',
        Recap: 'autoSkipRecap',
        Preview: 'autoSkipPreview',
        Commercial: 'autoSkipCommercial'
    };

    /**
     * Whether the user's settings enable auto-skip for a given segment type.
     * @param {string|undefined} type
     * @returns {boolean}
     */
    function segmentTypeEnabled(type: string | undefined) {
        if (!type || !Object.prototype.hasOwnProperty.call(SEGMENT_TYPE_SETTINGS, type)) return false;
        return !!JE.currentSettings?.[SEGMENT_TYPE_SETTINGS[type]!];
    }

    /**
     * Type gate fenced to the identity the engine was built for.
     * `JE.currentSettings` is swapped wholesale on a user switch, so a tick that
     * lands between the switch and the engine rebuild would otherwise evaluate
     * the outgoing user's playback against the incoming user's toggles.
     * @param {number} epoch - Identity generation captured when the engine was built.
     * @param {string|undefined} type
     * @returns {boolean}
     */
    function segmentTypeEnabledFor(epoch: number, type: string | undefined) {
        if (JE.session && !JE.session.isCurrent(epoch)) return false;
        return segmentTypeEnabled(type);
    }

    /**
     * Resolve the playing item id from the media element's source path
     * (/Videos/{itemId}/…). currentSrc changes on next-episode auto-play, giving
     * reliable item-change detection.
     * @param {string} src
     * @returns {string|null}
     */
    function itemIdFromVideosSrc(src: string) {
        return normalizeItemId(parseItemIdFromVideosSrc(src));
    }

    /**
     * Now-playing probe for sources without an id in the URL (hls.js blob:).
     * /Sessions?DeviceId works for non-admins, and without an open socket (behind
     * a proxy that lets none through); casts and other devices never mislead us.
     * @param {string|null} userId - The user the engine was built for. Passed in
     *   rather than read live so a probe that started before a user switch can
     *   never resolve against the incoming user's sessions.
     * @param {number} seconds - How long the video is: another film's times are never used.
     * @returns {Promise<string|null>}
     */
    async function probeNowPlayingItemId(userId: string | null, seconds: number) {
        try {
            const api = JE.core?.api;
            const ac = ApiClient;
            if (!api || typeof api.jf !== 'function' || !ac) return null;
            const deviceId = typeof ac.deviceId === 'function' ? ac.deviceId() : '';
            if (!userId || !deviceId) return null;
            const sessions = await api.jf(
                `/Sessions?DeviceId=${encodeURIComponent(deviceId)}`,
                { skipCache: true }
            );
            if (currentUserId() !== userId) return null;
            // No auto-skip beats a skip on the wrong item.
            return ownPlayingSession(sessions, deviceId, seconds)?.NowPlayingItem.Id ?? null;
        } catch (err) {
            console.warn('🪼 Jellyfin Enhanced: auto-skip now-playing probe failed', err);
            return null;
        }
    }

    /**
     * Fetch the item's provider-filtered media segments via the native REST API
     * (Jellyfin 10.10+ / 12). No cacheKey is supplied, so every item view reads
     * fresh segments.
     * @param {string} itemId
     * @returns {Promise<MediaSegment[]>}
     */
    async function fetchMediaSegments(itemId: string) {
        const api = JE.core?.api;
        if (!api || typeof api.jf !== 'function') return [];
        const res = await api.jf(`/MediaSegments/${encodeURIComponent(itemId)}`, { skipCache: true });
        const segments = decodeSegments(res);
        ctx.own.player?.keepSegments?.(itemId, segments);
        return segments;
    }

    /**
     * The signed-in user id, from the session core when it is available.
     * @returns {string|null}
     */
    function currentUserId() {
        try {
            return JE.session?.getUserId?.() || ApiClient?.getCurrentUserId?.() || null;
        } catch (err) {
            console.warn('🪼 Jellyfin Enhanced: auto-skip user lookup failed', err);
            return null;
        }
    }

    let _engine: SkipEngine | null = null;
    let _engineEpoch: number | null = null;

    /**
     * The engine is rebuilt on every identity transition, so one account's
     * in-flight probe or cached segments can never act on another's playback.
     */
    function autoSkipEngine() {
        const epoch = JE.session ? JE.session.getEpoch() : 0;
        if (!_engine || _engineEpoch !== epoch) {
            _engine?.detach();
            _engineEpoch = epoch;
            const userId = currentUserId();
            _engine = createAutoSkipEngine({
                shouldSkipType: (type) => segmentTypeEnabledFor(epoch, type),
                fetchSegments: fetchMediaSegments,
                resolveItemId: createSessionItemResolver({
                    parseFromSrc: itemIdFromVideosSrc,
                    fallbackId: () => ctx.own.player?.getCurrentVideoItemId?.() || null,
                    probeNowPlayingId: video => probeNowPlayingItemId(userId, video.duration)
                }),
                onSkipped: (seg) => skipToast(JE, seg.Type, true),
                getPositionOffsetTicks: (video) => parseTranscodeOffsetTicksFromSrc(video.currentSrc || ''),
                seekGroup: (video, seconds) => ctx.own.player?.group?.seek(video, seconds) ?? false
            });
        }
        return _engine;
    }

    // A user switch is a route change in the SPA, so tear the engine down with
    // the rest of the per-user state rather than waiting for a video-page leave.
    JE.session?.onUserChange('auto-skip', () => {
        _engine?.detach();
        _engine = null;
        _engineEpoch = null;
    });

    /**
     * Starts the auto-skip engine on the current video element. events.js
     * re-invokes this on every video-page tick (idempotent — attach no-ops on the
     * same element and only re-checks for an item change).
     */
    JE.initializeAutoSkipObserver = () => {
        // Signed out (or mid sign-in): every segment fetch would 401. Wait for a
        // later tick rather than attaching an engine that can only warn-spam.
        if (!currentUserId()) return;
        const video = ctx.own.player?.getVideo?.();
        if (!video) return; // catch it on a later tick once the element mounts
        autoSkipEngine().attach(video);
    };

    /** Tears the auto-skip engine down (video-page leave). */
    JE.stopAutoSkip = () => {
        _engine?.detach();
    };

    // Exposed for unit tests and for other modules that need the primitives.
    ctx.own.autoSkip = {
        TICKS_PER_SECOND,
        MIN_SEGMENT_TICKS,
        createAutoSkipEngine,
        createSessionItemResolver,
        parseTranscodeOffsetTicksFromSrc,
        parseItemIdFromVideosSrc: itemIdFromVideosSrc,
        segmentTypeEnabled
    };

lifetime.onReset(() => { _engine?.detach(); _engine = null; _engineEpoch = null; });

// Subtitle sync is upstream's next component script (enhanced/player/subtitle-sync.js). The component list is
// pinned here, so this entry carries it: it reads the primitives published above at call time.
installSubtitleSync({ JE, ApiClient, ctx });
