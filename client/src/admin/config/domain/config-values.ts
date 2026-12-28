import { parseHttpUrl } from '../../../core/http-url';

/** The stored action of two maintenance check boxes. */
export function maintenanceAction(accounts: boolean, remote: boolean): 'both' | 'disable_accounts' | 'disable_remote' | 'none' {
    return accounts && remote ? 'both' : accounts ? 'disable_accounts' : remote ? 'disable_remote' : 'none';
}

/**
 * "Select specific users" with nobody ticked yet. It is only kept on the page and never sent: every value without a user
 * id means everybody to the server.
 */
export const NOBODY_TICKED = 'nobody-ticked';

/**
 * A stored Maintenance Mode selection as the page shows it: "all", a list of user ids, or nobody ticked yet for one that
 * cannot be read. The server starts nothing with such a one, and it is no permission to lock out everybody.
 */
export function shownMaintenanceUsers(stored: string): string {
    if (/^\s*(all)?\s*$/i.test(stored)) return 'all';
    try {
        const ids: unknown = JSON.parse(stored);
        return Array.isArray(ids) && ids.every(id => typeof id === 'string') ? stored : NOBODY_TICKED;
    } catch {
        return NOBODY_TICKED;
    }
}

/** The user ids of a stored Maintenance Mode selection that can be read; "all" or empty is none (every user to the server). */
export function maintenanceUserIds(stored: string): string[] {
    if (!stored || stored === 'all') return [];
    try {
        const ids: unknown = JSON.parse(stored);
        return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
    } catch {
        return [];
    }
}

/** The stored trigger of the two auto-request check boxes; nothing selected falls back to minutes watched. */
export function autoMovieTrigger(onStart: boolean, onMinutes: boolean): 'Both' | 'OnStart' | 'OnMinutesWatched' {
    return onStart && onMinutes ? 'Both' : onStart ? 'OnStart' : 'OnMinutesWatched';
}

/** The non-empty trimmed lines of a text box. */
export function lines(value: string): string[] {
    return (value || '').split('\n').map(line => line.trim()).filter(Boolean);
}

/** Split lines into http(s) URLs and everything else. */
export function httpUrls(values: readonly string[]): { valid: string[]; invalid: string[] } {
    const valid: string[] = [];
    const invalid: string[] = [];
    for (const line of values) {
        (parseHttpUrl(line) ? valid : invalid).push(line);
    }
    return { valid, invalid };
}

/** A whole number within bounds; a blank or too-small value takes the fallback. */
export function clampedInt(raw: string, fallback: number, minimum: number, maximum: number): number {
    const value = parseInt(raw, 10);
    return isNaN(value) || value < minimum ? fallback : Math.min(value, maximum);
}
