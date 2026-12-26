import type { JsonValue } from './config';
import { settingValue, sameSetting } from './setting-changes';
import { isSecretSetting } from './setting-policy';

export interface FieldChange { from: JsonValue; to: JsonValue }

/** One saved change of this visit. */
export interface HistoryEntry {
    readonly id: number;
    /** Saved by the Media Tags tab, which has to read its settings again after an undo. */
    readonly mediaTags: boolean;
    readonly fields: Readonly<Record<string, FieldChange>>;
    readonly at: number;
    /** Where the setting sits: "Tab › Card". */
    readonly where: string;
}

export interface UndoPlan {
    changes: Record<string, JsonValue>;
    expected: Record<string, JsonValue>;
}

/** What a save changed, without the settings it left as they were and without credentials, which are never kept. */
export function changedFields(names: readonly string[], before: Readonly<Record<string, JsonValue | undefined>>, after: Readonly<Record<string, JsonValue | undefined>>): Record<string, FieldChange> {
    return Object.fromEntries(names
        .filter(name => !isSecretSetting(name) && !sameSetting(before[name], after[name]))
        .map(name => [name, { from: settingValue(before[name]), to: settingValue(after[name]) }]));
}

/** A later change to the same setting would be overwritten by undoing an earlier one on its own. */
export function canUndoAlone(entries: readonly HistoryEntry[], index: number): boolean {
    const names = Object.keys(entries[index]?.fields ?? {});
    return !entries.slice(index + 1).some(later => names.some(name => name in later.fields));
}

/** Undo several entries (oldest first) in one save: the oldest value wins, and the newest is what the server should hold. */
export function undoPlan(entries: readonly HistoryEntry[]): UndoPlan {
    const plan: UndoPlan = { changes: {}, expected: {} };
    for (const entry of [...entries].reverse()) {
        for (const [name, field] of Object.entries(entry.fields)) {
            if (!(name in plan.expected)) plan.expected[name] = field.to;
            plan.changes[name] = field.from;
        }
    }
    return plan;
}

const LONGEST_VALUE = 30;
/** Jellyfin's ids of users or libraries, as a setting lists them. */
const IDS = /^[0-9a-f]{8}-?([0-9a-f]{4}-?){3}[0-9a-f]{12}(?![^\s,])/i;

/** A value in a few words, or null when it would not tell the reader anything: a list, or a credential. */
function valueText(name: string, value: JsonValue): string | null {
    if (isSecretSetting(name)) return null;
    if (value === true) return 'On';
    if (value === false) return 'Off';
    if (value === null || value === '') return 'Empty';
    if (typeof value === 'object' || /^[[{]/.test(String(value)) || IDS.test(String(value))) return null;
    const line = [...String(value).replace(/\s+/g, ' ')];
    return line.length > LONGEST_VALUE ? line.slice(0, LONGEST_VALUE - 1).join('') + '…' : line.join('');
}

/** The old and new value of the entry's first setting; null when they would read the same or say nothing. */
export function shownValues(entry: HistoryEntry): readonly [string, string] | null {
    const first = Object.entries(entry.fields)[0];
    if (!first) return null;
    const [name, field] = first;
    const to = valueText(name, field.to);
    if (to === null) return null;
    const from = valueText(name, field.from) ?? 'A list';
    return from === to ? null : [from, to];
}

export function entryName(entry: HistoryEntry, labelOf: (name: string) => string): string {
    const names = Object.keys(entry.fields);
    const more = names.length > 1 ? ` (and ${names.length - 1} more)` : '';
    return labelOf(names[0] ?? '') + more;
}

export function describeEntry(entry: HistoryEntry, labelOf: (name: string) => string): string {
    const values = shownValues(entry);
    return `${entryName(entry, labelOf)}: ${values ? `${values[0]} to ${values[1]}` : 'changed'}`;
}

export function agoText(at: number, now: number): string {
    const minutes = Math.floor((now - at) / 60000);
    if (minutes < 1) return 'just now';
    return minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} h ago`;
}
