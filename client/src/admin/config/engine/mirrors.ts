import type { MountLifecycle } from './lifecycle';
import { MIRROR } from './schema';

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const isFormField = (element: Element): element is Field =>
    element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement;

type Pair<T extends HTMLElement> = { readonly source: T; readonly mirror: T };

const copies = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('[id$="' + MIRROR + '"]'));
const sourceOf = (mirror: Element): HTMLElement | null => document.getElementById(mirror.id.slice(0, -MIRROR.length));

/** The copied fields of the last mount, which draws all of them. */
let fields: Array<Pair<Field>> = [];

function copyOptions(source: HTMLSelectElement, mirror: Field): void {
    if (mirror.innerHTML !== source.innerHTML) mirror.innerHTML = source.innerHTML;
}

function copyValue({ source, mirror }: Pair<Field>): void {
    if (mirror instanceof HTMLInputElement && mirror.type === 'checkbox') {
        if (source instanceof HTMLInputElement) mirror.checked = source.checked;
    } else {
        // A list that was filled in this very step has not told its observer yet, and a value it does not offer cannot be set.
        if (source instanceof HTMLSelectElement && mirror instanceof HTMLSelectElement && mirror.options.length !== source.options.length) copyOptions(source, mirror);
        if (mirror.value !== source.value) mirror.value = source.value;
    }
    if (mirror.disabled !== source.disabled) mirror.disabled = source.disabled;
}

function copyLeaf({ source, mirror }: Pair<HTMLElement>): void {
    // Parts of its own have copies of their own; those of a button (its icon, its label) belong to it.
    const button = mirror instanceof HTMLButtonElement && source instanceof HTMLButtonElement;
    if (mirror.children.length && !button) return;
    if (button && mirror.disabled !== source.disabled) mirror.disabled = source.disabled;
    if (mirror.className !== source.className) mirror.className = source.className;
    if (mirror.style.cssText !== source.style.cssText) mirror.style.cssText = source.style.cssText;
    const html = source.innerHTML.replace(/\sid="[^"]*"/g, '');
    if (mirror.innerHTML !== html) mirror.innerHTML = html;
}

/**
 * A field's value can change without an event (the page loads values straight in), so values are copied across now and
 * then. Everything else about an original is markup, which its observer below follows as it changes.
 */
export function syncMirrors(): void {
    fields.forEach(copyValue);
}

export function wireMirrors(lifecycle: MountLifecycle): void {
    const { signal } = lifecycle;
    const mine: Array<Pair<Field>> = [];
    fields = mine;
    // The view it belongs to may be gone long before another one is opened.
    lifecycle.onDispose(() => { if (fields === mine) fields = []; });
    copies().forEach(mirror => {
        const source = sourceOf(mirror);
        if (!source) return;
        if (isFormField(mirror)) {
            if (!isFormField(source)) return;
            const pair = { source, mirror };
            mine.push(pair);
            const toSource = (event: Event): void => {
                if (mirror instanceof HTMLInputElement && mirror.type === 'checkbox') {
                    if (source instanceof HTMLInputElement) source.checked = mirror.checked;
                } else {
                    source.value = mirror.value;
                }
                source.dispatchEvent(new Event(event.type, { bubbles: true }));
            };
            mirror.addEventListener('input', toSource, { signal });
            mirror.addEventListener('change', toSource, { signal });
            const toMirror = (): void => copyValue(pair);
            source.addEventListener('input', toMirror, { signal });
            source.addEventListener('change', toMirror, { signal });
            if (source instanceof HTMLSelectElement) {
                const follow = (): void => { copyOptions(source, mirror); copyValue(pair); };
                lifecycle.track(new MutationObserver(follow)).observe(source, { childList: true, characterData: true, subtree: true });
                follow();
            }
        } else {
            if (mirror.tagName === 'BUTTON') mirror.addEventListener('click', () => source.click(), { signal });
            const pair = { source, mirror };
            lifecycle.track(new MutationObserver(() => copyLeaf(pair))).observe(source, { attributes: true, childList: true, characterData: true, subtree: true });
            copyLeaf(pair);
        }
    });
    syncMirrors();
}
