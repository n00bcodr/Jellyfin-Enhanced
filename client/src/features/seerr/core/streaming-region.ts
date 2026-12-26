import type { SeerrCoreBridge, SeerrFetchOptions } from '../host-core';
import type { SeerrApiFacade } from './contract';
import { isRecord, isString } from './decode';

const REGION_UNREAD_MS = 60 * 1000;

/** The country Seerr lists streaming services for. `api.streamingRegion` holds it once it is known. */
export function createStreamingRegion(
    JE: SeerrCoreBridge, api: Pick<SeerrApiFacade, 'streamingRegion'>,
    coreApi: () => { fetch(url: string, options?: SeerrFetchOptions): Promise<unknown> }, url: (path: string) => string
) {
    let streamingRegionPromise: Promise<string | null> | null = null, regionAskAgainAt = Infinity;
    return {
        getStreamingRegion(): Promise<string | null> {
            if (streamingRegionPromise && Date.now() < regionAskAgainAt) return streamingRegionPromise;
            regionAskAgainAt = Infinity;
            // An answer for a user who has since left is nobody's region.
            const epoch = JE.session?.getEpoch();
            const current = () => epoch === undefined || !JE.session || JE.session.isCurrent(epoch);
            const read = (region: string | null): string | null => {
                if (streamingRegionPromise === pending) {
                    api.streamingRegion = region;
                    // Seerr could not be read, which can take ten seconds and more: until it is asked again nobody waits for it.
                    if (!region) regionAskAgainAt = Date.now() + REGION_UNREAD_MS;
                }
                return region;
            };
            const pending: Promise<string | null> = Promise.resolve()
                .then(() => coreApi().fetch(url('/JellyfinEnhanced/jellyseerr/streaming-region'), { givesWay: true }))
                .then(data => current() ? read(isRecord(data) && isString(data.region) && /^[A-Z]{2}$/.test(data.region) ? data.region : null) : null, () => read(null));
            streamingRegionPromise = pending;
            return pending;
        },
        drop(): void {
            streamingRegionPromise = null;
            api.streamingRegion = null;
        }
    };
}
