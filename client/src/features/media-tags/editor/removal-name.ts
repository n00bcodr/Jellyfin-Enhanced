import { isRecord, text } from '../pipeline/dto';

/** A title as the window that removes it names it: "Film (2019)", and behind it the season or the version it is about. */
export function removalName(name: string | null | undefined, year: unknown, ...parts: readonly (string | null | undefined)[]): string {
    if (!name) return '';
    return [year ? `${name} (${String(year)})` : name, ...parts].filter(Boolean).join(' · ');
}

/** The same from Jellyfin's item, or empty when it does not say what it is called: a season's own name is only "Season 2". */
export function itemRemovalName(item: unknown): string {
    if (!isRecord(item)) return '';
    return item.Type === 'Season' ? removalName(text(item.SeriesName), null, text(item.Name)) : removalName(text(item.Name), item.ProductionYear);
}
