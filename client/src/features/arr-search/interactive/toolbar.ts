import type { ArrSearchHost } from '../host';
import type { ArrSearchRuntime } from '../runtime';
import type { ReleaseFilter, ReleaseSort } from './select-releases';

export interface Toolbar {
    element: HTMLElement;
    view: ReleaseFilter;
    /** The control the focus starts on: never the text field, which would open a phone's keyboard. */
    firstControl: HTMLElement;
    showRejected(): void;
    dispose(): void;
}
export interface ToolbarOptions {
    instances: readonly string[];
    filterMs: number;
    onInstance(name: string): void;
    /** The list must be drawn again for `view`. */
    onChange(): void;
}

/** The instance (when there are several), the title filter, the order, and whether rejected releases are hidden. */
export function buildToolbar(JE: ArrSearchHost, runtime: ArrSearchRuntime, options: ToolbarOptions): Toolbar {
    const view: ReleaseFilter = { filter: '', sort: 'default', hideRejected: true };
    const { el } = runtime;
    const element = el('div', 'je-as-toolbar');
    const [first] = options.instances;
    const instance = options.instances.length < 2 ? null : runtime.buildSelect({
        label: JE.t('arr_search_instance'),
        options: options.instances.map(name => ({ value: name, label: name })),
        value: first ?? null,
        onChange: name => { options.onInstance(name); },
    });
    if (instance) element.append(instance.field);

    const input = el('input', 'je-as-input');
    input.type = 'search';
    input.placeholder = JE.t('arr_search_filter_placeholder');
    input.setAttribute('aria-label', JE.t('arr_search_filter_label'));
    input.autocomplete = 'off';
    const applyFilter = runtime.debounce(() => { view.filter = input.value.trim().toLowerCase(); options.onChange(); }, options.filterMs);
    input.addEventListener('input', applyFilter);
    const filterField = el('div', 'je-as-field je-as-filter');
    filterField.append(input);

    const orders: readonly { value: ReleaseSort; label: string }[] = [
        { value: 'default', label: JE.t('arr_search_sort_default') },
        { value: 'size', label: JE.t('arr_search_sort_size') },
        { value: 'age', label: JE.t('arr_search_sort_age') },
        { value: 'seeders', label: JE.t('arr_search_sort_seeders') },
        { value: 'score', label: JE.t('arr_search_sort_score') },
    ];
    const sort = runtime.buildSelect({
        label: JE.t('arr_search_sort'), options: orders, value: 'default',
        onChange: value => { view.sort = orders.find(order => order.value === value)?.value ?? 'default'; options.onChange(); },
    });
    const hide = runtime.buildCheck({
        label: JE.t('arr_search_hide_rejected'),
        onChange: checked => { view.hideRejected = checked; options.onChange(); },
    });
    element.append(filterField, sort.field, hide.field);
    return {
        element, view, firstControl: instance?.select ?? sort.select,
        showRejected() {
            view.hideRejected = false;
            hide.input.checked = false;
            options.onChange();
            hide.input.focus();
        },
        dispose() { applyFilter.cancel(); },
    };
}
