using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Microsoft.Extensions.Caching.Memory;
using static Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services.ArrSearchMapping;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;

internal sealed class ArrTargetResolver(ArrHttp http)
{
    internal const int MaxResolvedInstances = 32;
    private readonly SemaphoreSlim _gate = new(4);
    internal const string SeasonNotFound = "season not found";

    /// <summary>A definite answer: this Sonarr numbers a multi-episode file differently, so JE won't act on it.</summary>
    internal const string NumberingDiffers = "Sonarr numbers this multi-episode file differently; act on it in Sonarr";
    private readonly object _seriesCacheLock = new();
    private readonly MemoryCache _seriesLists = new(new MemoryCacheOptions { SizeLimit = MaxResolvedInstances });

    /// <summary>Returns completed checks when the optional budget expires. Caller cancellation still aborts resolution.</summary>
    public async Task<(List<ArrInstanceMatch> Matches, List<ArrErrorDto> Errors, List<ArrErrorDto> Absent)> ResolveAsync(
        ArrResolvedItem item, IReadOnlyList<ArrInstance> instances, long generation, CancellationToken ct, CancellationToken budget = default)
    {
        var errors = new List<ArrErrorDto>();
        var matches = new List<ArrInstanceMatch>();
        var absent = new List<ArrErrorDto>();
        if (!item.HasArrIdentity)
            return (matches, errors, absent);

        if (instances.Count > MaxResolvedInstances)
            errors.Add(ArrInstanceConfiguration.Error(item.ServiceLabel, "resolution is limited to 32 configured instances"));

        using var linked = budget.CanBeCanceled ? CancellationTokenSource.CreateLinkedTokenSource(ct, budget) : null;
        var token = linked?.Token ?? ct;
        var results = await Task.WhenAll(instances.Take(MaxResolvedInstances).Select(async instance =>
        {
            var started = false;
            try
            {
                await _gate.WaitAsync(token).ConfigureAwait(false);
                try
                {
                    token.ThrowIfCancellationRequested();
                    started = true;
                    return (instance, Result: await ResolveOneAsync(item, instance, generation, token).ConfigureAwait(false));
                }
                finally { _gate.Release(); }
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested && budget.IsCancellationRequested)
            {
                return (instance, Result: (Match: (ArrInstanceMatch?)null, Error: started ? "timeout" : "not checked in time"));
            }
        })).ConfigureAwait(false);
        ct.ThrowIfCancellationRequested();
        foreach (var (instance, result) in results)
        {
            if (result.Match != null)
                matches.Add(result.Match);
            if (result.Error == null)
                continue;
            var error = ArrInstanceConfiguration.Error(instance.Name, result.Error,
                ArrInstanceConfiguration.Revision(item.Service, instance));
            // Definite answers (the instance was read), not an incomplete check.
            if (result.Error is SeasonNotFound or NumberingDiffers)
                absent.Add(error);
            else
                errors.Add(error);
        }
        return (matches, errors, absent);
    }

