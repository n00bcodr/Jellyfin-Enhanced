import type { ArrSearchHost } from '../host';
import { isRecord } from '../decode';
import type { InstanceRef, MergedStatus, QueueGroup, QueueRow, QueueState, StatusAnswer } from '../types';
import { episodeCode } from './format';

/** The queue states in display order, with their translation key and chip colour (the Downloads page's palette). */
const STATES = [
    ['downloading', 'downloads_status_downloading', 'accent'],
    ['queued', 'downloads_status_queued', 'rgba(128,128,128,0.6)'],
    ['delay', 'downloads_status_delayed', '#ff9800'],
    ['paused', 'downloads_status_paused', '#ff9800'],
    ['importpending', 'arr_search_status_import_pending', '#4caf50'],
    ['importing', 'downloads_status_importing', '#4caf50'],
    ['importblocked', 'arr_search_status_import_blocked', '#ff9800'],
    ['completed', 'downloads_status_completed', '#4caf50'],
    ['warning', 'downloads_status_warning', '#ff9800'],
    ['downloadclientunavailable', 'downloads_status_client_unavailable', '#f44336'],
    ['fallback', 'downloads_status_fallback', '#ff9800'],
    ['failed', 'downloads_status_failed', '#f44336'],
] as const;
const UNKNOWN_STATE = ['unknown', 'downloads_status_unknown', 'rgba(128,128,128,0.5)'] as const;
/** Sonarr sends a season pack as one row per episode: this many alike rows of one download are shown as one. */
const PACK_ROWS = 3;

/** The destination a target, row or error is about, or null when it names none. */
const revisionOf = (entry: Partial<InstanceRef> | null | undefined): string | null => entry?.revision || null;
const isRow = (row: unknown): row is QueueRow => isRecord(row);

/** Adds a value to the list under a key. */
function collect<K, V>(lists: Map<K, V[]>, key: K, value: V): void {
    const list = lists.get(key);
    if (list) list.push(value); else lists.set(key, [value]);
}

/**
 * What to show after a status answer. A complete one replaces the rows. An incomplete one also keeps the last known
 * rows of each instance it could not read, so known progress never turns into "nothing in the queue". A row is kept
 * for the same destination only: a name that now stands for another server does not inherit the old one's downloads
 * (without a revision on either side, the name decides). An instance that sent any row is current, even when its
 * answer was cut short: rows have no id of their own, so an earlier row kept beside them could never go away again.
 */
export function mergeStatus(previous: QueueRow[] | null | undefined, answer: StatusAnswer): MergedStatus {
    const items = (Array.isArray(answer.items) ? answer.items : []).filter(isRow);
    const errors = (Array.isArray(answer.errors) ? answer.errors : []).filter(isRecord) as StatusAnswer['errors'];
    if (answer.isComplete === true) return { items, errors, isComplete: true, kept: [] };
    const answered = new Set(items.map(row => row.instanceName));
    const failing = new Map<string, (string | null)[]>();
    for (const error of errors) {
        if (error.instanceName && !answered.has(error.instanceName)) collect(failing, error.instanceName, revisionOf(error));
    }
    const keep = (row: QueueRow): boolean => {
        const own = revisionOf(row);
        return failing.get(row.instanceName)?.some(revision => own === null || revision === null || revision === own) ?? false;
    };
    const lastKnown = (previous ?? []).filter(row => isRow(row) && keep(row));
    return { items: [...items, ...lastKnown], errors, isComplete: false, kept: [...new Set(lastKnown.map(row => row.instanceName))] };
}

export function createQueue(JE: ArrSearchHost) {
    /** The name, colour and place of a queue state, given in any case. */
    function queueStatus(status: string | null | undefined): QueueState {
        const raw = String(status ?? '').toLowerCase();
        const at = STATES.findIndex(([name]) => name === (raw === 'delayed' ? 'delay' : raw));
        const [name, key, color] = STATES[at] ?? UNKNOWN_STATE;
        const accent = (): string => JE.themer?.getThemeVariables?.().primaryAccent || '#00a4dc';
        return { status: name, key, label: JE.t(key), color: color === 'accent' ? accent() : color, rank: at < 0 ? STATES.length : at };
    }

    /**
     * The rows as shown, by state: the episodes of one download with the same season, state and progress as one season
     * pack. Rows without a download id are separate transfers and never merged.
     */
    function groupQueue(rows: readonly QueueRow[] | null | undefined): QueueGroup[] {
        const packs = new Map<string, QueueRow[]>();
        const groups: QueueGroup[] = [];
        const single = (row: QueueRow): void => { groups.push({ type: 'single', item: row, episodes: [row], count: 1 }); };
        for (const row of (rows ?? []).filter(isRow)) {
            if (row.service === 'sonarr' && Number.isFinite(row.seasonNumber) && row.groupKey) {
                collect(packs, JSON.stringify([row.instanceName, row.groupKey, row.seasonNumber, String(row.status).toLowerCase(), row.progress]), row);
            } else single(row);
        }
        for (const pack of packs.values()) {
            const episodes = [...pack].sort((a, b) => (a.episodeNumber ?? 0) - (b.episodeNumber ?? 0));
            const [first] = episodes;
            if (first && episodes.length >= PACK_ROWS) groups.push({ type: 'seasonPack', item: first, episodes, count: episodes.length });
            else pack.forEach(single);
        }
        // Stable: groups in the same state keep the server's order.
        return groups.sort((a, b) => queueStatus(a.item.status).rank - queueStatus(b.item.status).rank);
    }

    /** A group's title: the season pack, the episode, or the item's name. Never a release title (see collidingGroups). */
    function queueTitle(group: Pick<QueueGroup, 'type' | 'item' | 'count'>, itemName: string | null | undefined): string {
        const { service, seasonNumber, episodeNumber } = group.item;
        if (group.type === 'seasonPack') return JE.t('arr_search_season_pack', { season: seasonNumber ?? 0, count: group.count });
        const code = service === 'sonarr' && Number.isFinite(episodeNumber) ? episodeCode(seasonNumber, episodeNumber) : '';
        return code || itemName || '—';
    }

    /** The groups that read the same as another on the same instance, such as two releases of one season. */
    function collidingGroups(groups: readonly QueueGroup[], itemName: string | null | undefined): Set<QueueGroup> {
        const byLabel = new Map<string, QueueGroup[]>();
        for (const group of groups) collect(byLabel, JSON.stringify([group.item.instanceName, queueTitle(group, itemName)]), group);
        return new Set([...byLabel.values()].filter(alike => alike.length > 1).flat());
    }

    return { queueStatus, groupQueue, queueTitle, collidingGroups, mergeStatus, revisionOf };
}
export type Queue = ReturnType<typeof createQueue>;
