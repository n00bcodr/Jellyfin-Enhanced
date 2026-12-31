import type { PlayerContext, TrackKind } from './context';
import type { PagePlayback } from '../shared/host-playback';
import { decodeStreams, type Stream } from './wire';

/** Several quick presses are one change: a new stream takes the server seconds, and only the last track is wanted. */
const SETTLE_MS = 300;
/** The player takes up a chosen audio track a moment later; until then the next press goes on from the one chosen. */
const TAKEN_UP_MS = 2000;

/** Which file plays: a track's number means nothing in another one. */
const fileOf = ({ itemId, source }: PagePlayback): string => `${itemId}|${String(source['Id'])}`;
/** Whether the server draws a subtitle into the picture, or sends it in the stream it makes. */
function isInStream(subtitle: Stream | undefined, { transcoded }: PagePlayback): boolean {
    if (!subtitle) return false;
    const delivery = subtitle.DeliveryMethod ?? (subtitle.IsExternal ? 'External' : 'Embed');
    return delivery !== 'External' && (delivery !== 'Embed' || transcoded);
}

/**
 * The next audio or subtitle track of what plays in this page, or the one asked for, without asking the server for
 * anything: it is named at once, and Jellyfin's player is given it as if it were chosen in its menu.
 */
export function createTrackCycle({ JE, lifetime, playing }: Pick<PlayerContext, 'JE' | 'lifetime' | 'playing'>, nameOf: (stream: Stream | undefined) => string) {
    const chosen: Record<TrackKind, { file: string; index: number; at: number; timer: number | null } | null> = { audio: null, subtitle: null };
    lifetime.onReset(() => { chosen.audio = chosen.subtitle = null; });

    /** @param wanted The track to choose, -1 for no subtitles; else the next one. @returns False: nothing plays here that could be asked. */
    return function cycle(kind: TrackKind, wanted?: number): boolean {
        const now = playing();
        if (!now) return false;
        const tracks = decodeStreams(now.source).filter((stream): stream is Stream & { Index: number } =>
            stream.Type === (kind === 'audio' ? 'Audio' : 'Subtitle') && stream.Index !== undefined);
        if (!tracks.length) {
            JE.toast(JE.t(kind === 'audio' ? 'toast_no_audio_tracks_found' : 'toast_no_subtitles_found'));
            return true;
        }
        const file = fileOf(now), playingIndex = now.track(kind), last = chosen[kind];
        const waiting = last?.file === file && (last.timer !== null || performance.now() - last.at < TAKEN_UP_MS);
        const order = [...(kind === 'subtitle' ? [-1] : []), ...tracks.map(track => track.Index)];
        const index = wanted ?? order[(order.indexOf(waiting ? last.index : playingIndex) + 1) % order.length] ?? -1;
        const track = (number: number) => tracks.find(({ Index }) => Index === number);
        const name = JE.escapeHtml(nameOf(track(index)));
        JE.toast(kind === 'audio' ? JE.t('toast_audio', { audio: name }) : JE.t('toast_subtitle', { subtitle: name }));
        if (order.length < 2) return true;

        lifetime.cancel(last?.timer);
        const choice = chosen[kind] = { file, index, at: performance.now(), timer: null as number | null };
        const choose = (): void => {
            choice.timer = null;
            choice.at = performance.now();
            const still = playing();
            if (still && fileOf(still) === file && still.track(kind) !== index) still.choose(kind, index);
        };
        const restarts = kind === 'audio' ? now.audioIsInStream : isInStream(track(playingIndex), now) || isInStream(track(index), now);
        if (restarts) choice.timer = lifetime.timeout(choose, SETTLE_MS);
        else choose();
        return true;
    };
}
