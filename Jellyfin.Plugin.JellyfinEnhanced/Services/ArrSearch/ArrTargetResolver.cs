using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Model.Arr;
using Microsoft.Extensions.Caching.Memory;
using static Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch.ArrSearchMapping;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch;

internal sealed class ArrTargetResolver(ArrHttp http)
{
    internal const int MaxResolvedInstances = 32;
    private readonly SemaphoreSlim _gate = new(4);
    private readonly MemoryCache _seriesLists = new(new MemoryCacheOptions { SizeLimit = MaxResolvedInstances });

    public async Task<(List<ArrInstanceMatch> Matches, List<ArrErrorDto> Errors)> ResolveAsync(
        ArrResolvedItem item, IReadOnlyList<ArrInstance> instances, long generation, CancellationToken ct)
    {
        var errors = new List<ArrErrorDto>();
        var matches = new List<ArrInstanceMatch>();
        if (!item.HasArrIdentity)
            return (matches, errors);

        if (instances.Count > MaxResolvedInstances)
            errors.Add(ArrInstanceConfiguration.Error(item.ServiceLabel, "resolution is limited to 32 configured instances"));

        var results = await Task.WhenAll(instances.Take(MaxResolvedInstances).Select(async instance =>
        {
            await _gate.WaitAsync(ct).ConfigureAwait(false);
            try
            {
                ct.ThrowIfCancellationRequested();
                return (instance.Name, Result: await ResolveOneAsync(item, instance, generation, ct).ConfigureAwait(false));
            }
            finally { _gate.Release(); }
        })).ConfigureAwait(false);
        foreach (var (name, result) in results)
        {
            if (result.Match != null)
                matches.Add(result.Match);
            if (result.Error != null)
                errors.Add(ArrInstanceConfiguration.Error(name, result.Error));
        }
        return (matches, errors);
    }

    private async Task<(ArrInstanceMatch? Match, string? Error)> ResolveOneAsync(
        ArrResolvedItem item, ArrInstance instance, long generation, CancellationToken ct)
    {
        if (item.IsRadarr)
        {
            var (node, error) = await GetAsync(instance, $"/api/v3/movie?tmdbId={item.TmdbId}", ct).ConfigureAwait(false);
            if (error != null || node is not JsonArray)
                return (null, error ?? "invalid response");
            var movie = FindFiltered(node, "tmdbId", item.TmdbId);
            var id = Int(movie?["id"]);
            return (id > 0 ? new(instance, id, Array.Empty<int>(), Bool(movie?["monitored"]), Bool(movie?["hasFile"])) : null, error);
        }

        var (series, seriesError) = await FindSeriesAsync(item, instance, generation, ct).ConfigureAwait(false);
        var seriesId = Int(series?["id"]);
        if (series == null || seriesId <= 0)
            return (null, seriesError);

        if (item.Kind is ArrMediaKind.Series or ArrMediaKind.Season)
        {
            var target = item.Kind == ArrMediaKind.Series
                ? series
                : Objects(series["seasons"]).FirstOrDefault(row => IntN(row["seasonNumber"]) == item.SeasonNumber);
            var statistics = target?["statistics"] as JsonObject;
            var episodeFileCount = IntN(statistics?["episodeFileCount"]);
            var episodeCount = IntN(statistics?["episodeCount"]);
            return (new(instance, seriesId, Array.Empty<int>(), Bool(target?["monitored"]),
                episodeFileCount > 0, episodeFileCount, episodeCount), null);
        }

        var seasonFilter = item.EpisodeTvdbId > 0 ? string.Empty : $"&seasonNumber={item.SeasonNumber}";
        var (episodes, episodeError) = await GetAsync(instance, $"/api/v3/episode?seriesId={seriesId}{seasonFilter}", ct).ConfigureAwait(false);
        if (episodeError != null || episodes is not JsonArray)
            return (null, episodeError ?? "invalid response");
        var rows = Objects(episodes).Where(row => Int(row["id"]) > 0).ToList();
        var first = rows.Find(row => item.EpisodeTvdbId > 0 && IntN(row["tvdbId"]) == item.EpisodeTvdbId)
            ?? rows.Find(row => IntN(row["seasonNumber"]) == item.SeasonNumber && IntN(row["episodeNumber"]) == item.EpisodeNumber);
        // Prefer the first episode's provider match, then add the remaining Jellyfin range in episode order.
        var range = rows.Where(row => item.IncludesEpisodeNumber(IntN(row["seasonNumber"]), IntN(row["episodeNumber"]))
                                      && IntN(row["episodeNumber"]) > item.EpisodeNumber)
            .OrderBy(row => Int(row["episodeNumber"]));
        var combined = (first == null ? range : range.Prepend(first)).DistinctBy(row => Int(row["id"])).ToList();
        if (combined.Count == 0)
            return (null, null);
        return (new(instance, seriesId, combined.Select(row => Int(row["id"])).ToArray(),
            combined.All(row => Bool(row["monitored"])), combined.All(row => Bool(row["hasFile"]))), null);
    }

    private async Task<(JsonObject? Series, string? Error)> FindSeriesAsync(
        ArrResolvedItem item, ArrInstance instance, long generation, CancellationToken ct)
    {
        if (item.SeriesTvdbId > 0)
        {
            var (node, error) = await GetAsync(instance, $"/api/v3/series?tvdbId={item.SeriesTvdbId}", ct).ConfigureAwait(false);
            return error != null || node is not JsonArray
                ? (null, error ?? "invalid response")
                : (FindFiltered(node, "tvdbId", item.SeriesTvdbId), null);
        }

        var key = (generation, instance.Name, ArrInstanceConfiguration.Hash(instance.Url));
        if (!_seriesLists.TryGetValue(key, out JsonArray? series))
        {
            var (node, error) = await GetAsync(instance, "/api/v3/series", ct).ConfigureAwait(false);
            if (error != null)
                return (null, error);
            if (node is not JsonArray array)
                return (null, "invalid response");
            series = array;
            if (generation == ArrInstanceConfiguration.Generation)
                _seriesLists.Set(key, array, new MemoryCacheEntryOptions { Size = 1, AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(1) });
        }

        var rows = Objects(series);
        return (rows.FirstOrDefault(row => item.SeriesTmdbId > 0 && IntN(row["tmdbId"]) == item.SeriesTmdbId)
            ?? rows.FirstOrDefault(row => item.SeriesImdbId != null && string.Equals(Str(row["imdbId"]), item.SeriesImdbId, StringComparison.OrdinalIgnoreCase)), null);
    }

    private static JsonObject? FindFiltered(JsonNode? node, string provider, int? id)
    {
        var rows = Objects(node);
        return rows.FirstOrDefault(row => IntN(row[provider]) == id)
            ?? (node is JsonArray { Count: 1 } array && array[0] is JsonObject only && only[provider] == null ? only : null);
    }

    private Task<(JsonNode? Node, string? Error)> GetAsync(ArrInstance instance, string path, CancellationToken ct)
        => http.SendAsync(instance, HttpMethod.Get, path, null, ArrHttp.LookupTimeout, ct);
}

internal sealed record ArrInstanceMatch(ArrInstance Instance, int ArrId, IReadOnlyList<int> EpisodeIds, bool Monitored,
    bool HasFile, int? EpisodeFileCount = null, int? EpisodeCount = null);
