import type { playerHost } from './host';
import type { PlayerLifetime } from './lifetime';
import type { GroupPlayback } from '../shared/group-playback';
import type { HostPlaybackAccess } from '../shared/host-playback';
export type TrackKind = 'subtitle' | 'audio';
export interface PlayerContext {
 JE: ReturnType<typeof playerHost>['JE']; ApiClient: ReturnType<typeof playerHost>['ApiClient']; lifetime: PlayerLifetime;
 getVideo(): HTMLVideoElement | null; getCurrentVideoItemId(): string | null;
 tWithFallback(key: string, fallback: string, params?: Record<string, string | number>): string;
 group: GroupPlayback;
 playing: HostPlaybackAccess['playing'];
}
/**
 * The toast for a player action that needs a `<video>` element the current player does not have (mpv in
 * Jellyfin Desktop) and that jellyfin-web offers no other way to do.
 */
export const playerUnsupportedText = (context: Pick<PlayerContext, 'tWithFallback'>): string =>
    context.tWithFallback('toast_player_unsupported', '{{icon:info}} Not available with this player');
/**
 * Whether an action is refused, with a toast, because this browser is in a SyncPlay group. A speed or a single frame cannot
 * be given to a group: the action would take only this player away from the others.
 */
export function refusedInGroup({ JE, group, tWithFallback }: Pick<PlayerContext, 'JE' | 'group' | 'tWithFallback'>): boolean {
    const refused = group.active();
    if (refused) JE.toast(tWithFallback('toast_not_in_group', '{{icon:info}} Not available in a SyncPlay group'));
    return refused;
}
