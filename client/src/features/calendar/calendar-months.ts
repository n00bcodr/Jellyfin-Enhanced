import type { KeptPages, KnownAnswers } from '../../core/live';
import { releaseDate } from './domain';
import { outlasts } from '../shared/last-shown';
import type { CalendarEvent, CalendarState, InstanceError } from './types';

/**
 * The calendar months read so far, for the user who read them. Every view shows days of whole months, so switching the
 * view, going back and going to a neighbouring month need no answer from the server. A month older than FRESH_MS is
 * shown and read again behind the page; one older than KEEP_MS is not shown. Emptied on a user
 * change (calendar-page-data.ts) and a change of the Spoiler Guard (calendar-page-init.ts), and due to be read again
 * when a title was added or what is monitored changed (calendar-page-init.ts).
 */
const FRESH_MS = 60_000;
/** The same for a month read while Sonarr may still be reading in the episodes of what was just added. (A little less than the first look again waits: a timer may be early.) */
const SETTLING_MS = 4_500;
const KEEP_MS = 30 * 60_000;
const MONTHS_KEPT = 12;

/**
 * What the server answered for one month. `older`: with what Sonarr and Radarr said some hours ago; it is due to be read
 * again at once. `settling`: a title was added a moment ago, whose episodes may be missing yet.
 */
export interface CalendarMonth {
 events: CalendarEvent[]; errors: InstanceError[]; older: boolean; settling: boolean;
 userData: CalendarState['userDataMap'];
}
/** How a month is read. `opening`: nothing of it is on screen and somebody waits, so an older answer is better than none. */
export interface HowToRead {afresh: boolean; background: boolean; opening: boolean}
interface Kept { month: CalendarMonth; at: number; text: string; said?: number | undefined }
/** The name of the page among what the browser keeps between two page loads. */
const PAGE = 'calendar ';
/** A month as the browser keeps it. */
type Stored = Pick<CalendarMonth, 'events'> & { userData: [string, { isFavorite: boolean; isWatched: boolean }][] };

const textOf = (events: CalendarEvent[], errors: InstanceError[], userData: Stored['userData']): string => JSON.stringify([events, errors, userData]);
const keyOf = (date: Date): string => `${date.getFullYear()}-${date.getMonth()}`;
/** The first day of the month `offset` months from `date`'s. */
const monthAt = (date: Date, offset: number): Date => new Date(date.getFullYear(), date.getMonth() + offset, 1);
export const lastMoment = (month: Date): Date => new Date(month.getFullYear(), month.getMonth() + 1, 0, 23, 59, 59, 999);

/** The months a range of days touches. */
export function monthsOf(start: Date, end: Date): Date[] {
 const months: Date[] = [];
 for (let month = monthAt(start, 0); month <= end; month = monthAt(month, 1)) months.push(month);
 return months;
}

/**
 * @param browser What the browser keeps between two page loads: a month of the last visit is shown as an older one.
 * @param now Since when what the server says about the user holds.
 */
