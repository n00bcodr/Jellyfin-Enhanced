using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr
{
    /// <summary>
    /// Sonarr/Radarr instance calls shared by several features (restructure S2.0b, moved verbatim from
    /// JellyfinEnhancedController): the corrupt-config warning, the single-attempt fetch-and-map and the per-instance
    /// series/movie lookups.
    /// </summary>
    internal sealed class ArrInstanceClient
    {
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly Logger _logger;

        public ArrInstanceClient(IHttpClientFactory httpClientFactory, Logger logger)
        {
            _httpClientFactory = httpClientFactory;
            _logger = logger;
        }

        // Once-per-value dedup so corrupted instance config logs at Error on first hit and stops
        // spamming on subsequent reads. Keyed by the raw stored JSON so a corrupt→fix→corrupt
        // cycle gets a fresh log entry.
        private static readonly BoundedMap<string, bool> _loggedCorruptArrConfig = new(64, comparer: StringComparer.Ordinal);

        public void WarnIfArrInstancesCorrupt(PluginConfiguration config)
        {
            if (config.IsSonarrInstancesCorrupt())
            {
                var key = "sonarr:" + (config.SonarrInstances ?? "");
                if (_loggedCorruptArrConfig.TryAdd(key, true))
                    _logger.Error("[Arr] SonarrInstances config is corrupt JSON — instance list is effectively empty. "
                        + "Endpoints will return no Sonarr data until the admin opens the config page and resets it. "
                        + DescribeCorruptValue(config.SonarrInstances));
            }
            if (config.IsRadarrInstancesCorrupt())
            {
                var key = "radarr:" + (config.RadarrInstances ?? "");
                if (_loggedCorruptArrConfig.TryAdd(key, true))
                    _logger.Error("[Arr] RadarrInstances config is corrupt JSON — instance list is effectively empty. "
                        + "Endpoints will return no Radarr data until the admin opens the config page and resets it. "
                        + DescribeCorruptValue(config.RadarrInstances));
            }
        }

        /// <summary>
        /// Why a whole service has nothing to read: its stored instance list is damaged (also logged, once), or every
        /// instance in it is switched off. These start the <c>errors</c> of a route that reads all instances, so a
        /// configuration problem never looks like an empty answer.
        /// </summary>
        /// <param name="config">The plugin configuration.</param>
        /// <returns>The entries, in the shape of a failed instance's; empty when both services can be read.</returns>
        public List<object> ReportUnusableServices(PluginConfiguration config)
        {
            WarnIfArrInstancesCorrupt(config);
            var errors = new List<object>();
            Report("Sonarr", config.IsSonarrInstancesCorrupt(), config.GetEnabledSonarrInstances().Count, config.GetSonarrInstances().Count);
            Report("Radarr", config.IsRadarrInstancesCorrupt(), config.GetEnabledRadarrInstances().Count, config.GetRadarrInstances().Count);
            return errors;

            void Report(string service, bool corrupt, int enabled, int stored)
            {
                if (corrupt)
                    errors.Add(new { instanceName = service, source = service, reason = "config corrupt — see server logs" });
                else if (enabled == 0 && stored > 0)
                    errors.Add(new { instanceName = service, source = service, reason = $"all {service} instances are disabled" });
            }
        }

        // The stored list holds each instance's URL and API key: log its size and where the
        // parser stopped, never its text.
        private static string DescribeCorruptValue(string? raw)
        {
            raw ??= "";
            try
            {
                JsonSerializer.Deserialize<List<ArrInstance>>(raw);
                return $"Stored value: {raw.Length} characters.";
            }
            catch (JsonException ex)
            {
                return $"Stored value: {raw.Length} characters, not valid JSON at line {(ex.LineNumber ?? 0) + 1}, byte {(ex.BytePositionInLine ?? 0) + 1}.";
            }
        }

        /// <summary>Whether an error of <see cref="FetchAndMapAsync"/> describes the instance rather than what was asked of it.</summary>
        /// <param name="error">The error.</param>
        internal static bool IsInstanceWide(string error)
            => error is "timeout" or "network error"
                || error == ArrUrlGuard.Rejected
                || error == ConfiguredAddressHttp.RedirectedElsewhere
                || error.StartsWith("authentication failed", StringComparison.Ordinal);

        /// <summary>
        /// Writes a failed read, unless the log has it: an open page asks every few seconds, so an outage is said when it
        /// starts, once an hour while it lasts, and when it is over (<see cref="Answered"/>).
        /// </summary>
        /// <param name="instance">The instance that was asked.</param>
        /// <param name="contextLabel">What was asked for.</param>
        /// <param name="error">Why it failed, as the caller is told.</param>
        /// <param name="line">The line for the log.</param>
        internal void LogFailure(ArrInstance instance, string contextLabel, string error, string line)
        {
            // A proxy says with these that there is no answer from the instance behind it.
            var service = IsInstanceWide(error) || error is "HTTP 502" or "HTTP 503" or "HTTP 504" ? Outage(instance) : Outage(instance, contextLabel);
            if (OutageLog.IsNews(service, error, OutageLog.Reminder)) _logger.Error($"[Arr] {line}");
        }

        private void Answered(ArrInstance instance, string contextLabel)
        {
            if (OutageLog.IsOver(Outage(instance))) _logger.Info($"[Arr] {instance.Name} answers again");
            if (OutageLog.IsOver(Outage(instance, contextLabel))) _logger.Info($"[Arr] {WithoutId(contextLabel)} from {instance.Name} can be read again");
        }

        private static string Outage(ArrInstance instance) => "Arr " + instance.Url;

        private static string Outage(ArrInstance instance, string contextLabel) => $"Arr {instance.Url} {WithoutId(contextLabel)}";

        // "Sonarr series (TVDB 123)": every title would be an outage of its own.
        private static string WithoutId(string contextLabel) => contextLabel.Split(" (")[0];

        public async Task<(T Result, string? Error)> FetchAndMapAsync<T>(
            ArrInstance instance,
            string endpointPath,
            Func<dynamic?, T> mapper,
            T emptyResult,
            TimeSpan timeout,
            string contextLabel,
            CancellationToken ct,
            string authHeaderName = "X-Api-Key",
            bool quietNotFound = false)
        {
            (T Result, string? Error) Failed(string error, string line)
            {
                LogFailure(instance, contextLabel, error, line);
                return (emptyResult, error);
            }

            if (!await ArrUrlGuard.IsAllowedUrlAsync(instance.Url, ct).ConfigureAwait(false))
                return Failed(ArrUrlGuard.Rejected, $"IsAllowedUrl rejected outbound URL of {instance.Name}: {instance.Url}");

            try
            {
                var url = instance.Url.TrimEnd('/');
                // Arr (Sonarr/Radarr) instances are commonly fronted by reverse proxies that
                // 301/302 from http to https or to a base path: those redirects are followed,
                // but one to another host (a login page) never gets the API key.
                using var response = await ConfiguredAddressHttp.SendAsync(
                    _httpClientFactory,
                    $"{url}{endpointPath}",
                    target =>
                    {
                        var request = new HttpRequestMessage(HttpMethod.Get, target);
                        request.Headers.TryAddWithoutValidation(authHeaderName, instance.ApiKey);
                        return request;
                    },
                    timeout,
                    ct).ConfigureAwait(false);

                if (response.StatusCode == System.Net.HttpStatusCode.Unauthorized
                    || response.StatusCode == System.Net.HttpStatusCode.Forbidden)
                {
                    // Before the FetchAndMapAsync consolidation this path only surfaced via the
                    // response envelope, so a bad API key would leave no server-side trail. Log
                    // at Error to keep diagnosability on par with the exception branches below.
                    return Failed($"authentication failed ({(int)response.StatusCode})", $"Authentication failed for {contextLabel} from {instance.Name}: HTTP {(int)response.StatusCode}");
                }

                if (!response.IsSuccessStatusCode)
                {
                    // quietNotFound: the caller probes for a newer route and falls back on 404.
                    var error = $"HTTP {(int)response.StatusCode}";
                    if (quietNotFound && response.StatusCode == System.Net.HttpStatusCode.NotFound) return (emptyResult, error);
                    return Failed(error, $"Upstream error fetching {contextLabel} from {instance.Name}: {error}");
                }

                var json = await response.Content.ReadAsStringAsync(ct);
                var data = Newtonsoft.Json.JsonConvert.DeserializeObject<dynamic>(json);
                var result = mapper(data);
                Answered(instance, contextLabel);
                return (result, null);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (RedirectedElsewhereException ex)
            {
                return Failed(ConfiguredAddressHttp.RedirectedElsewhere, $"Could not fetch {contextLabel} from {instance.Name}: {ex.Message}");
            }
            catch (HttpRequestException ex)
            {
                return Failed(ex.InnerException is RefusedAddressException ? ArrUrlGuard.Rejected : "network error", $"Network error fetching {contextLabel} from {instance.Name}: {ex.Message}");
            }
            catch (TaskCanceledException ex)
            {
                return Failed("timeout", $"Timeout fetching {contextLabel} from {instance.Name}: {ex.Message}");
            }
            catch (Newtonsoft.Json.JsonException ex)
            {
                return Failed("invalid response", $"Invalid JSON from {contextLabel} {instance.Name}: {ex.Message}");
            }
            catch (Exception ex)
            {
                return Failed("internal error", $"Unexpected error fetching {contextLabel} from {instance.Name}: {ex.Message}");
            }
        }

        /// <summary>
        /// The list in an answer, for a mapper of <see cref="FetchAndMapAsync"/>. A 200 without one (an empty body, null, a
        /// proxy's own JSON) is an invalid response, not an instance that has nothing.
        /// </summary>
        /// <param name="data">The parsed answer.</param>
        /// <param name="property">The property that holds the list; null when the answer itself is the list.</param>
        /// <returns>The list, for a loop over dynamic entries.</returns>
        internal static dynamic ListIn(dynamic? data, string? property = null)
        {
            var list = property == null ? data as Newtonsoft.Json.Linq.JToken : (data as Newtonsoft.Json.Linq.JObject)?[property];
            return list as Newtonsoft.Json.Linq.JArray ?? throw new Newtonsoft.Json.JsonSerializationException("the answer has no list");
        }

        // An empty list means the instance does not have the title; no list at all is no answer.
        private static dynamic? SingleItemOrNull(dynamic? data)
        {
            if (data is Newtonsoft.Json.Linq.JArray arr)
                return arr.Count > 0 ? arr[0] : null;
            return data as Newtonsoft.Json.Linq.JObject ?? throw new Newtonsoft.Json.JsonSerializationException("the answer has no list");
        }

        public async Task<ArrFetchOutcome> FetchSeriesInfoFromInstance(ArrInstance instance, int tvdbId, CancellationToken ct)
        {
            var (match, error) = await FetchAndMapAsync<object?>(
                instance,
                $"/api/v3/series?tvdbId={tvdbId}",
                data =>
                {
                    var item = SingleItemOrNull(data);
                    if (item == null) return null;
                    var titleSlug = (string?)item.titleSlug;
                    // Treat empty/missing titleSlug as "no match" rather than returning a record
                    // that would render a broken `/series/null` link on the frontend. The legacy
                    // single-instance endpoint already had this guard; preserve it here.
                    if (string.IsNullOrEmpty(titleSlug)) return null;
                    return new
                    {
                        instanceName = instance.Name,
                        instanceUrl = instance.Url,
                        titleSlug,
                        urlMappings = instance.UrlMappings,
                        episodeFileCount = (int?)item.statistics?.episodeFileCount ?? 0,
                        episodeCount = (int?)item.statistics?.episodeCount ?? 0,
                        percentOfEpisodes = (double?)item.statistics?.percentOfEpisodes ?? 0,
                        sizeOnDisk = (long?)item.statistics?.sizeOnDisk ?? 0,
                        rootFolderPath = GetRootFolderFromPath((string?)item.path)
                    };
                },
                emptyResult: null,
                timeout: TimeSpan.FromSeconds(10),
                contextLabel: $"Sonarr series (TVDB {tvdbId})",
                ct: ct).ConfigureAwait(false);
            return new ArrFetchOutcome { Match = match, Error = error };
        }

        public async Task<ArrFetchOutcome> FetchMovieInfoFromInstance(ArrInstance instance, int tmdbId, CancellationToken ct)
        {
            var (match, error) = await FetchAndMapAsync<object?>(
                instance,
                $"/api/v3/movie?tmdbId={tmdbId}",
                data =>
                {
                    var item = SingleItemOrNull(data);
                    if (item == null) return null;
                    return new
                    {
                        instanceName = instance.Name,
                        instanceUrl = instance.Url,
                        urlMappings = instance.UrlMappings,
                        hasFile = (bool?)item.hasFile ?? false,
                        sizeOnDisk = (long?)item.sizeOnDisk ?? 0,
                        rootFolderPath = GetRootFolderFromPath((string?)item.path)
                    };
                },
                emptyResult: null,
                timeout: TimeSpan.FromSeconds(10),
                contextLabel: $"Radarr movie (TMDB {tmdbId})",
                ct: ct).ConfigureAwait(false);
            return new ArrFetchOutcome { Match = match, Error = error };
        }

        /// <summary>
        /// Whether a path of Sonarr or Radarr is one of Windows: it begins with a drive or a share (<c>D:\</c>, <c>\\nas\films</c>).
        /// There both slashes separate and capitals make no difference. In any other a <c>\</c> can be part of a name, and
        /// <c>/films/Kids</c> and <c>/films/kids</c> are two folders.
        /// </summary>
        public static bool IsWindowsPath(string path)
            => path.StartsWith(@"\\", StringComparison.Ordinal)
                || (path.Length > 2 && char.IsAsciiLetter(path[0]) && path[1] == ':' && path[2] is '\\' or '/');

        /// <summary>
        /// The folder a title's own folder lies in; the calendar shows a title that is not in the library yet by the others there.
        /// Null when a Windows path has no such folder: a server's shares, or its drives, have nothing in common.
        /// </summary>
        public static string? GetRootFolderFromPath(string? path)
        {
            if (string.IsNullOrWhiteSpace(path))
                return null;

            if (IsWindowsPath(path))
            {
                var share = path[0] == '\\';
                var parts = path.Split(['\\', '/'], StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length < (share ? 3 : 2))
                    return null;

                var folder = string.Join('\\', parts[..^1]);
                return share ? @"\\" + folder : parts.Length == 2 ? folder + '\\' : folder;
            }

            var trimmed = path.TrimEnd('/');
            var lastSlash = trimmed.LastIndexOf('/');
            if (lastSlash <= 0)
                return trimmed;

            return trimmed.Substring(0, lastSlash);
        }
    }

    internal struct ArrFetchOutcome
    {
        public object? Match;
        public string? Error;
    }
}
