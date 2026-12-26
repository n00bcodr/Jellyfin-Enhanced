import type { PollTiming } from '../runtime';

export interface PollerOptions {
    /** Read at each use. */
    timing(): PollTiming;
    canPoll(): boolean;
    /** One read; never rejects. True when the whole view must be loaded again, which ends this round of polls. */
    poll(signal: AbortSignal): Promise<boolean>;
    reload(): void;
}

/**
 * Reads something again and again, one read at a time: only while the page is visible, and only so many times until
 * something new is expected. A read that was replaced or stopped is aborted, and what comes of it is ignored.
 */
export function createPoller(options: PollerOptions) {
    let enabled = false;
    let left = options.timing().maxPolls;
    let timer: number | undefined;
    let running: AbortController | null = null;

    const ready = (): boolean => enabled && left > 0 && document.visibilityState === 'visible' && options.canPoll();
    function pause(): void {
        window.clearTimeout(timer);
        running?.abort();
        running = null;
    }
    function schedule(ms: number): void {
        window.clearTimeout(timer);
        if (ready()) timer = window.setTimeout(() => { void run(); }, ms);
    }
    async function run(): Promise<void> {
        if (!ready()) return;
        left -= 1;
        const mine = new AbortController();
        running = mine;
        const reload = await options.poll(mine.signal);
        if (running !== mine) return;
        running = null;
        if (reload) options.reload(); else schedule(options.timing().pollMs);
    }
    /** A hidden page stops the reads; shown again, it reads at once. */
    function onVisibility(): void {
        if (document.visibilityState !== 'visible') pause();
        else if (!running) schedule(0);
    }
    document.addEventListener('visibilitychange', onVisibility);
    return {
        /** Begin, with the first read after the usual interval. */
        start(): void { enabled = true; schedule(options.timing().pollMs); },
        stop(): void { enabled = false; pause(); },
        refill(): void { left = options.timing().maxPolls; },
        /** Something new is expected: read at once, with the full number of reads left. */
        expectNews(): void {
            pause();
            left = options.timing().maxPolls;
            enabled = true;
            schedule(0);
        },
        dispose(): void {
            enabled = false;
            pause();
            document.removeEventListener('visibilitychange', onVisibility);
        },
    };
}
