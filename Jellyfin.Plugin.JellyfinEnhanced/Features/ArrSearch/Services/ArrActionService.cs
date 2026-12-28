using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using static Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services.ArrInstanceConfiguration;
using static Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services.ArrSearchMapping;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;

public sealed class ArrActionService
{
    private const int MaxMonitorLocks = 64;

    /// <summary>How long to defer series, season and episode monitoring writes after one ends uncertain.</summary>
    private static readonly TimeSpan MonitorFenceDuration = TimeSpan.FromMinutes(2);

    /// <summary>A definite refusal while an earlier change can still be applying in Sonarr.</summary>
    private const string MonitorUnsettled = "A previous change to this series hasn't settled yet; try again in a minute.";
    private static readonly TimeSpan CommandTimeout = TimeSpan.FromSeconds(20);
    private static readonly TimeSpan ReleaseTimeout = TimeSpan.FromSeconds(90);

    /// <summary>Leaves time within the client's 30-second timeout for status to read the matched queues.</summary>
    private static readonly TimeSpan ResolutionBudget = TimeSpan.FromSeconds(15);
    private static readonly string[] MinimumAvailability = ["announced", "inCinemas", "released"];
    private static readonly string[] SeriesTypes = ["standard", "daily", "anime"];
    internal const string Expired = "This release list has expired. Search again.";

    private readonly ArrHttp _http;
    private readonly TimeProvider _clock;
    private readonly ArrTargetResolver _resolver;
    private readonly ArrReleaseHandles _handles;
    private readonly ArrManageQueue _queue;
    private readonly object _monitorGate = new();
    private readonly Dictionary<(string Url, int SeriesId), SeriesMonitorLock> _monitorLocks = new();

    private readonly ArrQueueSnapshot? _progressQueue;

    /// <summary>Creates the arr actions service and connects successful writes to the progress watcher.</summary>
    public ArrActionService(IHttpClientFactory http, Logger logger, ArrQueueSnapshot? progressQueue = null)
        : this(http, logger, TimeProvider.System)
    {
        _progressQueue = progressQueue;
    }

    internal ArrActionService(IHttpClientFactory http, Logger logger, TimeProvider clock)
    {
        _http = new(http, logger) { Clock = clock };
        _clock = clock;
        _resolver = new(_http);
        _handles = new(clock);
        _queue = new(_http);
    }

