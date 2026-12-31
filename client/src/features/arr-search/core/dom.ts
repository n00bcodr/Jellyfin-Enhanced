import { createCustomElement } from '../../shared/dom';
import { isIdle } from '../../shared/idle-control';
import type { ArrSearchHost } from '../host';

export interface ButtonOptions { text: string; icon?: string; primary?: boolean; ariaLabel?: string; className?: string; onClick?: (event: MouseEvent) => void }
export interface SelectOptions {
    label: string; options: readonly { value: string; label: string }[]; value?: string | null; onChange?: (value: string) => void;
}
export interface CheckOptions { label: string; checked?: boolean; isSwitch?: boolean; ariaLabel?: string; onChange?: (checked: boolean, input: HTMLInputElement) => void }

let lastId = 0;
/** An id no other element of the page has. */
export const nextId = (prefix: string): string => `${prefix}-${++lastId}`;

/** An element with a class and plain text. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}
/** A decorative icon of Jellyfin's icon font. */
export function icon(name: string): HTMLElement {
    const node = el('span', 'material-icons', name);
    node.setAttribute('aria-hidden', 'true');
    return node;
}
export function button(options: ButtonOptions): HTMLButtonElement {
    const node = el('button', ['je-as-btn', options.primary ? 'je-as-btn-primary' : '', options.className ?? ''].filter(Boolean).join(' '));
    node.type = 'button';
    if (options.icon) node.append(icon(options.icon));
    node.append(el('span', 'je-as-btn-text', options.text));
    if (options.ariaLabel) node.setAttribute('aria-label', options.ariaLabel);
    const { onClick } = options;
    if (onClick) node.addEventListener('click', event => { if (!isIdle(node)) onClick(event); });
    return node;
}
/** A centred message in place of a dialog's content. */
function message(tone: 'info' | 'error', text: string): HTMLElement {
    const box = el('div', `je-as-msg je-as-msg-${tone}`);
    box.append(icon(tone), el('span', '', text));
    const wrap = el('div', 'je-as-center');
    wrap.append(box);
    return wrap;
}
/**
 * A labelled select in Jellyfin's look. It has emby-select's class before it is attached, which is when emby-select
 * would otherwise add a label of its own. On the TV layout the dialog opens its own list for it (dialog-tv-picker.ts).
 */
export function buildSelect(options: SelectOptions): { field: HTMLElement; select: HTMLSelectElement } {
    const select = createCustomElement('select', 'emby-select');
    select.classList.add('emby-select', 'je-as-select');
    select.id = nextId('je-as-select');
    for (const { value, label } of options.options) {
        const option = el('option', '', label);
        option.value = value;
        select.append(option);
    }
    if (options.options.some(option => option.value === options.value)) select.value = options.value ?? '';
    const { onChange } = options;
    if (onChange) select.addEventListener('change', () => { onChange(select.value); });
    const label = el('label', 'je-as-field-label', options.label);
    label.htmlFor = select.id;
    const field = el('div', 'je-as-field');
    field.append(label, select);
    return { field, select };
}
/** Calls `run` once `ms` have passed without another call. */
function debounce(run: () => void, ms: number): (() => void) & { cancel(): void } {
    let timer: number | undefined;
    const cancel = (): void => { window.clearTimeout(timer); };
    return Object.assign(() => { cancel(); timer = window.setTimeout(run, ms); }, { cancel });
}

export function createDom(JE: ArrSearchHost) {
    /** A centred loading spinner. */
    function spinner(): HTMLElement {
        const ring = el('div', 'je-as-spinner');
        ring.setAttribute('role', 'status');
        ring.setAttribute('aria-label', JE.t('arr_search_loading'));
        const wrap = el('div', 'je-as-center');
        wrap.append(ring);
        return wrap;
    }
    /** A labelled checkbox, or a switch. Checked unless told otherwise. */
    function buildCheck(options: CheckOptions): { field: HTMLLabelElement; input: HTMLInputElement } {
        const input = el('input');
        input.type = 'checkbox';
        input.checked = options.checked !== false;
        if (options.isSwitch) input.setAttribute('role', 'switch');
        if (options.ariaLabel) input.setAttribute('aria-label', options.ariaLabel);
        const { onChange } = options;
        if (onChange) input.addEventListener('change', () => { onChange(input.checked, input); });
        // OK on a remote is Enter, which no browser ticks a box with.
        input.addEventListener('keydown', event => {
            if (event.key !== 'Enter' || !JE.core.ui?.isTvLayout?.()) return;
            event.preventDefault();
            if (!event.repeat) input.click();
        });
        const field = el('label', options.isSwitch ? 'je-as-switch' : 'je-as-check');
        field.append(input, el('span', '', options.label));
        return { field, input };
    }
    return { nextId, el, icon, button, message, buildSelect, buildCheck, debounce, spinner };
}
export type DialogDom = ReturnType<typeof createDom>;
