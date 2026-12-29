import type { JsonValue } from '../../contracts/generated';
import type { Shortcut } from './host';

/** Actions that only fire on the video player page (see JE.keyListener). */
const PLAYER_ACTIONS: ReadonlySet<string> = new Set([
    'BookmarkCurrentTime', 'CycleAspectRatio', 'ShowPlaybackInfo', 'SubtitleMenu', 'AudioMenu',
    'CycleSubtitleTracks', 'TurnSubtitlesOff', 'CycleAudioTracks', 'ResetPlaybackSpeed', 'IncreasePlaybackSpeed',
    'DecreasePlaybackSpeed', 'OpenEpisodePreview', 'SkipIntroOutro', 'FrameStepBack',
    'FrameStepForward', 'DecreaseSubtitleOffset', 'IncreaseSubtitleOffset', 'JumpToLastPosition',
    'SubtitleSync'
]);

/** Keys Jellyfin's built-in player handles natively (combo format matches JE.keyListener). */
const JELLYFIN_PLAYER_KEYS: ReadonlySet<string> = new Set([
    ' ', 'Enter', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
    'PageUp', 'PageDown', 'Home', 'End', 'K', 'J', 'L', 'M', 'F', 'Shift+N', 'Shift+P'
]);

/** Player actions shown in the panel's Player column, in display order. */
export const PLAYER_COLUMN = ['CycleAspectRatio', 'ShowPlaybackInfo', 'SubtitleMenu', 'AudioMenu', 'CycleSubtitleTracks', 'TurnSubtitlesOff', 'CycleAudioTracks',
    'IncreasePlaybackSpeed', 'DecreasePlaybackSpeed', 'ResetPlaybackSpeed', 'BookmarkCurrentTime', 'OpenEpisodePreview',
    'SkipIntroOutro', 'FrameStepBack', 'FrameStepForward', 'DecreaseSubtitleOffset', 'IncreaseSubtitleOffset', 'SubtitleSync', 'JumpToLastPosition',
    'JumpToPercentage'] as const;

const NUMBER_KEY = /^[0-9]$/;

/**
 * Why a combo cannot be bound to an action: a player action can't take a key
 * Jellyfin's own player handles (both would fire on one press), and no two
 * actions may share a combo, unless both have it by default (Play Random Item
 * and Reset Playback Speed on R). Stored bindings may list modifiers in any
 * order, so they are compared through the key listener's canonical form.
 */
export function rejectsBinding(action: string, combo: string, active: Readonly<Record<string, string>>, defaults: readonly Shortcut[], canonical: (value: string) => string): boolean {
    const wanted = canonical(combo);
    const isDefault = (name: string) => canonical(defaults.find(s => s.Name === name)?.Key ?? '') === wanted;
    if (!isDefault(action)) {
        if (PLAYER_ACTIONS.has(action) && JELLYFIN_PLAYER_KEYS.has(wanted)) return true;
        // The number keys are one action, stored as "0-9" and on unless it is disabled (events.ts).
        if (active.JumpToPercentage !== '' && NUMBER_KEY.test(wanted)) return true;
    }
    if (action === 'JumpToPercentage' && Object.keys(active).some(name => name !== action && NUMBER_KEY.test(canonical(active[name] ?? '')))) return true;
    return Object.keys(active).some(name => name !== action && canonical(active[name] ?? '') === wanted && !(isDefault(name) && isDefault(action)));
}

/** Decode the plugin's default shortcut list (untrusted config JSON); entries without a string Name are dropped. */
export function pluginShortcutList(value: JsonValue | undefined): Shortcut[] {
    if (!Array.isArray(value)) return [];
    const list: Shortcut[] = [];
    for (const entry of value) {
        if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const name = entry.Name;
        if (typeof name !== 'string') continue;
        const key = entry.Key;
        list.push({ ...entry, Name: name, Key: typeof key === 'string' ? key : '' });
    }
    return list;
}

/** A user override for an action: the plugin default's fields with the new key. */
export function overrideFor(action: string, key: string, defaults: readonly Shortcut[]): Shortcut {
    const defaultConfig = defaults.find(s => s.Name === action);
    return { ...defaultConfig, Name: defaultConfig?.Name ?? action, Key: key };
}
