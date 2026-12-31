import { MEDIA, REQUEST, effectiveMediaStatus, isRequestable } from './status';

/** What a show's seasons are in one copy, from its details; a season that is not named has never been requested. */
interface ShowCopy {
    seasons?: readonly { seasonNumber?: number; status?: number | null; status4k?: number | null }[] | null;
    requests?: readonly { is4k?: boolean | null; status?: number | null; seasons?: readonly { seasonNumber?: number; status?: number | null }[] | null }[] | null;
    jellyfinMediaId?: string | null;
    jellyfinMediaId4k?: string | null;
}
/**
 * The state of each season, for whatever offers seasons to request: the window that has them and the button in front of it.
 * The details hold everybody's requests for the show; Seerr's request list has only one's own for an ordinary account.
 */
export function seasonStatuses(info: ShowCopy | null | undefined, is4k: boolean, jellyfinSeasonMap: Readonly<Record<number, boolean>> | null): Map<number, number> {
    const statuses = new Map<number, number>();
    for (const season of info?.seasons ?? []) {
        const status = is4k ? season.status4k : season.status;
        if (typeof status === 'number' && typeof season.seasonNumber === 'number') statuses.set(season.seasonNumber,
            effectiveMediaStatus(status, (is4k ? info?.jellyfinMediaId4k : info?.jellyfinMediaId) || null, jellyfinSeasonMap, season.seasonNumber));
    }
    for (const request of info?.requests ?? []) {
        if (!!request.is4k !== is4k) continue;
        // Request rows use a different enum from media seasons, and Seerr decides by the request's own
        // status (the season row's only when the request has none, upstream 616ed621). A declined or
        // completed request changes nothing (Seerr skips both too); a pending one marks its seasons
        // pending, an approved or failed one in progress. Only missing media state is filled.
        if (request.status === REQUEST.DECLINED || request.status === REQUEST.COMPLETED) continue;
        for (const season of request.seasons ?? []) {
            if (typeof season.seasonNumber !== 'number') continue;
            const requestStatus = request.status ?? season.status;
            const active = requestStatus === REQUEST.PENDING ? MEDIA.PENDING
                : requestStatus === REQUEST.APPROVED || requestStatus === REQUEST.FAILED ? MEDIA.PROCESSING : null;
            const media = statuses.get(season.seasonNumber);
            if (active !== null && (isRequestable(media) || (media === MEDIA.PENDING && active === MEDIA.PROCESSING))) statuses.set(season.seasonNumber, active);
        }
    }
    return statuses;
}
