import { normalizePathMappings, pathMappingProblems } from '../domain/path-mappings';
import { asControl, createEl } from './dom';
import type { ArrType } from './types';

const FIELD_CLASS = 'arr-instance-pathmappings';

/**
 * An instance card's Path Mappings: where Jellyfin sees this instance's media when its folders differ from the instance's
 * own (Docker volumes, a NAS share). Lines the server would ignore are named under the field as they are typed.
 */
export function createPathMappingsField(type: ArrType, value: string | undefined): HTMLElement {
    const service = type === 'sonarr' ? 'Sonarr' : 'Radarr';
    const example = type === 'sonarr' ? '/media/tv|/data/tv' : '/media/movies|/data/movies';
    const area = createEl('textarea', {
        className: `${FIELD_CLASS} jea-input`, style: 'display:block; min-height: 4em; margin-top: 0.25em;',
        placeholder: 'jellyfin_path|arr_path (one per line)', 'aria-label': `${service} path mappings`,
    });
    area.value = value ?? '';
    if (value !== undefined) area.dataset.jeStored = '';
    const error = createEl('div', { className: `fieldDescription ${FIELD_CLASS}-error`, style: 'color: var(--je-warn-text); white-space: pre-line; display: none;', 'aria-live': 'polite' });
    const showProblems = (): void => {
        const problems = pathMappingProblems(area.value);
        error.textContent = problems.join('\n');
        error.style.display = problems.length ? '' : 'none';
        if (problems.length) area.setAttribute('aria-invalid', 'true');
        else area.removeAttribute('aria-invalid');
    };
    area.addEventListener('input', showProblems);
    showProblems();
    return createEl('div', { className: 'inputContainer', style: 'margin-top: 0.5em;' }, [
        createEl('label', { className: 'inputLabel inputLabelUnfocused', textContent: 'Path Mappings (optional)' }),
        area,
        createEl('div', { className: 'fieldDescription', textContent: `Only needed when Jellyfin sees this instance's media under different folders than ${service} does. Format: jellyfin_path|arr_path, one per line, for example ${example}. Used by download progress and import pickup (Search & Manage).` }),
        error,
    ]);
}

/** What a card's Path Mappings hold now. */
export const pathMappingsIn = (card: Element): string => asControl(card.querySelector(`.${FIELD_CLASS}`))?.value ?? '';

/**
 * The card's `PathMappings` as saved. An instance stored without the property keeps doing without it while the field is
 * empty: a save takes what differs from the loaded configuration for a change made on this page, and an empty property
 * added to every older instance would overwrite an instance another tab added meanwhile.
 */
export function pathMappingsToSave(card: Element): { PathMappings?: string } {
    const mappings = normalizePathMappings(pathMappingsIn(card));
    const stored = asControl(card.querySelector(`.${FIELD_CLASS}`))?.dataset.jeStored !== undefined;
    return mappings || stored ? { PathMappings: mappings } : {};
}

/** What to tell the administrator on Apply about lines the server would ignore. */
export function pathMappingWarnings(service: string, instanceName: string, text: string): string[] {
    return pathMappingProblems(text).map(problem =>
        `${service} instance "${instanceName}", Path Mappings: ${problem} Download progress and import pickup ignore that line until it is fixed.`);
}
