import type { ArrSearchHost } from '../host';
import type { ArrSearchRuntime } from '../runtime';
import type { AddOptions, AddRequest, ArrService } from '../types';

/** What the form was filled in with; the profile or folder is empty when the instance offers none. */
export type AddFormValues = Required<Pick<AddRequest, 'rootFolderPath' | 'monitored' | 'searchOnAdd' | 'minimumAvailability' | 'seriesType'>> & { qualityProfileId: number };
export interface AddForm { element: HTMLElement; values(): AddFormValues }

/** The name of one of Radarr's minimum availabilities; a newer one is shown as Radarr writes it. */
function availabilityLabel(JE: ArrSearchHost, value: string): string {
    switch (value) {
        case 'announced': return JE.t('arr_search_availability_announced');
        case 'inCinemas': return JE.t('arr_search_availability_in_cinemas');
        case 'released': return JE.t('arr_search_availability_released');
        default: return value;
    }
}

/** What to add an item to one instance with: its profiles and folders, and Radarr's or Sonarr's own choice. */
export function buildAddForm(JE: ArrSearchHost, runtime: ArrSearchRuntime, instanceName: string, service: ArrService | null, options: AddOptions): AddForm {
    const quality = runtime.buildSelect({
        label: JE.t('arr_search_quality_profile'),
        options: options.qualityProfiles.map(({ id, name }) => ({ value: String(id), label: name || String(id) })),
    });
    const folder = runtime.buildSelect({
        label: JE.t('arr_search_root_folder'),
        options: options.rootFolders.map(({ path, freeSpace }) => ({
            value: path, label: freeSpace !== null && freeSpace > 0 ? JE.t('arr_search_root_folder_free', { path, free: runtime.formatSize(freeSpace) }) : path,
        })),
    });
    const availabilities = service === 'radarr' ? options.minimumAvailabilityOptions : [];
    const availability = availabilities.length ? runtime.buildSelect({
        label: JE.t('arr_search_min_availability'),
        options: availabilities.map(value => ({ value, label: availabilityLabel(JE, value) })),
        value: 'released',
    }) : null;
    const seriesType = service === 'sonarr' ? runtime.buildSelect({
        label: JE.t('arr_search_series_type'),
        // "auto" keeps the type the server's lookup found.
        options: [
            { value: 'auto', label: JE.t('arr_search_series_type_auto') },
            { value: 'standard', label: JE.t('arr_search_series_type_standard') },
            { value: 'daily', label: JE.t('arr_search_series_type_daily') },
            { value: 'anime', label: JE.t('arr_search_series_type_anime') },
        ],
    }) : null;
    const monitored = runtime.buildCheck({ label: JE.t('arr_search_monitored') });
    const searchOnAdd = runtime.buildCheck({ label: JE.t('arr_search_search_on_add') });

    const element = runtime.el('div', 'je-as-form');
    element.append(runtime.el('h3', 'je-as-form-title', JE.t('arr_search_add_to_named', { name: instanceName })), quality.field, folder.field,
        ...[availability, seriesType].flatMap(choice => (choice ? [choice.field] : [])), monitored.field, searchOnAdd.field);
    return {
        element,
        values: () => ({
            qualityProfileId: Number(quality.select.value), rootFolderPath: folder.select.value,
            monitored: monitored.input.checked, searchOnAdd: searchOnAdd.input.checked,
            minimumAvailability: availability?.select.value ?? null, seriesType: seriesType?.select.value ?? null,
        }),
    };
}
