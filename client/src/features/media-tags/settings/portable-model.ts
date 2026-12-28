/**
 * Readers for the Media Tags import/export/preset answers
 * (Shared/MediaTags/MediaTagsPortable.cs). Values stay unknown: a change's from/to
 * are whatever JSON the server reports and are only shown or written back
 * through the settings save path, which validates them again.
 */
const record = (value: unknown): object => value !== null && typeof value === 'object' ? value : {};
const get = (value: unknown, key: string): unknown => Reflect.get(record(value), key);
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

/** One field a preview would change. */
export interface PortableChange { field: unknown; from: unknown; to: unknown }
/** One field a preview skipped, and why. */
export interface PortableSkip { field: unknown; reason: unknown; detail: unknown }
/** What a document would change (POST media-tags/preview). */
export interface PortablePreview { changes: PortableChange[]; skipped: PortableSkip[]; imported: string[]; name: unknown }

const changesOf = (value: unknown): PortableChange[] => list(value).map((c) => ({ field: get(c, 'field'), from: get(c, 'from'), to: get(c, 'to') }));
const skipsOf = (value: unknown): PortableSkip[] => list(value).map((s) => ({ field: get(s, 'field'), reason: get(s, 'reason'), detail: get(s, 'detail') }));

/** A preview answer, or the part of one a caller passes (the admin page passes its own). */
export function decodePreview(value: unknown): PortablePreview {
    const imported = get(value, 'imported');
    return {
        changes: changesOf(get(value, 'changes')),
        skipped: skipsOf(get(value, 'skipped')),
        imported: imported !== null && typeof imported === 'object' ? Object.keys(imported) : [],
        name: get(value, 'name'),
    };
}

/** A preset as listed (built-in, offered by the administrator, or the user's own). */
export interface Preset { id: unknown; name: unknown; description: unknown; v: unknown; settings: unknown }
export type PresetSource = 'builtIn' | 'offered' | 'mine';
export interface PresetList { max: number; builtIn: Preset[]; offered: Preset[]; mine: Preset[] }
const presetOf = (value: unknown): Preset => ({ id: get(value, 'id'), name: get(value, 'name'), description: get(value, 'description'), v: get(value, 'v'), settings: get(value, 'settings') });
export const isPresetSource = (value: unknown): value is PresetSource => value === 'builtIn' || value === 'offered' || value === 'mine';

/** The presets answer (GET media-tags/presets); at most 10 own presets when the server names no limit. */
export function decodePresets(value: unknown): PresetList {
    return {
        max: Number(get(value, 'max')) || 10,
        builtIn: list(get(value, 'builtIn')).map(presetOf),
        offered: list(get(value, 'offered')).map(presetOf),
        mine: list(get(value, 'mine')).map(presetOf),
    };
}

/** An exported document's version and settings (GET media-tags/export). */
export function exportedParts(value: unknown): { v: unknown; settings: unknown; fieldCount: number } {
    const settings = get(value, 'settings');
    return { v: get(value, 'v'), settings, fieldCount: Object.keys(record(settings)).length };
}

/** A saved preset's answer (POST media-tags/presets): its stored name and what was skipped. */
export function savedPreset(value: unknown): { name: unknown; skipped: PortableSkip[] } {
    return { name: get(get(value, 'preset'), 'name'), skipped: skipsOf(get(value, 'skipped')) };
}

/** The refusal code (and limit) in an error body. A proxy that refuses the length says so with its status alone. Else 'save'. */
export function refusal(body: unknown, status?: unknown): { code: string; max?: unknown } {
    const code = get(body, 'error');
    return typeof code === 'string' ? { code, max: get(body, 'max') } : { code: status === 413 ? 'too-large' : 'save' };
}

/** The bytes the server reads of a user's document (MediaTagsPortable.MaxDocumentBytes) and of the server's own (PluginConfigurationPatch.MaxRequestBytes). */
export const USER_BYTES = 64 * 1024, SERVER_BYTES = 8 * 1024 * 1024;

/**
 * `document` as a request sends it. A longer one than the server reads is refused here, as the server refuses it: it
 * hangs up in the middle of the upload, and its answer is lost with it.
 */
export function withinLimit(document: unknown, bytes = USER_BYTES): string {
    const text = JSON.stringify(document);
    if (new Blob([text]).size > bytes) throw Object.assign(new Error('The document is too large'), { error: 'too-large' });
    return text;
}

/** The HTTP status of a failed request (a fetch Response from ApiClient.ajax), when it has one. */
export const statusOf = (err: unknown): unknown => get(err, 'status');

