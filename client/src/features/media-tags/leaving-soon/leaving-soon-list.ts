import type { RemovalTool } from '../editor/maintainerr-item-menu';
import { isRecord } from '../pipeline/dto';

// What the server's leaving-soon/list says.

/** One item of leaving-soon/list. */
export interface LeavingItem {
    id: string;
    name: string;
    detail?: string | null;
    type: string;
    year?: number | null;
    deleteAt?: number | null;
    /** The day that Change date moves, where it is not `deleteAt`: of a film that goes with several files, the first one's (administrators only). */
    movesFrom?: number | null;
    versionOnly?: boolean;
    /** Bytes leaving frees (the movie's file, the series' or season's episode files, or the one version leaving); absent when unknown. */
    size?: number | null;
    /** A season or episode listed beside its series or season: already in that one's size, so a total leaves it out. */
    within?: boolean;
}

/** One deletion request of leaving-soon/list. */
export interface LeavingRequest {
    id: number;
    title: string;
    year?: number | null;
    mediaType: string;
    status: string;
    createdAt?: string | null;
    requestedBy?: string | null;
    note?: string | null;
    jellyfinUser?: string | null;
    jellyfinUserId?: string | null;
    itemId?: string | null;
    posterPath?: string | null;
    /** What it would delete: movie, series, season, episode or movie_version. */
    scope?: string | null;
    seasonNumber?: number | null;
    episodeNumber?: number | null;
    versionResolution?: string | null;
    versionSize?: number | null;
    adminNotes?: string | null;
    /** Why an approved deletion failed. */
    executionError?: string | null;
    /** Approved, and held back because it is being watched. */
    deferred?: boolean;
    /** When an approved request is deleted (Reclaimerr's UTC time, sometimes without the zone). */
    scheduledAt?: string | null;
    /** The state of that schedule; failed and blocked show as a failed deletion. */
    scheduleState?: string | null;
}

/** The answer of leaving-soon/list. */
export interface LeavingList {
    provider: RemovalTool;
    admin: boolean;
    canRequest?: boolean;
    actions: boolean;
    items: LeavingItem[];
    requests: LeavingRequest[];
    mine: LeavingRequest[];
    /** The requests could not be read in time: say so instead of showing none. */
    requestsUnavailable: boolean;
    /** Why they could not be read, in Reclaimerr's words (administrators only; upstream da3d9ee9); null otherwise. */
    requestsError: string | null;
    /** The delay Reclaimerr gives an approval that names no day, in days; null when unknown. */
    graceDays: number | null;
    /** Which Reclaimerr the requests came from (administrators only); every review sends it back. */
    source: string | null;
    /** The requests are what Reclaimerr said last, or not known yet: the list is asked for again at once. */
    older: boolean;
}

/** The list as the page reads it: unknown fields dropped, a wrong shape is an empty answer of that part. */
export function listOf(value: unknown): LeavingList {
    const data = isRecord(value) ? value : {};
    const items = Array.isArray(data.items) ? data.items.filter(isRecord) as unknown as LeavingItem[] : [];
    const rows = (v: unknown): LeavingRequest[] => Array.isArray(v) ? v.filter(isRecord) as unknown as LeavingRequest[] : [];
    return {
        provider: data.provider === 'reclaimerr' ? 'reclaimerr' : 'maintainerr',
        admin: data.admin === true,
        canRequest: data.canRequest === true,
        actions: data.actions === true,
        items,
        requests: rows(data.requests),
        mine: rows(data.mine),
        requestsUnavailable: data.requestsUnavailable === true,
        requestsError: typeof data.requestsError === 'string' && data.requestsError ? data.requestsError : null,
        graceDays: typeof data.graceDays === 'number' && Number.isInteger(data.graceDays) ? data.graceDays : null,
        source: typeof data.source === 'string' && data.source ? data.source : null,
        older: data.older === true,
    };
}

/** Whether Keep and Change date are offered: neither removal tool takes a single episode, the item menu offers it none either. */
export function canMove(data: LeavingList, item: LeavingItem): boolean {
    return data.actions && ['Movie', 'Series', 'Season'].includes(item.type);
}

/** The server's answer; one without a list of titles is a failed read, not "nothing is leaving". */
export function answeredList(value: unknown): LeavingList {
    if (!isRecord(value) || !Array.isArray(value.items)) throw new Error('no list of titles');
    return listOf(value);
}

/**
 * An administrator's note as the requester reads it: without the "(Approved by NAME in Jellyfin)" the server adds to every review
 * sent from Jellyfin (Reclaimerr records the API token as the reviewer). Upstream 40738412 hid every note that ends " in Jellyfin",
 * which dropped the note too; upstream da3d9ee9 drops only that part, as here.
 */
export function requesterNote(note: string | null | undefined): string {
    const text = (note ?? '').trim();
    if (/^(?:Approved|Denied) by .+ in Jellyfin$/.test(text)) return '';
    return text.replace(/ \((?:Approved|Denied) by [^()]+ in Jellyfin\)$/, '');
}
