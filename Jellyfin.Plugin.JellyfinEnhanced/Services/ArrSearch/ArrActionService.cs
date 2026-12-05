using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Controllers;
using Jellyfin.Plugin.JellyfinEnhanced.Model.Arr;
using static Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch.ArrInstanceConfiguration;
using static Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch.ArrSearchMapping;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch;

public sealed class ArrActionService
{
    private static readonly TimeSpan CommandTimeout = TimeSpan.FromSeconds(20);
    private static readonly TimeSpan ReleaseTimeout = TimeSpan.FromSeconds(90);
    private static readonly string[] MinimumAvailability = ["announced", "inCinemas", "released"];
    private static readonly string[] SeriesTypes = ["standard", "daily", "anime"];
    private const string Expired = "This release list has expired. Search again.";

    private readonly ArrHttp _http;
    private readonly ArrTargetResolver _resolver;
    private readonly ArrReleaseHandles _handles;
    private readonly ArrManageQueue _queue;

    public ArrActionService(IHttpClientFactory http, Logger logger) : this(http, logger, TimeProvider.System) { }

    internal ArrActionService(IHttpClientFactory http, Logger logger, TimeProvider clock)
    {
        _http = new(http, logger);
        _resolver = new(_http);
        _handles = new(clock);
        _queue = new(_http);
    }

    public async Task<ArrContextDto> BuildContextAsync(ArrResolvedItem item, PluginConfiguration config, CancellationToken ct)
    {
        var result = new ArrContextDto
        {
            Kind = item.Kind.ToString().ToLowerInvariant(),
            Service = item.IsRadarr || item.IsSonarr ? item.Service : null,
            Name = item.Name,
            SeasonNumber = item.SeasonNumber,
            EpisodeNumber = item.EpisodeNumber,
            HasIdentity = item.HasArrIdentity,
            SupportsInteractive = item.SupportsInteractive,
            CanManage = config.ArrSearchManageEnabled
        };
        if (item.Kind == ArrMediaKind.Unknown)
            return result;

        var pool = Capture(item, config);
        result.ServiceConfigured = pool.ServiceConfigured;
        result.Errors.AddRange(pool.Errors);
        var (matches, errors) = await _resolver.ResolveAsync(item, pool.Instances, pool.Generation, ct).ConfigureAwait(false);
        result.Errors.AddRange(errors);
        foreach (var match in matches)
        {
            result.Targets.Add(new ArrTargetDto
            {
                InstanceName = match.Instance.Name,
                Service = item.Service,
                Monitored = match.Monitored,
                HasFile = match.HasFile,
                EpisodeFileCount = match.EpisodeFileCount,
                EpisodeCount = match.EpisodeCount
            });
        }

        if (result.CanManage && item.CanAdd && HasAddIdentity(item))
        {
            var unavailable = matches.Select(match => match.Instance.Name)
                .Concat(errors.Select(error => error.InstanceName)).ToHashSet(StringComparer.Ordinal);
            result.AddableInstances.AddRange(pool.Instances.Take(ArrTargetResolver.MaxResolvedInstances)
                .Select(instance => instance.Name).Where(name => !unavailable.Contains(name)));
        }

        return result;
    }

    public async Task<ArrDispatchResultDto> DispatchAutoSearchAsync(
        ArrResolvedItem item, PluginConfiguration config, string? instanceName, CancellationToken ct)
    {
        using var budget = Budget(ct, 45);
        var pool = Capture(item, config);
        var result = new ArrDispatchResultDto();
        var instances = pool.Instances;
        if (!string.IsNullOrWhiteSpace(instanceName))
        {
            if (pool.Find(instanceName) is not { } named)
            {
                result.Errors.Add(Error(instanceName, pool.NameError(instanceName)));
                return result;
            }
            instances = [named];
        }
        else
        {
            result.Errors.AddRange(pool.Errors);
        }

        List<ArrInstanceMatch> matches;
        try
        {
            var resolution = await _resolver.ResolveAsync(item, instances, pool.Generation, budget.Token).ConfigureAwait(false);
            matches = resolution.Matches;
            result.Errors.AddRange(resolution.Errors);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested && budget.IsCancellationRequested)
        {
            result.Errors.AddRange(instances.Take(ArrTargetResolver.MaxResolvedInstances)
                .Select(instance => Error(instance.Name, "not attempted (time budget)")));
            if (instances.Count > ArrTargetResolver.MaxResolvedInstances)
                result.Errors.Add(Error(item.ServiceLabel, "resolution is limited to 32 configured instances"));
            return result;
        }

        foreach (var match in matches)
        {
            ct.ThrowIfCancellationRequested();
            string? error;
            var command = AutoSearchCommand(item, match.ArrId, match.EpisodeIds);
            if (budget.IsCancellationRequested)
                error = "not attempted (time budget)";
            else if (pool.Generation != Generation)
                error = ConfigurationChanged;
            else if (command == null)
                error = "unsupported item kind";
            else
            {
                try
                {
                    (_, error) = await _http.SendAsync(match.Instance, HttpMethod.Post, "/api/v3/command",
                        command.Body, CommandTimeout, budget.Token, generation: pool.Generation).ConfigureAwait(false);
                }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested && budget.IsCancellationRequested)
                {
                    error = "timeout";
                }

                if (error == null)
                {
                    InvalidateQueue();
                    result.Dispatched.Add(new ArrDispatchDto { InstanceName = match.Instance.Name, CommandName = command.Name });
                    continue;
                }
            }
            result.Errors.Add(Error(match.Instance.Name, error));
        }