    private async Task<(ArrInstanceMatch? Match, string? Error)> ResolveOneAsync(
        ArrResolvedItem item, ArrInstance instance, long generation, CancellationToken ct)
    {
        if (generation != ArrInstanceConfiguration.Generation)
            return (null, ArrInstanceConfiguration.ConfigurationChanged);

        if (item.IsRadarr)
        {
            var (node, error) = await GetAsync(instance, $"/api/v3/movie?tmdbId={item.TmdbId}", generation, ct).ConfigureAwait(false);
            if (error != null || node is not JsonArray)
                return (null, error ?? "invalid response");
            var (movie, movieError) = FindFiltered(node, "tmdbId", item.TmdbId);
            var id = Int(movie?["id"]);
            return (id > 0 ? new(instance, id, Array.Empty<int>(), Bool(movie?["monitored"]), Bool(movie?["hasFile"])) : null, movieError);
        }

        var (series, seriesError) = await FindSeriesAsync(item, instance, generation, ct).ConfigureAwait(false);
        var seriesId = Int(series?["id"]);
        if (series == null || seriesId <= 0)
            return (null, seriesError);

        if (item.Kind is ArrMediaKind.Series or ArrMediaKind.Season)
        {
            var target = series;
            if (item.Kind == ArrMediaKind.Season)
            {
                var (season, error) = FindSeason(series, item.SeasonNumber);
                if (season == null)
                    return (null, error);
                target = season;
            }
            var statistics = target["statistics"] as JsonObject;
            var episodeFileCount = IntN(statistics?["episodeFileCount"]);
            var episodeCount = IntN(statistics?["episodeCount"]);
            return (new(instance, seriesId, Array.Empty<int>(), Bool(target["monitored"]),
                episodeFileCount > 0, episodeFileCount, episodeCount), null);
        }

        var (episodes, episodeError) = await GetAsync(instance, EpisodeListPath(item, seriesId), generation, ct).ConfigureAwait(false);
        if (episodeError != null || episodes is not JsonArray)
            return (null, episodeError ?? "invalid response");
        var rows = Objects(episodes).Where(row => Int(row["id"]) > 0).ToList();
        var providerMatch = rows.Find(row => item.EpisodeTvdbId > 0 && IntN(row["tvdbId"]) == item.EpisodeTvdbId);
        if (item.EpisodeNumberEnd > item.EpisodeNumber && providerMatch != null
            && (IntN(providerMatch["seasonNumber"]) != item.SeasonNumber
                || IntN(providerMatch["episodeNumber"]) != item.EpisodeNumber))
            return (null, NumberingDiffers);

        var first = providerMatch
            ?? rows.Find(row => IntN(row["seasonNumber"]) == item.SeasonNumber && IntN(row["episodeNumber"]) == item.EpisodeNumber);
        var range = rows.Where(row => item.IncludesEpisodeNumber(IntN(row["seasonNumber"]), IntN(row["episodeNumber"]))
                                      && IntN(row["episodeNumber"]) > item.EpisodeNumber)
            .OrderBy(row => Int(row["episodeNumber"]));
        var combined = (first == null ? range : range.Prepend(first)).DistinctBy(row => Int(row["id"])).ToList();
        if (combined.Count == 0)
            return (null, null);
        return (new(instance, seriesId, combined.Select(row => Int(row["id"])).ToArray(),
            combined.All(row => Bool(row["monitored"])), combined.All(row => Bool(row["hasFile"]))), null);
    }

    /// <summary>Scopes Sonarr episode reads to the resolved series and, when numbering is used, the season.</summary>
    internal static string EpisodeListPath(ArrResolvedItem item, int seriesId)
    {
        var seasonFilter = item.EpisodeTvdbId > 0 ? string.Empty : $"&seasonNumber={item.SeasonNumber}";
        return $"/api/v3/episode?seriesId={seriesId}{seasonFilter}";
    }

    private async Task<(JsonObject? Series, string? Error)> FindSeriesAsync(
        ArrResolvedItem item, ArrInstance instance, long generation, CancellationToken ct)
    {
        if (item.SeriesTvdbId > 0)
        {
            var (node, error) = await GetAsync(instance, $"/api/v3/series?tvdbId={item.SeriesTvdbId}", generation, ct).ConfigureAwait(false);
            return error != null || node is not JsonArray
                ? (null, error ?? "invalid response")
                : FindFiltered(node, "tvdbId", item.SeriesTvdbId);
        }

        for (var attempt = 0; attempt < 2; attempt++)
        {
            var (identity, listError) = await GetSeriesIdentityAsync(instance, generation, ct).ConfigureAwait(false);
            if (identity == null)
                return (null, listError);
            var id = identity.Find(item);
            if (id == 0)
                return (null, null);

            var (node, error) = await GetAsync(instance, $"/api/v3/series/{id}", generation, ct).ConfigureAwait(false);
            if (error == "HTTP 404")
            {
                InvalidateSeriesList(instance);
                continue;
            }
            if (error != null)
                return (null, error);
            return node is JsonObject series && Int(series["id"]) == id
                ? (series, null)
                : (null, "invalid response");
        }
        return (null, null);
    }

