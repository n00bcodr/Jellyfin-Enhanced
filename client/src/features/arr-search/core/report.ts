import { LOG, type ArrSearchContext } from '../host';
import type { DialogAction, DialogHandle, DispatchError, DispatchResult, Tone } from '../types';
import type { Calls } from './calls';
import type { Errors } from './errors';
import type { Gates } from './gates';

const TOAST_MS: Readonly<Record<Tone, number>> = { info: 4000, success: 5000, warning: 6000, error: 6000 };
/** How many failed instances a report names; the rest are "+N more". */
const NAMED_FAILURES = 3;

/** Tells the administrator what came of an action: in the dialog while it is open, else in a toast. */
export function createReports(ctx: ArrSearchContext, gates: Gates, calls: Calls, errors: Errors) {
    const JE = ctx.core;

    /** A toast of plain text. With `fallback`, Jellyfin's own notification says it when toasts are off. */
    function toastText(text: string, tone: Tone = 'info', options: { fallback?: boolean } = {}): HTMLElement | null {
        const shown = JE.toast?.(JE.escapeHtml(text), TOAST_MS[tone], { failed: tone === 'warning' || tone === 'error' }) ?? null;
        if (!shown && options.fallback) ctx.peer('homeRemoval')?.showNotification?.(text, tone === 'warning' ? 'error' : tone);
        return shown;
    }

    /** Report in the open dialog, else as a toast for the same user; what a user who has left did is not shown. */
    function report(handle: DialogHandle | null, text: string, tone: Tone = 'info',
        options: { action?: DialogAction | null; epoch?: number | undefined } = {}): 'status' | 'toast' | 'dropped' {
        if (handle?.isActive()) {
            handle.setStatus(text, { tone, action: options.action ?? null });
            return 'status';
        }
        const epoch = handle ? handle.epoch : options.epoch;
        if (epoch !== undefined && !gates.isCurrent(epoch)) return 'dropped';
        toastText(text, tone, { fallback: true });
        return 'toast';
    }

    /** The first failures one by one, then how many more there are. */
    function failureList(failed: readonly DispatchError[], describe: (error: DispatchError) => string, separator: string): string {
        const lines = failed.slice(0, NAMED_FAILURES).map(describe);
        if (failed.length > NAMED_FAILURES) lines.push(JE.t('arr_search_more_failed', { count: failed.length - NAMED_FAILURES }));
        return lines.join(separator);
    }

    /**
     * Say what an automatic search did, instance by instance: how many started, where it may have started, and each
     * definite failure. A success only when every instance started, an error only when it started nowhere for certain.
     */
    function reportDispatch(result: DispatchResult, handle: DialogHandle | null = null, epoch?: number): void {
        const say = (text: string, tone: Tone): void => { report(handle, text, tone, { epoch }); };
        const count = result.dispatched.length;
        const unknown = result.errors.filter(error => error.outcomeUnknown);
        const failed = result.errors.filter(error => !error.outcomeUnknown);
        if (!count && !unknown.length) {
            if (!failed.length) { say(JE.t('arr_search_not_tracked'), 'info'); return; }
            say(`${JE.t('arr_search_none_started')}: ${failureList(failed, error => `${error.instanceName}: ${error.reason}`, '; ')}`, 'error');
            return;
        }
        if (!unknown.length && !failed.length) {
            say(gates.downloadsAvailable() ? JE.t('arr_search_started_downloads', { count }) : JE.t('arr_search_started', { count }), 'success');
            return;
        }
        const parts: string[] = [];
        if (count) parts.push(JE.t('arr_search_started', { count }));
        if (unknown.length) {
            const names = unknown.map(error => error.instanceName.trim()).filter(Boolean).join(', ');
            parts.push(names ? JE.t('arr_search_outcome_unknown_on', { instance: names }) : JE.t('arr_search_outcome_unknown'));
        }
        // An error about no one instance (a configuration error) has no name to give.
        if (failed.length) parts.push(failureList(failed, ({ instanceName, reason }) => (instanceName.trim()
            ? JE.t('arr_search_not_started_on', { instance: instanceName.trim(), reason })
            : `${JE.t('arr_search_none_started')}: ${reason}`), ' '));
        say(parts.join(' '), 'warning');
    }

    /** Search on every instance that tracks the item, and report it. Null when it failed or the user changed. */
    async function runAutoSearch(itemId: string, handle: DialogHandle | null = null): Promise<DispatchResult | null> {
        const epoch = handle ? handle.epoch : gates.epoch();
        try {
            const result = await calls.autoSearch(itemId);
            if (!gates.isCurrent(epoch)) return null;
            reportDispatch(result, handle, epoch);
            return result;
        } catch (error) {
            if (!gates.isCurrent(epoch)) return null;
            console.warn(LOG, 'search failed:', errors.failureKind(error));
            const failure = errors.describeWriteError(error);
            report(handle, failure.text, failure.tone, { epoch });
            return null;
        }
    }
    return { toast: toastText, report, reportDispatch, runAutoSearch };
}
export type Reports = ReturnType<typeof createReports>;
