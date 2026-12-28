import type { ArrSearchHost } from '../host';
import type { ArrContext, StatusAnswer } from '../types';
import type { Calls } from './calls';
import type { Gates } from './gates';

/** How long an answer counts as just read. No longer: Sonarr and Radarr go on by themselves, a finished download is a file. */
const FRESH_MS = 10_000;

interface Read<T> { readonly answer: Promise<T>; until: number }
/** What is known of one item: the one last pointed at, or whose window was open last. */
interface Known { readonly itemId: string; readonly epoch: number; context?: Read<ArrContext> | undefined; status?: Read<StatusAnswer> | undefined }

const isTracked = (context: ArrContext): boolean => !!context.service && context.hasIdentity && context.serviceConfigured && context.targets.length > 0;
/** What a window was told is missing may be put right by the next time. */
const isWhole = (context: ArrContext): boolean => isTracked(context) && context.resolutionComplete && !context.errors.length;

/**
 * The first reads of the Manage and Interactive Search windows. They start while the pointer or the focus is still on the
 * row that opens the window, so it opens complete. Every later read of an open window goes to the server (calls.ts).
 */
export function createOpening(JE: ArrSearchHost, gates: Gates, calls: Pick<Calls, 'fetchContext' | 'fetchStatus'>) {
    let known: Known | null = null;
    /** What is known of this item for the user signed in now. */
    function of(itemId: string): Known {
        if (known?.itemId !== itemId || !gates.isCurrent(known.epoch)) known = { itemId, epoch: gates.epoch() };
        return known;
    }
    const usable = <T>(read: Read<T> | undefined): Read<T> | undefined => (read && Date.now() < read.until ? read : undefined);
    /** Whoever comes while it is out waits for it, however slow the service is. */
    function started<T>(answer: Promise<T>, gone: () => void, keeps: (value: T) => boolean = () => true): Read<T> {
        const read: Read<T> = { answer, until: Infinity };
        // A failure is not shown: the window asks again, and says what it gets.
        answer.then(value => { if (keeps(value)) read.until = Date.now() + FRESH_MS; else gone(); }, gone);
        return read;
    }

    function readContext(item: Known, signal?: AbortSignal): Promise<ArrContext> {
        const read = started(calls.fetchContext(item.itemId, signal), () => { if (item.context === read) item.context = undefined; },
            context => !signal || isWhole(context));
        item.context = read;
        return read.answer;
    }
    /**
     * What was read before is old: something was sent to Sonarr or Radarr, or the settings changed. A read that is still out
     * began before that as well, so nobody joins it any more.
     */
    function forgetOpening(): void {
        known = null;
        JE.core.api?.manager?.clearCacheMatching?.('/arr/search/');
    }
    JE.live?.feature({ name: 'arr-search-opening', config: ['ArrSearchEnabled', 'ArrSearchManageEnabled', 'SonarrInstances', 'RadarrInstances'], answers: true, apply: forgetOpening });

    return {
        /** The user is about to open a window for this item; Manage shows the download queue as well. */
        aboutToOpen(itemId: string, withQueue: boolean): void {
            const item = of(itemId);
            if (!usable(item.context)) void readContext(item);
            if (!withQueue || usable(item.status)) return;
            const read = started(calls.fetchStatus(itemId), () => { if (item.status === read) item.status = undefined; });
            item.status = read;
        },
        /** The context a window opens with. */
        openingContext(itemId: string, signal: AbortSignal): Promise<ArrContext> {
            const item = of(itemId), read = usable(item.context);
            if (!read) return readContext(item, signal);
            // Asked for on the way here: when something is missing, it is for this window alone.
            read.answer.then(context => { if (!isWhole(context) && item.context === read) item.context = undefined; }, () => { /* the window says so */ });
            return read.answer;
        },
        /** The queue a window opens with. It moves on, so it is handed out once. */
        openingStatus(itemId: string, signal: AbortSignal): Promise<StatusAnswer> {
            const item = of(itemId), read = usable(item.status);
            item.status = undefined;
            return read?.answer ?? calls.fetchStatus(itemId, signal);
        },
        forgetOpening,
    };
}
export type Opening = ReturnType<typeof createOpening>;
