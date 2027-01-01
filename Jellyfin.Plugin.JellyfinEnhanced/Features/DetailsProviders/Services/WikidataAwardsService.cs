using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using MediaBrowser.Common.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Models;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services
{
    /// <summary>
    /// Looks up award wins/nominations for a title by TMDB id from Wikidata's
    /// public SPARQL endpoint (no API key required), and caches the result to
    /// disk so the same title is never re-queried.
    ///
    /// Persistence mirrors TagCacheService: an in-memory dictionary is the
    /// source of truth, mutations are debounced to one atomic (temp file +
    /// rename) write instead of a write per lookup. Unlike TagCacheService this
    /// cache is populated lazily (on request, one title at a time) rather than
    /// built up-front for the whole library, so there's no rebuild/reconcile
    /// machinery here — just get-or-fetch.
    ///
    /// "Found" entries get a long TTL (PositiveTtl) rather than being kept
    /// forever: award history for a past ceremony rarely changes, but Wikidata
    /// is crowd-edited and does get corrected/filled in over time (e.g. a
    /// missing nomination category added later), so a title is still worth
    /// re-checking every few months rather than being frozen at first-fetch
    /// accuracy permanently. "Not found" entries (no Wikidata match, or a
    /// match with no award claims) get a much shorter TTL — see NegativeTtl —
    /// since a newly released title can gain Wikidata award data within months
    /// of a first "nothing yet" lookup.
    /// </summary>
    public class WikidataAwardsService : IDisposable
    {
        private const string SparqlEndpoint = "https://query.wikidata.org/sparql";

        // Wikidata's usage policy asks bulk/automated consumers to identify
        // themselves with a descriptive User-Agent (contact info in parens) —
        // an anonymous default UA is a common reason for being throttled.
        private const string UserAgent = "JellyfinEnhancedPlugin/1.0 (https://github.com/n00bcodr/Jellyfin-Enhanced; award data cache, one request per title, per server)";

        private static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(20);
        // Re-check a confirmed "found" title occasionally so Wikidata
        // corrections/additions (a missing category filled in later, etc.)
        // eventually surface — long enough that this is a handful of requests
        // per title per year, not a meaningful load increase over "fetch once".
        private static readonly TimeSpan PositiveTtl = TimeSpan.FromDays(180);
        private static readonly TimeSpan NegativeTtl = TimeSpan.FromDays(30);
        // For a CONFIRMED "no awards" answer only. An unconfirmed (failed)
        // lookup retries much sooner — see AwardsCacheEntry.Confirmed.
        private static readonly TimeSpan RetryTtl = TimeSpan.FromHours(1);
        // After a failure that is not about one title: with awards tags on, the whole library is asked one title after the other.
        private static readonly TimeSpan FailurePause = TimeSpan.FromMinutes(1);
        /// <summary>So many failed queries in a row are an outage; one now and then is a busy Wikidata, and no warning.</summary>
        internal const int FailuresToReportAt = 3;
        // Longest pause a Retry-After can ask for, whatever it says.
        private static readonly TimeSpan MaxPause = TimeSpan.FromHours(1);
        // Queries are a second apart, which a page waits for; a longer wait is a pause Wikidata asked for.
        private static readonly TimeSpan LongestPageWait = TimeSpan.FromSeconds(2);
        // Version 1 named nominees who lost among the winners (see MayNameALoser).
        private const int CurrentSchemaVersion = 2;
        // Titles kept in memory and in awards.json. Well above a library's movies and series, as for the
        // MDBList cache: the awards tag refresh reads every library title through this cache.
        internal const int MaxCacheEntries = 50000;

        private readonly IHttpClientFactory _httpClientFactory;
        private readonly SemaphoreSlim _upstreamGate = new(1, 1);
        // Both belong to whoever holds the gate.
        private DateTimeOffset _nextQuery;
        private int _failures;
        private readonly IApplicationPaths _applicationPaths;
        private readonly Logger _logger;

        private readonly ConcurrentDictionary<string, AwardsCacheEntry> _cache = new();
        private readonly ConcurrentDictionary<string, SemaphoreSlim> _inFlight = new();
        private readonly CappedSave _save;

        /// <summary>The time cache lifetimes and Wikidata's pauses are measured by; tests set their own.</summary>
        internal TimeProvider Clock { get; init; } = TimeProvider.System;

        public WikidataAwardsService(IHttpClientFactory httpClientFactory, IApplicationPaths applicationPaths, Logger logger)
        {
            _httpClientFactory = httpClientFactory;
            _applicationPaths = applicationPaths;
            _logger = logger;
            _save = new CappedSave(SaveToDisk);
            LoadFromDisk();
        }

        private string CacheFilePath =>
            Path.Combine(_applicationPaths.PluginsPath, "configurations", "Jellyfin.Plugin.JellyfinEnhanced", "awards.json");

        private static string CacheKey(string mediaType, string tmdbId) => $"{mediaType}-{tmdbId}";

        /// <summary>
        /// Returns the cached awards entry for this title, fetching from
        /// Wikidata on a cache miss (or an expired negative entry). Concurrent
        /// callers for the SAME title share one in-flight fetch instead of
        /// firing duplicate Wikidata requests (e.g. several users opening the
        /// same item-details page at once on a cold cache).
        /// While Wikidata asked for a pause, the answer is the entry on record
        /// or an unconfirmed one, at once: a page does not wait minutes for it.
        /// </summary>
        public async Task<AwardsCacheEntry> GetAwardsAsync(string mediaType, string tmdbId, CancellationToken cancellationToken)
        {
            var (entry, _) = await LookUpAsync(mediaType, tmdbId, cancellationToken).ConfigureAwait(false);
            return entry
                ?? _cache.GetValueOrDefault(CacheKey(mediaType, tmdbId))
                ?? new AwardsCacheEntry { Found = false, Confirmed = false, FetchedAtUnixMs = Clock.GetUtcNow().ToUnixTimeMilliseconds() };
        }

        /// <summary><see cref="GetAwardsAsync"/> for background work: waits a pause Wikidata asked for out, without
        /// holding up anyone else.</summary>
        public async Task<AwardsCacheEntry> GetAwardsAfterPauseAsync(string mediaType, string tmdbId, CancellationToken cancellationToken)
        {
            while (true)
            {
                var (entry, pause) = await LookUpAsync(mediaType, tmdbId, cancellationToken).ConfigureAwait(false);
                if (entry != null) return entry;
                await Task.Delay(pause, Clock, cancellationToken).ConfigureAwait(false);
            }
        }

        /// <summary>The current entry, looked up when there is none; null, and how long to wait, while Wikidata asked
        /// for a pause.</summary>
        private async Task<(AwardsCacheEntry? Entry, TimeSpan Pause)> LookUpAsync(string mediaType, string tmdbId, CancellationToken cancellationToken)
        {
            var key = CacheKey(mediaType, tmdbId);

            if (_cache.TryGetValue(key, out var cached) && !IsExpired(cached))
            {
                return (cached, TimeSpan.Zero);
            }

            var gate = _inFlight.GetOrAdd(key, _ => new SemaphoreSlim(1, 1));
            await gate.WaitAsync(cancellationToken).ConfigureAwait(false);
            try
            {
                // Re-check: another caller may have populated it while we waited on the gate.
                if (_cache.TryGetValue(key, out cached) && !IsExpired(cached))
                {
                    return (cached, TimeSpan.Zero);
                }

                AwardsCacheEntry fetched;
                await _upstreamGate.WaitAsync(cancellationToken).ConfigureAwait(false);
                try
                {
                    var delay = _nextQuery - Clock.GetUtcNow();
                    if (delay > LongestPageWait) return (null, delay);
                    if (delay > TimeSpan.Zero) await Task.Delay(delay, Clock, cancellationToken).ConfigureAwait(false);
                    fetched = await FetchFromWikidataAsync(mediaType, tmdbId, cancellationToken).ConfigureAwait(false);
                    if (_nextQuery < Clock.GetUtcNow().AddSeconds(1)) _nextQuery = Clock.GetUtcNow().AddSeconds(1);
                }
                finally { _upstreamGate.Release(); }
                // A failed refresh keeps the awards on record.
                if (!fetched.Confirmed && cached is { Found: true }) fetched = cached.KeptUntil(fetched.FetchedAtUnixMs + (long)RetryTtl.TotalMilliseconds);
                _cache[key] = fetched;
                ProviderCache.Trim(_cache, MaxCacheEntries, IsExpired, e => (e.Found, e.Confirmed, e.FetchedAtUnixMs));
                _save.Schedule();
                return (fetched, TimeSpan.Zero);
            }
            finally
            {
                gate.Release();
                // Drop an idle title gate. A caller still holding it re-checks the
                // cache once inside, so at worst a fetch that was cancelled repeats.
                if (gate.CurrentCount == 1) _inFlight.TryRemove(new KeyValuePair<string, SemaphoreSlim>(key, gate));
            }
        }

        /// <summary>What is on record for this title, also when it has run out; asks nobody.</summary>
        public AwardsCacheEntry? OnRecord(string mediaType, string tmdbId) => _cache.GetValueOrDefault(CacheKey(mediaType, tmdbId));

        /// <summary>Whether asking for this title would ask the outside service: no answer on record, or one that has run out.</summary>
        public bool NeedsFetch(string mediaType, string tmdbId) => !_cache.TryGetValue(CacheKey(mediaType, tmdbId), out var entry) || IsExpired(entry);

        private bool IsExpired(AwardsCacheEntry entry)
        {
            if (entry.RetryAfterUnixMs is { } retryAfter) return Clock.GetUtcNow().ToUnixTimeMilliseconds() >= retryAfter;
            var age = Clock.GetUtcNow() - DateTimeOffset.FromUnixTimeMilliseconds(entry.FetchedAtUnixMs);
            if (entry.Found) return age > PositiveTtl;
            return age > (entry.Confirmed ? NegativeTtl : RetryTtl);
        }

        private async Task<AwardsCacheEntry> FetchFromWikidataAsync(string mediaType, string tmdbId, CancellationToken cancellationToken)
        {
            var now = Clock.GetUtcNow().ToUnixTimeMilliseconds();
            try
            {
                var isPerson = mediaType == "person";
                var query = isPerson ? BuildPersonQuery(tmdbId) : BuildTitleQuery(mediaType, tmdbId);
                using var client = Shared.Arr.PublicServiceHttp.CreateClient(_httpClientFactory, RequestTimeout);

                using var request = new HttpRequestMessage(HttpMethod.Get,
                    $"{SparqlEndpoint}?query={Uri.EscapeDataString(query)}");
                request.Headers.UserAgent.ParseAdd(UserAgent);
                request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/sparql-results+json"));

                using var response = await client.SendAsync(request, cancellationToken).ConfigureAwait(false);
                if (!response.IsSuccessStatusCode)
                {
                    var status = (int)response.StatusCode;
                    TimeSpan? asked = status is 429 or 503
                        ? response.Headers.RetryAfter?.Delta ?? (response.Headers.RetryAfter?.Date - Clock.GetUtcNow())
                        : null;
                    if (status == 429 || status >= 500) Pause(asked ?? FailurePause);
                    ReportFailure($"Wikidata query failed ({status}) for {mediaType}:{tmdbId}");
                    return new AwardsCacheEntry { Found = false, Confirmed = false, FetchedAtUnixMs = now };
                }

                await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
                using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken).ConfigureAwait(false);

                var entry = ParseResults(doc, now, isPerson);
                if (_failures >= FailuresToReportAt) _logger.Info("[Awards] Wikidata answers again.");
                _failures = 0;
                return entry;
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
            catch (Exception ex)
            {
                // Network hiccup, timeout, malformed response, WDQS overload (it does
                // 502 occasionally under load) — never let an awards lookup fail the
                // item-details page. Cache as a short-lived miss so the same title
                // isn't retried on every view, but retries relatively soon since this
                // is a transient-failure guess, not a confirmed "no data".
                Pause(FailurePause);
                ReportFailure($"Failed to fetch awards for {mediaType}:{tmdbId}: {ex.Message}");
                return new AwardsCacheEntry { Found = false, Confirmed = false, FetchedAtUnixMs = now };
            }
        }

        private void Pause(TimeSpan length)
            => _nextQuery = Clock.GetUtcNow().Add(TimeSpan.FromTicks(Math.Clamp(length.Ticks, TimeSpan.TicksPerSecond, MaxPause.Ticks)));

        /// <summary>One warning for an outage, however many titles it meets.</summary>
        private void ReportFailure(string what)
        {
            if (++_failures == FailuresToReportAt) _logger.Warning($"[Awards] Wikidata failed {FailuresToReportAt} times in a row, last: {what.TrimEnd('.')}. Further failures are not reported until it answers again.");
            else _logger.Debug($"[Awards] {what}");
        }

        /// <summary>
        /// Wins/nominations directly on the film/show entity (Best Picture-type
        /// categories) UNION wins/nominations held by a person but qualified
        /// "for work" (P1686) back to this exact title (acting/directing/writing
        /// categories, which Wikidata records on the person, not the film).
        /// Flattened as four UNION branches (not nested) — a nested
        /// OPTIONAL-inside-UNION version of this query was observed to time out
        /// against the live endpoint; this shape reliably returns in under 2s
        /// even for award-heavy titles.
        /// </summary>
        private static string BuildTitleQuery(string mediaType, string tmdbId)
        {
            var prop = mediaType == "tv" ? "P4983" : "P4947";
            var escapedId = tmdbId.Replace("\\", "\\\\").Replace("\"", "\\\"");

            return $@"
SELECT ?award ?awardLabel ?result ?year ?personLabel WHERE {{
  {{
    ?film wdt:{prop} ""{escapedId}"" .
    ?film p:P166 ?st1 . ?st1 ps:P166 ?award .
    OPTIONAL {{ ?st1 pq:P585 ?d1 . BIND(YEAR(?d1) AS ?year) }}
    BIND(""Won"" AS ?result)
  }}
  UNION
  {{
    ?film wdt:{prop} ""{escapedId}"" .
    ?film p:P1411 ?st2 . ?st2 ps:P1411 ?award .
    OPTIONAL {{ ?st2 pq:P585 ?d2 . BIND(YEAR(?d2) AS ?year) }}
    BIND(""Nominated"" AS ?result)
  }}
  UNION
  {{
    ?film wdt:{prop} ""{escapedId}"" .
    ?person p:P166 ?st3 . ?st3 ps:P166 ?award ; pq:P1686 ?film .
    OPTIONAL {{ ?st3 pq:P585 ?d3 . BIND(YEAR(?d3) AS ?year) }}
    BIND(""Won"" AS ?result)
  }}
  UNION
  {{
    ?film wdt:{prop} ""{escapedId}"" .
    ?person p:P1411 ?st4 . ?st4 ps:P1411 ?award ; pq:P1686 ?film .
    OPTIONAL {{ ?st4 pq:P585 ?d4 . BIND(YEAR(?d4) AS ?year) }}
    BIND(""Nominated"" AS ?result)
  }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language ""en,mul"". }}
}}";
        }

        /// <summary>
        /// A person's own award claims (won/nominated), with the "for work"
        /// qualifier (P1686) resolved to a label when present — competitive
        /// craft awards (acting/directing/writing) are almost always awarded
        /// "for" a specific film/show; honorary/civic recognitions (honorary
        /// degrees, guild fellowships, walk-of-fame stars, national honours)
        /// have no such qualifier and come through with an empty work. Unlike
        /// the title query this doesn't need to look outward to any other
        /// entity, so it's a plain 2-way union instead of 4.
        /// </summary>
        private static string BuildPersonQuery(string tmdbId)
        {
            var escapedId = tmdbId.Replace("\\", "\\\\").Replace("\"", "\\\"");

            return $@"
SELECT ?award ?awardLabel ?result ?year ?workLabel WHERE {{
  {{
    ?person wdt:P4985 ""{escapedId}"" .
    ?person p:P166 ?st1 . ?st1 ps:P166 ?award .
    OPTIONAL {{ ?st1 pq:P585 ?d1 . BIND(YEAR(?d1) AS ?year) }}
    OPTIONAL {{ ?st1 pq:P1686 ?work . }}
    BIND(""Won"" AS ?result)
  }}
  UNION
  {{
    ?person wdt:P4985 ""{escapedId}"" .
    ?person p:P1411 ?st2 . ?st2 ps:P1411 ?award .
    OPTIONAL {{ ?st2 pq:P585 ?d2 . BIND(YEAR(?d2) AS ?year) }}
    OPTIONAL {{ ?st2 pq:P1686 ?work . }}
    BIND(""Nominated"" AS ?result)
  }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language ""en,mul"". }}
}}";
        }

        /// <summary>
        /// Groups raw SPARQL rows into one AwardEntry per (award, result, year).
        /// For a title lookup this collapses a category held by several people
        /// (e.g. Best Picture producers) into one entry listing every recipient
        /// (isPerson: false, reads "personLabel" into Recipients). For a person
        /// lookup it instead collects which film/show each row was "for" into
        /// Works (isPerson: true, reads "workLabel") — rows with neither (the
        /// direct-film-entity branches on the title side, or a person's
        /// non-competitive honors with no qualifying work) simply add nothing
        /// beyond the bare award/result/year.
        /// </summary>
        private static AwardsCacheEntry ParseResults(JsonDocument doc, long fetchedAtUnixMs, bool isPerson)
        {
            var bindings = doc.RootElement.GetProperty("results").GetProperty("bindings");
            var detailProperty = isPerson ? "workLabel" : "personLabel";

            var groups = new Dictionary<(string Name, string Result, int? Year), AwardEntry>();
            foreach (var row in bindings.EnumerateArray())
            {
                var name = GetLiteral(row, "awardLabel");
                var result = GetLiteral(row, "result");
                if (name == null || result == null) continue;
                // Wikidata's label service falls back to printing the raw entity id
                // (e.g. "Q3379934") when no label exists in any requested language —
                // "en,mul" (see BuildTitleQuery/BuildPersonQuery) covers most cases,
                // but not every entity has even that. An award with no real name
                // isn't useful to show at all.
                if (IsWikidataQid(name)) continue;

                int? year = null;
                if (row.TryGetProperty("year", out var yearEl) && yearEl.TryGetProperty("value", out var yearVal)
                    && int.TryParse(yearVal.GetString(), out var parsedYear))
                {
                    year = parsedYear;
                }

                var groupKey = (name, result, year);
                if (!groups.TryGetValue(groupKey, out var entry))
                {
                    entry = new AwardEntry { Name = name, Result = result, Year = year };
                    groups[groupKey] = entry;
                }

                var detail = GetLiteral(row, detailProperty);
                if (string.IsNullOrEmpty(detail) || IsWikidataQid(detail)) continue;

                var targetList = isPerson ? entry.Works : entry.Recipients;
                if (!targetList.Contains(detail))
                {
                    targetList.Add(detail);
                }
            }

            // Wikidata sometimes carries both a "nominated for" and an "award
            // received" statement for the same win: listed twice it would count
            // twice, so the names that won leave the nomination of that category
            // and year, and a nomination that names nobody else goes. Who is left
            // was nominated beside the winner and lost.
            foreach (var nominated in groups.Values.Where(a => a.Result == "Nominated").ToList())
            {
                if (!groups.TryGetValue((nominated.Name, "Won", nominated.Year), out var won)) continue;
                var (winners, nominees) = isPerson ? (won.Works, nominated.Works) : (won.Recipients, nominated.Recipients);
                // A person's win that does not say for what: it is for the one work they were nominated for.
                if (isPerson && winners.Count == 0 && nominees.Count == 1) winners.AddRange(nominees);
                nominees.RemoveAll(winners.Contains);
                if (nominees.Count == 0) groups.Remove((nominated.Name, "Nominated", nominated.Year));
            }

            var awards = groups.Values
                .OrderByDescending(a => a.Year ?? 0)
                .ThenBy(a => a.Result == "Won" ? 0 : 1) // wins before nominations within the same year
                .ToList();

            return new AwardsCacheEntry
            {
                Found = awards.Count > 0,
                Confirmed = true, // Wikidata answered successfully, whether or not it had rows
                Wins = awards.Count(a => a.Result == "Won"),
                Nominations = awards.Count(a => a.Result == "Nominated"),
                Awards = awards,
                FetchedAtUnixMs = fetchedAtUnixMs,
            };
        }

        private static string? GetLiteral(JsonElement row, string property) =>
            row.TryGetProperty(property, out var el) && el.TryGetProperty("value", out var val) ? val.GetString() : null;

        private static readonly Regex WikidataQidPattern = new(@"^Q\d+\z", RegexOptions.Compiled);

        /// <summary>True for a bare Wikidata entity id ("Q3379934") — what the
        /// label service prints when an entity has no label in any requested
        /// language, instead of a real display name.</summary>
        private static bool IsWikidataQid(string value) => WikidataQidPattern.IsMatch(value);

        /// <summary>Whether an answer of version 1 can hold a loser among its winners: a title's that names a winner,
        /// a person's that names several works for one win. All others are the same today.</summary>
        private static bool MayNameALoser(AwardsCacheEntry entry) =>
            entry.Awards?.Any(a => a is { Result: "Won", Recipients.Count: > 0 } or { Result: "Won", Works.Count: > 1 }) == true;

        private void LoadFromDisk()
        {
            var path = CacheFilePath;
            if (!File.Exists(path))
            {
                _logger.Info("[Awards] No cache file found, starting empty");
                return;
            }

            try
            {
                using var stream = File.OpenRead(path);
                var data = JsonSerializer.Deserialize<AwardsCacheDiskFormat>(stream);
                if (data?.Items == null) return;

                if (data.SchemaVersion is not (1 or CurrentSchemaVersion))
                {
                    _logger.Info($"[Awards] On-disk cache schema v{data.SchemaVersion} != current v{CurrentSchemaVersion}; discarding {data.Items.Count} entries.");
                    return;
                }

                foreach (var kvp in data.Items)
                {
                    if (kvp.Value == null || kvp.Value.FetchedAtUnixMs < DateTimeOffset.MinValue.ToUnixTimeMilliseconds()
                        || kvp.Value.FetchedAtUnixMs > DateTimeOffset.MaxValue.ToUnixTimeMilliseconds()) continue;
                    // Run out, not dropped: it is shown until Wikidata has answered again.
                    if (data.SchemaVersion == 1 && MayNameALoser(kvp.Value)) kvp.Value.FetchedAtUnixMs = 0;
                    _cache[kvp.Key] = kvp.Value;
                }
                _logger.Debug($"[Awards] Loaded {_cache.Count} entries from disk");
            }
            catch (Exception ex)
            {
                _logger.Warning($"[Awards] Failed to load cache from disk: {ex.Message}");
            }
        }

        private bool SaveToDisk()
        {
            try
            {
                var dir = Path.GetDirectoryName(CacheFilePath);
                if (dir != null) Directory.CreateDirectory(dir);

                var data = new AwardsCacheDiskFormat
                {
                    SchemaVersion = CurrentSchemaVersion,
                    Items = new Dictionary<string, AwardsCacheEntry>(_cache),
                };

                var tempPath = CacheFilePath + ".tmp";
                using (var stream = File.Create(tempPath))
                {
                    JsonSerializer.Serialize(stream, data, new JsonSerializerOptions { WriteIndented = false });
                }
                File.Move(tempPath, CacheFilePath, overwrite: true);

                _logger.Debug($"[Awards] Saved {_cache.Count} entries to disk");
                return true;
            }
            catch (Exception ex)
            {
                _logger.Error($"[Awards] Failed to save cache to disk: {ex.Message}");
                return false;
            }
        }

        public void Dispose()
        {
            _save.Dispose();
            foreach (var gate in _inFlight.Values) gate.Dispose();
        }
    }
}
