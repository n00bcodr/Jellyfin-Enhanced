import type { ArrProgressHost } from './host';
import type { FeatureSwitches } from './types';

const LOG = '🪼 Jellyfin Enhanced [arr progress]:';

/**
 * Whether the ring and the arrival pickup are on: an administrator, the server's derived switches (public config), and
 * no route that answered "disabled" since then (the config read here may be older than the admin's change).
 * A UX gate only: the server refuses everyone else.
 */
export function createGates(JE: ArrProgressHost) {
    const off: FeatureSwitches = { ring: false, arrival: false };
    /** One callback per surface name. */
    const listeners = new Map<string, (off: FeatureSwitches) => void>();

    const isAdmin = (): boolean => JE.helpers?.isAdmin?.() === true || JE.currentSettings?.isAdmin === true;
    const ringOn = (): boolean => !off.ring && isAdmin() && JE.pluginConfig?.ArrProgressActive === true;
    const arrivalOn = (): boolean => !off.arrival && isAdmin() && JE.pluginConfig?.ArrArrivalActive === true;

    /** Records that the server has a feature switched off, and tells the surfaces. */
    function markOff(which: Partial<FeatureSwitches>): void {
        const ring = which.ring === true && !off.ring;
        const arrival = which.arrival === true && !off.arrival;
        if (!ring && !arrival) return;
        off.ring ||= ring;
        off.arrival ||= arrival;
        for (const listener of listeners.values()) {
            try { listener({ ...off }); } catch (error) { console.warn(LOG, 'a surface failed to stop:', error); }
        }
    }

    return {
        isAdmin, ringOn, arrivalOn,
        /** Either feature is on. */
        active: (): boolean => ringOn() || arrivalOn(),
        markOff,
        /** The switches changed: what is off now stops, and an earlier "disabled" of the server says nothing any more. */
        follow(): void {
            off.ring = off.arrival = false;
            markOff({ ring: JE.pluginConfig?.ArrProgressActive !== true, arrival: JE.pluginConfig?.ArrArrivalActive !== true });
        },
        /** Registers a surface to be told when a feature turns out to be off; the result unregisters it. */
        onOff(name: string, listener: (off: FeatureSwitches) => void): () => void {
            listeners.set(name, listener);
            return () => { if (listeners.get(name) === listener) listeners.delete(name); };
        },
        /** Another user or server: what the last one's server had off says nothing. */
        reset(): void { off.ring = off.arrival = false; },
    };
}

export type Gates = ReturnType<typeof createGates>;
