/**
 * The form with somebody's choices for Elsewhere: their country, other countries and services. It opens with what is known
 * here, so what the server has stored can come later: `stored` puts it into every field the person has not changed.
 */
import type { ElsewhereSettings } from '../../contracts/generated';
import type { DebounceHelper, Translate } from './host';
import { createAutocompleteInput } from './elsewhere-autocomplete';
import { readUserElsewhere } from './elsewhere-domain';
import type { UserElsewhere } from './elsewhere-domain';
import { createMaterialIcon, element } from './elsewhere-elements';
import { field } from './wire';
import { choice, sameList, withChanges } from '../shared/saved-answer';
import type { Choice } from '../shared/saved-answer';

export type ElsewhereChoice = Choice<object, ElsewhereSettings>;

export interface ElsewhereFormOptions {
    /** The settings as they are stored, as far as is known. */
    document: object;
    /** Chosen here before and not stored: on its way, or refused the last time. */
    earlier: ElsewhereChoice | null;
    adminRegion: string;
    /** Seerr's streaming region where that is the one in effect: the country is locked and says where it comes from. */
    seerrRegion: string | null;
    regions: Readonly<Record<string, string>>;
    providers: readonly string[];
    regionName(code: string): string;
    /** Whether the server can tell seasons apart. */
    seasons: boolean;
    save(chosen: ElsewhereChoice): void;
    cancel(): void;
}

/** Whether this can be somebody's stored settings: only such a document is saved over. */
export function isElsewhereDocument(value: unknown): value is object {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const strings = (list: unknown) => list == null || (Array.isArray(list) && list.every(entry => typeof entry === 'string'));
    const region = field(value, 'Region'), season = field(value, 'SeasonProviders');
    return (region == null || typeof region === 'string') && strings(field(value, 'Regions')) && strings(field(value, 'Services'))
        && (season == null || typeof season === 'boolean');
}

/** The stored settings with what the person changed: `now` was made from what was `shown`, also where that was only a default. */
function withChanged(stored: object, shown: UserElsewhere, now: UserElsewhere): ElsewhereSettings {
    const { region, regions, services, seasonProviders } = readUserElsewhere(stored, '');
    return {
        ...stored,
        Region: now.region === shown.region ? region : now.region,
        Regions: withChanges(regions, shown.regions, now.regions),
        Services: withChanges(services, shown.services, now.services),
        SeasonProviders: now.seasonProviders === shown.seasonProviders ? seasonProviders : now.seasonProviders
    };
}

