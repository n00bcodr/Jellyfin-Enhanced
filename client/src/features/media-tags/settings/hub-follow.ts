/**
 * The open Media Tags section takes over settings that were not set with its own controls: an import, a preset, their
 * Undo. What a section built now would show is read from its markup, and the controls that stand there are set to it:
 * nothing is built or wired again, so the place, the open rows, the focus and typed text stay. What redraws itself from
 * the settings (summaries, positions, limits, shapes, looks) is left to je:tag-layout-changed.
 */
import { queryElements, setDisabled } from '../../shared/dom';

/** Controls without an id: what names them, together with the row they stand in. */
const NAMES = ['data-language-key', 'data-rating-source', 'data-rating-minimum', 'data-rating-color', 'data-rating-move', 'data-je-scope-follow'];
const STEPS = ['je-cat-up', 'je-cat-down'];
/** Rows whose order is a setting. */
const ROWS = '[data-cat-key], [data-source]';
/** These draw themselves from the settings. */
const OWN = '.je-language-priority, .je-mth-shapes';

const rowOf = (row: Element | null): string => row ? row.getAttribute('data-cat-key') ?? row.getAttribute('data-source') ?? '' : '';

/** What a control is called in every drawing of the section; '' for one that shows no setting. */
function nameOf(control: Element): string {
    if (control instanceof HTMLInputElement && control.type === 'radio') return `${control.name}=${control.value}`;
    if (control.id && !(control instanceof HTMLButtonElement)) return `#${control.id}`;
    const name = NAMES.find(attribute => control.hasAttribute(attribute));
    const own = name ? `${name}=${control.getAttribute(name)}` : STEPS.find(step => control.classList.contains(step));
    return own ? `${rowOf(control.closest(ROWS))} ${own}` : '';
}

const controlsOf = (root: ParentNode): Element[] =>
    Array.from(root.querySelectorAll('input, select, button')).filter(control => !control.closest(OWN));

const valuesOf = (list: HTMLSelectElement): string => Array.from(list.options, option => option.value).join();

/** Put the rows into the order they have now; one that is in its place is not touched, and keeps its focus. */
function order(hub: HTMLElement, now: DocumentFragment): void {
    const rows = new Map(queryElements(hub, ROWS).map(row => [rowOf(row), row]));
    for (const next of now.querySelectorAll(ROWS)) {
        const row = rows.get(rowOf(next)), list = row?.parentElement;
        if (!row || !list) continue;
        const above = next.previousElementSibling?.matches(ROWS) ? rows.get(rowOf(next.previousElementSibling)) : undefined;
        const place = above ? above.nextElementSibling : list.querySelector(ROWS);
        if (row !== place) list.insertBefore(row, place);
    }
}

/**
 * @param hub - The section on the page.
 * @param html - The markup a section built with the settings of now would have.
 * @param audioLanguage - The preferred sound language: its list comes from Jellyfin, so the markup does not name it.
 */
export function takeOver(hub: HTMLElement, html: string, audioLanguage: string): void {
    const template = document.createElement('template');
    template.innerHTML = html;
    order(hub, template.content);
    const shown = new Map(controlsOf(hub).map(control => [nameOf(control), control]));
    for (const next of controlsOf(template.content)) {
        const name = nameOf(next), control = name && shown.get(name);
        if (!control) continue;
        if (control instanceof HTMLInputElement && next instanceof HTMLInputElement) {
            if (next.type === 'radio' || next.type === 'checkbox') control.checked = next.checked;
        } else if (control instanceof HTMLSelectElement && next instanceof HTMLSelectElement) {
            const chosen = next.querySelector('option[selected]');
            if (chosen instanceof HTMLOptionElement) {
                // A lowest score that is none of the usual ones is in its list for as long as it is the chosen one.
                if (valuesOf(control) !== valuesOf(next)) control.replaceChildren(...next.childNodes);
                control.value = chosen.value;
            } else if (control.id === 'qualityTagsAudioLanguageSelect') {
                // A code that Jellyfin's list does not have is shown all the same, for as long as it is the chosen one.
                control.querySelector('[data-je-unlisted]')?.remove();
                if (!Array.from(control.options).some(option => option.value === audioLanguage)) {
                    const option = new Option(audioLanguage, audioLanguage);
                    option.setAttribute('data-je-unlisted', '');
                    control.add(option);
                }
                control.value = audioLanguage;
            }
        } else if (control instanceof HTMLButtonElement && next instanceof HTMLButtonElement) {
            setDisabled(control, next.disabled);
            control.style.removeProperty('cursor');
            control.style.removeProperty('opacity');
            const label = control.lastElementChild, text = next.lastElementChild?.textContent;
            if (label && label.textContent !== text) label.textContent = text ?? '';
        }
    }
    const policy = hub.querySelector('[data-language-priority-status]');
    if (policy) policy.textContent = template.content.querySelector('[data-language-priority-status]')?.textContent ?? '';
}
