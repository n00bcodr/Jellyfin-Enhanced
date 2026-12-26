import { read } from '../../host/bootstrap-pages-host';
import { countBundleModule } from '../../host/component-groups-host';
import { afterThisFrame, type FirstView } from './first-view';
import { addressOf } from './script-tag';

// Pacing. Running the component modules and starting their features costs main-thread time. As one task, or as
// slices competing on equal terms, it lands while jellyfin-web renders its first view and delays
// it by that much. So at boot a slice runs only in time the browser has left over, until that view is on the
// screen (first-view.ts), and then as fast as slices follow one another. Slices stay
// short, so a task that becomes pending mid-slice, such as a chunk arriving on a cold load or a press, waits
// only a few milliseconds. A group loaded later because the user went to its page waits for idle time with a
// limit, so the new view is drawn first; one loaded because something was asked for directly
// (the settings panel, a shortcut) keeps the short slices but does not wait for idle time.
const BUNDLE_RUN_BUDGET_MS = 10;
// Once the first view is there nothing is waiting for the main thread but a press, and every slice brings a frame that styles
// what it added: few slices, each as long as a press can wait unnoticed.
const AFTER_VIEW_BUDGET_MS = 50;
export const BUNDLE_IDLE_TIMEOUT_MS = 100;
// A phone drawing a view is never idle: each slice would wait out the timeout and then queue behind a long task of
// jellyfin-web, for seconds in all, with none of JE's page there. After this long the rest of a run goes in one slice.
const BUNDLE_RUN_LIMIT_MS = 300;

/** Drop "//" note entries from the manifest; null when it is not a usable manifest. */
export function filterComponentManifest(manifest: unknown): string[] | null {
    if (!Array.isArray(manifest)) return null;
    const scripts = manifest
        .filter((entry): entry is string => typeof entry === 'string')
        .map(entry => entry.trim())
        .filter(entry => entry && !entry.startsWith('//'));
    return scripts.length ? scripts : null;
}

/** Attempts at the manifest request, and the wait between them. */
const MANIFEST_ATTEMPTS = 2;
const MANIFEST_RETRY_DELAY_MS = 1000;

/**
 * Bootstrap's list when available, else the embedded manifest. A failed request is retried once; if
 * that fails too it throws, since an empty list would load no feature at all.
 */
export async function getComponentScriptList(fromBootstrap: unknown): Promise<string[]> {
    const fromPayload = filterComponentManifest(fromBootstrap);
    if (fromPayload) return fromPayload;
    let lastError: unknown;
    for (let attempt = 1; attempt <= MANIFEST_ATTEMPTS; attempt++) {
        if (attempt > 1) await new Promise(resolve => setTimeout(resolve, MANIFEST_RETRY_DELAY_MS));
        try {
            const manifest = await read(addressOf('component-scripts.json'));
            const scripts = filterComponentManifest(manifest);
            if (scripts) return scripts;
            lastError = new Error('Manifest is empty or malformed');
        } catch (error) {
            lastError = error;
        }
        if (attempt < MANIFEST_ATTEMPTS) console.warn('🪼 Jellyfin Enhanced: Could not load the component-script manifest; retrying.', lastError);
    }
    // ApiClient.ajax rejects with the fetch Response itself: name its status, not "[object Response]".
    const status = typeof lastError === 'object' && lastError !== null && 'status' in lastError ? lastError.status : undefined;
    const reason = lastError instanceof Error ? lastError.message : typeof status === 'number' ? `HTTP ${status}` : String(lastError);
    throw new Error(`Could not load the component-script manifest: ${reason}`);
}

/**
 * Yield as a macrotask that queues behind everything already pending (unlike
 * scheduler.yield), so jellyfin-web's own tasks run between module slices.
 */
const yieldToEventLoop = (): Promise<null> => new Promise(resolve => { afterThisFrame(() => { resolve(null); }); });

/** Wait for browser idle, capped by the timeout; null where requestIdleCallback is unavailable. */
export function waitForIdle(timeoutMs: number): Promise<IdleDeadline | null> {
    if (typeof requestIdleCallback === 'function') {
        return new Promise(resolve => { requestIdleCallback(resolve, { timeout: timeoutMs }); });
    }
    return yieldToEventLoop();
}

/**
 * Time the browser has left over while jellyfin-web builds its first view, however long it takes to come; without delay
 * once that view is on the screen. (A browser that does not tell when it is idle has none to give before.)
 */
function waitForSpareTime(view: FirstView): Promise<IdleDeadline | null> {
    if (view.shown()) return yieldToEventLoop();
    const shown = view.whenShown.then(() => null);
    return typeof requestIdleCallback === 'function' ? Promise.race([shown, new Promise<IdleDeadline>(resolve => { requestIdleCallback(resolve); })]) : shown;
}

/** How a run is cut into slices: what each of them waits for, and after how long the rest goes in one (never, unless given). */
interface Pacing { next(): Promise<IdleDeadline | null>; budgetMs?(): number; limitMs?: number }

/** Run steps in order, in short slices (see the pacing notes above). A step that throws ends the run. */
async function runPaced(steps: readonly (() => void)[], { next, budgetMs = () => BUNDLE_RUN_BUDGET_MS, limitMs = Infinity }: Pacing): Promise<void> {
    const runStart = performance.now();
    let deadline = await next();
    let sliceStart = performance.now();
    for (const [index, run] of steps.entries()) {
        run();
        if (index + 1 >= steps.length) break;
        // End the slice when its budget is spent or the idle period is over. A callback run
        // by the timeout reports no idle time, so it gets the full budget and always progresses.
        const budgetSpent = performance.now() - sliceStart >= budgetMs();
        const idleOver = !!deadline && !deadline.didTimeout && deadline.timeRemaining() < 1;
        if ((budgetSpent || idleOver) && performance.now() - runStart < limitMs) {
            deadline = await next();
            sliceStart = performance.now();
        }
    }
}

/** Run steps of the boot beside jellyfin-web's first view. */
export const runBesideView = (steps: readonly (() => void)[], view: FirstView): Promise<void> =>
    runPaced(steps, { next: () => waitForSpareTime(view), budgetMs: () => (view.shown() ? AFTER_VIEW_BUDGET_MS : BUNDLE_RUN_BUDGET_MS) });

/** One entry of a run: a module's function, or a step of the loader's own (not counted as a module). */
export interface RunStep { run: () => void; name: string; loaderStep?: boolean }

/**
 * Run module functions in order. A module that throws is logged and rethrown asynchronously, so it still surfaces as an
 * uncaught error like a throwing script, and the run continues. At boot they run beside the first `view`. Without one `idle`
 * is asked before each slice whether to wait for browser idle time (boot, and a page the user went to) instead of only yielding: a
 * prefetch someone has started waiting for, or a page opened meanwhile, stops waiting for it.
 */
export function runBundleModules(steps: readonly RunStep[], idle: () => boolean, view: FirstView | null): Promise<void> {
    const runs = steps.map((step, index) => () => {
        try {
            step.run();
        } catch (error) {
            console.error(`🪼 Jellyfin Enhanced: Module '${step.name || `#${index + 1}`}' threw while loading; continuing with the next module.`, error);
            setTimeout(() => { throw error; }, 0);
        }
        if (!step.loaderStep) countBundleModule();
    });
    if (view) return runBesideView(runs, view);
    return runPaced(runs, { next: () => (idle() ? waitForIdle(BUNDLE_IDLE_TIMEOUT_MS) : yieldToEventLoop()), limitMs: BUNDLE_RUN_LIMIT_MS });
}
