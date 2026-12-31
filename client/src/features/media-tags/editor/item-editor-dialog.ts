import { escapeHtml as esc } from '../../../core/ui/escape-html';
import { pressOnce } from '../../../core/ui/held-key';
import type { FocusUi } from '../../shared/modal-focus';
import { closeOnBack, holdFocus } from './dialog-focus';

/** The editor's window: there from the press on, with its title, Escape and Cancel, before what it edits has been read. */
export interface EditorDialog {
    readonly backdrop: HTMLElement;
    readonly dialog: HTMLElement;
    isClosed(): boolean;
    setTitle(text: string): void;
    /** Where the form goes, in place of the empty one. */
    readonly body: HTMLElement;
    /** The form works: the first of its choices takes the focus, unless somebody has moved it. */
    ready(): void;
    /** What is to be let go when it closes. */
    onClose(clean: () => void): void;
    /** Close it (nothing is saved) and give the focus back. */
    close(): void;
}
interface DialogOptions {
    /** Unique to this dialog. */
    uid: string;
    title: string;
    /** Plain texts of the window itself. */
    words: { close: string; cancel: string; preview: string; toPreview: string; loading: string; save: string };
    /** Marks the title: this is for administrators only. */
    badge: string | null;
    /** The preview's shape, and the picture its card shows on the page. */
    shape: string;
    image: string;
    host: HTMLElement;
    light: boolean;
    ui: FocusUi | undefined;
    /** What takes the focus when it has closed. */
    returnFocus(): HTMLElement | null | undefined;
}

const text = (parent: Element, selector: string, value: string): void => {
    const element = parent.querySelector(selector);
    if (element) element.textContent = value;
};

/** What the keyboard reaches, in Tab order: nothing inside a closed disclosure, hidden, disabled or taken out of it. */
const reachable = (dialog: HTMLElement) => (): HTMLElement[] => Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex="0"]'))
    .filter((el) => !el.closest('[hidden]') && !(el.tagName !== 'SUMMARY' && el.closest('details:not([open])')) && el.tabIndex >= 0
        && !(el instanceof HTMLInputElement && el.type === 'radio' && !el.checked && dialog.querySelector(`input[name="${el.name}"]:checked`)));

export function openEditorDialog({ uid, title, words, badge, shape, image, host, light, ui, returnFocus }: DialogOptions): EditorDialog {
    const backdrop = document.createElement('div');
    backdrop.className = light ? 'je-tie-backdrop je-tie-light' : 'je-tie-backdrop';
    backdrop.innerHTML = `<div class="je-tie" role="dialog" aria-modal="true" aria-busy="true" aria-labelledby="${esc(uid)}Title" tabindex="-1">
            <div class="je-tie-head"><h3 class="je-tie-title" id="${esc(uid)}Title"><span data-tie-title></span></h3>
                <button type="button" class="je-tie-jump" data-tie-jump hidden><span class="je-tie-jump-thumb" aria-hidden="true"></span><span data-tie-jump-text></span></button>
                <button type="button" class="je-tie-close" data-tie-close><span class="material-icons" aria-hidden="true">close</span></button></div>
            <div class="je-tie-body"><div class="je-tie-side" aria-hidden="true"><div class="je-tie-card"><div class="cardBox"><div class="je-tie-scalable cardScalable"></div></div></div></div><div class="je-tie-main je-tie-waiting"></div></div>
            <div class="je-tie-foot"><p class="je-tie-status" data-tie-status role="status" aria-live="polite"></p>
                <button type="button" data-tie-close data-tie-cancel></button>
                <button type="button" class="je-tie-save" data-tie-save disabled></button></div>
        </div>`;
    // Item names and translated texts are text, including hostile markup.
    text(backdrop, '[data-tie-title]', title);
    text(backdrop, '[data-tie-jump-text]', words.preview);
    text(backdrop, '[data-tie-cancel]', words.cancel);
    text(backdrop, '[data-tie-save]', words.save);
    text(backdrop, '[data-tie-status]', words.loading);
    backdrop.querySelector('.je-tie-close')?.setAttribute('aria-label', words.close);
    backdrop.querySelector('.je-tie-jump')?.setAttribute('aria-label', words.toPreview);
    if (badge) backdrop.querySelector('.je-tie-title')?.append(Object.assign(document.createElement('span'), { className: 'je-tie-chip', textContent: badge }));
    const dialog = backdrop.firstElementChild, body = backdrop.querySelector<HTMLElement>('.je-tie-body');
    if (!(dialog instanceof HTMLElement) || !body) throw new Error('Item editor markup is incomplete');
    const waiting = body.querySelector<HTMLElement>('.je-tie-card');
    if (waiting) waiting.dataset.jeShape = shape;
    if (image) body.querySelector<HTMLElement>('.je-tie-scalable')?.style.setProperty('background-image', image);

    const cleaners: Array<() => void> = [];
    let closed = false;
    const close = (): void => {
        if (closed) return;
        closed = true;
        for (const clean of cleaners.splice(0)) clean();
        backdrop.remove();
        pressOnce();
        returnFocus()?.focus({ preventScroll: true });
    };
    dialog.addEventListener('keydown', (e) => { closeOnBack(e, close, ui); });
    backdrop.addEventListener('click', (e) => {
        if (e.target instanceof Element && e.target.closest('[data-tie-close]')) close();
    });
    window.addEventListener('hashchange', close);
    cleaners.push(() => { window.removeEventListener('hashchange', close); });
    host.appendChild(backdrop);
    cleaners.push(holdFocus(backdrop, dialog, reachable(dialog), ui, close));
    dialog.focus({ preventScroll: true });

    return {
        backdrop, dialog, body, close,
        isClosed: () => closed,
        setTitle: (value) => { text(backdrop, '[data-tie-title]', value); },
        ready() {
            dialog.removeAttribute('aria-busy');
            const focused = document.activeElement;
            if (focused !== dialog && dialog.contains(focused)) return;
            (dialog.querySelector<HTMLElement>('input:checked') ?? dialog.querySelector('input'))?.focus({ preventScroll: true });
        },
        onClose: (clean) => { cleaners.push(clean); },
    };
}
