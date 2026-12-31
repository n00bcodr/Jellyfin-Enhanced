import type {
    AddOptions, ArrContext, ArrRelease, ArrService, ArrTarget, DispatchError, DispatchResult, InstanceError, InstanceRef, ItemKind,
    QueueRow, ReleaseList, StatusAnswer
} from './types';

/**
 * Runtime boundary for the /arr/search routes: every answer enters as unknown and leaves as one of types.ts's shapes.
 * A field of the wrong type becomes its "not known" value and an entry that is not an object is dropped, so one odd
 * release cannot hide the others. An answer without its required fields is not one of the server's (an empty body, a
 * proxy's page): the decoder returns null, and the caller reports a failure instead of an empty result.
 */

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
const text = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');
const textOrNull = (value: unknown): string | null => text(value) || null;
/** A finite number (also as text), or null when there is none. */
function number(value: unknown): number | null {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}
/** The non-blank strings of a list; anything else in it is dropped. */
const strings = (value: unknown): string[] =>
    (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '') : []);
/** Every object of a list, decoded; an entry that is not an object is dropped. */
const list = <T>(value: unknown, decode: (entry: Record<string, unknown>) => T): T[] =>
    (Array.isArray(value) ? value.filter(isRecord).map(decode) : []);
const service = (value: unknown): ArrService | null => (value === 'sonarr' || value === 'radarr' ? value : null);

const KINDS: readonly ItemKind[] = ['movie', 'series', 'season', 'episode', 'unknown'];
const instanceRef = (value: Record<string, unknown>): InstanceRef =>
    ({ instanceName: text(value.instanceName), revision: textOrNull(value.revision) });
const instanceError = (value: Record<string, unknown>): InstanceError => ({ ...instanceRef(value), reason: text(value.reason) });

function target(value: Record<string, unknown>): ArrTarget {
    return {
        ...instanceRef(value), service: service(value.service), monitored: value.monitored === true, hasFile: value.hasFile === true,
        episodeFileCount: number(value.episodeFileCount), episodeCount: number(value.episodeCount),
    };
}

/** GET context; null when it does not say what kind of item it is about. */
export function decodeContext(value: unknown): ArrContext | null {
    if (!isRecord(value) || typeof value.kind !== 'string') return null;
    return {
        kind: KINDS.find(kind => kind === value.kind) ?? 'unknown',
        service: service(value.service),
        name: text(value.name),
        seasonNumber: number(value.seasonNumber),
        episodeNumber: number(value.episodeNumber),
        hasIdentity: value.hasIdentity !== false,
        serviceConfigured: value.serviceConfigured !== false,
        supportsInteractive: value.supportsInteractive !== false,
        canManage: value.canManage === true,
        resolutionComplete: value.resolutionComplete !== false,
        targets: list(value.targets, target),
        addableInstances: strings(value.addableInstances),
        errors: list(value.errors, instanceError),
    };
}

/** POST auto and POST monitor; null unless both lists are there (the server's acknowledgement). */
export function decodeDispatch(value: unknown): DispatchResult | null {
    if (!isRecord(value) || !Array.isArray(value.dispatched) || !Array.isArray(value.errors)) return null;
    return {
        dispatched: list(value.dispatched, entry => ({ instanceName: text(entry.instanceName) })),
        errors: list(value.errors, (entry): DispatchError =>
            ({ ...instanceError(entry), outcomeUnknown: entry.outcomeUnknown === true, code: textOrNull(entry.code) })),
    };
}

/** POST grab and POST add: whether the answer is the server's `{ ok: true }`. */
export const isAcknowledged = (value: unknown): boolean => isRecord(value) && value.ok === true;

function release(value: Record<string, unknown>): ArrRelease {
    return {
        key: text(value.key), title: text(value.title), indexer: text(value.indexer), quality: text(value.quality),
        protocol: text(value.protocol), releaseGroup: text(value.releaseGroup),
        size: number(value.size), ageHours: number(value.ageHours), seeders: number(value.seeders), leechers: number(value.leechers),
        customFormatScore: number(value.customFormatScore) ?? 0,
        rejections: strings(value.rejections), languages: strings(value.languages),
    };
}

/** GET releases; null when it holds neither a list nor the server's reason for having none. */
export function decodeReleases(value: unknown): ReleaseList | null {
    if (!isRecord(value)) return null;
    const error = textOrNull(value.error);
    if (!Array.isArray(value.releases) && !error) return null;
    return { releases: list(value.releases, release), error, truncated: value.truncated === true };
}

/** GET add-options; null when it holds neither the choices nor the server's reason for having none. */
export function decodeAddOptions(value: unknown): AddOptions | null {
    if (!isRecord(value)) return null;
    const error = textOrNull(value.error);
    if (!error && (!Array.isArray(value.qualityProfiles) || !Array.isArray(value.rootFolders))) return null;
    return {
        service: service(value.service),
        revision: textOrNull(value.revision),
        qualityProfiles: list(value.qualityProfiles, entry => ({ id: number(entry.id) ?? 0, name: text(entry.name) })).filter(profile => profile.id !== 0),
        rootFolders: list(value.rootFolders, entry => ({ path: text(entry.path), freeSpace: number(entry.freeSpace) })).filter(folder => folder.path !== ''),
        minimumAvailabilityOptions: strings(value.minimumAvailabilityOptions),
        error,
    };
}

function queueRow(value: Record<string, unknown>): QueueRow {
    return {
        ...instanceRef(value), service: service(value.service), status: text(value.status),
        // Only a number the server reported is a progress: nothing is made up from another type.
        progress: typeof value.progress === 'number' && Number.isFinite(value.progress) ? value.progress : null,
        timeRemaining: textOrNull(value.timeRemaining),
        seasonNumber: number(value.seasonNumber), episodeNumber: number(value.episodeNumber),
        groupKey: textOrNull(value.groupKey), quality: textOrNull(value.quality), releaseTitle: textOrNull(value.releaseTitle),
    };
}

/** GET status. An answer without its fields is an incomplete one, never "nothing in the queue". */
export function decodeStatus(value: unknown): StatusAnswer {
    const answer = isRecord(value) ? value : {};
    return {
        items: list(answer.items, queueRow),
        errors: list(answer.errors, instanceError),
        isComplete: answer.isComplete === true && Array.isArray(answer.items),
        ...(Array.isArray(answer.targets) ? { targets: list(answer.targets, instanceRef) } : {}),
    };
}