const camel = (key: string): string => key.charAt(0).toLowerCase() + key.slice(1);
/** A value without its empty parts and whatever the spelling of its keys: the server and the panel write the same one differently. */
function plain(value: unknown): unknown {
    if (Array.isArray(value)) return value.length ? value.map(plain) : undefined;
    if (value === null || typeof value !== 'object') return value ?? undefined;
    const parts = Object.entries(value).map(([key, part]) => [camel(key), plain(part)] as const).filter(([, part]) => part !== undefined);
    return parts.length ? Object.fromEntries(parts.sort(([a], [b]) => (a < b ? -1 : 1))) : undefined;
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(plain(a)) === JSON.stringify(plain(b));

/** The parts of a value by name: a list has one for each group, kind of tag or title. Null when it is one choice. */
function partsOf(value: unknown): Map<string, unknown> | null {
    if (value === null || value === undefined) return new Map();
    if (typeof value !== 'object') return null;
    if (!Array.isArray(value)) return new Map(Object.entries(value).map(([key, part]) => [camel(key), part]));
    const names = value.map((entry) => get(entry, 'group') ?? get(entry, 'Group') ?? get(entry, 'kind') ?? get(entry, 'Kind') ?? get(entry, 'ItemId'));
    return names.every((name) => typeof name === 'string') ? new Map(value.map((entry, i) => [String(names[i]), entry])) : null;
}

/**
 * What Undo of an import leaves of a value: what is still as the import `made` it is again as it `was`, and what was
 * chosen since stays. `shapes`: the value is a look for each card shape (each one choice), and without any of the
 * user's own these are the administrator's.
 */
export function undone(now: unknown, made: unknown, was: unknown, shapes?: { inherited: unknown }): unknown {
    if (same(now, made)) return was ?? null;
    const parts = [now, made ?? shapes?.inherited, was ?? shapes?.inherited].map(partsOf);
    const [current, imported, before] = parts;
    if (!current || !imported || !before) return now ?? null;
    const list = [now, made, was].some(Array.isArray);
    const left = [...new Set(parts.flatMap((part) => [...part?.keys() ?? []]))].map((key) => {
        const [a, b, c] = [current.get(key), imported.get(key), before.get(key)];
        return [key, list || shapes ? (same(a, b) ? c : a) : undone(a, b, c)] as const;
    }).filter(([, part]) => part !== null && part !== undefined);
    if (!left.length && !shapes) return null;
    // (Each name as it is spelled where it stands: the panel and the administrator's page write them differently.)
    const spelled = new Map([shapes?.inherited, was, made, now].flatMap((value) => Object.keys(record(value)).map((key) => [camel(key), key] as const)));
    return list ? left.map(([, part]) => part) : Object.fromEntries(left.map(([key, part]) => [spelled.get(key) ?? key, part]));
}

const VERSION = 'TagLayoutSettingsVersion';
/** What a control turns a document from before the layouts into one with layouts for (looks.ts promoteLegacySettings). */
const LAYOUT = ['TagLayout', 'TagLabelDensity', 'TagScale', 'TagGap', 'TagEdgeSpacing', 'TagLayouts', 'TagGroupOrder', 'TagGroupCaps', 'TagKindLooks', 'TagShapeOverrides'];
/** The fields `takenBack` has to know from before an import, also those the import leaves alone. */
export const LAYOUT_FIELDS: readonly string[] = [VERSION, 'TagLookRules', ...LAYOUT];

/**
 * What Undo writes for an import's `changes`: each field as `undone` leaves it.
 * A document from before the layouts is one again only when no layout setting was chosen since. Otherwise that choice
 * needs the layouts to show, and the rest becomes what the choice alone would have made of the old document.
 * @param before - LAYOUT_FIELDS as they were chosen before the import.
 * @param now - `chosen`: a field as it is chosen now; `inherited`: the administrator's; `promote`: promoteLegacySettings.
 *   The administrator's own page has neither of the last two.
 */
export function takenBack(changes: readonly PortableChange[], before: Readonly<Record<string, unknown>>, now: {
    chosen(field: string): unknown; inherited?(field: string): unknown; promote?(settings: Record<string, unknown>): void;
}): PortableChange[] {
    const made = new Map([...Object.entries(before), ...changes.map(({ field, to }) => [String(field), to] as const)]);
    const was = new Map(changes.map(({ field, from }) => [String(field), from]));
    const legacy = !(Number(before[VERSION]) >= 1);
    if (legacy && Number(now.chosen(VERSION)) >= 1 && LAYOUT.some((field) => !same(now.chosen(field), made.get(field)))) {
        const old = Object.fromEntries(LAYOUT_FIELDS.map((field) => [camel(field), before[field]]));
        now.promote?.(old);
        for (const field of LAYOUT_FIELDS) was.set(field, old[camel(field)]);
        was.delete(VERSION);
    }
    return [...was].map(([field, from]) => {
        const [value, to] = [now.chosen(field), made.get(field)];
        // Reset writes the administrator's placements and limits as one choice, whichever of them the import had.
        const reset = !!now.inherited && (field === 'TagLayouts' || field === 'TagGroupCaps') && !same(value, to) && same(value, now.inherited(field));
        return { field, from: to, to: reset ? value : undone(value, to, from, field === 'TagShapeOverrides' ? { inherited: now.inherited?.(field) } : undefined) };
    });
}
