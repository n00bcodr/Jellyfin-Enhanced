import { abortable, cancellation } from './cancellation';
import type { ApiDependencies } from './types';

/** How often a page being opened is looked at while it is. */
const LOOK_MS = 50;
/** An answer the page has waited for this long may be waiting for a connection. */
const PATIENCE_MS = 150;
/** What was asked for this long before a page was opened may be for it: its link had been approached. Older requests are other features'. */
const APPROACH_MS = 1000;
/** Without anything to wait for this long, the page has what it shows. */
const QUIET_MS = 1000;
/** Reads give way no longer than this, whatever the page does. */
const LONGEST_MS = 10_000;

/** A page somebody opens: its code is still on its way, it is on screen, or it has been left. */
export type OpeningPage = () => 'loading' | 'shown' | 'left';

/**
 * A browser has six connections to one server (HTTP/1.1), and a picture or an answer that takes seconds keeps one for as long.
 * Reads that only decorate what is on screen (the data of the tags, the number on a tab) give theirs to the page somebody
 * opens: for each thing the page waits for, one of them is broken off, and none is sent meanwhile. What the page has asked for
 * is in line by then, ahead of the pictures, so the connection goes to that. They are sent again once the page has its answers
 * or has been left. Where everything answers at once, nothing is broken off.
 */
export function createGiveWay(deps: ApiDependencies) {
    /** The reads on their way that can be broken off, the oldest first: that one has a connection, a later one may still wait for one. */
    const running = new Set<AbortController>();
    /** What a page may be waiting for, and whether one has been broken off for it. */
    const awaited = new Set<{ readonly since: number; helped: boolean }>();
    let held: Array<() => void> = [];
    let page: OpeningPage | null = null;
    let openedAt = 0, busyAt = 0;
    function breakOffOldest(): void {
        for (const oldest of running) { running.delete(oldest); oldest.abort(); return; }
    }
    function look(): void {
        const now = deps.now(), state = page?.() ?? 'left';
        for (const wait of awaited) {
            if (wait.helped || now - wait.since < PATIENCE_MS || wait.since < openedAt - APPROACH_MS) continue;
            wait.helped = true;
            breakOffOldest();
        }
        if (awaited.size || state === 'loading') busyAt = now;
        if (state !== 'left' && now - busyAt < QUIET_MS && now - openedAt < LONGEST_MS) { deps.setTimer(look, LOOK_MS); return; }
        page = null;
        const ready = held;
        held = [];
        for (const go of ready) go();
    }
    return {
        /** Somebody waits for something that has just been asked for. Returns what to call when it is there. */
        awaits(): () => void {
            const wait = { since: deps.now(), helped: false };
            awaited.add(wait);
            return () => { awaited.delete(wait); };
        },
        pageOpens(opened: OpeningPage): void {
            if (!page) deps.setTimer(look, LOOK_MS);
            page = opened;
            openedAt = busyAt = deps.now();
        },
        /** Sends a read that gives way: at once, or when no page is being opened, and again if it was broken off for one. */
        async run<T>(send: (signal: AbortSignal) => Promise<T>, signal: AbortSignal): Promise<T> {
            for (;;) {
                if (page) await abortable(new Promise<void>(go => { held.push(go); }), signal);
                const own = cancellation(deps, [signal]);
                running.add(own.controller);
                try { return await send(own.signal); }
                catch (error) { if (signal.aborted || !own.controller.signal.aborted) throw error; }
                finally { running.delete(own.controller); own.dispose(); }
            }
        }
    };
}
