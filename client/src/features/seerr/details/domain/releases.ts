import { isIsoDate } from './dates';
import { filled, record, records, type JsonRecord } from './json';

/** How a film came out: TMDB's release types, the better one first. Premieres (1) are mostly festivals, and a limited run (2) counts only without a wide one (3). */
const KINDS = [
    { types: [3, 2], icon: 'local_movies', titleKey: 'calendar_cinema_release' },
    { types: [4], icon: 'cloud', titleKey: 'calendar_digital_release' },
    { types: [5], icon: 'album', titleKey: 'calendar_physical_release' },
] as const;
type Kind = (typeof KINDS)[number];

/** `kind` and `country` are missing for TMDB's own date, which says neither. */
export interface MovieRelease { day: string; kind?: Kind; country?: string }

/** The calendar day a date names, "2026-11-20"; undefined when it names none. */
function dayOf(value: unknown): string | undefined {
    const text = filled(value), day = text && isIsoDate(text) ? text.slice(0, 10) : undefined;
    return day && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) ? day : undefined;
}

function firstOf(countries: readonly JsonRecord[], country: string, kind: Kind): string | undefined {
    const dates = records(countries.find(entry => entry.iso_3166_1 === country)?.release_dates);
    for (const type of kind.types) {
        const [first] = dates.filter(date => date.type === type).flatMap(date => dayOf(date.release_date) ?? []).sort();
        if (first) return first;
    }
    return undefined;
}

/** A film's first day in cinemas, online and on disc, each in the user's country or else in the US, in the order of time. Empty once Spoiler Guard took the dates away. */
export function movieReleases(details: JsonRecord, region: string): MovieRelease[] {
    const countries = records(record(details.releases)?.results);
    const found: MovieRelease[] = [];
    for (const kind of KINDS) {
        for (const country of [region, 'US']) {
            const day = firstOf(countries, country, kind);
            if (!day) continue;
            found.push({ day, kind, country });
            break;
        }
    }
    found.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
    // TMDB's own date still counts when neither country has one for cinemas, unless the film was out by then.
    const own = dayOf(details.releaseDate);
    if (own && !found.some(release => release.kind === KINDS[0]) && !(found[0] && found[0].day <= own)) found.unshift({ day: own });
    return found;
}
