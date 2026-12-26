import { errorLine } from '../error-list';
import type { ArrSearchHost } from '../host';
import type { ArrSearchRuntime } from '../runtime';
import type { ArrTarget, Tone } from '../types';

/**
 * What came of a monitoring change. `unknown`: it may have gone through, so the switch is not turned back. `changed`:
 * the instance's settings changed since the switch was drawn, and nothing was sent.
 */
export interface MonitorOutcome { kind: 'done' | 'failed' | 'unknown' | 'changed'; text: string; tone: Tone }

/** Turn monitoring on or off on one instance, and say what came of it. Never rejects. */
export async function writeMonitored(JE: ArrSearchHost, runtime: ArrSearchRuntime, itemId: string, target: ArrTarget, wanted: boolean): Promise<MonitorOutcome> {
    const instance = target.instanceName;
    const unknown = (): MonitorOutcome => ({ kind: 'unknown', text: JE.t('arr_search_monitor_outcome_unknown', { instance }), tone: 'warning' });
    const changed = (): MonitorOutcome => ({ kind: 'changed', text: JE.t('arr_search_monitor_config_changed', { instance }), tone: 'warning' });
    try {
        const { dispatched, errors } = await runtime.setMonitored(itemId, wanted, instance, target.revision);
        if (dispatched.length) return { kind: 'done', text: wanted ? JE.t('arr_search_monitor_on') : JE.t('arr_search_monitor_off'), tone: 'success' };
        if (errors.some(error => error.outcomeUnknown)) return unknown();
        if (errors.some(runtime.isConfigurationChangedError)) return changed();
        // Nothing was sent and nothing says why: that is not a success either.
        const [first] = errors;
        return { kind: 'failed', text: (first && errorLine(first)) || JE.t('unknown_error'), tone: 'error' };
    } catch (error) {
        if (runtime.isOutcomeUnknown(error)) return unknown();
        if (runtime.isConfigurationChanged(error)) return changed();
        const { text, tone } = runtime.describeWriteError(error);
        return { kind: 'failed', text, tone };
    }
}