    internal async Task<ArrContextDto> BuildContextAsync(ArrResolvedItem item, ArrSearchConfiguration config, CancellationToken ct)
    {
        var result = new ArrContextDto
        {
            Kind = item.Kind.ToString().ToLowerInvariant(),
            Service = item.IsRadarr || item.IsSonarr ? item.Service : null,
            Name = item.Name,
            SeasonNumber = item.SeasonNumber,
            EpisodeNumber = item.EpisodeNumber,
            HasIdentity = item.HasArrIdentity,
            ResolutionComplete = true,
            SupportsInteractive = item.SupportsInteractive,
            CanManage = config.ManageEnabled
        };
        if (item.Kind == ArrMediaKind.Unknown)
            return result;

        var pool = config.For(item);
        result.ServiceConfigured = pool.ServiceConfigured;
        result.Errors.AddRange(pool.Errors);
        using var deadline = new CancellationTokenSource(ResolutionBudget, _clock);
        var (matches, errors, absent) = await _resolver.ResolveAsync(item, pool.Instances, pool.Generation, ct, deadline.Token).ConfigureAwait(false);
        result.Errors.AddRange(errors);
        result.Errors.AddRange(absent);
        result.ResolutionComplete = pool.Errors.Count == 0 && errors.Count == 0;
        foreach (var match in matches)
        {
            result.Targets.Add(new ArrTargetDto
            {
                InstanceName = match.Instance.Name,
                Revision = Revision(item.Service, match.Instance),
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

    internal async Task<ArrDispatchResultDto> DispatchAutoSearchAsync(
        ArrResolvedItem item, ArrSearchConfiguration config, string? instanceName, CancellationToken ct)
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(45), _clock);
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(ct, deadline.Token);
        var pool = config.For(item);
        var result = new ArrDispatchResultDto();
        if (config.Generation != Generation)
        {
            result.Errors.Add(DispatchError(string.IsNullOrWhiteSpace(instanceName) ? item.ServiceLabel : instanceName, ConfigurationChanged));
            return result;
        }

        var instances = pool.Instances;
        if (!string.IsNullOrWhiteSpace(instanceName))
        {
            if (pool.Find(instanceName) is not { } named)
            {
                result.Errors.Add(DispatchError(instanceName, pool.NameError(instanceName)));
                return result;
            }
            instances = [named];
        }
        else
        {
            result.Errors.AddRange(pool.Errors.Select(error => DispatchError(error.InstanceName, error.Reason)));
        }

        List<ArrInstanceMatch> matches;
        try
        {
            var resolution = await _resolver.ResolveAsync(item, instances, pool.Generation, budget.Token).ConfigureAwait(false);
            matches = resolution.Matches;
            result.Errors.AddRange(resolution.Errors.Concat(resolution.Absent)
                .Select(error => DispatchError(error.InstanceName, error.Reason)));
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested && budget.IsCancellationRequested)
        {
            result.Errors.AddRange(instances.Take(ArrTargetResolver.MaxResolvedInstances)
                .Select(instance => DispatchError(instance.Name, "not attempted (time budget)")));
            if (instances.Count > ArrTargetResolver.MaxResolvedInstances)
                result.Errors.Add(DispatchError(item.ServiceLabel, "resolution is limited to 32 configured instances"));
            return result;
        }

        // A caller that left also cancels the budget: the rest are not sent, and what was sent is still reported.
        foreach (var match in matches)
        {
            var command = AutoSearchCommand(item, match.ArrId, match.EpisodeIds);
            if (budget.IsCancellationRequested || command == null)
            {
                result.Errors.Add(DispatchError(match.Instance.Name,
                    budget.IsCancellationRequested ? "not attempted (time budget)" : "unsupported item kind"));
                continue;
            }

            ArrHttpResult write;
            try
            {
                write = await _http.SendWriteAsync(match.Instance, HttpMethod.Post, "/api/v3/command", command.Body,
                    CommandTimeout, ct, pool.Generation, budget.Token).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                // ArrHttp throws only for a command never sent; an earlier instance's search still has to be reported.
                result.Errors.Add(DispatchError(match.Instance.Name, "not attempted (time budget)"));
                continue;
            }
            if (write.Error == null || write.IsWriteUncertain)
                InvalidateQueue();
            if (write.Error == null)
                result.Dispatched.Add(new ArrDispatchDto { InstanceName = match.Instance.Name, CommandName = command.Name });
            else
                result.Errors.Add(DispatchError(match.Instance.Name, write.Error, write.IsWriteUncertain));
        }

        if (result.Dispatched.Count == 0 && result.Errors.Count == 0)
            result.Errors.Add(DispatchError(item.ServiceLabel, "not tracked in any configured instance"));
        return result;
    }

    internal async Task<ArrReleaseListDto> ListReleasesAsync(
        ArrResolvedItem item, ArrSearchConfiguration config, string instanceName, Guid caller, CancellationToken ct)
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(110), _clock);
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(ct, deadline.Token);
        var result = new ArrReleaseListDto { InstanceName = instanceName, Service = item.Service };
        try
        {
            var pool = config.For(item);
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
            result.Error = error == ConfigurationChanged ? Expired : error ?? (node is JsonArray ? null : "invalid response");
            if (result.Error != null)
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
            if (!_handles.TryStore(item, match, caller, pool.Generation, releases))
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
        ArrResolvedItem item, ArrSearchConfiguration config, string key, Guid caller, CancellationToken ct)
    {
        var pool = config.For(item);
        var entry = _handles.Get(key, caller, pool.Generation);
        if (entry == null || entry.Scope.Generation != Generation)
            return (Expired, 410, null);

        var scope = entry.Scope;
        if (scope.ItemId != item.ItemId)
            return ("This release belongs to another item.", 400, scope.InstanceName);
        var instance = pool.Find(scope.InstanceName);
        if (scope.Service != item.Service || instance == null || scope.UrlHash != Hash(instance.Url))
            return (Expired, 410, scope.InstanceName);

        var body = new JsonObject { ["guid"] = entry.Guid, ["indexerId"] = entry.IndexerId };
        if (item.IsRadarr)
            body["movieId"] = scope.ArrId;
        else
        {
            body["seriesId"] = scope.ArrId;
            // Sonarr uses episodeId as its fallback for an unmapped episode without an override.
            if (scope.EpisodeIds.Count > 0)
            {
                body["episodeId"] = scope.EpisodeIds[0];
                body["episodeIds"] = IdArray(scope.EpisodeIds);
            }
        }

        var write = await _http.SendWriteAsync(instance, HttpMethod.Post, "/api/v3/release", body,
            ArrHttp.MutateTimeout, ct, pool.Generation).ConfigureAwait(false);
        if (write.Error == ConfigurationChanged || write.ReleaseCacheMiss)
            return (Expired, 410, instance.Name);
        if (write.Error == null || write.IsWriteUncertain)
            InvalidateQueue();
        if (write.IsWriteUncertain)
            return (ArrHttp.OutcomeUnknown, 504, instance.Name);
        return (write.Error == null ? null : $"Grab failed: {write.Error}", write.Error == null ? 200 : 502, instance.Name);
    }

    internal async Task<ArrDispatchResultDto> SetMonitoredAsync(
        ArrResolvedItem item, ArrSearchConfiguration config, bool monitored, string instanceName, CancellationToken ct, string? revision = null)
    {
        const string configurationChangedCode = "configurationChanged";
        var result = new ArrDispatchResultDto();
        if (config.Generation != Generation)
        {
            result.Errors.Add(DispatchError(instanceName, ConfigurationChanged, code: configurationChangedCode));
            return result;
        }

        var pool = config.For(item);
        if (revision != null && (pool.Find(instanceName) is not { } instance || revision != Revision(item.Service, instance)))
        {
            result.Errors.Add(DispatchError(instanceName, ConfigurationChanged, code: configurationChangedCode));
            return result;
        }

        // Resolution, the series lock and the write share one deadline, under the client's 60 s timeout.
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(45), _clock);
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(ct, deadline.Token);
        ArrHttpResult write;
        // From the first question on, as with an addition.
        SeerrCaches.InvalidateArrReleases();
        try
        {
            var (match, reason) = await ResolveNamedAsync(item, pool, instanceName, budget.Token).ConfigureAwait(false);
            write = match == null
                ? new ArrHttpResult(null, reason)
                : item.IsSonarr
                    ? await MonitorSeriesAsync(item, match, monitored, pool.Generation, ct, budget.Token).ConfigureAwait(false)
                    : await MonitorAsync(item, match, monitored, pool.Generation, ct, budget.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested && budget.IsCancellationRequested)
        {
            write = new(null, "timeout");
        }

        if (write.Error == "not attempted (time budget)")
            write = write with { Error = "timeout" };
        if (write.Error != null)
            result.Errors.Add(DispatchError(instanceName, write.Error, write.IsWriteUncertain,
                code: write.Error == ConfigurationChanged ? configurationChangedCode : null));
        else
            result.Dispatched.Add(new ArrDispatchDto { InstanceName = instanceName, CommandName = monitored ? "monitor" : "unmonitor" });
        return result;
    }

    /// <summary>Serializes all Sonarr monitoring changes for the resolved series and fences uncertain writes.</summary>
    private async Task<ArrHttpResult> MonitorSeriesAsync(
        ArrResolvedItem item, ArrInstanceMatch match, bool monitored, long generation, CancellationToken ct, CancellationToken budget)
    {
        // Names, host case, trailing DNS dots and explicit default ports can differ for the same Sonarr destination.
        var key = (Destination(match.Instance.Url), match.ArrId);
        SeriesMonitorLock entry;
        lock (_monitorGate)
        {
            if (generation != Generation)
                return new(null, ConfigurationChanged);

            var now = _clock.GetUtcNow();
            foreach (var (expiredKey, expired) in _monitorLocks
                .Where(pair => pair.Value.Users == 0 && !pair.Value.IsFenced(generation, now)).ToArray())
            {
                _monitorLocks.Remove(expiredKey);
                expired.Semaphore.Dispose();
            }

            if (!_monitorLocks.TryGetValue(key, out var existing))
            {
                if (_monitorLocks.Count >= MaxMonitorLocks)
                    return new(null, "too many active series monitor requests; try again");
                existing = new SeriesMonitorLock();
                _monitorLocks.Add(key, existing);
            }
            if (existing.IsFenced(generation, now))
                return new(null, MonitorUnsettled);
            entry = existing;
            entry.Users++;
        }

        var acquired = false;
        try
        {
            acquired = await entry.Semaphore.WaitAsync(TimeSpan.FromSeconds(5), budget).ConfigureAwait(false);
            if (!acquired)
                return new(null, "another monitor request is in progress for this series; try again");
            lock (_monitorGate)
            {
                if (generation != Generation)
                    return new(null, ConfigurationChanged);
                if (entry.IsFenced(generation, _clock.GetUtcNow()))
                    return new(null, MonitorUnsettled);
            }

            var write = await MonitorAsync(item, match, monitored, generation, ct, budget).ConfigureAwait(false);
            if (write.IsWriteUncertain)
            {
                lock (_monitorGate)
                {
                    if (generation == Generation)
                        entry.Fence = (generation, _clock.GetUtcNow() + MonitorFenceDuration);
                }
            }
            return write;
        }
        finally
        {
            lock (_monitorGate)
            {
                if (acquired)
                    entry.Semaphore.Release();
                if (--entry.Users == 0 && !entry.IsFenced(Generation, _clock.GetUtcNow()))
                {
                    _monitorLocks.Remove(key);
                    entry.Semaphore.Dispose();
                }
            }
        }
    }

    private async Task<ArrHttpResult> MonitorAsync(
        ArrResolvedItem item, ArrInstanceMatch match, bool monitored, long generation, CancellationToken ct, CancellationToken budget)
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
                var (node, error) = await GetAsync(instance, path, generation, budget).ConfigureAwait(false);
                if (error != null)
                    return new(null, error);
                if (node is not JsonObject series)
                    return new(null, "invalid response");
                var (season, reason) = ArrTargetResolver.FindSeason(series, item.SeasonNumber);
                if (season == null)
                    return new(null, reason);
                season["monitored"] = monitored;
                body = series;
                break;
            }
            default:
                return new(null, "unsupported item kind");
        }

        var write = await WriteMediaAsync(item, instance, HttpMethod.Put, path, body, generation, ct, budget).ConfigureAwait(false);
        if (write.SentInternalServerError && item.Kind is ArrMediaKind.Season or ArrMediaKind.Episode)
        {
            var readPath = item.Kind == ArrMediaKind.Season ? path : ArrTargetResolver.EpisodeListPath(item, match.ArrId);
            var node = await ReadBackAsync(instance, readPath, generation, budget).ConfigureAwait(false);
            var confirmed = MonitorStateMatches(item, match, monitored, node);
            if (item.Kind == ArrMediaKind.Season && confirmed == false)
            {
                var episodes = await ReadBackAsync(instance, ArrTargetResolver.EpisodeListPath(item, match.ArrId),
                    generation, budget).ConfigureAwait(false);
                if (!SeasonEpisodesStillHaveOldFlag(episodes, monitored))
                    confirmed = null;
            }
            _resolver.InvalidateSeriesList(instance);
            return confirmed switch
            {
                true => new(null, null),
                false => write,
                null => new(null, ArrHttp.OutcomeUnknown, OutcomeUnknown: true)
            };
        }
        return write;
    }

    /// <summary>Whether a valid season episode list shows no episode with the requested monitoring flag.</summary>
    private static bool SeasonEpisodesStillHaveOldFlag(JsonNode? node, bool monitored) =>
        node is JsonArray episodes && episodes.All(episode =>
            episode is JsonObject row && bool.TryParse(Str(row["monitored"]), out var actual) && actual != monitored);

    /// <summary>Compares the requested flags, or returns null if the read could not establish one state for all of them.</summary>
    private static bool? MonitorStateMatches(ArrResolvedItem item, ArrInstanceMatch match, bool monitored, JsonNode? node)
    {
        if (item.Kind == ArrMediaKind.Season)
        {
            if (node is not JsonObject series || Int(series["id"]) != match.ArrId)
                return null;
            var (season, _) = ArrTargetResolver.FindSeason(series, item.SeasonNumber);
            return bool.TryParse(Str(season?["monitored"]), out var actual) ? actual == monitored : null;
        }

        var flags = new Dictionary<int, bool>();
        foreach (var row in Objects(node))
        {
            var id = Int(row["id"]);
            if (match.EpisodeIds.Contains(id)
                && (!bool.TryParse(Str(row["monitored"]), out var actual) || !flags.TryAdd(id, actual)))
                return null;
        }
        // One changed and one not: neither done nor untouched.
        return flags.Count == match.EpisodeIds.Count && flags.Values.Distinct().Count() == 1 ? flags.ContainsValue(monitored) : null;
    }

    internal Task<ArrAddOptionsDto> GetAddOptionsAsync(
        ArrResolvedItem item, ArrSearchConfiguration config, string instanceName, CancellationToken ct) =>
        LoadAddOptionsAsync(item, config.For(item), instanceName, ct);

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

        result.Revision = Revision(item.Service, instance);
        var (profiles, profileError) = await GetAsync(instance, "/api/v3/qualityprofile", pool.Generation, ct).ConfigureAwait(false);
        if (profileError != null)
        {
            result.Error = profileError;
            return result;
        }

        var (roots, rootError) = await GetAsync(instance, "/api/v3/rootfolder", pool.Generation, ct).ConfigureAwait(false);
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

    internal async Task<(string? Error, int? ArrId, bool IsRefusal, bool OutcomeUnknown)> AddAsync(
        ArrResolvedItem item, ArrSearchConfiguration config, ArrAddRequest request, CancellationToken ct)
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(60), _clock);
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(ct, deadline.Token);
        try
        {
            return await AddWithinBudgetAsync(item, config, request, ct, budget.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested && budget.IsCancellationRequested)
        {
            return ("timeout", null, false, false);
        }
    }

    private async Task<(string? Error, int? ArrId, bool IsRefusal, bool OutcomeUnknown)> AddWithinBudgetAsync(
        ArrResolvedItem item, ArrSearchConfiguration config, ArrAddRequest request, CancellationToken ct, CancellationToken budget)
    {
        if (config.Generation != Generation)
            return (ConfigurationChanged, null, true, false);
        if (!item.CanAdd)
            return ("Only a movie or series can be added.", null, true, false);
        if (!item.HasArrIdentity)
            return ("This item has no TMDB/TVDB id.", null, true, false);
        if (!HasAddIdentity(item))
            return ("This series needs a TVDB id.", null, true, false);
        var pool = config.For(item);
        var name = request.InstanceName ?? string.Empty;
        var instance = pool.Find(name);
        if (request.Revision != null && (instance == null || request.Revision != Revision(item.Service, instance)))
            return (ConfigurationChanged, null, true, false);
        if (request.QualityProfileId <= 0 || string.IsNullOrWhiteSpace(request.RootFolderPath))
            return ("Choose a quality profile and root folder.", null, true, false);
        if (instance == null)
            return (pool.NameError(name), null, true, false);
        if (item.IsRadarr && request.MinimumAvailability != null && !MinimumAvailability.Contains(request.MinimumAvailability, StringComparer.Ordinal))
            return ("Unknown minimum availability.", null, true, false);
        if (item.IsSonarr && request.SeriesType != null && !SeriesTypes.Contains(request.SeriesType, StringComparer.Ordinal))
            return ("Unknown series type.", null, true, false);

        // From the first question on: whoever loses the connection may look at the calendar before the addition has ended.
        SeerrCaches.InvalidateArrReleases();
        var options = await LoadAddOptionsAsync(item, pool, name, budget).ConfigureAwait(false);
        if (options.Error != null)
            return (options.Error, null, options.Error == ConfigurationChanged, false);
        if (!options.QualityProfiles.Any(profile => profile.Id == request.QualityProfileId)
            || !options.RootFolders.Any(root => string.Equals(root.Path, request.RootFolderPath, StringComparison.Ordinal)))
            return ($"That quality profile or root folder is no longer on {name}.", null, true, false);

        var path = item.IsRadarr ? "/api/v3/movie" : "/api/v3/series";
        var term = item.IsRadarr ? $"tmdb:{item.TmdbId}" : $"tvdb:{item.SeriesTvdbId}";
        var (lookup, lookupError) = await GetAsync(instance, $"{path}/lookup?term={term}", pool.Generation, budget).ConfigureAwait(false);
        if (lookupError != null)
            return (lookupError, null, lookupError == ConfigurationChanged, false);
        var candidates = Objects(lookup).Where(row => item.IsRadarr
            ? IntN(row["tmdbId"]) == item.TmdbId : IntN(row["tvdbId"]) == item.SeriesTvdbId).Take(2).ToList();
        if (candidates.Count != 1)
            return ($"Couldn't find exactly one match for this item on {name}.", null, true, false);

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
                var (profiles, _) = await GetAsync(instance, "/api/v3/languageprofile", pool.Generation, budget).ConfigureAwait(false);
                body.Remove("languageProfileId");
                if (Objects(profiles).FirstOrDefault() is { } first && Int(first["id"]) is > 0 and var languageId)
                    body["languageProfileId"] = languageId;
            }
        }

        var write = await WriteMediaAsync(item, instance, HttpMethod.Post, path, body, pool.Generation, ct, budget, add: true)
            .ConfigureAwait(false);
        if (write.SentInternalServerError)
        {
            var provider = item.IsRadarr ? "tmdbId" : "tvdbId";
            var providerId = item.IsRadarr ? item.TmdbId : item.SeriesTvdbId;
            var node = await ReadBackAsync(instance, $"{path}?{provider}={providerId}", pool.Generation, budget).ConfigureAwait(false);
            write = ConfirmAdd(write, node, provider, providerId);
            if (item.IsSonarr)
                _resolver.InvalidateSeriesList(instance);
        }
        if (write.Error == null || write.IsWriteUncertain)
            InvalidateQueue();
        if (write.IsWriteUncertain)
            return (ArrHttp.OutcomeUnknown, null, false, true);
        var error = write.Error == "not attempted (time budget)" ? "timeout" : write.Error;
        return (error, IntN((write.Node as JsonObject)?["id"]), error == ConfigurationChanged, false);
    }

    /// <summary>Settles an add's HTTP 500 with a matching row or a confirmed absence.</summary>
    private static ArrHttpResult ConfirmAdd(ArrHttpResult write, JsonNode? node, string provider, int? providerId)
    {
        if (node is JsonArray rows && rows.All(row => row is JsonObject obj && Int(obj[provider]) > 0 && Int(obj["id"]) > 0))
        {
            var found = Objects(rows).Where(row => IntN(row[provider]) == providerId).Take(2).ToList();
            if (found.Count == 0)
                return write;
            if (found.Count == 1)
                return new(found[0], null);
        }
        return new(null, ArrHttp.OutcomeUnknown, OutcomeUnknown: true);
    }

    /// <summary>Reads back a sent write within its remaining budget, treating a lost read as unconfirmed.</summary>
    private async Task<JsonNode?> ReadBackAsync(ArrInstance instance, string path, long generation, CancellationToken budget)
    {
        try
        {
            var (node, error) = await GetAsync(instance, path, generation, budget).ConfigureAwait(false);
            return error == null ? node : null;
        }
        catch (OperationCanceledException) when (budget.IsCancellationRequested)
        {
            return null;
        }
    }

    private async Task<ArrHttpResult> WriteMediaAsync(
        ArrResolvedItem item, ArrInstance instance, HttpMethod method, string path, JsonObject body, long generation,
        CancellationToken ct, CancellationToken budget = default, bool add = false)
    {
        try
        {
            var write = await _http.SendWriteAsync(instance, method, path, body, ArrHttp.MutateTimeout, ct, generation, budget, add)
                .ConfigureAwait(false);
            if (item.IsSonarr && (write.Error == null || write.IsWriteUncertain))
                _resolver.InvalidateSeriesList(instance);
            return write;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested && item.IsSonarr)
        {
            // The server may still apply a write when its caller disconnects.
            _resolver.InvalidateSeriesList(instance);
            throw;
        }
        finally
        {
            // Whatever the answer: it may have been applied.
            SeerrCaches.InvalidateArrReleases();
        }
    }

    internal async Task<ArrItemStatusDto> GetStatusAsync(ArrResolvedItem item, ArrSearchConfiguration config, CancellationToken ct)
    {
        if (!item.HasArrIdentity)
            return new ArrItemStatusDto();
        var pool = config.For(item);
        using var deadline = new CancellationTokenSource(ResolutionBudget, _clock);
        var (matches, errors, _) = await _resolver.ResolveAsync(item, pool.Instances, pool.Generation, ct, deadline.Token).ConfigureAwait(false);
        var status = await _queue.GetAsync(item, matches, pool.Generation, ct).ConfigureAwait(false);
        status.Errors.AddRange(pool.Errors);
        status.Errors.AddRange(errors);
        status.IsComplete = status.Errors.Count == 0;
        if (matches.Count > 0 || status.IsComplete)
        {
            status.Targets = matches.Select(match => new ArrStatusTargetDto
            {
                InstanceName = match.Instance.Name,
                Revision = Revision(item.Service, match.Instance)
            }).ToList();
        }
        return status;
    }

    private async Task<(ArrInstanceMatch? Match, string? Reason)> ResolveNamedAsync(
        ArrResolvedItem item, ArrInstancePool pool, string name, CancellationToken ct)
    {
        if (pool.Find(name) is not { } instance)
            return (null, pool.NameError(name));
        var (matches, errors, absent) = await _resolver.ResolveAsync(item, [instance], pool.Generation, ct).ConfigureAwait(false);
        return (matches.FirstOrDefault(), errors.FirstOrDefault()?.Reason ?? absent.FirstOrDefault()?.Reason ?? "not tracked in this instance");
    }

    private static bool HasAddIdentity(ArrResolvedItem item) => item.IsRadarr ? item.TmdbId > 0 : item.SeriesTvdbId > 0;

    private Task<(JsonNode? Node, string? Error)> GetAsync(ArrInstance instance, string path, long generation, CancellationToken ct) =>
        _http.SendAsync(instance, HttpMethod.Get, path, null, ArrHttp.LookupTimeout, ct, generation: generation);

    private static ArrDispatchErrorDto DispatchError(string instance, string reason, bool outcomeUnknown = false, string? code = null)
        => new() { InstanceName = instance, Reason = reason, OutcomeUnknown = outcomeUnknown, Code = code };

    private sealed class SeriesMonitorLock
    {
        public SemaphoreSlim Semaphore { get; } = new(1);
        public int Users { get; set; }

        /// <summary>Blocks a new write until expiry or a settings save. Accessed under the monitor gate.</summary>
        public (long Generation, DateTimeOffset Until)? Fence { get; set; }

        /// <summary>Whether this entry blocks writes in the current configuration generation.</summary>
        public bool IsFenced(long generation, DateTimeOffset now)
            => Fence is { } fence && fence.Generation == generation && fence.Until > now;
    }

    private void InvalidateQueue()
    {
        _queue.Invalidate();
        _progressQueue?.Wake(_clock.GetUtcNow());
        SeerrCaches.InvalidateArrQueueCache();
    }
}
