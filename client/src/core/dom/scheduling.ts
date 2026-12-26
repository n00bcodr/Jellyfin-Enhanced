/** Timer ownership is per runtime instance, never module-global across IIFEs. */
export interface PaintClock {
    setTimeout(callback: () => void, delay: number): number;
    clearTimeout(id: number): void;
    requestFrame(callback: () => void): number;
    cancelFrame(id: number): void;
    report(context: string, error: unknown): void;
}
/** Coalesce callers into one frame/timer pair; hidden tabs still drain after 250ms. */
export function createPaintQueue(clock: PaintClock) {
    let queue: Array<() => void> = [];
    let scheduled = false;
    return (callback: () => void): void => {
        queue.push(callback);
        if (scheduled) return;
        scheduled = true;
        let done = false;
        let afterFrame: number | undefined;
        const run = () => {
            if (done) return;
            done = true;
            clock.clearTimeout(fallback);
            clock.cancelFrame(frame);
            if (afterFrame !== undefined) clock.clearTimeout(afterFrame);
            scheduled = false;
            const batch = queue;
            queue = [];
            for (const fn of batch) {
                try { fn(); } catch (error) { clock.report('Error in afterNextPaint callback:', error); }
            }
        };
        const fallback = clock.setTimeout(run, 250);
        const frame = clock.requestFrame(() => { if (!done) afterFrame = clock.setTimeout(run, 0); });
    };
}

export interface Subscription<Record> {
    callback(records: Record[]): void;
    priority: number;
    /** Hears only what changed outside cards, and nothing of a batch that touched cards alone (runtime.ts BodyOptions). */
    outsideCards: boolean;
}
/**
 * Pure dispatch state: snapshot membership, replacement identity and teardown epoch.
 * @param isCardChange - Whether a record is about cards alone. Asked once per record, for all subscribers together.
 */
export function createBodyDispatch<Record>(afterPaint: (callback: () => void) => void,
    report: (id: string, error: unknown) => void, isCardChange: (record: Record) => boolean) {
    const subscribers = new Map<string, Subscription<Record>>();
    let pending: Record[] = [];
    /** The part of `pending` that is not about cards, for the subscribers that hear only that. */
    let pendingOutside: Record[] = [];
    let starts = new Map<Subscription<Record>, number>();
    let scheduled = false;
    let generation = 0;
    const invoke = (id: string, sub: Subscription<Record>, records: Record[]) => {
        try { sub.callback(records); } catch (error) { report(id, error); }
    };
    const reset = () => { generation++; pending = []; pendingOutside = []; starts.clear(); scheduled = false; };
    return {
        subscribers,
        reset,
        /** The records waiting for the next flush to the priority-0 subscribers, oldest first. A copy, so reading it changes nothing. */
        waiting: (): Record[] => pending.slice(),
        dispatch(records: Record[]) {
            const epoch = generation;
            const snapshot = [...subscribers].sort((a, b) => b[1].priority - a[1].priority);
            const outside = snapshot.some(([, sub]) => sub.outsideCards) ? records.filter(record => !isCardChange(record)) : [];
            for (const [id, sub] of snapshot) {
                if (epoch !== generation) return;
                if (subscribers.get(id) !== sub) continue;
                if (sub.outsideCards && outside.length === 0) continue;
                if (sub.priority > 0) invoke(id, sub, sub.outsideCards ? outside : records);
                else {
                    // Keep one mutation buffer for the multiplexed observer. A new
                    // subscription only sees the suffix captured during its lifetime.
                    if (!starts.has(sub)) starts.set(sub, (sub.outsideCards ? pendingOutside : pending).length);
                }
            }
            if (epoch !== generation || starts.size === 0) return;
            for (const record of records) pending.push(record);
            for (const record of outside) pendingOutside.push(record);
            if (scheduled) return;
            scheduled = true;
            afterPaint(() => {
                if (epoch !== generation) return;
                scheduled = false;
                const all = pending, outside = pendingOutside;
                const offsets = starts;
                pending = [];
                pendingOutside = [];
                starts = new Map();
                for (const [id, sub] of [...subscribers].sort((a, b) => b[1].priority - a[1].priority)) {
                    if (epoch !== generation) return;
                    const start = offsets.get(sub);
                    if (subscribers.get(id) === sub && start !== undefined) {
                        const batch = sub.outsideCards ? outside : all;
                        invoke(id, sub, start === 0 ? batch : batch.slice(start));
                    }
                }
            });
        }
    };
}