export function createMonths(read: (month: Date, how: HowToRead) => Promise<CalendarMonth>, browser: () => KnownAnswers | undefined = () => undefined,
 now: () => KeptPages | undefined = () => undefined) {
 const kept = new Map<string, Kept>();
 const reading = new Map<string, Promise<boolean>>();
 const known = (month: Date): Kept | undefined => {
  const key = keyOf(month), entry = kept.get(key);
  if (entry && Date.now() - entry.at < KEEP_MS) return entry;
  const last = browser()?.last(PAGE + key);
  if (!last) return undefined;
  const { events, userData } = last.value as Stored;
  const before: Kept = {month: {events, errors: [], older: true, settling: false, userData: new Map(userData)}, at: Date.now(), text: textOf(events, [], userData), said: last.at};
  kept.set(key, before);
  return before;
 };
 /** Whether a month may outlast a failure: nothing changed since that decides what the user may see. */
 const holds = (entry: Kept): boolean => outlasts(now(), null, entry.said ?? entry.at);
 /**
  * Reads a month, or joins the read already under way. `afresh`: a new read, whose answer replaces an older one's.
  * `look`: only to see whether more has come; when Sonarr or Radarr fails in it, a month read without a failure stays, and stays due.
  * @returns Whether the month now differs from what was known.
  */
 function load(month: Date, {afresh = false, background = false, look = false} = {}): Promise<boolean> {
  const key = keyOf(month), under = reading.get(key), keep = browser()?.asks(PAGE + key);
  if (under && !afresh) return under;
  const mine: Promise<boolean> = read(month, {afresh, background, opening: !afresh && !background && !known(month)}).then(answer => {
   if (reading.get(key) !== mine || look && answer.errors.length && known(month)?.month.errors.length === 0) return false;
   // Shoko is asked for whole UTC days, so its answer also has episodes of the month before or after, which that month has too.
   answer = {...answer, events: answer.events.filter(event => keyOf(releaseDate(event.releaseDate)) === key)};
   const text = textOf(answer.events, answer.errors, [...answer.userData]);
   const changed = kept.get(key)?.text !== text;
   kept.delete(key);
   kept.set(key, {month: answer, at: Date.now(), text});
   for (const oldest of kept.keys()) { if (kept.size <= MONTHS_KEPT) break; kept.delete(oldest); }
   if (!answer.older && !answer.errors.length) keep?.({events: answer.events, userData: [...answer.userData]} satisfies Stored);
   return changed;
  }).finally(() => { if (reading.get(key) === mine) reading.delete(key); });
  reading.set(key, mine);
  return mine;
 }
 return {
  load,
  /** The months of a range that cannot be shown yet. */
  missing: (start: Date, end: Date): Date[] => monthsOf(start, end).filter(month => !known(month)),
  /** The months of a range that are shown but should be read again. */
  stale: (start: Date, end: Date): Date[] => monthsOf(start, end).filter(month => { const entry = known(month); return !!entry && (entry.month.older || Date.now() - entry.at >= (entry.month.settling ? SETTLING_MS : FRESH_MS)); }),
  /** Whether the days of a range are shown as they were some hours ago. */
  older: (start: Date, end: Date): boolean => monthsOf(start, end).some(month => known(month)?.month.older === true),
  /** Whether the days of a range may lack what was just added. */
  settling: (start: Date, end: Date): boolean => monthsOf(start, end).some(month => known(month)?.month.settling === true),
  /** Reads the months before and after a range, which the arrows lead to, when they are not known as they are now. */
  readNeighbours(start: Date, end: Date): void {
   for (const month of [monthAt(start, -1), monthAt(end, 1)]) if (known(month)?.month.older !== false) load(month, {background: true}).catch(() => { /* asked for again when it is opened */ });
  },
  /** What the known months say about a range of days. */
  between(start: Date, end: Date): CalendarMonth {
   const months = monthsOf(start, end).flatMap(month => known(month)?.month ?? []);
   return {
    older: months.some(month => month.older),
    settling: months.some(month => month.settling),
    events: months.flatMap(month => month.events).filter(event => { const day = releaseDate(event.releaseDate); return day >= start && day <= end; }),
    errors: months.flatMap(month => month.errors),
    userData: new Map(months.flatMap(month => [...month.userData])),
   };
  },
  /** What is known may be wrong now: it is shown until it has been read again or could not be, and what is on its way does not count. */
  outdate(): void { for (const entry of kept.values()) entry.at = Math.min(entry.at, Date.now() - FRESH_MS); reading.clear(); },
  /** A range could not be read: whether what is known of it may stay on the screen. */
  stays(start: Date, end: Date): boolean {
   for (const month of monthsOf(start, end)) { const entry = known(month); if (entry && !holds(entry)) kept.delete(keyOf(month)); }
   return monthsOf(start, end).every(month => known(month));
  },
  /** The server refused: nothing of before is shown again. */
  refused(): void { kept.clear(); reading.clear(); browser()?.forget(PAGE); },
  clear(): void { kept.clear(); reading.clear(); },
 };
}
