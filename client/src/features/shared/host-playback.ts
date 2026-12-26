/**
 * @file What plays in this page, as Jellyfin's own player knows it: the title, its file and the tracks chosen. The server is
 * told by the page, some seconds later; asking it takes a round trip, and it answers with what was.
 */
import { createModuleFinder, isObject } from '../../core/jellyfin-modules';
import { parseItemIdFromVideosSrc } from './stream-url';

/** jellyfin-web's playback manager (components/playback/playbackmanager). In a SyncPlay group its methods are the group's. */
export interface HostPlayback {
    syncPlayEnabled?: unknown;
    seek(ticks: number): unknown;
    unpause(): unknown;
    /** Starts titles here, or on the device this page steers. */
    play?(options: { ids: string[]; startPositionTicks: number; serverId: string }): unknown;
    getCurrentPlayer?(): unknown;
    currentItem?(player: object): unknown;
    currentMediaSource?(player: object): unknown;
    playMethod?(player: object): unknown;
    getAudioStreamIndex?(player: object): unknown;
    getSubtitleStreamIndex?(player: object): unknown;
    setAudioStreamIndex?(index: number, player: object): unknown;
    setSubtitleStreamIndex?(index: number, player: object): unknown;
}
const isPlayback = (value: unknown): value is HostPlayback => isObject(value) && typeof value['seek'] === 'function' && typeof value['unpause'] === 'function';

export interface PagePlayback {
    /** Jellyfin's own objects, as the server sent them. */
    readonly item: Record<string, unknown>;
    /** Without dashes, in small letters. */
    readonly itemId: string;
    readonly source: Record<string, unknown>;
    /** The server makes the stream for this player: whatever is in it changes with a new one only. */
    readonly transcoded: boolean;
    /** Whether another audio track needs a new stream. */
    readonly audioIsInStream: boolean;
    /** The track chosen; -1 for none. */
    track(kind: 'audio' | 'subtitle'): number;
    /** As a choice in Jellyfin's own menu. */
    choose(kind: 'audio' | 'subtitle', index: number): void;
}

/** A player as the page shows it: its element, or the duration alone where there is none. */
export type ShownPlayer = { duration: number; currentSrc?: string; src?: string };
const RUNTIME_SLACK_SECONDS = 2;
/** Whether this is the title the player shows. While the next one loads, Jellyfin names it already and the old one still plays. */
function isOf(item: Record<string, unknown>, { duration, currentSrc, src }: ShownPlayer): boolean {
    const named = parseItemIdFromVideosSrc(currentSrc || src || '');
    if (named) return plainId(named) === plainId(item['Id']);
    const ticks = item['RunTimeTicks'];
    return typeof ticks !== 'number' || !ticks || !Number.isFinite(duration) || Math.abs(ticks / 1e7 - duration) <= RUNTIME_SLACK_SECONDS;
}
const plainId = (id: unknown): string => String(id).replace(/-/g, '').toLowerCase();

/** @param name Of the script's own (core/jellyfin-modules.ts). */
export function createHostPlayback(name: string) {
    const hostModule = createModuleFinder(name);
    let found: HostPlayback | null | undefined;
    /** Looked up when a control is first used, never while a video just plays. Null: this version has another one. */
    function manager(): HostPlayback | null {
        if (found === undefined) found = hostModule('seekRelative=', isPlayback);
        return found;
    }
    /**
     * Null while nothing plays here: also when this page only steers another device.
     * @param shown Given: only when it is this player's title.
     */
    function playing(shown?: ShownPlayer | null): PagePlayback | null {
        const host = manager(), player = host?.getCurrentPlayer?.();
        if (!host || !isObject(player) || player['isLocalPlayer'] !== true) return null;
        const item = host.currentItem?.(player), source = host.currentMediaSource?.(player);
        if (!isObject(item) || !isObject(source) || !host.setAudioStreamIndex || !host.setSubtitleStreamIndex) return null;
        if (shown && !isOf(item, shown)) return null;
        const transcoded = host.playMethod?.(player) === 'Transcode', ownAudio = player['canSetAudioStreamIndex'];
        return {
            item, source, transcoded, itemId: plainId(item['Id']),
            audioIsInStream: transcoded || typeof ownAudio !== 'function' || !ownAudio.call(player),
            track(kind) {
                const index = kind === 'audio' ? host.getAudioStreamIndex?.(player) : host.getSubtitleStreamIndex?.(player);
                return typeof index === 'number' ? index : -1;
            },
            choose(kind, index) {
                if (kind === 'audio') host.setAudioStreamIndex?.(index, player);
                else host.setSubtitleStreamIndex?.(index, player);
            }
        };
    }
    return { manager, playing };
}
export type HostPlaybackAccess = ReturnType<typeof createHostPlayback>;
