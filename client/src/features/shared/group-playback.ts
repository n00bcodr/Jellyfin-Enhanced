/**
 * @file Watching together (Jellyfin's SyncPlay). In a group jellyfin-web's playback manager sends every seek, pause and play
 * to the server, which has all members do it. A `<video>` that is moved, paused or sped up directly leaves the group instead:
 * Jellyfin does not bring it back, and the next pause of any member throws it to where the group is.
 */
import type { HostPlayback, HostPlaybackAccess } from './host-playback';
import { parseTranscodeOffsetTicksFromSrc } from './stream-url';

const TICKS_PER_SECOND = 10_000_000;

/** Every method does nothing outside a group; `seek` and `play` then answer false, and the caller moves the `<video>` itself. */
export interface GroupPlayback {
    /** Whether this browser is in a group. */
    active(): boolean;
    /** Has the group go to `seconds` on the element's clock. The element is moved later, when the server tells its members. */
    seek(video: HTMLVideoElement, seconds: number): boolean;
    /** Has the group play on. */
    play(): boolean;
}

export function createGroupPlayback({ manager }: Pick<HostPlaybackAccess, 'manager'>): GroupPlayback {
    /** Jellyfin's player while there is a group. */
    function group(): HostPlayback | null {
        const playback = manager();
        return playback?.syncPlayEnabled === true ? playback : null;
    }
    return {
        active: () => group() !== null,
        seek(video, seconds) {
            const members = group();
            members?.seek(Math.round(seconds * TICKS_PER_SECOND) + parseTranscodeOffsetTicksFromSrc(video.currentSrc || video.src || ''));
            return members !== null;
        },
        play() {
            const members = group();
            members?.unpause();
            return members !== null;
        },
    };
}