export function createElsewhereForm(JE: { helpers: Partial<DebounceHelper>; t: Translate }, options: ElsewhereFormOptions): { content: HTMLElement; stored(document: object): void } {
    const { adminRegion, seerrRegion, regionName } = options;

    const content = element('div', `
                background: #181818;
                padding: 20px;
                border-radius: 8px;
                max-width: 500px;
                width: 90%;
                max-height: 80vh;
                overflow-y: auto;
                color: #fff;
                border: 1px solid #333;
                box-shadow: 0 8px 32px rgba(0,0,0,0.5);
            `);
    content.appendChild(element('h3', 'margin-top: 0; margin-bottom: 16px; color: #fff; font-size: 18px; font-weight: bolder;', JE.t('elsewhere_settings_title')));

    const countryBlock = element('div', 'margin-bottom: 16px;');
    const countryHeader = element('div', 'display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px;');
    const countryLabel = element('label', 'font-weight: 600; color: #ccc;', JE.t('elsewhere_settings_country'));
    countryLabel.htmlFor = 'region-select';
    const resetRegionBtn = element('button', 'display: flex; align-items: center; justify-content: center; background: transparent; border: none; color: #999; cursor: pointer; padding: 2px; border-radius: 4px;');
    resetRegionBtn.type = 'button';
    resetRegionBtn.id = 'reset-region-btn';
    resetRegionBtn.title = said(JE.t, 'elsewhere_settings_reset_region', 'Reset to plugin default');
    resetRegionBtn.appendChild(createMaterialIcon('restart_alt', '16px'));
    countryHeader.append(countryLabel, resetRegionBtn);
    const seerrNote = element('div', 'display: none; margin-bottom: 6px; font-size: 12px; color: #999;');
    seerrNote.id = 'seerr-region-note';
    if (seerrRegion) {
        seerrNote.textContent = JE.t('elsewhere_settings_seerr_region', { region: regionName(seerrRegion) });
        seerrNote.style.display = '';
    }
    const regionSelect = element('select', 'width: 100%; padding: 12px; border: 1px solid #444; border-radius: 6px; background: #2a2a2a; color: #fff; font-size: 14px;');
    regionSelect.id = 'region-select';
    regionSelect.disabled = !!seerrRegion;
    const offer = (code: string, name: string) => {
        const option = document.createElement('option');
        option.value = code;
        option.textContent = name;
        regionSelect.appendChild(option);
    };
    for (const [code, name] of Object.entries(options.regions)) offer(code, name);
    /** The list of countries comes from outside: what is stored, and the default for Reset, can be chosen also when they are not in it. */
    const choose = (code: string) => {
        if (!Array.from(regionSelect.options).some(option => option.value === code)) offer(code, regionName(code));
        regionSelect.value = code;
    };
    choose(adminRegion);
    countryBlock.append(countryHeader, seerrNote, regionSelect);

    const regionsBlock = element('div', 'margin-bottom: 16px;');
    const regionsContainer = document.createElement('div');
    regionsContainer.id = 'regions-autocomplete';
    regionsBlock.append(element('label', 'display: block; margin-bottom: 5px; font-weight: 600; color: #ccc;', JE.t('elsewhere_settings_other_countries')), regionsContainer);
    // "Other Countries" does not apply while Seerr's region is in effect.
    if (seerrRegion) regionsBlock.style.display = 'none';

    const servicesBlock = element('div', 'margin-bottom: 16px;');
    const servicesContainer = document.createElement('div');
    servicesContainer.id = 'services-autocomplete';
    servicesBlock.append(element('label', 'display: block; margin-bottom: 6px; font-weight: 600; color: #ccc;', JE.t('elsewhere_settings_providers')), servicesContainer);
    content.append(countryBlock, regionsBlock, servicesBlock);

    let seasonCheckbox: HTMLInputElement | null = null;
    if (options.seasons) {
        const seasonLabel = element('label', 'display: flex; align-items: center; gap: 8px; margin-bottom: 16px; color: #ccc; cursor: pointer;');
        seasonCheckbox = element('input', 'width: 16px; height: 16px; cursor: pointer;');
        seasonCheckbox.type = 'checkbox';
        seasonCheckbox.id = 'season-providers-checkbox';
        seasonLabel.append(seasonCheckbox, element('span', '', JE.t('elsewhere_settings_season_providers')));
        content.appendChild(seasonLabel);
    }

    const buttons = element('div', 'display: flex; gap: 12px; justify-content: flex-end;');
    const cancel = element('button', 'padding: 10px 18px; border: 1px solid #444; background: #2a2a2a; color: #fff; border-radius: 6px; cursor: pointer; font-size: 14px;', JE.t('elsewhere_settings_cancel'));
    cancel.id = 'cancel-settings';
    const save = element('button', 'padding: 10px 18px; border: none; background: #0078d4; color: white; border-radius: 6px; cursor: pointer; font-size: 14px;', JE.t('elsewhere_settings_save'));
    save.id = 'save-settings';
    buttons.append(cancel, save);
    content.appendChild(buttons);

    const put = {
        region: choose,
        regions(codes: readonly string[]) {
            regionsContainer.replaceChildren(createAutocompleteInput(JE.helpers, JE.t('elsewhere_settings_add_countries_placeholder'),
                Object.entries(options.regions).map(([code, name]) => `${name} (${code})`), codes.map(code => `${regionName(code)} (${code})`), JE.t('remove_button_text')));
        },
        services(names: readonly string[]) {
            servicesContainer.replaceChildren(createAutocompleteInput(JE.helpers, JE.t('elsewhere_settings_add_providers_placeholder'),
                options.providers, [...names], JE.t('remove_button_text')));
        },
        seasonProviders(on: boolean) { if (seasonCheckbox) seasonCheckbox.checked = on; }
    };
    const tags = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('.selected-tag')].map(tag => (tag.dataset.value ?? '').trim());
    const chosen = (): UserElsewhere => ({
        region: seerrRegion ?? regionSelect.value,
        regions: tags(regionsContainer).map(tag => /\(([A-Z]{2})\)$/.exec(tag)?.[1]).filter((code): code is string => !!code),
        services: tags(servicesContainer),
        seasonProviders: seasonCheckbox?.checked ?? shown.seasonProviders
    });

    /** What was chosen here so far and is not stored. */
    let made = options.earlier;
    /** What the fields say with nothing changed in them. */
    const unchanged = (document: object): UserElsewhere => {
        const { region, ...rest } = readUserElsewhere(made?.on(document) ?? document, adminRegion);
        return { region: seerrRegion ?? region, ...rest };
    };
    /** What the person changed in this form, on top of that. */
    const changed = (): ElsewhereChoice => {
        const from = shown, now = chosen();
        return choice(made, stored => withChanged(stored, from, now));
    };
    let shown = unchanged(options.document);
    put.region(shown.region);
    put.regions(shown.regions);
    put.services(shown.services);
    put.seasonProviders(shown.seasonProviders);

    // Reset the region dropdown to the admin-configured default
    resetRegionBtn.onmouseenter = () => { resetRegionBtn.style.color = '#fff'; };
    resetRegionBtn.onmouseleave = () => { resetRegionBtn.style.color = '#999'; };
    resetRegionBtn.onclick = () => { regionSelect.value = adminRegion; };
    cancel.onclick = () => { options.cancel(); };
    // The user's own pick stays saved while Seerr's region is shown.
    save.onclick = () => { options.save(changed()); };

    return {
        content,
        stored(document) {
            const now = chosen();
            made = changed();
            shown = unchanged(document);
            put.region(shown.region);
            if (!sameList(shown.regions, now.regions)) put.regions(shown.regions);
            if (!sameList(shown.services, now.services)) put.services(shown.services);
            put.seasonProviders(shown.seasonProviders);
        }
    };
}

/** `key` in the user's language, or `fallback` where a language file does not have it yet. */
export function said(t: Translate, key: string, fallback: string): string {
    const words = t(key);
    return words && words !== key ? words : fallback;
}
