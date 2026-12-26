import { statusAfter } from './ask';
import { isRecord, isString } from './decode';
import { effectiveMediaStatus, isRequestable } from './status';
import type { SeerrMediaInfo } from './types';

/** How many requests are remembered: more than somebody makes while one answer of Seerr is on its way. */
const REQUESTS_KEPT = 20;

/** A title as Seerr sends it. One without a type is a movie: the parts of a collection, and a movie's own details. */
interface Title { id: number | string; mediaType?: string; mediaInfo?: SeerrMediaInfo | null }

/**
 * The movies that Seerr took last on this page. An answer that was asked for before one of them can come after it, and would
 * offer the movie again. (Those still being sent: core/ask.ts. A series is not here: its dialog reads the seasons again.)
 */
export function createMovieRequests(current: () => () => boolean = () => () => true) {
    const taken: Array<{ id: string; copy: 'status' | 'status4k'; status: number }> = [];
    let count = 0, session = 0;
    /** Called before Seerr is asked. The returned function adds to its answer the movies requested until it is called; a title nobody requested comes back as it was. */
    function fromNow(keeps: () => boolean): <T extends Title>(titles: T[]) => T[] {
        const before = count, mine = session;
        return titles => {
            const since = count > before && mine === session && keeps() ? taken.slice(before - count) : [];
            return since.length === 0 ? titles : titles.map(title => {
                const info = title.mediaInfo ?? {}, now: SeerrMediaInfo = {};
                // (As the buttons ask it: what Seerr calls available and Jellyfin does not have can be requested again.)
                for (const { id, copy, status } of since) if ((title.mediaType ?? 'movie') === 'movie' && id === String(title.id)
                    && isRequestable(effectiveMediaStatus(info[copy], info[copy === 'status4k' ? 'jellyfinMediaId4k' : 'jellyfinMediaId']))) now[copy] = status;
                return Object.keys(now).length ? { ...title, mediaInfo: { ...info, ...now } } : title;
            });
        };
    }
    const requestsFromNow = () => fromNow(current());
    return {
        /** Another user or another Seerr: nothing taken before belongs to what comes now. */
        drop(): void { taken.length = 0; count = 0; session++; },
        /** `answer`: what Seerr said to the request. */
        took(tmdbId: number, is4k: boolean, answer: unknown): void {
            count++;
            taken.push({ id: String(tmdbId), copy: is4k ? 'status4k' : 'status', status: statusAfter(answer, is4k) });
            if (taken.length > REQUESTS_KEPT) taken.shift();
        },
        requestsFromNow,
        /** The same for a whole answer: its `results`, `cast` and `crew`, where they are titles, or the `parts` of a collection. */
        answerFromNow(): <T>(answer: T) => T {
            const before = count, mine = session, keeps = current(), withRequests = fromNow(() => true);
            return answer => {
                if (count <= before || mine !== session || !keeps() || !isRecord(answer)) return answer;
                const { results, cast, crew, parts } = answer;
                const now = (title: unknown): unknown => (isRecord(title) ? withRequests([title as unknown as Title])[0] : title);
                const typed = (list: unknown[]) => list.map(entry => (isRecord(entry) && isString(entry.mediaType) ? now(entry) : entry));
                return {
                    ...answer,
                    ...(Array.isArray(results) && { results: typed(results) }),
                    ...(Array.isArray(cast) && { cast: typed(cast) }),
                    ...(Array.isArray(crew) && { crew: typed(crew) }),
                    ...(Array.isArray(parts) && { parts: parts.map(now) })
                };
            };
        },
    };
}
