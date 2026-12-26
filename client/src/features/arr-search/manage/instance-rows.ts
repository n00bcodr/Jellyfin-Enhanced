import type { ArrSearchHost } from '../host';
import type { ArrSearchRuntime } from '../runtime';
import type { ArrContext, ArrTarget } from '../types';

/** Whether an instance has every file of what the dialog is about. */
const hasAllFiles = (context: ArrContext, target: ArrTarget): boolean => context.kind === 'movie' || context.kind === 'episode'
    || (target.episodeCount !== null && target.episodeFileCount !== null && target.episodeFileCount >= target.episodeCount);

/** An instance that tracks the item: its name, what it has on disk, and its Monitored switch. */
export function targetRow(JE: ArrSearchHost, runtime: ArrSearchRuntime, context: ArrContext, target: ArrTarget,
    onChange: (wanted: boolean, input: HTMLInputElement) => void): { row: HTMLElement; input: HTMLInputElement } {
    const { el } = runtime;
    const name = el('div', 'je-as-target-name');
    name.append(el('span', '', target.instanceName));
    const files = runtime.targetFileLabel(context.kind, target);
    if (files) name.append(el('span', hasAllFiles(context, target) ? 'je-as-badge je-as-badge-ok' : 'je-as-badge', files));
    const { field, input } = runtime.buildCheck({
        label: runtime.monitorScopeLabel(context.kind), checked: target.monitored, isSwitch: true,
        ariaLabel: JE.t('arr_search_monitored_in', { instance: target.instanceName }), onChange,
    });
    const row = el('div', 'je-as-target');
    row.append(name, field);
    return { row, input };
}

/** An instance the movie or series can be added to. */
export function addableRow(JE: ArrSearchHost, runtime: ArrSearchRuntime, instanceName: string, onAdd: () => void): HTMLElement {
    const row = runtime.el('div', 'je-as-target');
    row.append(runtime.el('div', 'je-as-target-name', instanceName), runtime.button({
        text: JE.t('arr_search_add'), icon: 'add', ariaLabel: JE.t('arr_search_add_to_named', { name: instanceName }), onClick: onAdd,
    }));
    return row;
}