        if (result.Dispatched.Count == 0 && result.Errors.Count == 0)
            result.Errors.Add(Error(item.ServiceLabel, "not tracked in any configured instance"));
        return result;
    }

    public async Task<ArrReleaseListDto> ListReleasesAsync(
        ArrResolvedItem item, PluginConfiguration config, string instanceName, CancellationToken ct)
    {
        using var budget = Budget(ct, 110);
        var result = new ArrReleaseListDto { InstanceName = instanceName, Service = item.Service };
        try
        {
            var pool = Capture(item, config);
            var (match, reason) = await ResolveNamedAsync(item, pool, instanceName, budget.Token).ConfigureAwait(false);
            if (match == null)
            {
                result.Error = reason;
                return result;
            }

            var path = InteractiveReleasePath(item, match.ArrId, match.EpisodeIds.Count > 0 ? match.EpisodeIds[0] : null);
            if (path == null)
            {
                result.Error = "unsupported item kind";
                return result;
            }

            var (node, error) = await _http.SendAsync(match.Instance, HttpMethod.Get, path, null, ReleaseTimeout, budget.Token,
                generation: pool.Generation).ConfigureAwait(false);
            result.Error = error == ConfigurationChanged ? Expired : error;
            if (error != null)
                return result;

            if (pool.Generation != Generation)
            {
                result.Error = Expired;
                return result;
            }

            var releases = MapReleases(node).Take(ArrReleaseHandles.MaxRows + 1).ToList();
            result.Truncated = releases.Count > ArrReleaseHandles.MaxRows;
            if (result.Truncated)
                releases.RemoveAt(ArrReleaseHandles.MaxRows);
            if (!_handles.TryStore(item, match.Instance, pool.Generation, releases))
            {
                result.Error = Expired;
                result.Truncated = false;
                return result;
            }
            result.Releases.AddRange(releases.Select(row => row.Dto));
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested && budget.IsCancellationRequested)
        {
            result.Error = "timeout";
        }
        return result;
    }

    internal async Task<(string? Error, int Status, string? Instance)> GrabAsync(
        ArrResolvedItem item, PluginConfiguration config, string key, CancellationToken ct)
    {
        var pool = Capture(item, config);
        var entry = _handles.Get(key, pool.Generation);
        if (entry == null || entry.Generation != Generation)
            return (Expired, 410, null);
        if (entry.ItemId != item.ItemId)
            return ("This release belongs to another item.", 400, entry.InstanceName);
        var instance = pool.Find(entry.InstanceName);
        if (entry.Service != item.Service || instance == null || entry.UrlHash != Hash(instance.Url))
            return (Expired, 410, entry.InstanceName);

        var (_, error) = await _http.SendAsync(instance, HttpMethod.Post, "/api/v3/release",
            new JsonObject { ["guid"] = entry.Guid, ["indexerId"] = entry.IndexerId },
            ArrHttp.MutateTimeout, ct, generation: pool.Generation).ConfigureAwait(false);
        if (error is ConfigurationChanged or "HTTP 404")
            return (Expired, 410, instance.Name);
        if (error == null)
            InvalidateQueue();
        return (error == null ? null : $"Grab failed: {error}", error == null ? 200 : 502, instance.Name);
    }

    public async Task<ArrDispatchResultDto> SetMonitoredAsync(
        ArrResolvedItem item, PluginConfiguration config, bool monitored, string instanceName, CancellationToken ct)
    {
        var pool = Capture(item, config);
        var (match, reason) = await ResolveNamedAsync(item, pool, instanceName, ct).ConfigureAwait(false);
        var result = new ArrDispatchResultDto();
        var error = match == null ? reason : await MonitorAsync(item, match, monitored, pool.Generation, ct).ConfigureAwait(false);
        if (error != null)
            result.Errors.Add(Error(instanceName, error));
        else
            result.Dispatched.Add(new ArrDispatchDto { InstanceName = instanceName, CommandName = monitored ? "monitor" : "unmonitor" });
        return result;
    }

    private async Task<string?> MonitorAsync(ArrResolvedItem item, ArrInstanceMatch match, bool monitored, long generation, CancellationToken ct)
    {
        var instance = match.Instance;
        var body = new JsonObject { ["monitored"] = monitored };
        string path;
        switch (item.Kind)
        {
            case ArrMediaKind.Movie:
                path = "/api/v3/movie/editor";
                body["movieIds"] = new JsonArray(match.ArrId);
                break;
            case ArrMediaKind.Series:
                path = "/api/v3/series/editor";
                body["seriesIds"] = new JsonArray(match.ArrId);
                break;
            case ArrMediaKind.Episode:
                path = "/api/v3/episode/monitor";
                body["episodeIds"] = IdArray(match.EpisodeIds);
                break;
            case ArrMediaKind.Season:
            {
                path = $"/api/v3/series/{match.ArrId}";
                var (node, error) = await GetAsync(instance, path, ct).ConfigureAwait(false);
                if (error != null)
                    return error;
                if (node is not JsonObject series)
                    return "series not found";
                var season = Objects(series["seasons"]).FirstOrDefault(row => IntN(row["seasonNumber"]) == item.SeasonNumber);
                if (season == null)
                    return "season not found";
                season["monitored"] = monitored;
                body = series;
                break;
            }
            default:
                return "unsupported item kind";
        }

        if (generation != Generation)
            return ConfigurationChanged;
        var (_, writeError) = await _http.SendAsync(instance, HttpMethod.Put, path, body, ArrHttp.MutateTimeout, ct,
            generation: generation).ConfigureAwait(false);
        return writeError;
    }

    public Task<ArrAddOptionsDto> GetAddOptionsAsync(
        ArrResolvedItem item, PluginConfiguration config, string instanceName, CancellationToken ct) =>
        LoadAddOptionsAsync(item, Capture(item, config), instanceName, ct);

    private async Task<ArrAddOptionsDto> LoadAddOptionsAsync(
        ArrResolvedItem item, ArrInstancePool pool, string instanceName, CancellationToken ct)
    {
        var result = new ArrAddOptionsDto
        {
            Service = item.Service,
            InstanceName = instanceName,
            MinimumAvailabilityOptions = item.IsRadarr ? new List<string>(MinimumAvailability) : null
        };
        if (pool.Find(instanceName) is not { } instance)
        {
            result.Error = pool.NameError(instanceName);
            return result;
        }

        var (profiles, profileError) = await GetAsync(instance, "/api/v3/qualityprofile", ct).ConfigureAwait(false);
        if (profileError != null)
        {
            result.Error = profileError;
            return result;
        }

        var (roots, rootError) = await GetAsync(instance, "/api/v3/rootfolder", ct).ConfigureAwait(false);
        result.Error = rootError;
        result.QualityProfiles.AddRange(Objects(profiles).Select(row => new ArrQualityProfileDto
        {
            Id = Int(row["id"]), Name = Str(row["name"]) ?? string.Empty
        }));
        result.RootFolders.AddRange(Objects(roots).Select(row => new ArrRootFolderDto
        {
            Path = Str(row["path"]) ?? string.Empty, FreeSpace = Long(row["freeSpace"])
        }));
        return result;
    }

    internal async Task<(string? Error, int? ArrId, bool IsRefusal)> AddAsync(
        ArrResolvedItem item, PluginConfiguration config, ArrAddRequest request, CancellationToken ct)
    {
        using var budget = Budget(ct, 60);
        try
        {
            return await AddWithinBudgetAsync(item, config, request, budget.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested && budget.IsCancellationRequested)
        {
            return ("timeout", null, false);
        }
    }

    private async Task<(string? Error, int? ArrId, bool IsRefusal)> AddWithinBudgetAsync(
        ArrResolvedItem item, PluginConfiguration config, ArrAddRequest request, CancellationToken ct)
    {
        if (!item.CanAdd)
            return ("Only a movie or series can be added.", null, true);
        if (!item.HasArrIdentity)
            return ("This item has no TMDB/TVDB id.", null, true);
        if (!HasAddIdentity(item))
            return ("This series needs a TVDB id.", null, true);
        if (request.QualityProfileId <= 0 || string.IsNullOrWhiteSpace(request.RootFolderPath))
            return ("Choose a quality profile and root folder.", null, true);

        var pool = Capture(item, config);
        var name = request.InstanceName ?? string.Empty;
        if (pool.Find(name) is not { } instance)
            return (pool.NameError(name), null, true);
        if (item.IsRadarr && request.MinimumAvailability != null && !MinimumAvailability.Contains(request.MinimumAvailability, StringComparer.Ordinal))
            return ("Unknown minimum availability.", null, true);
        if (item.IsSonarr && request.SeriesType != null && !SeriesTypes.Contains(request.SeriesType, StringComparer.Ordinal))
            return ("Unknown series type.", null, true);

        var options = await LoadAddOptionsAsync(item, pool, name, ct).ConfigureAwait(false);
        if (options.Error != null)
            return (options.Error, null, false);
        if (!options.QualityProfiles.Any(profile => profile.Id == request.QualityProfileId)
            || !options.RootFolders.Any(root => string.Equals(root.Path, request.RootFolderPath, StringComparison.Ordinal)))
            return ($"That quality profile or root folder is no longer on {name}.", null, true);

        var path = item.IsRadarr ? "/api/v3/movie" : "/api/v3/series";
        var term = item.IsRadarr ? $"tmdb:{item.TmdbId}" : $"tvdb:{item.SeriesTvdbId}";
        var (lookup, lookupError) = await GetAsync(instance, $"{path}/lookup?term={term}", ct).ConfigureAwait(false);
        if (lookupError != null)
            return (lookupError, null, false);
        var candidates = Objects(lookup).Where(row => item.IsRadarr
            ? IntN(row["tmdbId"]) == item.TmdbId : IntN(row["tvdbId"]) == item.SeriesTvdbId).Take(2).ToList();
        if (candidates.Count != 1)
            return ($"Couldn't find exactly one match for this item on {name}.", null, true);

        var body = (JsonObject)candidates[0].DeepClone();
        body["qualityProfileId"] = request.QualityProfileId;
        body["rootFolderPath"] = request.RootFolderPath;
        body["monitored"] = request.Monitored;
        if (item.IsRadarr)
        {
            body["minimumAvailability"] = request.MinimumAvailability ?? "released";
            body["addOptions"] = new JsonObject { ["monitor"] = "movieOnly", ["searchForMovie"] = request.SearchOnAdd };
        }
        else
        {
            body["seasonFolder"] = true;
            if (request.SeriesType != null)
                body["seriesType"] = request.SeriesType;
            body["addOptions"] = new JsonObject { ["monitor"] = "all", ["searchForMissingEpisodes"] = request.SearchOnAdd };
            if (Int(body["languageProfileId"]) <= 0)
            {
                var (profiles, _) = await GetAsync(instance, "/api/v3/languageprofile", ct).ConfigureAwait(false);
                body.Remove("languageProfileId");
                if (Objects(profiles).FirstOrDefault() is { } first && Int(first["id"]) is > 0 and var languageId)
                    body["languageProfileId"] = languageId;
            }
        }

        if (pool.Generation != Generation)
            return (ConfigurationChanged, null, true);
        var (response, error) = await _http.SendAsync(instance, HttpMethod.Post, path, body,
            ArrHttp.MutateTimeout, ct, add: true, generation: pool.Generation).ConfigureAwait(false);
        if (error == ConfigurationChanged)
            return (error, null, true);
        if (error == null)
            InvalidateQueue();
        return (error, IntN((response as JsonObject)?["id"]), false);
    }

    public async Task<ArrItemStatusDto> GetStatusAsync(ArrResolvedItem item, PluginConfiguration config, CancellationToken ct)
    {
        if (!item.HasArrIdentity)
            return new ArrItemStatusDto();
        var pool = Capture(item, config);
        var (matches, _) = await _resolver.ResolveAsync(item, pool.Instances, pool.Generation, ct).ConfigureAwait(false);
        return await _queue.GetAsync(item, matches, pool.Generation, ct).ConfigureAwait(false);
    }

    private async Task<(ArrInstanceMatch? Match, string? Reason)> ResolveNamedAsync(
        ArrResolvedItem item, ArrInstancePool pool, string name, CancellationToken ct)
    {
        if (pool.Find(name) is not { } instance)
            return (null, pool.NameError(name));
        var (matches, errors) = await _resolver.ResolveAsync(item, [instance], pool.Generation, ct).ConfigureAwait(false);
        return (matches.FirstOrDefault(), errors.FirstOrDefault()?.Reason ?? "not tracked in this instance");
    }

    private static bool HasAddIdentity(ArrResolvedItem item) => item.IsRadarr ? item.TmdbId > 0 : item.SeriesTvdbId > 0;

    private Task<(JsonNode? Node, string? Error)> GetAsync(ArrInstance instance, string path, CancellationToken ct) =>
        _http.SendAsync(instance, HttpMethod.Get, path, null, ArrHttp.LookupTimeout, ct);

    private static CancellationTokenSource Budget(CancellationToken ct, int seconds)
    {
        var budget = CancellationTokenSource.CreateLinkedTokenSource(ct);
        budget.CancelAfter(TimeSpan.FromSeconds(seconds));
        return budget;
    }

    private void InvalidateQueue()
    {
        _queue.Invalidate();
        JellyfinEnhancedController.InvalidateArrQueueCache();
    }
}
