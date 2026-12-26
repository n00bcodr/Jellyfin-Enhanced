import { hasEnabledArrInstance } from '../../../core/arr-instances';
import type { ArrSearchHost } from '../host';
import type { ArrService } from '../types';

/** What the feature may show, read from the live config at every call. The server checks every request itself. */

/** The arr that handles a Jellyfin item type, or null for one neither does. */
export const serviceForType = (type: string | null | undefined): ArrService | null =>
    type === 'Movie' ? 'radarr' : type === 'Series' || type === 'Season' || type === 'Episode' ? 'sonarr' : null;

/** Interactive Search applies to one movie, season or episode, never to a whole series. */
export const supportsInteractive = (type: string | null | undefined): boolean => type === 'Movie' || type === 'Season' || type === 'Episode';

/** The arr's product name, which is not translated. */
const serviceLabel = (service: ArrService | null | undefined): string => (service === 'radarr' ? 'Radarr' : 'Sonarr');

export function createGates(JE: ArrSearchHost) {
    const searchEnabled = (): boolean => JE.pluginConfig?.ArrSearchEnabled === true;
    return {
        serviceForType, supportsInteractive, serviceLabel,
        hasEnabledInstance: hasEnabledArrInstance,
        /** Search and Interactive Search are on. */
        searchEnabled,
        /** Manage (monitoring and adding) is on too; it needs Search. */
        manageEnabled: (): boolean => searchEnabled() && JE.pluginConfig?.ArrSearchManageEnabled === true,
        isAdmin: (): boolean => JE.helpers?.isAdmin?.() === true,
        serviceConfigured: (service: ArrService | null): boolean =>
            hasEnabledArrInstance(service === 'radarr' ? JE.pluginConfig?.RadarrInstances : JE.pluginConfig?.SonarrInstances),
        /** The Downloads page exists to link to. */
        downloadsAvailable: (): boolean => JE.pluginConfig?.DownloadsPageEnabled === true && JE.pluginConfig.ShowDownloadsInRequests !== false,
        /** The current sign-in (0 without a session module). */
        epoch: (): number => JE.session?.getEpoch() ?? 0,
        /** The user of that sign-in is still signed in. */
        isCurrent: (epoch: number): boolean => JE.session?.isCurrent(epoch) ?? true,
    };
}
export type Gates = ReturnType<typeof createGates>;
