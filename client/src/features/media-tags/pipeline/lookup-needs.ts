import type { NeedsParentSeries, RenderExtras } from './contract';
import { idText, isRecord, type JsonRecord } from './dto';

/** The part of a renderer that says which further items its cards are drawn with. */
export interface LookupNeeds {
    readonly needsFirstEpisode?: boolean | undefined;
    readonly needsParentSeries?: NeedsParentSeries | null | undefined;
}

/**
 * The series a season or episode is drawn with, if a renderer asks for it.
 * @param needs - The enabled renderers.
 * @returns The series' id as /tag-data gave it, or null.
 */
export function neededSeriesId(item: JsonRecord, needs: readonly LookupNeeds[]): string | null {
    if (item.Type !== 'Season' && item.Type !== 'Episode') return null;
    const seriesId = idText(item.SeriesId);
    return seriesId && needs.some(renderer => renderer.needsParentSeries?.(item)) ? seriesId : null;
}

/**
 * Whether a render lacks a first episode or series that exists but could not be read. What it draws is then not
 * known to be all there is, so it must not be kept as the item's answer.
 */
export function lacksLookup(renderer: LookupNeeds, item: JsonRecord, extras: RenderExtras | undefined): boolean {
    if (renderer.needsFirstEpisode && isRecord(item.FirstEpisode) && !extras?.firstEpisode) return true;
    return !extras?.parentSeries && neededSeriesId(item, [renderer]) !== null;
}
