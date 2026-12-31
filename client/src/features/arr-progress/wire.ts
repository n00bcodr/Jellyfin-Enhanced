import { libraryId } from './ids';
import type { ArrivalAnswer, ItemKind, ItemRead, Progress, ProgressBatch, ProgressMode, RevAnswer } from './types';

/**
 * Readers of the progress routes' answers. Each returns null for a body that is not one: the call is then
 * `unavailable`, never "nothing in flight".
 */
export type Decoder<T> = (body: unknown) => T | null;

type Fields = Readonly<Record<string, unknown>>;

const MODES: ReadonlySet<string> = new Set<ProgressMode>(['pct', 'busy', 'almost', 'delayed', 'paused', 'unavailable', 'warning']);
const KINDS: ReadonlySet<string> = new Set<ItemKind>(['movie', 'series', 'season', 'episode']);

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const isMode = (value: unknown): value is ProgressMode => typeof value === 'string' && MODES.has(value);
const isKind = (value: unknown): value is ItemKind => typeof value === 'string' && KINDS.has(value);
const text = (value: unknown): string | null => typeof value === 'string' && value !== '' ? value : null;
const count = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;

/** A title's download; null when there is none, or its mode is one this client can't draw. */
function decodeProgress(value: unknown): Progress | null {
    if (!isFields(value) || !isMode(value.mode)) return null;
    return { mode: value.mode, pct: count(value.pct), upgrade: value.upgrade === true };
}

export const decodeBatch: Decoder<ProgressBatch> = (body) => {
    if (!isFields(body) || !Array.isArray(body.items)) return null;
    const items = new Map<string, Progress | null>();
    for (const item of body.items as readonly unknown[]) {
        const id = isFields(item) ? libraryId(item.id) : null;
        if (id) items.set(id, decodeProgress(item));
    }
    return { rev: text(body.rev), next: count(body.next), items };
};

export const decodeRev: Decoder<RevAnswer> = (body) => {
    const rev = isFields(body) ? text(body.rev) : null;
    return isFields(body) && rev !== null ? { rev, next: count(body.next) } : null;
};

/** An item the server does not track is told by an explicit null `kind`; a missing or unknown one is no answer. */
export const decodeItem: Decoder<ItemRead> = (body) => {
    if (!isFields(body)) return null;
    const { kind } = body;
    const rev = text(body.rev);
    if (rev === null || (kind !== null && !isKind(kind))) return null;
    return {
        kind,
        key: text(body.key),
        parentId: text(body.parentId),
        ready: body.ready === true,
        versions: count(body.versions),
        fp: text(body.fp),
        readyEpisodes: count(body.readyEpisodes),
        progress: decodeProgress(body.progress),
        rev,
        next: count(body.next),
    };
};

/** "No successor" is an explicit null; a missing or malformed id is no answer. */
export const decodeArrival: Decoder<ArrivalAnswer> = (body) => {
    if (!isFields(body)) return null;
    const openItemId = libraryId(body.openItemId);
    return openItemId !== null || body.openItemId === null ? { openItemId } : null;
};
