using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Model;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services
{
    /// <summary>
    /// Leaving soon facts (Status group): which library items Maintainerr will delete and
    /// when, from its REST API (<c>GET /api/collections</c>, <c>addDate + deleteAfterDays</c>
    /// per item), and which items are in the administrator's leaving collections (existing
    /// Jellyfin collections by name, no date). A collection fact keeps which collections
    /// produced it (<see cref="TagLeaving.Collections"/>) and is only served to a user who
    /// can access one of them (<see cref="Visible"/>), as collection-matched custom badges
    /// are; Maintainerr's facts carry no collection and are served to anyone who can see
    /// the item. Only the refresh (the scheduled task, a
    /// configuration change or the admin page's Refresh) does any work; card and poster
    /// reads are cache-only. A failed Maintainerr request keeps the last good answer and
    /// retries with a growing delay (15 minutes, doubling, at most the refresh interval).
    /// The API key is sent as <c>X-Api-Key</c> and is never logged, persisted here or
    /// handed to clients. Redirects are never followed (<see cref="ClientName"/>): a 3xx
    /// answer is a failed refresh, so the key only ever goes to the configured origin,
    /// whose address the URL guard checked.
    /// </summary>
    public sealed class LeavingSoonService
    {
        /// <summary>The named HttpClient for Maintainerr: automatic redirects off (see <see cref="AddHttpClient"/>).</summary>
        public const string ClientName = "JellyfinEnhanced.Maintainerr";
        /// <summary>Most collection names the fallback list takes.</summary>
        public const int MaxCollectionNames = 20;
        /// <summary>Longest collection name the fallback list takes.</summary>
        public const int MaxCollectionNameLength = 200;
        /// <summary>Largest Maintainerr answer read (bytes).</summary>
        internal const int MaxResponseBytes = MaintainerrHttp.MaxResponseBytes;
        /// <summary>First retry delay after a failed Maintainerr request.</summary>
        internal static readonly TimeSpan FirstRetry = TimeSpan.FromMinutes(15);
        private const long DayMs = 86_400_000L;
        /// <summary>How far from now a computed delete time may be (10 years); further is a bad answer.</summary>
        internal const long MaxDateDistanceMs = 3653 * DayMs;
        /// <summary>The snapshot layout (2: collection facts keep their collections).</summary>
        /// <summary>3: Reclaimerr items by the Jellyfin ids it lists (not TMDB), with the sizes it gives (<see cref="Snapshot.ApiSizes"/>).</summary>
        /// <summary>4: Maintainerr collections whose action deletes nothing are no longer read (<see cref="Deletes"/>).</summary>
        private const int SnapshotSchema = 4;

        private readonly IHttpClientFactory _http;
        private readonly ILibraryManager? _library;
        private readonly Logger _logger;
        private readonly string _path;
        private readonly SemaphoreSlim _refresh = new(1, 1);
        private readonly object _sync = new();
        private Snapshot _snapshot = new();
        private string? _loggedRedirectHost;

        /// <summary>The clock (tests replace it).</summary>
        internal Func<DateTimeOffset> Now { get; set; } = () => DateTimeOffset.UtcNow;

        /// <summary>The request timeout (tests shorten it).</summary>
        internal TimeSpan Timeout { get; set; } = TimeSpan.FromSeconds(30);

        public LeavingSoonService(IHttpClientFactory http, IApplicationPaths paths, ILibraryManager library, Logger logger)
            : this(http, Path.Combine(paths.PluginsPath, "configurations", "Jellyfin.Plugin.JellyfinEnhanced", "leaving-soon.json"), library, logger)
        {
        }

        /// <summary>A service over an explicit snapshot file (tests).</summary>
        internal LeavingSoonService(IHttpClientFactory http, string path, ILibraryManager? library, Logger logger)
        {
            _http = http;
            _library = library;
            _logger = logger;
            _path = path;
            try
            {
                if (!File.Exists(_path)) return;
                var disk = JsonSerializer.Deserialize<Snapshot>(File.ReadAllText(_path));
                // An older layout is read again by the next refresh.
                if (disk?.Schema == SnapshotSchema) _snapshot = disk;
            }
            catch (Exception ex) { _logger.Warning($"[LeavingSoon] Could not read snapshot: {ex.Message}"); }
        }

        /// <summary>
        /// Register <see cref="ClientName"/>: a client that never follows a redirect, so the
        /// <c>X-Api-Key</c> header cannot be carried to another origin or to an address the
        /// URL guard never checked.
        /// </summary>
        public static IHttpClientBuilder AddHttpClient(IServiceCollection services)
            => services.AddHttpClient(ClientName).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });

        /// <summary>Whether Reclaimerr is the chosen provider (the only other choice is Maintainerr).</summary>
        public static bool UsesReclaimerr(PluginConfiguration? config)
            => config != null && config.ReclaimerrEnabled;

        /// <summary>The chosen provider has an address (and, for Reclaimerr, a token): it can be read.</summary>
        public static bool ApiConfigured(PluginConfiguration? config)
            => config != null && (UsesReclaimerr(config)
                ? IsMaintainerrUrl(config.ReclaimerrUrl) && !string.IsNullOrWhiteSpace(config.ReclaimerrToken)
                : config.LeavingSoonMaintainerrEnabled && IsMaintainerrUrl(config.LeavingSoonMaintainerrUrl));

        /// <summary>Whether a source is set: the chosen provider's address or at least one collection name.</summary>
        public static bool Configured(PluginConfiguration? config)
            => config != null && (ApiConfigured(config) || CollectionNames(config.LeavingSoonCollections).Count > 0);

        /// <summary>
        /// Whether anything reads the leaving facts: a source is set and the badge default, the home row or the
        /// Maintainerr actions use it, or (checked last, it reads each user's settings) some user has the badge on.
        /// </summary>
        public static bool Consumed(PluginConfiguration? config, Func<bool> anyUserShowsBadge)
        {
            if (config == null || !Configured(config)) return false;
            var maintainerr = ApiConfigured(config);
            return config.StatusTagsLeaving || config.LeavingSoonPageEnabled
                || (maintainerr && (config.LeavingSoonHomeRow || config.LeavingSoonMaintainerrActions))
                || anyUserShowsBadge();
        }

        /// <summary>An absolute http(s) base URL without credentials, query or fragment (empty is not one).</summary>
        public static bool IsMaintainerrUrl(string? url)
        {
            if (string.IsNullOrWhiteSpace(url) || url.Length > 512) return false;
            if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out var uri)) return false;
            return (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
                && string.IsNullOrEmpty(uri.UserInfo) && string.IsNullOrEmpty(uri.Query) && string.IsNullOrEmpty(uri.Fragment)
                && !string.IsNullOrEmpty(uri.Host);
        }

        /// <summary>The fallback collection names: one per line or comma separated, trimmed, distinct (case-insensitive), bounded.</summary>
        public static IReadOnlyList<string> CollectionNames(string? text)
        {
            if (string.IsNullOrWhiteSpace(text)) return Array.Empty<string>();
            return text.Split(new[] { '\n', '\r', ',' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Where(n => n.Length is > 0 and <= MaxCollectionNameLength)
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .Take(MaxCollectionNames)
                .ToArray();
        }

        /// <summary>Whether a fallback list is acceptable as typed: every name within bounds and at most <see cref="MaxCollectionNames"/>.</summary>
        public static bool IsCollectionList(string? text)
        {
            if (text == null) return false;
            var names = text.Split(new[] { '\n', '\r', ',' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Where(n => n.Length > 0).ToArray();
            return names.All(n => n.Length <= MaxCollectionNameLength) && names.Distinct(StringComparer.OrdinalIgnoreCase).Count() <= MaxCollectionNames;
        }

        /// <summary>
        /// Check the source fields of a configuration a save brings (the Services tab's Maintainerr card, an API
        /// call or a restored backup) against their contracts and store them trimmed: a Maintainerr address that
        /// is not an <c>http(s)</c> address without credentials, query or fragment, a key with characters outside
        /// printable ASCII or spaces, or a collection list over its bounds keeps the stored value
        /// (<paramref name="current"/>, or empty); the refresh hours are clamped to 1 to 168. Returns what was
        /// refused (names only, never the values, so a key cannot reach a log).
        /// </summary>
        public static IReadOnlyList<string> NormalizeSource(PluginConfiguration incoming, PluginConfiguration? current)
        {
            var problems = new List<string>();
            var url = (incoming.LeavingSoonMaintainerrUrl ?? string.Empty).Trim();
            if (url.Length == 0 || IsMaintainerrUrl(url)) incoming.LeavingSoonMaintainerrUrl = url;
            else { incoming.LeavingSoonMaintainerrUrl = current?.LeavingSoonMaintainerrUrl ?? string.Empty; problems.Add("Maintainerr URL is not an http(s) address without credentials, query or fragment"); }

            var key = (incoming.LeavingSoonMaintainerrApiKey ?? string.Empty).Trim();
            if (key.Length <= 256 && key.All(c => c > ' ' && c < '\u007f')) incoming.LeavingSoonMaintainerrApiKey = key;
            else { incoming.LeavingSoonMaintainerrApiKey = current?.LeavingSoonMaintainerrApiKey ?? string.Empty; problems.Add("Maintainerr API key is not printable ASCII without spaces (256 characters at most)"); }

            var names = incoming.LeavingSoonCollections ?? string.Empty;
            if (IsCollectionList(names) && names.Length <= 4096) incoming.LeavingSoonCollections = names.Trim();
            else { incoming.LeavingSoonCollections = current?.LeavingSoonCollections ?? string.Empty; problems.Add($"Leaving collections are over {MaxCollectionNames} names of {MaxCollectionNameLength} characters"); }

            // At most one tool is on. Both on (a restored backup, an API call) keeps the one switched on last:
            // Reclaimerr when it was off before, else Maintainerr.
            if (incoming.ReclaimerrEnabled && incoming.LeavingSoonMaintainerrEnabled)
            {
                if (current?.ReclaimerrEnabled == true) incoming.ReclaimerrEnabled = false;
                else incoming.LeavingSoonMaintainerrEnabled = false;
                problems.Add("Maintainerr and Reclaimerr cannot both be on; kept the one switched on last");
            }

            var reclaimerr = (incoming.ReclaimerrUrl ?? string.Empty).Trim();
            if (reclaimerr.Length == 0 || IsMaintainerrUrl(reclaimerr)) incoming.ReclaimerrUrl = reclaimerr;
            else { incoming.ReclaimerrUrl = current?.ReclaimerrUrl ?? string.Empty; problems.Add("Reclaimerr URL is not an http(s) address without credentials, query or fragment"); }

            // The trusted-proxy header's name: an HTTP token (letters, digits and !#$%&'*+.^_`|~-), else the stored one.
            var header = (incoming.ReclaimerrUserHeader ?? string.Empty).Trim();
            if (header.Length == 0) incoming.ReclaimerrUserHeader = "Remote-User";
            else if (header.Length <= 64 && header.All(c => char.IsAsciiLetterOrDigit(c) || "!#$%&'*+.^_`|~-".Contains(c))) incoming.ReclaimerrUserHeader = header;
            else { incoming.ReclaimerrUserHeader = current?.ReclaimerrUserHeader is { Length: > 0 } kept ? kept : "Remote-User"; problems.Add("Reclaimerr user header is not a valid HTTP header name"); }

            var token = (incoming.ReclaimerrToken ?? string.Empty).Trim();
            if (token.Length <= 256 && token.All(c => c > ' ' && c < '\u007f')) incoming.ReclaimerrToken = token;
            else { incoming.ReclaimerrToken = current?.ReclaimerrToken ?? string.Empty; problems.Add("Reclaimerr token is not printable ASCII without spaces (256 characters at most)"); }

            incoming.LeavingSoonRefreshHours = Math.Clamp(incoming.LeavingSoonRefreshHours, 1, 168);
            return problems;
        }

        /// <summary>What the facts depend on: the URL, key and names. Only a digest is kept.</summary>
        internal static string Signature(PluginConfiguration config) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
            (UsesReclaimerr(config) ? "reclaimerr\n" + (IsMaintainerrUrl(config.ReclaimerrUrl) ? config.ReclaimerrUrl.Trim().TrimEnd('/') : string.Empty) : string.Empty)
            + (!UsesReclaimerr(config) && IsMaintainerrUrl(config.LeavingSoonMaintainerrUrl) ? config.LeavingSoonMaintainerrUrl.Trim().TrimEnd('/') : string.Empty)
            + (!UsesReclaimerr(config) && !config.LeavingSoonMaintainerrEnabled ? "\nmaintainerr-off" : string.Empty)
            + "\n" + (UsesReclaimerr(config) ? (config.ReclaimerrToken ?? string.Empty).Trim() : (config.LeavingSoonMaintainerrApiKey ?? string.Empty).Trim())
            + "\n" + string.Join("\n", CollectionNames(config.LeavingSoonCollections).Select(n => n.ToLowerInvariant()).Order(StringComparer.Ordinal)))));

        /// <summary>Only a source change needs a refresh on an admin save.</summary>
        internal static string ConfigurationIdentity(PluginConfiguration? config) => config == null || !Configured(config) ? string.Empty : Signature(config);

        /// <summary>The facts for one item under the current configuration (cache-only), or null.</summary>
        public TagLeaving? Get(Guid itemId, PluginConfiguration? config)
        {
            if (itemId == Guid.Empty || !Configured(config)) return null;
            var signature = Signature(config!);
            lock (_sync)
            {
                if (_snapshot.Signature != signature) return null;
                return Lookup(_snapshot, itemId.ToString("N"));
            }
        }

        /// <summary>
        /// An item's facts with its Season's and Series' (a Season/Episode leaves with them):
        /// the earliest known date wins, and any date wins over none.
        /// </summary>
        public TagLeaving? Resolve(Guid itemId, Guid? seasonId, Guid? seriesId, PluginConfiguration? config)
        {
            var own = Get(itemId, config);
            var season = seasonId is { } s ? Get(s, config) : null;
            var series = seriesId is { } p ? Get(p, config) : null;
            return Earliest(Earliest(own, season), series);
        }

        /// <summary>
        /// The leaving of two that comes first: a dated one before an undated one. Of two
        /// undated ones, one anyone may see (Maintainerr's) wins; two collection facts join
        /// their collections, so a user who can access either sees it.
        /// </summary>
        internal static TagLeaving? Earliest(TagLeaving? a, TagLeaving? b)
        {
            if (a == null) return b;
            if (b == null) return a;
            if (a.DeleteAt is { } x && b.DeleteAt is { } y) return x <= y ? a : b;
            if (a.DeleteAt != null) return a;
            if (b.DeleteAt != null) return b;
            if (a.Collections == null) return a;
            if (b.Collections == null || a.Collections == b.Collections) return b;
            return new TagLeaving { Collections = JoinIds(a.Collections.Split(',').Concat(b.Collections.Split(','))) };
        }

        /// <summary>
        /// A fact as one user may see it: Maintainerr's as it is, a collection fact only while
        /// <paramref name="access"/> (the user's accessible ids, N format) holds one of its
        /// collections. The provenance never leaves the server.
        /// </summary>
        public static TagLeaving? Visible(TagLeaving? leaving, IReadOnlySet<string> access)
        {
            if (leaving?.Collections is not { } ids) return leaving;
            foreach (var id in ids.Split(','))
            {
                if (access.Contains(id)) return leaving with { Collections = null };
            }

            return null;
        }

        /// <summary>Collection ids (N format) as one sorted, comma-separated value.</summary>
        private static string JoinIds(IEnumerable<string> ids) => string.Join(",", ids.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal));

        /// <summary>
        /// A copy of the current item map (N-format id → facts with their provenance), for
        /// publishing to the cache, and the snapshot revision it belongs to (for <see cref="MarkPublished"/>).
        /// </summary>
        internal IReadOnlyDictionary<string, TagLeaving> Items(PluginConfiguration? config, out long revision)
        {
            lock (_sync)
            {
                revision = _snapshot.Revision;
                if (!Configured(config) || _snapshot.Signature != Signature(config!)) return new Dictionary<string, TagLeaving>();
                return Merge(_snapshot);
            }
        }

        /// <summary>
        /// Whether a changed answer is saved but not yet published to the cache (a publish was
        /// cancelled or failed, or the server stopped in between). Persisted, so the next run
        /// publishes it even when nothing is due and the answer is unchanged.
        /// </summary>
        internal bool PublishPending
        {
            get { lock (_sync) return _snapshot.PublishedRevision != _snapshot.Revision; }
        }

        /// <summary>Record that the cache now carries the facts of <paramref name="revision"/> (see <see cref="Items"/>).</summary>
        internal void MarkPublished(long revision)
        {
            lock (_sync)
            {
                if (revision <= _snapshot.PublishedRevision) return;
                _snapshot.PublishedRevision = Math.Min(revision, _snapshot.Revision);
            }

            Save();
        }

        /// <summary>The leaving collections found by the last read (N-format ids), for the per-user access revision.</summary>
        internal IReadOnlyList<string> NamedCollectionIds(PluginConfiguration? config)
        {
            if (!Configured(config)) return Array.Empty<string>();
            var signature = Signature(config!);
            lock (_sync)
            {
                return _snapshot.Signature != signature ? Array.Empty<string>() : _snapshot.NamedCollections;
            }
        }

        /// <summary>What the admin page shows: counts, times and the last failure (never the URL or key).</summary>
        public LeavingSoonStatus Status(PluginConfiguration? config, string? homeRow = null)
        {
            lock (_sync)
            {
                var current = config != null && Configured(config) && _snapshot.Signature == Signature(config);
                var merged = current ? Merge(_snapshot) : new Dictionary<string, TagLeaving>();
                // A merged movie names its own item and each version's item; the page lists it once (see MaintainerrItems), so count it once.
                if (current && UsesReclaimerr(config))
                {
                    foreach (var key in merged.Keys.ToList())
                    {
                        if (Guid.TryParseExact(key, "N", out var id) && PrimaryVersionOf(id) is { } primary && merged.ContainsKey(primary.ToString("N"))) merged.Remove(key);
                    }
                }

                return new LeavingSoonStatus
                {
                    Configured = Configured(config),
                    Maintainerr = ApiConfigured(config),
                    Provider = UsesReclaimerr(config) ? "reclaimerr" : "maintainerr",
                    Actions = MaintainerrActions.Enabled(config) || ReclaimerrActions.Enabled(config),
                    HomeRow = homeRow ?? (LeavingSoonHomeSection.Wanted(config) ? "unknown" : "off"),
                    Collections = config == null ? 0 : CollectionNames(config.LeavingSoonCollections).Count,
                    Items = merged.Count,
                    Dated = merged.Count(p => p.Value.DeleteAt != null),
                    CollectionsFound = current ? _snapshot.CollectionsFound : 0,
                    LastSuccess = current ? _snapshot.LastSuccess : null,
                    LastAttempt = current ? _snapshot.LastAttempt : null,
                    NextRefresh = current ? _snapshot.NextRefresh : null,
                    LastError = current ? _snapshot.LastError : null,
                };
            }
        }

        /// <summary>
        /// Refresh when due (or always, with <paramref name="force"/>): Maintainerr when a URL is
        /// set, then the collection names. A part that fails keeps its previous answer. Returns
        /// whether the published item map changed.
        /// </summary>
        public async Task<bool> RefreshAsync(PluginConfiguration config, bool force, CancellationToken token)
        {
            await _refresh.WaitAsync(token).ConfigureAwait(false);
            try
            {
                Snapshot before;
                lock (_sync) before = _snapshot;
                if (!Configured(config))
                {
                    if (before.Api.Count == 0 && before.Named.Count == 0 && before.Signature.Length == 0) return false;
                    var cleared = Merge(before).Count > 0;
                    lock (_sync) _snapshot = new Snapshot { Revision = before.Revision + (cleared ? 1 : 0), PublishedRevision = before.PublishedRevision };
                    Save();
                    return cleared;
                }

                var signature = Signature(config);
                var now = Now().ToUnixTimeMilliseconds();
                var sameSource = before.Signature == signature;
                if (!force && sameSource && before.NextRefresh is { } due && now < due) return false;

                var next = new Snapshot { Signature = signature, LastAttempt = now, Failures = sameSource ? before.Failures : 0, Revision = before.Revision, PublishedRevision = before.PublishedRevision };
                string? error = null;
                if (ApiConfigured(config))
                {
                    try
                    {
                        var read = UsesReclaimerr(config)
                            ? await FetchReclaimerrAsync(config, token).ConfigureAwait(false)
                            : await FetchMaintainerrAsync(config, token).ConfigureAwait(false);
                        (next.Api, next.ApiCollections, next.ApiVersions, next.ApiSizes) = (read.Items, read.Collections, read.Versions.Order(StringComparer.Ordinal).ToList(), read.Sizes);
                    }
                    catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
                    catch (Exception ex)
                    {
                        error = Describe(ex);
                        // Never log the request: the URL may carry a token-bearing path and the key is in a header.
                        _logger.Warning($"[LeavingSoon] {(UsesReclaimerr(config) ? "Reclaimerr" : "Maintainerr")} refresh failed ({error}); keeping the previous answer.");
                        // A Reclaimerr found too old (a downgrade) drops its facts: nothing more is read from it or done in it, so its
                        // badges and owner ids would only go stale. Any other failure keeps the last answer.
                        var keep = sameSource && ex is not ReclaimerrApi.VersionException;
                        next.Api = keep ? before.Api : new Dictionary<string, long?>();
                        next.ApiCollections = keep ? before.ApiCollections : new Dictionary<string, int>(StringComparer.Ordinal);
                        next.ApiVersions = keep ? before.ApiVersions : new List<string>();
                        next.ApiSizes = keep ? before.ApiSizes : new Dictionary<string, long>(StringComparer.Ordinal);
                    }
                }

                var names = CollectionNames(config.LeavingSoonCollections);
                if (names.Count > 0)
                {
                    try
                    {
                        (next.Named, next.NamedCollections) = ReadCollections(names);
                        next.CollectionsFound = next.NamedCollections.Count;
                    }
                    catch (Exception ex)
                    {
                        error ??= "collections could not be read";
                        _logger.Warning($"[LeavingSoon] Reading the leaving collections failed: {ex.Message}");
                        next.Named = sameSource ? before.Named : new Dictionary<string, string>(StringComparer.Ordinal);
                        next.NamedCollections = sameSource ? before.NamedCollections : new List<string>();
                        next.CollectionsFound = sameSource ? before.CollectionsFound : 0;
                    }
                }

                var cadence = TimeSpan.FromHours(Math.Clamp(config.LeavingSoonRefreshHours, 1, 168));
                if (error == null)
                {
                    next.Failures = 0;
                    next.LastSuccess = now;
                    next.NextRefresh = now + (long)cadence.TotalMilliseconds;
                }
                else
                {
                    next.Failures = Math.Min(next.Failures + 1, 16);
                    next.LastSuccess = sameSource ? before.LastSuccess : null;
                    next.LastError = error;
                    next.NextRefresh = now + (long)RetryDelay(next.Failures, cadence).TotalMilliseconds;
                }

                var changed = !SameItems(sameSource ? Merge(before) : new Dictionary<string, TagLeaving>(), Merge(next)) || !sameSource;
                // A changed answer is a new revision, published by the caller (see PublishPending).
                if (changed) next.Revision++;
                lock (_sync)
                {
                    // A publish that finished while this refresh ran.
                    next.PublishedRevision = Math.Max(next.PublishedRevision, _snapshot.PublishedRevision);
                    _snapshot = next;
                }

                Save();
                return changed;
            }
            finally
            {
                _refresh.Release();
            }
        }

        /// <summary>The wait after the <paramref name="failures"/>th failure in a row: 15 minutes, doubling, at most the cadence.</summary>
        internal static TimeSpan RetryDelay(int failures, TimeSpan cadence)
        {
            var delay = FirstRetry * Math.Pow(2, Math.Clamp(failures - 1, 0, 10));
            return delay < cadence ? delay : cadence;
        }

        /// <summary>A short reason for the admin page, without the URL or key (a failure status is its number only).</summary>
        private static string Describe(Exception ex) => ex is MaintainerrHttp.MaintainerrException m
            ? "HTTP " + m.Status.ToString(CultureInfo.InvariantCulture)
            : MaintainerrHttp.Describe(ex);

        private async Task<(Dictionary<string, long?> Items, Dictionary<string, int> Collections, HashSet<string> Versions, Dictionary<string, long> Sizes)> FetchMaintainerrAsync(PluginConfiguration config, CancellationToken token)
        {
            var baseUrl = config.LeavingSoonMaintainerrUrl.Trim().TrimEnd('/');
            using var document = await GetJsonAsync(config, baseUrl + "/api/collections", token).ConfigureAwait(false);

            // /api/collections embeds only a few members per collection; the paged endpoint has all of them.
            var pages = new Dictionary<int, List<JsonDocument>>();
            try
            {
                var list = document.RootElement;
                if (list.ValueKind == JsonValueKind.Object)
                {
                    foreach (var name in new[] { "data", "items", "collections", "results" })
                    {
                        if (list.TryGetProperty(name, out var inner) && inner.ValueKind == JsonValueKind.Array) { list = inner; break; }
                    }
                }

                if (list.ValueKind == JsonValueKind.Array)
                {
                    foreach (var collection in list.EnumerateArray())
                    {
                        if (collection.ValueKind != JsonValueKind.Object || !collection.TryGetProperty("id", out var idProp) || !idProp.TryGetInt32(out var id)) continue;
                        if (collection.TryGetProperty("isActive", out var active) && active.ValueKind == JsonValueKind.False) continue;
                        if (!Deletes(collection)) continue;
                        var fetched = new List<JsonDocument>();
                        pages[id] = fetched;
                        try
                        {
                            for (var page = 1; page <= MaxMemberPages; page++)
                            {
                                var doc = await GetJsonAsync(config, baseUrl + "/api/collections/media/" + id.ToString(CultureInfo.InvariantCulture) + "/content/" + page.ToString(CultureInfo.InvariantCulture) + "?size=" + PageSize.ToString(CultureInfo.InvariantCulture), token).ConfigureAwait(false);
                                fetched.Add(doc);
                                var root = doc.RootElement;
                                // Rows whose media-server metadata is gone are dropped from a page, so a short page is not the last one: stop on totalSize or an empty page.
                                if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("items", out var items) || items.ValueKind != JsonValueKind.Array) throw new FormatException("Not a paged Maintainerr answer.");
                                if (items.GetArrayLength() == 0) break;
                                if (root.TryGetProperty("totalSize", out var total) && total.TryGetInt64(out var totalSize) && (long)page * PageSize >= totalSize) break;
                            }
                        }
                        catch (Exception ex) when (ex is not OperationCanceledException)
                        {
                            // An older Maintainerr without the paged endpoint: keep the embedded list for this collection.
                            foreach (var d in fetched) d.Dispose();
                            pages.Remove(id);
                        }
                    }
                }

                var parsed = ParseCollections(document.RootElement, Now(), id =>
                    pages.TryGetValue(id, out var docs)
                        ? docs.SelectMany(d => d.RootElement.ValueKind == JsonValueKind.Object && d.RootElement.TryGetProperty("items", out var i) && i.ValueKind == JsonValueKind.Array ? i.EnumerateArray() : Enumerable.Empty<JsonElement>()).ToList()
                        : null);
                var resolved = ToItems(parsed, TmdbLookup, out var collections);
                return (resolved, collections, new HashSet<string>(StringComparer.Ordinal), new Dictionary<string, long>(StringComparer.Ordinal));
            }
            finally
            {
                foreach (var d in pages.Values.SelectMany(x => x)) d.Dispose();
            }
        }

        private const int ReclaimerrMaxPages = 50;

        /// <summary>
        /// Reclaimerr's leaving-soon feed through its token API (<c>GET /api/v1/leaving-soon</c>, paged): the cleanup candidates
        /// whose automatic deletion runs, the manual deletions scheduled (from Jellyfin or Reclaimerr), and the approved deletion
        /// requests waiting for their day, each with the Jellyfin items it names, its day and the size it frees. A candidate's id
        /// (or a schedule's id negated) stands in for the collection, so keep and postpone address what governs the badge.
        /// </summary>
        private async Task<(Dictionary<string, long?> Items, Dictionary<string, int> Collections, HashSet<string> Versions, Dictionary<string, long> Sizes)> FetchReclaimerrAsync(PluginConfiguration config, CancellationToken token)
        {
            var (entries, complete) = await ReclaimerrApi.ListPagesAsync(_http, config, "/api/v1/leaving-soon", ReclaimerrMaxPages, Timeout, LogRedirect, token).ConfigureAwait(false);
            if (!complete) _logger.Warning($"[LeavingSoon] Reclaimerr lists more than {ReclaimerrMaxPages * ReclaimerrApi.PageSize} leaving entries; only the soonest are read.");
            var members = ParseReclaimerrLeaving(entries, Now(), out var unmatched, out var outOfRange);
            if (outOfRange > 0) _logger.Warning($"[LeavingSoon] Skipped {outOfRange} of Reclaimerr's leaving entries with a date more than ten years away.");
            // Ids of items this server does not have (another media server Reclaimerr knows) name nothing here.
            members = members.Where(m => m.ItemId is { } id && _library?.GetItemById(id) != null).ToList();
            if (unmatched > 0) _logger.Debug($"[LeavingSoon] {unmatched} of Reclaimerr's leaving entries name no Jellyfin item.");
            var versions = new HashSet<string>(StringComparer.Ordinal);
            var sizes = new Dictionary<string, long>(StringComparer.Ordinal);
            var resolved = ToItems(members, null, out var collections, primaryOf: PrimaryVersionOf, versionOnly: versions, sizes: sizes);
            return (resolved, collections, versions, sizes);
        }

        /// <summary>
        /// The primary version of a hidden alternate version of a movie, or null. <c>Video.PrimaryVersionId</c> is a <c>Guid?</c> on
        /// Jellyfin 12 and a <c>string</c> on 10.11, so it is read through its text.
        /// </summary>
        private Guid? PrimaryVersionOf(Guid id)
            => _library?.GetItemById(id) is MediaBrowser.Controller.Entities.Video v && Guid.TryParse(v.PrimaryVersionId?.ToString(), out var primary) && primary != Guid.Empty ? primary : null;

        /// <summary>
        /// Leaving-soon entries to members, one per Jellyfin item each names (<c>media_server_items</c>: the item, and for a movie the
        /// version's own item, its media source). Whole movies and series, single movie versions and single seasons: a season (marked on its own item, its
        /// series is not) or an episode on its own does not mark its series, and an episode is not listed. A candidate is listed by its id, a scheduled deletion (manual or an approved request's) by its id
        /// negated. Candidates count while their timer is scheduled, eligible or postponed, schedules while scheduled or running (a
        /// blocked or failed one waits for an administrator). <paramref name="unmatched"/> counts entries that name no Jellyfin item, and
        /// <paramref name="outOfRange"/> those skipped for a date more than ten years away (one such entry must not stop the rest).
        /// </summary>
        internal static IReadOnlyList<MaintainerrMember> ParseReclaimerrLeaving(IEnumerable<JsonElement> entries, DateTimeOffset now, out int unmatched, out int outOfRange)
        {
            var members = new List<MaintainerrMember>();
            unmatched = 0;
            outOfRange = 0;
            foreach (var e in entries)
            {
                if (e.ValueKind != JsonValueKind.Object) continue;
                string? Str(string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
                int? Num(string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var n) && n > 0 ? n : null;
                var scope = Str("scope");
                if (scope is not ("movie" or "version" or "series" or "season")) continue;
                var source = Str("source");
                var state = Str("state");
                int owner;
                if (source == "candidate" && Num("candidate_id") is { } candidate)
                {
                    if (state is not ("scheduled" or "eligible" or "postponed")) continue;
                    owner = candidate;
                }
                else if (source is "manual" or "delete_request" && Num("scheduled_deletion_id") is { } schedule)
                {
                    if (state is not ("scheduled" or "running")) continue;
                    owner = -schedule;
                }
                else continue;

                if (!e.TryGetProperty("delete_at", out var when) || !TryReadDate(when, out var date)) continue;
                if (Math.Abs(date.ToUnixTimeMilliseconds() - now.ToUnixTimeMilliseconds()) > MaxDateDistanceMs) { outOfRange++; continue; }
                long? size = e.TryGetProperty("size_bytes", out var bytes) && bytes.ValueKind == JsonValueKind.Number && bytes.TryGetInt64(out var b) && b >= 0 ? b : null;
                var ids = new List<Guid>();
                if (e.TryGetProperty("media_server_items", out var items))
                {
                    ids.AddRange(ReclaimerrApi.JellyfinIds(items, "source_item_id"));
                    // A movie's media source id is the version's own item (a hidden alternate version of a merged movie).
                    if (Str("media_type") == "movie") ids.AddRange(ReclaimerrApi.JellyfinIds(items, "source_media_id").Where(id => !ids.Contains(id)));
                }

                if (ids.Count == 0) { unmatched++; continue; }
                foreach (var id in ids) members.Add(new MaintainerrMember(id, null, scope == "series" ? "show" : scope == "season" ? "season" : "movie", date.ToUnixTimeMilliseconds(), owner, scope == "version", size));
            }

            return members;
        }

        private const int PageSize = 500;
        private const int MaxMemberPages = 40;

        private Task<JsonDocument> GetJsonAsync(PluginConfiguration config, string url, CancellationToken token)
            => MaintainerrHttp.SendAsync(_http, config, HttpMethod.Get, url, null, Timeout, LogRedirect, token);

        /// <summary>A computed delete time too far from now to be real (and possibly beyond what a renderer can show).</summary>
        internal sealed class DateRangeException : JsonException
        {
            public DateRangeException() : base("Delete date out of range")
            {
            }
        }

        /// <summary>
        /// Say once per destination host where a redirect pointed (the host only: a path or
        /// query may carry a token, and the key is never logged).
        /// </summary>
        private void LogRedirect(Uri from, Uri? location)
        {
            var host = location == null ? "(no location)" : !location.IsAbsoluteUri ? from.Host : location.Host;
            if (string.Equals(_loggedRedirectHost, host, StringComparison.OrdinalIgnoreCase)) return;
            _loggedRedirectHost = host;
            _logger.Warning($"[LeavingSoon] Maintainerr answered with a redirect to host '{host}'; redirects are not followed, so set the Maintainerr URL to the final address.");
        }

        /// <summary>One Maintainerr collection member: its Jellyfin id (when the answer has one), TMDB id and type, delete time, and the Maintainerr collection (id) listing it.</summary>
        internal sealed record MaintainerrMember(Guid? ItemId, string? TmdbId, string Type, long? DeleteAt, int? CollectionId = null, bool OneVersion = false, long? Size = null);

        /// <summary>
        /// Read <c>GET /api/collections</c>: an array of collections (or one wrapped in
        /// <c>data</c>/<c>items</c>/<c>collections</c>), each with <c>isActive</c>,
        /// <c>deleteAfterDays</c>, <c>type</c> and <c>media</c> (<c>mediaServerId</c> or
        /// <c>plexId</c>, <c>tmdbId</c>, <c>addDate</c>). Inactive collections and those whose
        /// action deletes nothing (<see cref="Deletes"/>) are skipped; a
        /// member without a usable date (or a collection without <c>deleteAfterDays</c>)
        /// leaves undated. An empty list (or only inactive or empty collections) is a real
        /// "nothing is leaving". Entries that are not collections, and members without a usable
        /// id, are skipped while others are usable; an answer with entries but no collection, or
        /// with members but none usable, is refused with <see cref="JsonException"/> (so the
        /// last good answer stays), as is any other shape. A delete time more than
        /// <see cref="MaxDateDistanceMs"/> from <paramref name="now"/> refuses the answer with
        /// <see cref="DateRangeException"/>.
        /// </summary>
        internal static IReadOnlyList<MaintainerrMember> ParseCollections(JsonElement root, DateTimeOffset? now = null, Func<int, IReadOnlyList<JsonElement>?>? fullMedia = null)
        {
            var nowMs = (now ?? DateTimeOffset.UtcNow).ToUnixTimeMilliseconds();
            var collections = root;
            if (root.ValueKind == JsonValueKind.Object)
            {
                collections = default;
                foreach (var name in new[] { "data", "items", "collections", "results" })
                {
                    if (root.TryGetProperty(name, out var inner) && inner.ValueKind == JsonValueKind.Array) { collections = inner; break; }
                }
            }

            if (collections.ValueKind != JsonValueKind.Array) throw new JsonException("Expected a list of collections");
            var members = new List<MaintainerrMember>();
            int entries = 0, recognised = 0, listed = 0;
            foreach (var collection in collections.EnumerateArray())
            {
                entries++;
                if (!IsCollection(collection)) continue;
                recognised++;
                if (collection.TryGetProperty("isActive", out var active) && active.ValueKind == JsonValueKind.False) continue;
                if (!Deletes(collection)) continue;
                int? days = collection.TryGetProperty("deleteAfterDays", out var d) && d.ValueKind == JsonValueKind.Number && d.TryGetInt32(out var n) && n is >= 0 and <= 36500 ? n : null;
                var type = CollectionType(collection);
                JsonElement media = default;
                foreach (var name in new[] { "media", "collectionMedia" })
                {
                    if (collection.TryGetProperty(name, out var m) && m.ValueKind == JsonValueKind.Array) { media = m; break; }
                }

                IEnumerable<JsonElement> mediaItems = media.ValueKind == JsonValueKind.Array ? media.EnumerateArray() : Enumerable.Empty<JsonElement>();
                int? ownId = collection.TryGetProperty("id", out var cid) && cid.TryGetInt32(out var collectionId) ? collectionId : null;
                if (fullMedia != null && ownId is { } own && fullMedia(own) is { } full) mediaItems = full;
                foreach (var item in mediaItems)
                {
                    listed++;
                    if (item.ValueKind != JsonValueKind.Object) continue;
                    Guid? id = null;
                    foreach (var name in new[] { "mediaServerId", "jellyfinId", "plexId" })
                    {
                        if (item.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String && Guid.TryParse(v.GetString(), out var g) && g != Guid.Empty) { id = g; break; }
                    }

                    string? tmdb = null;
                    if (item.TryGetProperty("tmdbId", out var t) && t.ValueKind is JsonValueKind.Number or JsonValueKind.String)
                    {
                        var text = t.ToString();
                        if (text.Length is > 0 and < 12 && text.All(char.IsAsciiDigit) && text != "0") tmdb = text;
                    }

                    if (id == null && tmdb == null) continue;
                    long? deleteAt = null;
                    if (days != null && item.TryGetProperty("addDate", out var added) && TryReadDate(added, out var addedAt))
                    {
                        // No overflow: |addDate| < 2.6e14 ms and days * DayMs < 3.2e12.
                        var at = addedAt.ToUnixTimeMilliseconds() + days.Value * DayMs;
                        if (Math.Abs(at - nowMs) > MaxDateDistanceMs) throw new DateRangeException();
                        deleteAt = at;
                    }

                    members.Add(new MaintainerrMember(id, tmdb, type, deleteAt, ownId));
                }
            }

            if (entries > 0 && recognised == 0) throw new JsonException("No Maintainerr collection in the answer");
            if (listed > 0 && members.Count == 0) throw new JsonException("No usable collection member in the answer");
            return members;
        }

        /// <summary>
        /// Whether the collection's action removes files. Maintainerr's <c>arrAction</c>: 0 delete, 1 unmonitor and delete all,
        /// 2 unmonitor and delete existing, 5 delete and delete the empty show (the set its own overlay countdown uses); the others
        /// (unmonitor, do nothing, change quality profile) leave the media watchable. An answer without it counts as deleting.
        /// </summary>
        internal static bool Deletes(JsonElement collection)
            => !collection.TryGetProperty("arrAction", out var action) || action.ValueKind != JsonValueKind.Number
                || (action.TryGetInt32(out var n) && n is 0 or 1 or 2 or 5);

        /// <summary>A Maintainerr collection: an object with its media list, its active flag or its delete delay.</summary>
        private static bool IsCollection(JsonElement collection)
        {
            if (collection.ValueKind != JsonValueKind.Object) return false;
            foreach (var name in new[] { "media", "collectionMedia" })
            {
                if (collection.TryGetProperty(name, out var media) && media.ValueKind == JsonValueKind.Array) return true;
            }

            return (collection.TryGetProperty("isActive", out var active) && active.ValueKind is JsonValueKind.True or JsonValueKind.False)
                || (collection.TryGetProperty("deleteAfterDays", out var days) && days.ValueKind is JsonValueKind.Number or JsonValueKind.Null);
        }

        /// <summary>movie, show, season or episode, from Maintainerr's text or numeric (Plex data type) form.</summary>
        private static string CollectionType(JsonElement collection)
        {
            if (!collection.TryGetProperty("type", out var type)) return "unknown";
            if (type.ValueKind == JsonValueKind.Number && type.TryGetInt32(out var number))
            {
                return number switch { 1 => "movie", 2 => "show", 3 => "season", 4 => "episode", _ => "unknown" };
            }

            var text = type.ValueKind == JsonValueKind.String ? type.GetString()?.Trim().ToLowerInvariant() : null;
            return text switch { "movie" or "movies" => "movie", "show" or "shows" or "tv" or "series" => "show", "season" or "seasons" => "season", "episode" or "episodes" => "episode", _ => "unknown" };
        }

        /// <summary>An ISO 8601 date-time (UTC unless it says otherwise) or Unix milliseconds.</summary>
        internal static bool TryReadDate(JsonElement value, out DateTimeOffset date)
        {
            date = default;
            if (value.ValueKind == JsonValueKind.Number && value.TryGetInt64(out var ms) && ms > 0 && ms <= DateTimeOffset.MaxValue.ToUnixTimeMilliseconds())
            {
                date = DateTimeOffset.FromUnixTimeMilliseconds(ms);
                return true;
            }

            return value.ValueKind == JsonValueKind.String
                && DateTimeOffset.TryParse(value.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out date);
        }

        /// <summary>
        /// Members to items: a Jellyfin id as it is; otherwise (a Plex-backed Maintainerr) a
        /// movie or show by its TMDB id, through <paramref name="tmdbLookup"/>.
        /// </summary>
        internal static Dictionary<string, long?> ToItems(IReadOnlyList<MaintainerrMember> members, Func<string, string, IReadOnlyList<Guid>>? tmdbLookup)
            => ToItems(members, tmdbLookup, out _);

        /// <summary>
        /// <see cref="ToItems(IReadOnlyList{MaintainerrMember}, Func{string, string, IReadOnlyList{Guid}})"/>, also
        /// giving the Maintainerr collection each item was found in (<paramref name="collections"/>, the one whose
        /// delete time won, so a postpone or removal addresses the collection that governs the badge). With
        /// <paramref name="primaryOf"/>, an item that is a hidden alternate version also marks the primary version the
        /// library shows; <paramref name="versionOnly"/> and <paramref name="sizes"/> collect, from the member whose time
        /// won, the items where only one version is leaving and the bytes leaving frees.
        /// </summary>
        internal static Dictionary<string, long?> ToItems(IReadOnlyList<MaintainerrMember> members, Func<string, string, IReadOnlyList<Guid>>? tmdbLookup, out Dictionary<string, int> collections, Func<Guid, Guid?>? primaryOf = null, HashSet<string>? versionOnly = null, Dictionary<string, long>? sizes = null)
        {
            var items = new Dictionary<string, long?>(StringComparer.Ordinal);
            var owners = new Dictionary<string, int>(StringComparer.Ordinal);
            void Add(Guid id, long? at, int? collection, bool oneVersion, long? size)
            {
                var key = id.ToString("N");
                if (!items.TryGetValue(key, out var old) || Earliest(new TagLeaving { DeleteAt = old }, new TagLeaving { DeleteAt = at })!.DeleteAt != old)
                {
                    items[key] = at;
                    if (collection is { } c) owners[key] = c; else owners.Remove(key);
                    // Only one file of the title is leaving; the soonest member decides, and its size is what leaving frees.
                    if (oneVersion) versionOnly?.Add(key); else versionOnly?.Remove(key);
                    if (size is { } bytes && sizes != null) sizes[key] = bytes; else sizes?.Remove(key);
                }
                else if (collection is { } c && !owners.ContainsKey(key)) owners[key] = c;
            }

            foreach (var member in members)
            {
                if (member.ItemId is { } id)
                {
                    Add(id, member.DeleteAt, member.CollectionId, member.OneVersion, member.Size);
                    // A hidden alternate version (the 4K of a merged movie): the card the library shows is its primary version, so
                    // that one carries the fact too (a version of the title is leaving).
                    if (primaryOf?.Invoke(id) is { } primary && primary != Guid.Empty && primary != id) Add(primary, member.DeleteAt, member.CollectionId, member.OneVersion, member.Size);
                    continue;
                }
                if (tmdbLookup == null || member.TmdbId == null || member.Type is not ("movie" or "show")) continue;
                foreach (var found in tmdbLookup(member.Type, member.TmdbId)) Add(found, member.DeleteAt, member.CollectionId, member.OneVersion, member.Size);
            }

            collections = owners;
            return items;
        }

        /// <summary>
        /// The Maintainerr collection (its id) holding <paramref name="itemId"/> as of the last read,
        /// or null when the item is not a Maintainerr member (or the snapshot predates this fact).
        /// </summary>
        public int? CollectionOf(Guid itemId, PluginConfiguration? config)
        {
            if (itemId == Guid.Empty || !Configured(config)) return null;
            var signature = Signature(config!);
            lock (_sync)
            {
                if (_snapshot.Signature != signature) return null;
                return _snapshot.ApiCollections.TryGetValue(itemId.ToString("N"), out var id) ? id : null;
            }
        }

        /// <summary>
        /// The removal tool's members as of the last read (item id and delete time), for the lists (the Leaving soon page, the home row,
        /// the item list route): the facts anyone who can see the item may see. Empty while no tool is set up. With Reclaimerr, a hidden
        /// alternate version of a merged movie is left out when its primary (the movie card) is listed too, as the read marks it: listing
        /// both would show the movie twice. One merged only after the last read still has just the alternate, which then stays listed so
        /// the movie does not vanish. The alternate keeps its fact for its own badge either way.
        /// </summary>
        public IReadOnlyList<(Guid ItemId, long? DeleteAt)> MaintainerrItems(PluginConfiguration? config)
        {
            if (config == null || !ApiConfigured(config)) return Array.Empty<(Guid, long?)>();
            var signature = Signature(config);
            List<(Guid, long?)> list;
            HashSet<Guid> listed;
            lock (_sync)
            {
                if (_snapshot.Signature != signature) return Array.Empty<(Guid, long?)>();
                list = new List<(Guid, long?)>(_snapshot.Api.Count);
                foreach (var pair in _snapshot.Api)
                {
                    if (Guid.TryParseExact(pair.Key, "N", out var id)) list.Add((id, pair.Value));
                }

                listed = list.Select(m => m.Item1).ToHashSet();
            }

            return UsesReclaimerr(config) ? list.Where(m => PrimaryVersionOf(m.Item1) is not { } primary || !listed.Contains(primary)).ToList() : list;
        }

        /// <summary>Whether only one version of the item's title is leaving (a scheduled deletion of one movie file) as of the last read.</summary>
        public bool IsVersionOnly(Guid itemId, PluginConfiguration? config)
        {
            if (itemId == Guid.Empty || config == null || !ApiConfigured(config)) return false;
            var signature = Signature(config);
            lock (_sync) return _snapshot.Signature == signature && _snapshot.ApiVersions.Contains(itemId.ToString("N"));
        }

        /// <summary>The bytes the item's leaving frees, as the removal tool said at the last read (Reclaimerr only), or null.</summary>
        public long? SizeOf(Guid itemId, PluginConfiguration? config)
        {
            if (itemId == Guid.Empty || config == null || !ApiConfigured(config)) return null;
            var signature = Signature(config);
            lock (_sync) return _snapshot.Signature == signature && _snapshot.ApiSizes.TryGetValue(itemId.ToString("N"), out var size) ? size : null;
        }

        private Dictionary<string, List<Guid>>? _tmdbIndex;

        /// <summary>Library movies/series by TMDB id, read once per refresh when a member needs it.</summary>
        private IReadOnlyList<Guid> TmdbLookup(string type, string tmdb)
        {
            if (_library == null) return Array.Empty<Guid>();
            _tmdbIndex ??= _library.GetItemList(new InternalItemsQuery
            {
                IncludeItemTypes = new[] { BaseItemKind.Movie, BaseItemKind.Series },
                Recursive = true,
                IsVirtualItem = false,
            }).Select(i => (Key: (i.GetBaseItemKind() == BaseItemKind.Series ? "show:" : "movie:") + i.GetProviderId(MetadataProvider.Tmdb), i.Id))
              .Where(p => !p.Key.EndsWith(':'))
              .GroupBy(p => p.Key, StringComparer.Ordinal)
              .ToDictionary(g => g.Key, g => g.Select(p => p.Id).ToList(), StringComparer.Ordinal);
            return _tmdbIndex.TryGetValue(type + ":" + tmdb, out var ids) ? ids : Array.Empty<Guid>();
        }

        /// <summary>
        /// The members (N-format ids) of the existing collections with these names, each with
        /// the collections holding it, and the ids of the collections that matched.
        /// </summary>
        private (Dictionary<string, string> Members, List<string> Collections) ReadCollections(IReadOnlyList<string> names)
        {
            var members = new Dictionary<string, string>(StringComparer.Ordinal);
            var collections = new List<string>();
            if (_library == null) return (members, collections);
            var wanted = new HashSet<string>(names, StringComparer.OrdinalIgnoreCase);
            var by = new Dictionary<string, List<string>>(StringComparer.Ordinal);
            foreach (var boxSet in _library.GetItemList(new InternalItemsQuery { IncludeItemTypes = new[] { BaseItemKind.BoxSet }, Recursive = true }))
            {
                if (boxSet is not Folder folder || boxSet.Name == null || !wanted.Contains(boxSet.Name.Trim())) continue;
                var collection = boxSet.Id.ToString("N");
                collections.Add(collection);
                foreach (var child in folder.GetLinkedChildren())
                {
                    if (child == null) continue;
                    var key = child.Id.ToString("N");
                    if (!by.TryGetValue(key, out var list)) by[key] = list = new List<string>(1);
                    list.Add(collection);
                }
            }

            foreach (var pair in by) members[pair.Key] = JoinIds(pair.Value);
            return (members, collections);
        }

        /// <summary>Maintainerr's answer over the undated collection members (which keep their collections).</summary>
        private static Dictionary<string, TagLeaving> Merge(Snapshot snapshot)
        {
            var merged = new Dictionary<string, TagLeaving>(StringComparer.Ordinal);
            foreach (var pair in snapshot.Api) merged[pair.Key] = new TagLeaving { DeleteAt = pair.Value };
            foreach (var pair in snapshot.Named) merged.TryAdd(pair.Key, new TagLeaving { Collections = pair.Value });
            return merged;
        }

        private static TagLeaving? Lookup(Snapshot snapshot, string key)
        {
            if (snapshot.Api.TryGetValue(key, out var at)) return new TagLeaving { DeleteAt = at };
            return snapshot.Named.TryGetValue(key, out var collections) ? new TagLeaving { Collections = collections } : null;
        }

        private static bool SameItems(IReadOnlyDictionary<string, TagLeaving> a, IReadOnlyDictionary<string, TagLeaving> b)
            => a.Count == b.Count && a.All(p => b.TryGetValue(p.Key, out var v) && v == p.Value);

        private void Save()
        {
            _tmdbIndex = null;
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
                lock (_sync)
                {
                    File.WriteAllText(_path + ".tmp", JsonSerializer.Serialize(_snapshot));
                    File.Move(_path + ".tmp", _path, overwrite: true);
                }
            }
            catch (Exception ex) { _logger.Warning($"[LeavingSoon] Could not save snapshot: {ex.Message}"); }
        }

        /// <summary>The persisted answer. Holds a digest of the source, never the URL or key.</summary>
        public sealed class Snapshot
        {
            public int Schema { get; set; } = SnapshotSchema;
            public string Signature { get; set; } = string.Empty;
            public Dictionary<string, long?> Api { get; set; } = new(StringComparer.Ordinal);
            /// <summary>Maintainerr members (N format) → the Maintainerr collection (id) whose delete time governs them. Absent in older snapshots until the next read.</summary>
            public Dictionary<string, int> ApiCollections { get; set; } = new(StringComparer.Ordinal);
            /// <summary>Members (N format) where only one version of the title is leaving (a scheduled deletion of one movie file); the other versions stay. Absent in older snapshots until the next read.</summary>
            public List<string> ApiVersions { get; set; } = new();
            /// <summary>Members (N format) → the bytes leaving frees, as the removal tool says (Reclaimerr only; Maintainerr gives none).</summary>
            public Dictionary<string, long> ApiSizes { get; set; } = new(StringComparer.Ordinal);
            /// <summary>Collection members (N format) → the ids of the leaving collections holding them (sorted, comma-separated).</summary>
            public Dictionary<string, string> Named { get; set; } = new(StringComparer.Ordinal);
            /// <summary>The ids (N format) of the leaving collections the last read found.</summary>
            public List<string> NamedCollections { get; set; } = new();
            public int CollectionsFound { get; set; }
            public long? LastSuccess { get; set; }
            public long? LastAttempt { get; set; }
            public long? NextRefresh { get; set; }
            public int Failures { get; set; }
            public string? LastError { get; set; }
            /// <summary>Counts changed answers.</summary>
            public long Revision { get; set; }
            /// <summary>The last revision published to the tag cache.</summary>
            public long PublishedRevision { get; set; }
        }
    }

    /// <summary>The Leaving soon source state the admin page shows.</summary>
    public sealed class LeavingSoonStatus
    {
        public bool Configured { get; init; }
        public bool Maintainerr { get; init; }
        /// <summary>The chosen removal tool: <c>maintainerr</c> or <c>reclaimerr</c>.</summary>
        public string Provider { get; init; } = "maintainerr";
        /// <summary>Whether administrators' Maintainerr actions are on (switch and URL).</summary>
        public bool Actions { get; init; }
        /// <summary>The Home Screen Sections row: off, registered, hss-missing, ft-missing, failed or unknown.</summary>
        public string HomeRow { get; init; } = "off";
        public int Collections { get; init; }
        public int CollectionsFound { get; init; }
        public int Items { get; init; }
        public int Dated { get; init; }
        public long? LastSuccess { get; init; }
        public long? LastAttempt { get; init; }
        public long? NextRefresh { get; init; }
        public string? LastError { get; init; }
    }
}
