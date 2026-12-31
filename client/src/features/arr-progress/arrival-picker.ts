import type { ArrivalPage, Signature } from './arrival-types';
import { norm } from './ids';

/** Jellyfin's own version picker on a movie or episode page: whether a redraw is seen to have taken. */

const pickerOf = (page: ArrivalPage): HTMLSelectElement | null => page.view.querySelector<HTMLSelectElement>('select.selectSource');

/** Records that the page has shown a version picker. */
export function notePicker(page: ArrivalPage): void {
    if (pickerOf(page)) page.pickerSeen = true;
}

/** The versions (media source ids) of a Jellyfin item read, in the picker's form; null when it lists none. */
export function sourceIds(item: unknown): readonly string[] | null {
    const sources: unknown = typeof item === 'object' && item !== null && 'MediaSources' in item ? item.MediaSources : null;
    if (!Array.isArray(sources)) return null;
    const ids = sources.map((source: unknown) => norm((source as { Id?: unknown } | null)?.Id)).filter(id => id !== '').sort();
    return ids.length ? ids : null;
}

/**
 * Whether Jellyfin's picker lists `base`'s versions: as many of them, and, for another set of as many, exactly the
 * versions of JE's own read of the item made after `base` was read.
 * @returns Null when there is nothing to check: one version, no picker, or one Jellyfin emptied on purpose (its form
 * hidden: the play target can't choose a version, or can't play the item).
 */
export function pickerShows(page: ArrivalPage, base: Signature): boolean | null {
    if (base.versions === null || base.versions <= 1) return null;
    const picker = pickerOf(page);
    // A missing picker (Jellyfin mid-redraw) is not a redraw that took, when the page showed one or several versions.
    if (!picker) return page.pickerSeen || (page.base?.versions ?? 0) > 1 ? false : null;
    if (!picker.options.length && picker.closest('.trackSelections.hide')) return null;
    page.pickerSeen = true;
    if (picker.options.length < base.versions) return false;
    const drawn = page.base?.set ?? null;
    if (base.set === null || drawn === null || base.set === drawn) return true;
    const listed = [...picker.options].map(option => norm(option.value)).sort();
    return page.truth !== null && page.truth.at >= base.at && listed.join('|') === page.truth.ids.join('|');
}
