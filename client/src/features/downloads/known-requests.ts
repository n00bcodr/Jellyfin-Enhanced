import { record } from './validation';

/** What the pages of the unfiltered list say, first page first, and whether they are all of it. */
interface Known { readonly rows: readonly Record<string, unknown>[]; readonly whole: boolean; readonly first: Record<string, unknown> }

/** The unfiltered pages read so far, up to the first that is missing. `last`: what the server last said to a page of it. */
function knownRows(last: (page: number) => unknown): Known | undefined {
  const rows: Record<string, unknown>[] = [];
  let first: Record<string, unknown> | undefined, page = 1;
  for (; ; page++) {
    const answer = last(page);
    if (!record(answer) || !Array.isArray(answer.requests)) break;
    first ??= answer;
    rows.push(...answer.requests.filter(record));
  }
  return first && { rows, first, whole: page > (typeof first.totalPages === 'number' ? first.totalPages : 1) };
}

/** Seerr's "processing": approved, and not all there yet. The server tells Coming Soon apart from it and leaves out what Sonarr or Radarr no longer has. */
const onItsWay = (row: Record<string, unknown>): boolean => row.requestStatus === 2 && row.isOrphaned !== true
  && !['Available', 'Deleted', 'Blocklisted'].includes(String(row.mediaStatus));

/** Which requests Seerr (and arr/requests) lists under a filter. Coming Soon is left out: it is sorted by date, so a part of it is not its beginning. */
const UNDER: Readonly<Record<string, (row: Record<string, unknown>) => boolean>> = {
  pending: row => row.requestStatus === 1,
  processing: row => onItsWay(row) && row.isComingSoon !== true,
  available: row => (row.requestStatus === 2 || row.requestStatus === 5) && row.mediaStatus === 'Available',
};

/**
 * A page of the requests under a filter Seerr has not been asked for yet, as far as the unfiltered list tells: both are
 * sorted by when they were requested, so what is known of it is its beginning. Marked as an older answer: it is shown
 * until Seerr's own list is there, and nobody decides on a request in it (showRequests in data.ts).
 * @param last - What the server last said to a page of the unfiltered list, if that may still be shown.
 * @returns An answer of arr/requests; undefined when nothing is known, which is not the same as "none".
 */
export function requestsUnder(filter: string, page: number, size: number, last: (page: number) => unknown): Record<string, unknown> | undefined {
  const fits = Object.prototype.hasOwnProperty.call(UNDER, filter) ? UNDER[filter] : undefined, known = fits && knownRows(last);
  if (!fits || !known) return undefined;
  const rows = known.rows.filter(fits), requests = rows.slice((page - 1) * size, page * size);
  if (!requests.length) return undefined;
  return { ...known.first, requests, totalPages: Math.max(page, Math.ceil(rows.length / size)), partial: !known.whole && requests.length < size, older: true };
}
