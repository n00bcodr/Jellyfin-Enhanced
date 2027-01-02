import { playerHost } from './host';
import { createPlayerLifetime } from './lifetime';
import { getActiveMediaSourceId, getCurrentVideoItemId } from './identity';
import { installFrameSeek } from './frame-seek';
import { installSegmentControls } from './segment-controls';
import { installReadAhead } from './read-ahead';
import { createTrackMenu } from './native-track-menu';
import { installTrackControls } from './track-controls';
import { installAspect } from './normal-aspect';
import { toggleEpisodePreview } from './episode-preview';
import { installPlaybackInfo } from './playback-info';
import { installLongPress } from './long-press';
import { installPlayerButtons } from './player-buttons';
import { installOsdSeekHistory, type SeekHistory } from './osd-seek-history';
import { createOsdSettingsMenu } from './osd-settings-menu';
import { refusedInGroup } from './context';
import { osdElement, osdPlayback, playerVideo } from '../shared/osd-playback';
import { createGroupPlayback } from '../shared/group-playback';
import { createHostPlayback } from '../shared/host-playback';
import { isObject } from '../../core/jellyfin-modules';
const { JE, ApiClient, ctx } = playerHost();
const lifetime = createPlayerLifetime(JE, 'playback');
const getVideo = playerVideo;
const { manager, playing } = createHostPlayback('je-player-group');
const group = createGroupPlayback({ manager });
const _tFallbackWarned = new Set<string>();
    function tWithFallback(key: string, fallback: string, params?: Record<string, string | number>) {
        let result;
        try {
            result = JE.t(key, params);
        } catch (err) {
            console.warn(`🪼 Jellyfin Enhanced: JE.t('${key}') threw, using fallback:`, err);
            result = null;
        }
        if (!result || result === key) {
            if (!_tFallbackWarned.has(key)) {
                _tFallbackWarned.add(key);
                console.warn(`🪼 Jellyfin Enhanced: missing translation key '${key}', using inline fallback`);
            }
            let out = fallback;
            if (params) {
                for (const [k, v] of Object.entries(params)) {
                    out = out.split(`{${k}}`).join(String(v));
                }
            }
            return out;
        }
        return result;
    }
    /**
     * Finds the main settings button in the video player OSD.
     * @returns {HTMLElement|null} The settings button element.
     */
    const settingsBtn = () => osdElement(
    '.videoOsdBottom .btnVideoOsdSettings, .videoOsdBottom button[title="Settings"], .videoOsdBottom button[aria-label="Settings"]'
    );

    JE.openSettings = (cb) => {
        settingsBtn()?.click();
        lifetime.timeout(cb, 120); // Wait for the menu to animate open
    };

    /**
     * Adjusts playback speed up or down through a predefined list of speeds.
     * @param {string} direction Either 'increase' or 'decrease'.
     */
    JE.adjustPlaybackSpeed = (direction) => {
        if (refusedInGroup(context)) return;
        const video = getVideo();
        if (!video) {
            osdMenu.stepPlaybackRate(direction === 'increase' ? 'increase' : 'decrease');
            return;
        }
        const speeds = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0];
        let currentIndex = speeds.findIndex(speed => Math.abs(speed - video.playbackRate) < 0.01);
        if (currentIndex === -1) {
            currentIndex = speeds.findIndex(speed => speed >= video.playbackRate);
            if (currentIndex === -1) currentIndex = speeds.length - 1;
        }
        if (direction === 'increase') {
            currentIndex = Math.min(currentIndex + 1, speeds.length - 1);
        } else {
            currentIndex = Math.max(currentIndex - 1, 0);
        }
        video.playbackRate = speeds[currentIndex] ?? 1;
        JE.toast(JE.t('toast_speed', { speed: video.playbackRate }));
    };

    /**
     * Resets the video playback speed to normal (1.0x).
     */
    JE.resetPlaybackSpeed = () => {
        const video = getVideo();
        if (!video) {
            osdMenu.stepPlaybackRate('reset');
            return;
        }
        video.playbackRate = 1.0;
        JE.toast(JE.t('toast_speed_normal'));
    };

    /**
     * Shows the message for a number-key jump. jellyfin-web's player does the seek itself
     * (since 10.6), so seeking here would seek twice (upstream #1131). Disabling is handled in
     * chrome/events.ts.
     * @param {number} percentage The percentage jellyfin-web jumps to (0-100).
     */
    JE.jumpToPercentage = (percentage) => {
        JE.toast(JE.t('toast_jumped_to', { percent: percentage }));
    };


const context = { JE, ApiClient, lifetime, getVideo, getCurrentVideoItemId, tWithFallback, group, playing };
// A player without a <video> (mpv in Jellyfin Desktop) is read and driven through jellyfin-web's OSD.
ctx.own.osdPlayback = osdPlayback;
const seekHistory: SeekHistory = { position: null };
const menu = createTrackMenu(context);
const osdSeek = installOsdSeekHistory(context, seekHistory);
const osdMenu = createOsdSettingsMenu(context, menu, osdSeek.noteRate);
installFrameSeek(context, seekHistory, osdSeek.jumpToLast,
    async video => await ctx.own.nowPlaying?.resolveItemId?.(video) ?? getCurrentVideoItemId());
const segments = installSegmentControls(context, async shown => await ctx.own.nowPlaying?.itemIdFromSession?.(shown) ?? null);
installReadAhead(context, segments.readAhead);
const tracks = installTrackControls(context, menu);
installAspect(context, osdMenu.cycleAspect);
JE.toggleEpisodePreview = toggleEpisodePreview;
installPlaybackInfo(context, tracks.probeOwnSession, tracks.trackDisplayName, menu);
installLongPress(context);
installPlayerButtons(context);
// chrome/events.ts does not pause a hidden tab in a group.
JE.watchingTogether = group.active;
// Shared with the sibling player scripts (auto-skip.ts, subtitle-sync/, now-playing.ts). The last two request the
// sessions themselves: auto-skip for the user its engine was built for, now-playing to compare the runtime.
ctx.own.player = Object.assign(ctx.own.player || {}, {
    getVideo, getCurrentVideoItemId, probeOwnSession: tracks.probeOwnSession,
    readActiveSubtitleIndex: menu.readActiveSubtitleIndex, getActiveMediaSourceId, group, playing, keepSegments: segments.keepSegments,
    nativePlayer(video: HTMLVideoElement) {
        const player = manager()?.getCurrentPlayer?.();
        return isObject(player) && playing(video) ? player : undefined;
    },
});
