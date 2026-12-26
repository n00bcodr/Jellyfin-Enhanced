import { bridge } from './host';

interface LocaleScope { core?: { mediaLanguage?: { dateLocale?(): string | undefined } } }

/**
 * The language to write dates, times and numbers in: what the user chose for dates in Jellyfin's display settings, else
 * the language Jellyfin is shown in, as on Jellyfin's own pages. `undefined` is the browser's own language.
 */
export const dateLocale = (): string | undefined => bridge<LocaleScope>().core?.mediaLanguage?.dateLocale?.();

/** "23 Nov 2026", in the order and words of the user's language. */
export const shortDate = (date: Date): string =>
    date.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * The names of the months in the language they were last written in: making this takes longer than writing a hundred dates.
 * It is asked for a day in UTC, because it keeps the time zone it was made in and the device may change its own.
 */
let months: { language: string | undefined; name: Intl.DateTimeFormat } | undefined;

/** "13-Dec-2026": the same order in every language, with that language's name of the month. */
export function dayMonthYear(date: Date): string {
    const language = dateLocale();
    if (!months || months.language !== language) months = { language, name: new Intl.DateTimeFormat(language, { month: 'short', timeZone: 'UTC' }) };
    const name = months.name.format(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    return `${String(date.getDate()).padStart(2, '0')}-${name.replace(/\.$/, '')}-${date.getFullYear()}`;
}
