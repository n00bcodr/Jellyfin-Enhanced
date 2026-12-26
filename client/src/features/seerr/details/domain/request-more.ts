import { filled, record, type JsonRecord } from './json';
import { mergeSeasonStatuses, requestableSeasons } from './seasons';

// Whether a show has a season left to request, and which of the two lookups behind that question can still change the
// answer. Seerr's requests (up to 500, not cached by the server) can only raise a season's merged status; Jellyfin's
// seasons can only turn an Available season into a requestable one, by not having it.

/** Seerr's status rules (JE.seerrStatus). */
export interface SeasonRules {
    readonly REQUEST: Readonly<Record<string, number>>;
    isRequestable(status: number | undefined): boolean;
    effectiveMediaStatus(status: number | undefined, jellyfinId: string | null, presence: SeasonPresence | null, seasonNumber: number): number;
}
/** The seasons Jellyfin has, by number. */
export type SeasonPresence = Readonly<Record<number, boolean>>;
type Statuses = ReadonlyMap<number, number | undefined>;

const NO_SEASON: SeasonPresence = {};

export function createSeasonQuestion(rules: SeasonRules, details: JsonRecord) {
    const seasons = requestableSeasons(details);
    const mediaInfo = record(details.mediaInfo);
    const jellyfinMediaId = filled(mediaInfo?.jellyfinMediaId);
    const everySeason: SeasonPresence = Object.fromEntries(seasons.map(number => [number, true]));
    const statusesWith = (requests: readonly unknown[]): Statuses => mergeSeasonStatuses(requests, details.id, mediaInfo?.seasons);

    /** The answer for a request list; `presence` is null when Jellyfin's seasons are unknown, and then its id for the show vouches for them. */
    const requestable = (statuses: Statuses, presence: SeasonPresence | null): boolean =>
        seasons.some(number => rules.isRequestable(rules.effectiveMediaStatus(statuses.get(number), jellyfinMediaId, presence, number)));

    /**
     * Whether some request list could leave a season requestable. However many requests there are, each season ends as
     * it would with none or with a single one, so one list per request status covers every list.
     */
    const requestsCouldDecide = (presence: SeasonPresence): boolean =>
        [[], ...Object.values(rules.REQUEST).map(status => [
            { type: 'tv', media: { tmdbId: details.id }, seasons: seasons.map(seasonNumber => ({ seasonNumber, status })) }
        ])].some(requests => requestable(statusesWith(requests), presence));

    return {
        seasons,
        jellyfinMediaId,
        statusesWith,
        requestable,
        /** False when no request list can make a season requestable, given these seasons in Jellyfin; null: it may lack them all. */
        needsRequests: (presence: SeasonPresence | null): boolean => requestsCouldDecide(presence ?? NO_SEASON),
        /** Whether the request list decides whatever Jellyfin has, so that it has to be read first. */
        needsRequestsWhateverJellyfinHas: (): boolean => requestsCouldDecide(everySeason),
        /** Whether the answer for these statuses depends on which seasons Jellyfin has. */
        presenceDecides: (statuses: Statuses): boolean => requestable(statuses, NO_SEASON) !== requestable(statuses, everySeason)
    };
}
