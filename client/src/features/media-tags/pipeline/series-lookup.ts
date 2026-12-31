import type { RenderExtras } from './contract';
import { idText, isRecord, type JsonRecord, memberRecord, members, normalizeItemId, record } from './dto';
import { neededSeriesId } from './lookup-needs';
import { firstItem, SERVER_BATCH_LIMIT, type PipelineFns, type PipelineState } from './state';
import type { TagRuntimeBridge } from './tag-pipeline';

type LookupCache = Map<string, Promise<JsonRecord | null>>;
/** A Series/Season and the id of its first episode, as /tag-data gave them. */
export interface FirstEpisodeRef { readonly parentId: string; readonly episodeId: string }

/**
 * First-episode and parent-series lookups, cached per series.
 * @param s - The pipeline's shared mutable state (state.ts).
 * @param JE - The tag runtime bridge.
 * @param deps - The other pipeline modules' functions, filled in by createTagPipeline before any of them runs.
 */
export function createSeriesLookup(s: PipelineState, JE: TagRuntimeBridge, deps: PipelineFns) {
    /**
     * Keep a lookup's answer for later cards. A failed one answers null this time and is asked again the next.
     * @param lookup - Resolves to null only for "there is none"; rejects when it could not find out.
     */
    function keep(cache: LookupCache, key: string, lookup: () => Promise<JsonRecord | null>): Promise<JsonRecord | null> {
        const promise: Promise<JsonRecord | null> = lookup().catch(() => {
            if (cache.get(key) === promise) cache.delete(key);
            return null;
        });
        cache.set(key, promise);
        return promise;
    }


    /**
     * The /tag-data projections of some items, SERVER_BATCH_LIMIT to a request. Without the summary of a series'
     * qualities: nothing here shows it, and the server reads every episode's media for it.
     * @returns Normalized id → its item, or null when the request failed or left it out.
     */
    function requestProjections(userId: string, ids: readonly string[]): Map<string, Promise<JsonRecord | null>> {
        const wanted = [...new Map(ids.map(id => [normalizeItemId(id), id]))];
        const answers = new Map<string, Promise<JsonRecord | null>>();
        for (let i = 0; i < wanted.length; i += SERVER_BATCH_LIMIT) {
            const chunk = wanted.slice(i, i + SERVER_BATCH_LIMIT);
            const response = (async () => {
                const items = new Map<string, JsonRecord>();
                try {
                    const answer = record(await deps.apiClient().ajax({
                        type: 'POST',
                        url: deps.apiClient().getUrl(`/JellyfinEnhanced/tag-data/${userId}`, { qualitySummary: false }),
                        data: JSON.stringify(chunk.map(([, id]) => id)),
                        contentType: 'application/json',
                        dataType: 'json'
                    }));
                    for (const item of members(answer.Items).map(memberRecord)) items.set(normalizeItemId(item.Id), item);
                } catch { /* The callers ask Jellyfin itself for what is missing. */ }
                return items;
            })();
            for (const [id] of chunk) answers.set(id, response.then(items => items.get(id) ?? null));
        }
        return answers;
    }


    /**
     * A series' or season's first episode from Jellyfin itself, for one whose episode /tag-data did not answer.
     */
    async function nativeFirstEpisode(userId: string, parentId: string): Promise<JsonRecord | null> {
        const episode = firstItem(record(await deps.apiClient().ajax({
            type: 'GET',
            url: deps.apiClient().getUrl('/Items', {
                ParentId: parentId,
                IncludeItemTypes: 'Episode',
                IsVirtualItem: false,
                Recursive: true,
                SortBy: 'PremiereDate',
                SortOrder: 'Ascending',
                Limit: 1,
                EnableTotalRecordCount: false,
                Fields: 'MediaStreams,MediaSources,Genres',
                userId: userId
            }),
            dataType: 'json'
        })));
        if (!episode?.Id) return episode;
        // Native Jellyfin may have reduced an explicit Matroska BCP-47
        // language to its base ISO-639 code. Enrich it when possible.
        const id = String(episode.Id);
        return await requestProjections(userId, [id]).get(normalizeItemId(id)) ?? episode;
    }


    /**
     * Start looking up the first episodes of the cards about to be drawn, in as few requests as possible.
     * getFirstEpisode then answers from them.
     */
    function warmFirstEpisodes(userId: string, containers: readonly FirstEpisodeRef[]): void {
        const missing = containers.filter(({ parentId }) => !s.firstEpisodeCache.has(parentId));
        // /tag-data already gave the first episode's id: asking it again keeps the normal path
        // inside the region-aware Enhanced projection and avoids an extra /Items call.
        const answers = requestProjections(userId, missing.map(({ episodeId }) => episodeId));
        for (const { parentId, episodeId } of missing) {
            void keep(s.firstEpisodeCache, parentId, async () =>
                await answers.get(normalizeItemId(episodeId)) ?? nativeFirstEpisode(userId, parentId));
        }
    }


    /**
     * Get the first episode of a series/season (cached, shared across all renderers).
     * @param userId The user ID.
     * @param parentId The series or season ID.
     * @param [firstEpisodeId=null] Known first episode ID, when available.
     * @returns The first episode item, or null when there is none or it could not be read.
     */
    async function getFirstEpisode(userId: string, parentId: string, firstEpisodeId: string|null = null): Promise<JsonRecord|null> {
        if (firstEpisodeId) warmFirstEpisodes(userId, [{ parentId, episodeId: firstEpisodeId }]);
        return s.firstEpisodeCache.get(parentId) ?? keep(s.firstEpisodeCache, parentId, () => nativeFirstEpisode(userId, parentId));
    }


    /** One series from Jellyfin itself. */
    async function nativeSeries(userId: string, seriesId: string): Promise<JsonRecord> {
        const item = JE.helpers?.getItemCached
            ? await JE.helpers.getItemCached(seriesId, { userId })
            : await deps.apiClient().getItem(userId, seriesId);
        if (!isRecord(item)) throw new TypeError('A series lookup brought no item');
        return item;
    }


    /**
     * Start looking up the series of the cards about to be drawn, in as few requests as possible.
     * getParentSeries then answers from them.
     */
    function warmParentSeries(userId: string, seriesIds: readonly string[]): void {
        const missing = seriesIds.filter(seriesId => !s.parentSeriesCache.has(seriesId));
        const answers = requestProjections(userId, missing);
        for (const seriesId of missing) {
            void keep(s.parentSeriesCache, seriesId, async () =>
                await answers.get(normalizeItemId(seriesId)) ?? nativeSeries(userId, seriesId));
        }
    }


    /**
     * Get the parent series item (cached, shared across all renderers).
     * @returns The series, or null when it could not be read.
     */
    async function getParentSeries(userId: string, seriesId: string): Promise<JsonRecord | null> {
        return s.parentSeriesCache.get(seriesId) ?? keep(s.parentSeriesCache, seriesId, () => nativeSeries(userId, seriesId));
    }

    /**
     * What the enabled renderers draw one /tag-data item with besides itself, looked up as for a card of it (queue.ts).
     * @param item - The item, just answered.
     */
    async function itemExtras(item: JsonRecord): Promise<RenderExtras> {
        // (Not to be kept while a title is guarded: whether it is watched is not in the revision, queue.ts.)
        const userId = deps.apiClient().getCurrentUserId() ?? '', stripRevision = s.tagStripRevision === 'none' ? 'none' : null;
        const enabled = [...s.renderers.values()].filter(renderer => renderer.isEnabled());
        const first = isRecord(item.FirstEpisode) ? item.FirstEpisode : null;
        const seriesId = neededSeriesId(item, enabled);
        if (seriesId) warmParentSeries(userId, [seriesId]);
        const [firstEpisode, parentSeries] = await Promise.all([
            first?.NeedsStreamFetch && enabled.some(renderer => renderer.needsFirstEpisode) ? getFirstEpisode(userId, String(item.Id), idText(first.Id)) : first,
            seriesId ? getParentSeries(userId, seriesId) : null,
        ]);
        return { firstEpisode, parentSeries, ratingParentSeries: item.CommunityRating || item.CriticRating ? null : parentSeries, stripRevision };
    }

    return { getFirstEpisode, warmFirstEpisodes, getParentSeries, warmParentSeries, itemExtras };
}
