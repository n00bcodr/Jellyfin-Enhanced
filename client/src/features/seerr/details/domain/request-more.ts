import { seasonStatuses } from '../../core/season-statuses';
import { isRequestable, MEDIA } from '../../core/status';
import { isMediaInfo } from '../../core/decode';
import { requestableSeasons } from './seasons';
import type { JsonRecord } from './json';

/** The seasons Jellyfin has, by number. */
export type SeasonPresence = Readonly<Record<number, boolean>>;

/** Whether a show has a season left to request, from its details alone: they hold everybody's requests for it. */
export function createSeasonQuestion(details: JsonRecord) {
    // (What does not read as Seerr's own words counts as nothing known, as in the window: every season is left.)
    const info = isMediaInfo(details.mediaInfo) ? details.mediaInfo : null, seasons = requestableSeasons(details);
    /** `presence` is null when Jellyfin's seasons are unknown, and then its id for the show vouches for them. */
    const requestable = (presence: SeasonPresence | null): boolean => {
        const statuses = seasonStatuses(info, false, presence);
        return seasons.some(number => isRequestable(statuses.get(number)));
    };
    /** Whether the library has something of every season: then no request, whatever became of it since, leaves one to ask for. */
    const complete = (presence: SeasonPresence | null): boolean => {
        const statuses = seasonStatuses(info, false, presence);
        return seasons.every(number => statuses.get(number) === MEDIA.AVAILABLE || statuses.get(number) === MEDIA.PARTIALLY_AVAILABLE);
    };
    const jellyfinMediaId = info?.jellyfinMediaId || null;
    return {
        requestable,
        complete,
        /**
         * The show in Jellyfin when the answer depends on which of its seasons are there, else null. Seerr keeps a season
         * available after it left the library, and the show's id only tells when the whole show went.
         */
        decidedBy: jellyfinMediaId && requestable({}) !== requestable(Object.fromEntries(seasons.map(number => [number, true]))) ? jellyfinMediaId : null
    };
}
