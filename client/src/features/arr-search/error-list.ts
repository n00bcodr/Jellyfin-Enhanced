import type { ArrSearchRuntime } from './runtime';
import type { InstanceError } from './types';

/** "{instance}: {reason}", or just the reason when it is about no one instance. */
export function errorLine(error: Pick<InstanceError, 'instanceName' | 'reason'>): string {
    const name = error.instanceName.trim();
    return name ? `${name}: ${error.reason}` : error.reason;
}

/** One dim line per instance error; nothing when there is none. */
export function errorList(runtime: ArrSearchRuntime, errors: readonly InstanceError[]): HTMLElement[] {
    if (!errors.length) return [];
    const list = runtime.el('div', 'je-as-errors');
    for (const error of errors) list.append(runtime.el('div', '', errorLine(error)));
    return [list];
}
