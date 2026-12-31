/**
 * @file What the server has of the loaded settings, to tell what was changed here and is not saved yet, and to put a newer
 * document (another tab or device saved it) under those changes.
 */
import type { SettingsBridge, SettingsDocument } from './host';
import { inheritance } from './inheritance';

/** A settings document as the server gives it, with camelCase names. */
export interface NewerSettings { settings: SettingsDocument; settingsRevision: string }
/** The values of a settings object at one moment, and which of them followed the administrator. */
export interface Held { values: ReadonlyMap<string, string | undefined>; following: ReadonlySet<string> }

export function createNewer(JE: SettingsBridge) {
    const stored = new WeakMap<SettingsDocument, Held>();

    const hold = (settings: SettingsDocument): Held => ({
        values: new Map(Object.entries(settings).map(([key, value]) => [key, JSON.stringify(value)])),
        following: new Set(JE.inheritedSettingKeys.filter(key => JE.isSettingInherited(settings, key)))
    });
    /** Tells the names whose value is another one now than it was then. */
    const since = (held: Held | undefined, settings: SettingsDocument) => (key: string): boolean => !!held
        && (JSON.stringify(settings[key]) !== held.values.get(key) || JE.isSettingInherited(settings, key) !== held.following.has(key));

    /** Take over what a newer object holds, except what was changed here: the same object, as features and waiting saves hold it. */
    function takeOver(settings: SettingsDocument, newer: SettingsDocument): void {
        const changedHere = since(stored.get(settings), settings);
        const changed = new Set([...Object.keys(settings), ...Object.keys(newer)].filter(changedHere));
        const mine = inheritance.get(settings), theirs = inheritance.get(newer);
        for (const key of Object.keys(settings)) if (!changed.has(key) && !(key in newer)) delete settings[key];
        for (const [key, value] of Object.entries(newer)) if (!changed.has(key)) settings[key] = value;
        // What follows the administrator goes by the defaults of now.
        if (theirs) inheritance.set(settings, {
            defaults: theirs.defaults,
            inherited: new Set(JE.inheritedSettingKeys.filter(key => (changed.has(key) ? mine : theirs)?.inherited.has(key)))
        });
        stored.set(settings, hold(newer));
    }

    return {
        hold,
        /** The server has these values of the settings: they were just read, or a save of them succeeded. */
        remember(settings: SettingsDocument, held: Held = hold(settings)): void { stored.set(settings, held); },
        /** The same for an object that is remembered already only if it is not: it may have been changed since. */
        rememberOnce(settings: SettingsDocument): void { if (!stored.has(settings)) stored.set(settings, hold(settings)); },
        /**
         * Put a newer document in place, or without one the administrator's defaults as they are now. What was changed here
         * stays and is saved on top of it. Returns the names of the settings that are different now.
         * @param also Settings that are being saved, when they are another object than the current ones.
         */
        adopt(document?: NewerSettings, also?: SettingsDocument): ReadonlySet<string> {
            const loaded = JE.userConfig;
            if (document && loaded) {
                // The stored values a control sets itself (useNativePosterTags: unset is not the same as on) are changes too.
                const mine = loaded.settings ?? {}, changedHere = since(stored.get(mine), mine);
                loaded.settings = { ...document.settings, ...Object.fromEntries(Object.entries(mine).filter(([key]) => changedHere(key))) };
                loaded.settingsRevision = document.settingsRevision;
                stored.set(loaded.settings, hold(document.settings));
            }
            const newer = JE.loadSettings(), current = JE.currentSettings;
            if (also && also !== current) takeOver(also, newer);
            if (!current) { JE.currentSettings = newer; return new Set(Object.keys(newer)); }
            const changed = since(hold(current), current);
            takeOver(current, newer);
            return new Set([...Object.keys(current), ...Object.keys(newer)].filter(changed));
        }
    };
}
