import type { Gates } from './gates';
import type { SessionGuard } from './session-guard';
import type { Answer, CoreTiming, RevAnswer, RevListener } from './types';

const LOG = '🪼 Jellyfin Enhanced [arr progress]:';

interface PollerDependencies {
    readonly timing: CoreTiming;
    readonly gates: Gates;
    readonly guard: SessionGuard;
    fetchRev(): Promise<Answer<RevAnswer>>;
}

/**
 * The one poller of the server's `rev` (R2) that the cards and the details page share. A change of `rev` means
 * something may differ from what a surface drew. One read at a time, only while a surface wants it, the features are on
 * and the tab is shown; a user switch ends it.
 */
export function createRevPoller({ timing, gates, guard, fetchRev }: PollerDependencies) {
    const listeners = new Map<string, RevListener>();
    /** The `rev` the last R2 read answered, or before the first one the first R1/R3 answer's (null: none yet). */
    let lastRev: string | null = null;
    /** How many changes were told so far: what was read before one may differ from the server's state. */
    let changes = 0;
    /** The `rev`s R1/R3 answers were drawn at since the last R2 answer (the next one is checked against each). */
    const drawnRevs = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let due = 0;
    let failures = 0;
    /** The pace the last good R2 answer asked for (ms), or null before one. */
    let pace: number | null = null;
    let reading = false;
    let hurryUntil = 0;
    /** Bumped by a reset: the read it interrupted must not clear the new session's `reading`. */
    let generation = 0;

    /** Seconds from an answer's `next`, as ms within the accepted range; null when it has none. */
    function nextMs(next: number | null | undefined): number | null {
        if (typeof next !== 'number' || !Number.isFinite(next) || next <= 0) return null;
        return Math.min(timing.maxNext, Math.max(timing.minNext, Math.round(next * 1000)));
    }

    /**
     * Whether a surface follows `rev` now, or has a read of its own out (it may want `rev` again once that read is
     * answered, and nothing else would restart the poller then).
     */
    function wanted(): boolean {
        if (!gates.active()) return false;
        return [...listeners.values()].some(follows);
    }

    function follows(listener: RevListener): boolean {
        try { return listener.wanted() || listener.busy?.() === true; } catch (error) {
            console.warn(LOG, 'a surface failed to say what it follows:', error);
            return false;
        }
    }

    /** Asks `rev` again in `wait` ms, or sooner when already due sooner. */
    function schedule(wait: number): void {
        const at = Date.now() + Math.max(0, wait);
        if (timer !== undefined && due <= at) return;
        clearTimeout(timer);
        due = at;
        timer = setTimeout(() => { timer = undefined; void readRev(); }, Math.max(0, wait));
    }

    function announce(rev: string): void {
        for (const listener of [...listeners.values()].filter(follows)) {
            try { listener.changed(rev); } catch (error) { console.warn(LOG, 'a surface failed to follow a change:', error); }
        }
    }

    function answered({ rev, next }: RevAnswer): void {
        failures = 0;
        // A change since the last R2 answer, or an R1/R3 answer drawn at another rev since.
        const changed = lastRev !== null && (rev !== lastRev || [...drawnRevs].some(drawn => drawn !== rev));
        lastRev = rev;
        drawnRevs.clear();
        pace = nextMs(next);
        if (changed) {
            changes++;
            announce(rev);
        }
        if (!wanted()) return;
        const wait = pace ?? timing.fallbackNext;
        schedule(Date.now() < hurryUntil ? Math.min(wait, timing.hurryNext) : wait);
    }

    /** Reads `rev` and tells every surface that follows it when it changed. */
    async function readRev(): Promise<void> {
        // A hidden tab reads nothing: showing it asks again (onVisible).
        if (reading || document.hidden || !wanted()) return;
        reading = true;
        const at = generation;
        const current = guard.responseGuard();
        let answer: Answer<RevAnswer>;
        try {
            answer = await fetchRev();
        } finally {
            if (at === generation) reading = false;
        }
        if (!current()) return;
        if (answer.outcome === 'ok') {
            answered(answer.data);
            return;
        }
        if (answer.outcome !== 'unavailable') return; // disabled: everything stopped
        failures++;
        const retry = timing.revRetry[Math.min(failures, timing.revRetry.length) - 1] ?? timing.fallbackNext;
        if (wanted()) schedule(retry);
    }

    /**
     * A surface has something to follow now: `rev` is asked within `wait` ms (default: the pace of the last answer).
     * Whether anyone still wants it is checked then, so a surface may call this before it settles. A poll that found
     * nobody wanting `rev` stopped the poller, so a surface that starts following again calls this.
     */
    function kickRev(wait?: number | null): void {
        if (gates.active()) schedule(wait ?? pace ?? timing.fallbackNext);
    }

    return {
        nextMs, readRev, kickRev,
        lastRev: (): string | null => lastRev,
        changes: (): number => changes,
        /** Follows `rev` for a surface (one listener per name); the result ends it. */
        watchRev(name: string, listener: RevListener): () => void {
            listeners.set(name, listener);
            return () => { if (listeners.get(name) === listener) listeners.delete(name); };
        },
        /**
         * Notes the `rev` an R1/R3 answer was drawn at; the first one of a sign-in is held until R2 answers. Neither
         * the order requests were made in nor the order answers land in tells which of two `rev`s is newer (the API
         * client's lanes reorder requests, the server reads `rev` when it serves each, and `rev` is opaque). So the
         * next R2 answer is compared with every `rev` drawn since the last one: whichever was older, a surface drew
         * something that may differ from the server's state, and every surface reads again.
         */
        noteRev(rev: string | null): void {
            if (!rev) return;
            lastRev ??= rev;
            drawnRevs.add(rev);
        },
        /** An item-menu write may have started a download: `rev` is asked every `hurryNext` ms for `hurryFor` ms. */
        hurry(): void {
            hurryUntil = Date.now() + timing.hurryFor;
            kickRev(timing.hurryNext);
        },
        /** The tab is shown again. */
        onVisible(): void { if (listeners.size) schedule(0); },
        /** Another user or server: nothing of the last one's counts, and nothing is asked until a surface follows. */
        reset(): void {
            generation++;
            lastRev = null;
            drawnRevs.clear();
            reading = false;
            failures = 0;
            pace = null;
            clearTimeout(timer);
            timer = undefined;
            due = 0;
            hurryUntil = 0;
        },
    };
}
