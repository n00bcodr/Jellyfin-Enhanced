/**
 * Whether a Sonarr or Radarr instance list of an administrator's private config has an enabled entry with an address.
 * An entry saved before the switch existed has no `Enabled` and counts as enabled.
 */
export function hasEnabledArrInstance(list: unknown): boolean {
    return Array.isArray(list) && list.some((entry: unknown) => {
        if (typeof entry !== 'object' || entry === null) return false;
        const { Enabled, Url } = entry as { Enabled?: unknown; Url?: unknown };
        return Enabled !== false && typeof Url === 'string' && Url.trim() !== '';
    });
}
