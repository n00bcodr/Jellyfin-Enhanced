import type { ElementAttributes } from './types';
import { splitSigns } from '../domain/signs';

/** Checked views of the page's elements. A guard returns null (as*) or throws (need*) for anything else. */
export type FormControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement;

function missing(kind: string, element: Element | null): Error {
    return new TypeError(element ? `Expected ${kind}, found <${element.tagName.toLowerCase()}>` : `Expected ${kind}, found nothing`);
}

function guard<T extends Element>(test: (element: Element) => element is T, kind: string) {
    return {
        as: (element: Element | null): T | null => (element && test(element) ? element : null),
        need: (element: Element | null): T => {
            if (element && test(element)) return element;
            throw missing(kind, element);
        },
    };
}

const html = guard((e): e is HTMLElement => e instanceof HTMLElement, 'an HTML element');
const input = guard((e): e is HTMLInputElement => e instanceof HTMLInputElement, 'an input');
const select = guard((e): e is HTMLSelectElement => e instanceof HTMLSelectElement, 'a select');
const anchor = guard((e): e is HTMLAnchorElement => e instanceof HTMLAnchorElement, 'a link');
const image = guard((e): e is HTMLImageElement => e instanceof HTMLImageElement, 'an image');
const control = guard((e): e is FormControl => e instanceof HTMLInputElement || e instanceof HTMLSelectElement
    || e instanceof HTMLTextAreaElement || e instanceof HTMLButtonElement, 'a form control');

export const asHtml = html.as;
export const needHtml = html.need;
export const asInput = input.as;
export const needInput = input.need;
export const asSelect = select.as;
export const needSelect = select.need;
export const asAnchor = anchor.as;
export const asImg = image.as;
export const asControl = control.as;
export const needControl = control.need;

// A pass goes over every setting whenever one of them changes, and nearly all of them stay as they are. These write a value
// only where it differs: writing the same one again costs as much as a new one.

export function setDisabled(control: FormControl, disabled: boolean): void {
    if (control.disabled !== disabled) control.disabled = disabled;
}

/** Gives a button back after its work, unless a switch holds it by now (data-dep-disabled, page/dependencies.ts). */
export function release(button: FormControl): void {
    button.disabled = button.hasAttribute('data-dep-disabled');
}

export function setClass(element: Element, name: string, on: boolean): void {
    if (element.classList.contains(name) !== on) element.classList.toggle(name, on);
}

export function setStyle(element: HTMLElement, name: 'cursor' | 'display' | 'opacity', value: string): void {
    if (element.style[name] !== value) element.style[name] = value;
}

/** The nearest ancestor of an event's target matching a selector. */
export function closestTo(event: Event, selector: string): HTMLElement | null {
    return event.target instanceof Element ? asHtml(event.target.closest(selector)) : null;
}

/** An element's visible label: its text without the Material icon ligature names, which read as raw words, and without a "New in v…" badge. */
export function plainLabel(element: Element): string {
    const clone = element.cloneNode(true);
    if (!(clone instanceof Element)) return '';
    clone.querySelectorAll('i.material-icons, img, .je-new-badge').forEach(icon => icon.remove());
    return (clone.textContent ?? '').trim();
}

/** A Material icon, which says nothing to a screen reader. */
export function materialIcon(name: string): HTMLElement {
    const icon = document.createElement('i');
    icon.className = 'material-icons';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = name;
    return icon;
}

/** Every form control under a root, in document order. */
export function formControls(root: ParentNode): Array<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement> {
    return Array.from(root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea'));
}

/** Whether a control holds a checked state rather than a value. */
export function isCheckable(control: Element): control is HTMLInputElement {
    return control instanceof HTMLInputElement && (control.type === 'checkbox' || control.type === 'radio');
}

/** Whether an element is a box somebody types in. */
export function isTextBox(element: Element | null): element is HTMLInputElement | HTMLTextAreaElement {
    return element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && !isCheckable(element));
}

/** The JSON object a CustomEvent carries, empty for anything else. */
export function eventDetail(event: Event): { [key: string]: unknown } {
    if (!(event instanceof CustomEvent)) return {};
    const detail: unknown = event.detail;
    return typeof detail === 'object' && detail !== null ? { ...detail } : {};
}

/** A new element with these attributes (`textContent` and `className` set the property) and children. */
export function createEl<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: ElementAttributes = {}, children: readonly (Node | null | undefined)[] = []): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);
    for (const [name, raw] of Object.entries(attrs)) {
        if (raw === undefined) continue;
        const value = String(raw);
        if (name === 'textContent') element.textContent = value;
        else if (name === 'className') element.className = value;
        else element.setAttribute(name, value);
    }
    for (const child of children) if (child) element.appendChild(child);
    return element;
}

/** Shows a text with its signs in spans. The same text is left alone: a screen reader would read it out again. */
export function showText(element: HTMLElement, text: string): void {
    if (element.textContent === text) return;
    element.replaceChildren(...splitSigns(text).map((part, index) => {
        if (index % 2 === 0) return part;
        const sign = document.createElement('span');
        sign.className = 'je-sign';
        sign.textContent = part;
        return sign;
    }));
}