    /// <summary>Gets the cached provider-to-Sonarr ID map, or builds it from the series list.</summary>
    private async Task<(SeriesIdentity? Identity, string? Error)> GetSeriesIdentityAsync(
        ArrInstance instance, long generation, CancellationToken ct)
    {
        SeriesList entry;
        lock (_seriesCacheLock)
        {
            if (generation != ArrInstanceConfiguration.Generation)
                return (null, ArrInstanceConfiguration.ConfigurationChanged);

            var key = SeriesListKey(instance);
            if (!_seriesLists.TryGetValue<SeriesList>(key, out var cached) || cached?.Generation != generation)
            {
                cached = new SeriesList(generation);
                _seriesLists.Set(key, cached, new MemoryCacheEntryOptions { Size = 1, AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(1) });
            }
            entry = cached;
        }

        var identity = Volatile.Read(ref entry.Identity);
        if (identity != null)
            return (identity, null);

        var (node, error) = await GetAsync(instance, "/api/v3/series", generation, ct).ConfigureAwait(false);
        if (error != null || node is not JsonArray array)
            return (null, error ?? "invalid response");

        var byTmdb = new Dictionary<int, int>();
        var byImdb = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var row in Objects(array))
        {
            var id = Int(row["id"]);
            if (id <= 0)
                continue;
            if (Int(row["tmdbId"]) is > 0 and var tmdbId)
                byTmdb.TryAdd(tmdbId, id);
            if (Str(row["imdbId"]) is { } imdbId)
                byImdb.TryAdd(imdbId, id);
        }

        identity = new SeriesIdentity(byTmdb, byImdb);
        // Invalidation removes the entry itself. In-flight reads can only fill the
        // detached entry, even when they finish after a new map has been cached.
        Volatile.Write(ref entry.Identity, identity);
        return (identity, null);
    }

    public void InvalidateSeriesList(ArrInstance instance)
    {
        var destination = SeriesDestination(instance);
        lock (_seriesCacheLock)
        {
            foreach (var key in _seriesLists.Keys.OfType<(string Name, string Destination)>())
            {
                if (key.Destination == destination)
                    _seriesLists.Remove(key);
            }
        }
    }

    private static (string Name, string Destination) SeriesListKey(ArrInstance instance)
        => (instance.Name, SeriesDestination(instance));

    private static string SeriesDestination(ArrInstance instance)
        => ArrInstanceConfiguration.Hash(ArrInstanceConfiguration.Destination(instance.Url));

    private static (JsonObject? Match, string? Error) FindFiltered(JsonNode? node, string provider, int? id)
    {
        var rows = Objects(node).Where(row => Int(row["id"]) > 0).ToList();
        if (rows.Any(row => IntN(row[provider]) is not > 0))
            return (null, "invalid response");
        return (rows.Find(row => IntN(row[provider]) == id), null);
    }

    internal static (JsonObject? Season, string? Error) FindSeason(JsonObject series, int? number)
    {
        if (series["seasons"] is not JsonArray seasons
            || seasons.Any(row => row is not JsonObject season || IntN(season["seasonNumber"]) is not >= 0))
            return (null, "invalid response");

        var match = Objects(seasons).FirstOrDefault(row => IntN(row["seasonNumber"]) == number);
        return match == null ? (null, SeasonNotFound) : (match, null);
    }

    private Task<(JsonNode? Node, string? Error)> GetAsync(ArrInstance instance, string path, long generation, CancellationToken ct)
        => http.SendAsync(instance, HttpMethod.Get, path, null, ArrHttp.LookupTimeout, ct, generation: generation);

    private sealed class SeriesList(long generation)
    {
        public long Generation { get; } = generation;
        /// <summary>The map published after a successful list read.</summary>
        public SeriesIdentity? Identity;
    }

    /// <summary>Fallback provider mappings for one Sonarr instance, without mutable series state.</summary>
    private sealed record SeriesIdentity(Dictionary<int, int> ByTmdb, Dictionary<string, int> ByImdb)
    {
        /// <summary>Prefers a TMDB match, then tries IMDb. Zero means no match.</summary>
        public int Find(ArrResolvedItem item)
        {
            if (item.SeriesTmdbId is > 0 and var tmdbId && ByTmdb.TryGetValue(tmdbId, out var id))
                return id;
            return item.SeriesImdbId != null ? ByImdb.GetValueOrDefault(item.SeriesImdbId) : 0;
        }
    }
}

internal sealed record ArrInstanceMatch(ArrInstance Instance, int ArrId, IReadOnlyList<int> EpisodeIds, bool Monitored,
    bool HasFile, int? EpisodeFileCount = null, int? EpisodeCount = null);
