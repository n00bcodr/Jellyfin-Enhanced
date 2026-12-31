import type { AdminConfig, JsonValue } from './config';
import { isObject } from './config';

/** A value as text that does not depend on the order of an object's keys. An absent value is null. */
function stableText(value: JsonValue | undefined): string {
    return JSON.stringify(value === undefined ? null : value, (_key, entry: unknown) => (isObject(entry)
        ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : entry));
}

export function sameSetting(a: JsonValue | undefined, b: JsonValue | undefined): boolean {
    return stableText(a) === stableText(b);
}

/** The server leaves out what is null, so an absent value is that. */
export function settingValue(value: JsonValue | undefined): JsonValue {
    return value ?? null;
}

/** Only these settings. */
export function pick(config: Readonly<AdminConfig>, names: readonly string[]): AdminConfig {
    return Object.fromEntries(names.map(name => [name, config[name]]));
}

/** All but these. */
export function without<T>(values: Readonly<Record<string, T>>, names: ReadonlySet<string>): Record<string, T> {
    return Object.fromEntries(Object.entries(values).filter(([name]) => !names.has(name)));
}

/**
 * Which settings the administrator changed. `stored` is what this page last read or wrote; `shown` is what the
 * controls amounted to then, which can differ from it (a blank shown as its default, a list that has not loaded).
 * Only a control that moved away from what it showed is a change.
 *
 * The controls are filled anew while they are in use: what was not saved by then is carried over, with the value it
 * was made over, so someone else's later value is still asked about.
 */
export interface SettingChanges {
    /** False until the controls show the stored configuration, and again while they are filled anew. */
    readonly ready: boolean;
    /** Whether the controls were filled and not cleared since; stays true while they are filled anew. */
    readonly filled: boolean;
    /** The edits carried over that are not saved yet. */
    readonly carrying: readonly string[];
    readonly stored: Readonly<AdminConfig>;
    /** The settings that have another value here than this page last read or wrote. */
    movedIn(config: AdminConfig): string[];
    /** The controls are about to be filled anew. What is changed until then is carried over. */
    suspend(): void;
    /**
     * The configuration was read, and the controls amount to `built` now (null when nobody touched them).
     * @returns What to show: the configuration with the edits carried over.
     */
    read(config: AdminConfig, built: AdminConfig | null): AdminConfig;
    /**
     * As `read`, for controls that were never filled: `values` are edits from an earlier copy of the page, each made over
     * its value in `over`.
     */
    resume(config: AdminConfig, values: Readonly<AdminConfig>, over: Readonly<Record<string, JsonValue>>): AdminConfig;
    /** The controls show what `read` returned. */
    begin(controls: AdminConfig): void;
    /** Forget everything: the controls are not to be saved. */
    clear(): void;
    /** The settings whose controls moved away from what they showed, given what they amount to now. */
    edited(built: AdminConfig): string[];
    /** The changed settings, given what the controls amount to now and what the server holds now. */
    pending(built: AdminConfig, server: AdminConfig): string[];
    /** The values a save of these settings expects to replace. */
    expected(names: readonly string[]): Record<string, JsonValue>;
    /** A setting was saved: `value` is stored, and its control showed `built`. */
    saved(name: string, value: JsonValue | undefined, built: JsonValue | undefined): void;
    /** The server holds another value now, which the control does not show yet. */
    moved(name: string, value: JsonValue): void;
    /** A control filled in by itself: what it amounts to now is not a change, unless it shows an edit carried over. */
    settle(name: string, built: JsonValue | undefined): void;
    /** The administrator gives up these edits: only a control that moved on from the value here is still a change. */
    giveUp(edits: Readonly<AdminConfig>): void;
}

export function createSettingChanges(): SettingChanges {
    let stored: AdminConfig = {};
    let shown: AdminConfig | null = null;
    let ready = false;
    /** Edits carried over, each with the value it was made over. */
    const carried = new Map<string, JsonValue>();

    const madeOver = (name: string): JsonValue => settingValue(carried.has(name) ? carried.get(name) : stored[name]);

    function edited(built: AdminConfig): string[] {
        const before = shown;
        return before ? Object.keys(built).filter(name => !sameSetting(built[name], before[name])) : [];
    }

    function saved(name: string, value: JsonValue | undefined, built: JsonValue | undefined): void {
        stored[name] = value;
        carried.delete(name);
        if (shown) shown[name] = built;
    }

    /** Take in what was read, with these edits over it. One that is stored by now is none. */
    function carry(config: AdminConfig, values: Readonly<AdminConfig>, over: (name: string) => JsonValue): AdminConfig {
        const edits = Object.keys(values).filter(name => !sameSetting(values[name], config[name]));
        const made = edits.map(name => [name, over(name)] as const);
        carried.clear();
        for (const [name, value] of made) carried.set(name, value);
        stored = { ...config };
        return { ...config, ...Object.fromEntries(edits.map(name => [name, values[name]])) };
    }

    return {
        get ready() { return ready; },
        get filled() { return shown !== null; },
        get carrying() { return [...carried.keys()]; },
        get stored() { return stored; },
        movedIn: config => [...new Set([...Object.keys(stored), ...Object.keys(config)])].filter(name => !sameSetting(stored[name], config[name])),
        suspend() {
            ready = false;
        },
        read(config, built) {
            return carry(config, built ? Object.fromEntries(edited(built).map(name => [name, built[name]])) : {}, madeOver);
        },
        resume(config, values, over) {
            return carry(config, values, name => settingValue(over[name]));
        },
        begin(controls) {
            shown = { ...controls };
            // An edit differs from what is stored now, whether or not its control (a list still loading) shows it yet.
            for (const name of carried.keys()) shown[name] = stored[name];
            ready = true;
        },
        clear() {
            shown = null;
            ready = false;
            carried.clear();
        },
        edited,
        pending(built, server) {
            return edited(built).filter(name => {
                if (!sameSetting(built[name], server[name])) return true;
                // The control and the server moved to the same value (a maintenance window that ended): nothing to save.
                // An edit carried over stays one: its control may be a list that has not loaded and shows no more than the server.
                if (!carried.has(name)) saved(name, server[name], built[name]);
                return false;
            });
        },
        expected(names) {
            return Object.fromEntries(names.map(name => [name, madeOver(name)]));
        },
        saved,
        moved(name, value) {
            stored[name] = value;
            carried.delete(name);
        },
        settle(name, built) {
            if (shown && !carried.has(name)) shown[name] = built;
        },
        giveUp(edits) {
            for (const [name, built] of Object.entries(edits)) {
                carried.delete(name);
                if (shown) shown[name] = built;
            }
        },
    };
}
