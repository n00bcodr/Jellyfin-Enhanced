import { bridge, detailsContext } from './host';
import type { ItemCacheHelper } from './host';
import { lookupDetailsItem } from './page';
import { str } from './wire';
import type { DetailsItem } from './wire';

/** What a season's or an episode's parts need of its series: its ids. The page's one answer names them (item-ahead.ts); without it the series is read. */
export type SeriesIds = Pick<DetailsItem, 'ProviderIds'>;
export async function lookupSeriesIds(helpers: ItemCacheHelper | undefined, itemId: string, seriesId: string, userId: string | null): Promise<SeriesIds | null> {
    const Tmdb = str(await detailsContext(bridge<object>('Details page')).own.features?.knownAhead?.(itemId, 'seriesTmdb'));
    return Tmdb ? { ProviderIds: { Tmdb } } : lookupDetailsItem(helpers, seriesId, true, userId);
}
