using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using MediaBrowser.Common.Configuration;
using Newtonsoft.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services
{
    /// <summary>
    /// Local CDN subsystem. Every third-party static asset the client used to load
    /// directly from an external CDN (jsDelivr icons, flag CDNs, the Jellyfish theme
    /// colour sheets, …) is instead served from the plugin's own
    /// <c>/JellyfinEnhanced/cdn/{source}/{path}</c> route, backed by this service.
    /// (Google Fonts is bundled directly instead - see <c>GetBundledFont</c>.)
    ///
    /// Design goals:
    ///   * Clients ONLY ever hit the local plugin route — never an external host.
    ///   * Assets are cached on disk (not in RAM) so poster-sized fleets never
    ///     bloat the server process, and cached copies survive CDN outages.
    ///   * A scheduled task (<see cref="ScheduledTasks.RefreshCdnAssetsTask"/>) warms
    ///     and refreshes the <see cref="KnownAssets"/> set every 24h so the
    ///     "mutable" assets (icons/fonts/theme sheets/etc.) stay current.
    ///   * Every fetch is locked to a fixed allow-list of upstream bases + a
    ///     per-source content-type whitelist, so the route can never be turned into
    ///     an open proxy / SSRF vector by a crafted request path.
    /// </summary>
    public class CdnAssetService
    {
        private readonly Logger _logger;
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly string _cacheDir;

        // How long a cached asset is considered fresh before a background/on-demand
        // request will try to refresh it. Mirrors the client-side 24h translation cache
        // and the scheduled-task cadence.
        private static readonly TimeSpan CacheTtl = TimeSpan.FromHours(24);

        // Hard cap on a single asset so a hostile/misbehaving CDN can't fill the disk.
        private const long MaxAssetBytes = 8 * 1024 * 1024; // 8 MB

        // For one fetch, from the first request to the last byte of the body. HttpClient.Timeout ends with the headers
        // of a streamed response, and a body that stalls after them would hold a fetch slot for good.
        private static readonly TimeSpan FetchTimeout = TimeSpan.FromSeconds(20);

        private const int MaxRedirects = 3;

        // A request path may only contain these characters. No '..', no '@' (refs are
        // baked into the fixed base), no scheme, no CR/LF — see IsSafePath.
        private static readonly Regex SafePathRegex = new(@"^[A-Za-z0-9][A-Za-z0-9._/\-]*\z", RegexOptions.Compiled);

        // Small in-memory hot layer: keeps the most-recently-served bytes so repeated
        // hits (icons on every card) don't re-read the disk. Bounded in number and in bytes,
        // the least used go first; not the source of truth (the disk is).
        private static readonly BoundedMap<string, CdnAsset> _hot = new(512, CacheTtl, size: asset => asset.Content.Length, mostSize: 32 * 1024 * 1024);

        // Negative cache: keys that recently failed upstream (with no usable disk copy) are
        // remembered briefly so a flood of the same missing path can't re-hit upstream on
        // every request. This is the anonymous route's primary abuse guard together with
        // the outbound-fetch gate below.
        private static readonly TimeSpan NegativeCacheTtl = TimeSpan.FromMinutes(5);
        private static readonly BoundedMap<string, bool> _negativeCache = new(4096, NegativeCacheTtl);

        // Files of the CDN that are asked for at all: an end to somebody asking for one made-up path after the other. A share for
        // each address, which can be a whole household's or a proxy's: all that JE's pages can name is 544 files (KnownAssets, 5
        // pictures of the settings page, 252 language and 252 country flags), each fetched once a day for everybody.
        private readonly CallerBudget _fetches = new(MostFetches, TimeSpan.FromMinutes(1), together: 2 * MostFetches);
        internal const int MostFetches = 600;

        // The fetches pages wait for now, one for each file.
        private readonly BoundedMap<string, Lazy<Task<CdnAsset?>>> _underWay = new(2 * MostFetches);

        // How long such a fetch may take, with the wait for its turn: it goes on when the page that asked is gone.
        private static readonly TimeSpan SharedFetchTimeout = TimeSpan.FromMinutes(1);

        // Hard cap on concurrent OUTBOUND fetches across the whole plugin, so an
        // unauthenticated flood of distinct cache-miss paths can't exhaust the server's
        // sockets/connection pool — excess requests queue on this gate instead.
        private static readonly SemaphoreSlim _fetchGate = new(8, 8);

        // Total on-disk cache budget. Even though every source is a fixed allow-list, an
        // anonymous caller can still cause many distinct valid assets to be cached, so the
        // cache is swept back under budget (oldest-first eviction) to bound disk growth.
        private const long MaxCacheBytes = 512L * 1024 * 1024;   // 512 MB
        private const long SweepThresholdBytes = 64L * 1024 * 1024; // sweep after ~64 MB written
        private static long _bytesSinceSweep;
        private static long _tmpCounter;
        private static readonly object _sweepLock = new();

        /// <summary>The clock a fetch's time limit runs on (tests have their own).</summary>
        internal TimeProvider Clock { get; init; } = TimeProvider.System;

        public CdnAssetService(Logger logger, IHttpClientFactory httpClientFactory, IApplicationPaths applicationPaths)
        {
            _logger = logger;
            _httpClientFactory = httpClientFactory;
            _cacheDir = Path.Combine(applicationPaths.PluginsPath, "configurations", "Jellyfin.Plugin.JellyfinEnhanced", "cdn-cache");
        }

        /// <summary>An immutable cached asset ready to serve.</summary>
        public sealed record CdnAsset(byte[] Content, string ContentType, string ETag)
        {
            /// <summary>An older copy, given because no new one could be fetched.</summary>
            public bool IsStale { get; init; }
        }

        /// <summary>
        /// Describes one allow-listed upstream source. <see cref="BaseUrl"/> is a fixed
        /// server-side constant; the client-supplied path is appended to it after strict
        /// validation, so a request can never reach a host outside this list.
        /// </summary>
        /// <param name="FixedPaths">
        /// When set, the source does NOT build its URL as base+path. Instead only these
        /// exact keys are valid and each maps to a complete upstream URL — used for
        /// sources whose real URL isn't a simple path append (e.g. the Google Fonts css2
        /// endpoint, which needs a `?family=…` query string).
        /// </param>
        /// <param name="MaxBytes">Size cap for one asset of this source (at most <see cref="MaxAssetBytes"/>).</param>
        /// <param name="Names">What its files are called, where that is known: nothing else is asked for.</param>
        private sealed record CdnSource(string BaseUrl, HashSet<string> AllowedTypes, IReadOnlyDictionary<string, string>? FixedPaths = null, long MaxBytes = MaxAssetBytes, Regex? Names = null);

        /// <summary>
        /// The only hosts the service will ever contact (https only). Every source URL below
        /// must be on one of them (a backend test checks <see cref="SourceUrls"/>), each fetch
        /// and each redirect is checked again before the address is contacted.
        /// </summary>
        internal static readonly IReadOnlySet<string> AllowedHosts = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "cdn.jsdelivr.net", "flagcdn.com", "cdnjs.cloudflare.com",
        };

        /// <summary>
        /// The upstream commit the plugin's own repository assets are pinned to (canopy #7):
        /// jsDelivr serves a commit ref immutably, so a change on the upstream main branch
        /// can never alter what a released build shows. Bumping it is a deliberate edit.
        /// At pinning time (2026-11-10) each pinned file was byte-identical to main.
        /// </summary>
        internal const string JellyfinEnhancedPinnedCommit = "aa8f4312cb0f75e3d4a35c57b0fd3831548d4e4f";

        private const string PinnedRepoBase = "https://cdn.jsdelivr.net/gh/n00bcodr/Jellyfin-Enhanced@" + JellyfinEnhancedPinnedCommit;

        private static IReadOnlyDictionary<string, string> Pinned(string directory, params string[] files) => Only($"{PinnedRepoBase}/{directory}", files);

        private static IReadOnlyDictionary<string, string> Only(string baseUrl, params string[] files)
        {
            var map = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var file in files)
            {
                map[file] = $"{baseUrl}/{file}";
            }

            return map;
        }

        private const string ZestyBase = "https://cdn.jsdelivr.net/gh/stpnwf/ZestyTheme@latest";
        private const string JellyHelperBase = "https://cdn.jsdelivr.net/gh/JellyPlugins/jellyfin-helper@2.0.0.2";
        private const string IconMetadataBase = "https://cdn.jsdelivr.net/gh/Druidblack/jellyfin-icon-metadata";
        private const string ElsewhereBase = "https://cdn.jsdelivr.net/gh/n00bcodr/Jellyfin-Elsewhere/resources";

        // A size and a country, or a part of one (gb-eng, us-ca).
        private static readonly Regex FlagCdnNames = new(@"^(?:w\d{2,4}|h\d{2,3}|\d{2,3}x\d{2,3})/[a-z]{2}(?:-[a-z]{2,3})?\.png\z", RegexOptions.Compiled);

        // Every file of flags/ in the version below.
        private static readonly Regex FlagIconsNames = new(@"^flags/(?:4x3|1x1)/(?:[a-z]{2}(?:-[a-z]{2,3})?|arab|cefta|eac)\.svg\z", RegexOptions.Compiled);

        // ── Source registry (the ONLY hosts this service will ever fetch from) ──────
        private static readonly IReadOnlyDictionary<string, CdnSource> Sources = new Dictionary<string, CdnSource>(StringComparer.Ordinal)
        {
            // selfhst icon pack (Sonarr/Radarr/Bazarr/Seerr/Letterboxd/YouTube …)
            ["selfhst"] = new("https://cdn.jsdelivr.net/gh/selfhst/icons", Types("image/svg+xml", "image/png")),
            // Jellyfish theme: colour sheets + logos/favicon
            ["jellyfish"] = new("https://cdn.jsdelivr.net/gh/n00bcodr/Jellyfish", Types("text/css", "image/png", "image/vnd.microsoft.icon", "image/x-icon")),
            // homarr-labs dashboard-icons (generic script/plugin icons)
            ["dashboard-icons"] = new("https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons", Types("image/svg+xml", "image/png")),
            // ZestyTheme logo fallback
            ["zesty"] = new(ZestyBase, Types("image/png", "image/jpeg"), Only(ZestyBase, "images/logo/jellyfin-logo-light.png")),
            // JellyPlugins jellyfin-helper favicon (pinned ref)
            ["jelly-helper"] = new(JellyHelperBase, Types("image/vnd.microsoft.icon", "image/x-icon", "image/png"), Only(JellyHelperBase, "media/favicon.ico")),
            // flagcdn raster flags (people/country tags)
            ["flagcdn"] = new("https://flagcdn.com", Types("image/png"), Names: FlagCdnNames),
            // cdnjs flag-icons SVG flags (language tags)
            ["flag-icons"] = new("https://cdnjs.cloudflare.com/ajax/libs/flag-icons/7.2.1", Types("image/svg+xml"), Names: FlagIconsNames),
            // Documentation screenshots shown on the admin config page: exactly these files, at the pinned commit
            ["je-docs-img"] = new(PinnedRepoBase + "/docs/images", Types("image/png", "image/jpeg"),
                Pinned("docs/images", "ratings.png", "theme-selector.png", "colored-activity-icons.png", "login-image.png", "plugin-icons.png"),
                MaxBytes: 2 * 1024 * 1024),
            // The plugin's own colored-ratings stylesheet: exactly this file, at the pinned commit
            ["je-css"] = new(PinnedRepoBase + "/css", Types("text/css"), Pinned("css", "ratings.css"), MaxBytes: 256 * 1024),
            // Druidblack metadata-provider icon stylesheet (attribute-selector icons; no external url() assets)
            ["icon-metadata"] = new(IconMetadataBase, Types("text/css"), Only(IconMetadataBase, "public-icon.css")),
            // Jellyfin-Elsewhere region/provider reference lists (fetched as text)
            ["elsewhere-res"] = new(ElsewhereBase, Types("text/plain"), Only(ElsewhereBase, "regions.txt", "providers.txt")),
        };

        private static HashSet<string> Types(params string[] t) => new(t, StringComparer.OrdinalIgnoreCase);

        /// <summary>
        /// The "mutable" static assets the scheduled task pre-fetches and refreshes
        /// every 24h so they are always warm and current in the disk cache.
        /// Per-country flags and per-language locales are intentionally NOT prefetched —
        /// they are effectively immutable per key and are cached lazily on first hit.
        /// </summary>
        public static readonly IReadOnlyList<(string Source, string Path)> KnownAssets = new List<(string, string)>
        {
            ("selfhst", "svg/sonarr.svg"),
            ("selfhst", "svg/radarr-light-hybrid-light.svg"),
            ("selfhst", "svg/bazarr.svg"),
            ("selfhst", "svg/seerr.svg"),
            ("selfhst", "svg/jellyfin.svg"),
            ("selfhst", "svg/letterboxd.svg"),
            ("selfhst", "png/youtube.png"),
            ("selfhst", "svg/shoko-server.svg"),
            ("selfhst", "svg/tmdb.svg"),
            ("selfhst", "svg/maintainerr.svg"),
            ("selfhst", "svg/reclaimerr.svg"),
            ("jellyfish", "logos/favicon.ico"),
            ("jellyfish", "colors/aurora.css"),
            ("jellyfish", "colors/banana.css"),
            ("jellyfish", "colors/coal.css"),
            ("jellyfish", "colors/coral.css"),
            ("jellyfish", "colors/forest.css"),
            ("jellyfish", "colors/grass.css"),
            ("jellyfish", "colors/jellyblue.css"),
            ("jellyfish", "colors/jellyflix.css"),
            ("jellyfish", "colors/jellypurple.css"),
            ("jellyfish", "colors/lavender.css"),
            ("jellyfish", "colors/liquidglass.css"),
            ("jellyfish", "colors/midnight.css"),
            ("jellyfish", "colors/mint.css"),
            ("jellyfish", "colors/ocean.css"),
            ("jellyfish", "colors/peach.css"),
            ("jellyfish", "colors/watermelon.css"),
            ("dashboard-icons", "svg/javascript.svg"),
            ("zesty", "images/logo/jellyfin-logo-light.png"),
            ("jelly-helper", "media/favicon.ico"),
            ("je-css", "ratings.css"),
            ("icon-metadata", "public-icon.css"),
            ("elsewhere-res", "regions.txt"),
            ("elsewhere-res", "providers.txt"),
        };

        /// <summary>True when <paramref name="source"/> is a registered upstream.</summary>
        public bool IsValidSource(string source) => Sources.ContainsKey(source) || BundledSources.Contains(source);

        /// <summary>
        /// The base and exact URLs of every upstream source, for the allow-list test.
        /// </summary>
        internal static IEnumerable<string> SourceUrls()
        {
            foreach (var source in Sources.Values)
            {
                yield return source.BaseUrl + "/";
                if (source.FixedPaths != null)
                {
                    foreach (var url in source.FixedPaths.Values)
                    {
                        yield return url;
                    }
                }
            }
        }

        /// <summary>True when <paramref name="url"/> is https on an allow-listed host.</summary>
        internal static bool IsAllowedUrl(Uri? url) =>
            url != null && url.IsAbsoluteUri && url.Scheme == Uri.UriSchemeHttps && AllowedHosts.Contains(url.Host);

        // Assets shipped inside the plugin DLL (Assets/Cdn/, images/mdblist-logos/), so a
        // third-party host deleting or rate-limiting a file can never break them. Client
        // URLs are unchanged: /JellyfinEnhanced/cdn/{source}/{path}. Attribution for the
        // Wikimedia Commons award logos is in Assets/Cdn/ATTRIBUTION.md.
        private const string BundledPrefix = "Jellyfin.Plugin.JellyfinEnhanced.Assets.Cdn.";
        private static readonly HashSet<string> BundledSources = new(StringComparer.Ordinal)
        {
            "award-logos", "ibb", "moonbase", "mdblist-logos", "mdblist-static", "ddd-static", "anilist-static", "locales"
        };

        // "locales" (the translations loader's fallback route) serves only the plugin's embedded
        // js/locales/{code}.json, the same files as GET /JellyfinEnhanced/locales/{code}.json; it
        // used to proxy the upstream repo's main branch, which could change under a released build.
        private const string LocalePrefix = "Jellyfin.Plugin.JellyfinEnhanced.js.locales.";
        private static readonly Regex LocaleKey = new(@"^locales/([A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,4})?)\.json\z", RegexOptions.Compiled);

        private static readonly IReadOnlyDictionary<string, (string Resource, string ContentType)> BundledFixed =
            new Dictionary<string, (string, string)>(StringComparer.Ordinal)
            {
                ["award-logos/oscar"] = ("award-logos.oscar.svg", "image/svg+xml"),
                ["award-logos/golden-globe"] = ("award-logos.golden-globe.svg", "image/svg+xml"),
                ["award-logos/bafta"] = ("award-logos.bafta.svg", "image/svg+xml"),
                ["award-logos/emmy"] = ("award-logos.emmy.svg", "image/svg+xml"),
                ["award-logos/sag"] = ("award-logos.sag.svg", "image/svg+xml"),
                ["award-logos/critics-choice"] = ("award-logos.critics-choice.svg", "image/svg+xml"),
                ["award-logos/national-board-of-review"] = ("award-logos.national-board-of-review.png", "image/png"),
                ["award-logos/saturn"] = ("award-logos.saturn.svg", "image/svg+xml"),
                ["award-logos/kids-choice"] = ("award-logos.kids-choice.png", "image/png"),
                ["award-logos/toronto-critics"] = ("award-logos.toronto-critics.svg", "image/svg+xml"),
                ["award-logos/cannes"] = ("award-logos.cannes.svg", "image/svg+xml"),
                ["ibb/fdbkXQdP/jellyseerr-poster-not-found.png"] = ("misc.jellyseerr-poster-not-found.png", "image/png"),
                ["moonbase/moonfin-client"] = ("misc.moonfin-client.png", "image/png"),
                ["mdblist-static/favicon.ico"] = ("misc.mdblist-favicon.ico", "image/x-icon"),
                ["ddd-static/favicon.ico"] = ("misc.ddd-favicon.ico", "image/x-icon"),
                ["anilist-static/icon.svg"] = ("misc.anilist-icon.svg", "image/svg+xml"),
            };

        private static readonly ConcurrentDictionary<string, CdnAsset> _bundledCache = new();

        // Only an asset that exists is kept: the route is anonymous, so a path that is not there must leave nothing.
        private static CdnAsset? GetBundled(string key)
        {
            if (_bundledCache.TryGetValue(key, out var kept)) return kept;
            return ReadBundled(key) is { } asset ? _bundledCache.GetOrAdd(key, asset) : null;
        }

        private static CdnAsset? ReadBundled(string key)
        {
            string resource;
            string contentType;
            if (BundledFixed.TryGetValue(key, out var fixedEntry))
            {
                (resource, contentType) = fixedEntry;
                resource = BundledPrefix + resource;
            }
            else if (key.StartsWith("mdblist-logos/", StringComparison.Ordinal) && key.EndsWith(".png", StringComparison.Ordinal))
            {
                resource = BundledPrefix + key.Replace('/', '.');
                contentType = "image/png";
            }
            else if (LocaleKey.Match(key) is { Success: true } locale)
            {
                resource = LocalePrefix + locale.Groups[1].Value + ".json";
                contentType = "application/json";
            }
            else
            {
                return null;
            }

            using var stream = Infrastructure.Assets.PackedResources.Open(typeof(CdnAssetService).Assembly, resource);
            if (stream == null)
            {
                return null;
            }

            using var ms = new MemoryStream();
            stream.CopyTo(ms);
            var bytes = ms.ToArray();
            return new CdnAsset(bytes, contentType, "\"" + Convert.ToHexString(SHA256.HashData(bytes)) + "\"");
        }

        /// <summary>
        /// Returns the cached asset for (source, path), fetching and caching it from the
        /// upstream CDN when it is missing or stale. Returns <c>null</c> when the source
        /// is unknown, the path is unsafe, or the asset can't be obtained from cache or
        /// upstream. <paramref name="caller"/> is whose share of the fetches it counts to
        /// (<see cref="CallerBudget.AddressOf"/>).
        /// </summary>
        public async Task<CdnAsset?> GetAsync(string source, string path, bool forceRefresh, CancellationToken cancellationToken, string caller = "")
        {
            var isBundled = BundledSources.Contains(source);
            if (!isBundled && !Sources.ContainsKey(source))
            {
                return null;
            }

            if (!IsSafePath(path))
            {
                Warn(source, "path", $"[CDN] Rejected unsafe asset path for source '{source}'.");
                return null;
            }

            var key = $"{source}/{path}";
            if (isBundled)
            {
                return GetBundled(key);
            }

            var src = Sources[source];
            if (src.FixedPaths?.ContainsKey(path) == false || src.Names?.IsMatch(path) == false)
            {
                // Exact-URL sources serve only their listed files, and the flag sources only flags.
                return null;
            }

            // Hot in-memory layer (skipped on a forced refresh so the task always re-downloads).
            // Honours the same TTL as the disk so a lazily-cached asset (flags/locales) is not
            // pinned stale in memory for the whole process lifetime.
            if (!forceRefresh && _hot.TryGetValue(key, out var hot))
            {
                return hot;
            }

            var (binPath, metaPath) = CachePaths(source, path);

            // Serve from disk when fresh.
            if (!forceRefresh && TryReadDisk(source, binPath, metaPath, out var cachedAsset, out var cachedAt)
                && DateTime.UtcNow - cachedAt < CacheTtl)
            {
                Promote(key, cachedAsset);
                return cachedAsset;
            }

            // A path that recently failed upstream with no usable cache is short-circuited so a
            // flood of the same missing key can't re-hit upstream. Checked AFTER the hot/disk
            // layers so a copy that appeared in the meantime always wins over a stale negative
            // entry. Skipped on forceRefresh so the scheduled task can always retry.
            if (!forceRefresh && _negativeCache.TryGetValue(key, out _))
            {
                return null;
            }

            // The daily refresh fetches for itself. Pages that want the same file wait for one fetch, whoever of them leaves.
            if (forceRefresh) return await FetchAndKeepAsync(src, source, path, cancellationToken).ConfigureAwait(false);
            var shared = _underWay.GetOrAdd(key, _ => new Lazy<Task<CdnAsset?>>(() => FetchForAllAsync(src, source, path, caller)));
            return await shared.Value.WaitAsync(cancellationToken).ConfigureAwait(false);
        }

        private async Task<CdnAsset?> FetchForAllAsync(CdnSource src, string source, string path, string caller)
        {
            var key = $"{source}/{path}";
            try
            {
                // The fetch before this one may have ended just after the caller looked.
                if (_hot.TryGetValue(key, out var hot)) return hot;
                if (!_fetches.TryUse(caller, out _)) return StaleCopy(source, path);
                using var limit = new CancellationTokenSource(SharedFetchTimeout, Clock);
                return await FetchAndKeepAsync(src, source, path, limit.Token).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                return StaleCopy(source, path);
            }
            finally
            {
                _underWay.Remove(key);
            }
        }

        /// <summary>Fetches from upstream, bounded by the outbound-fetch gate, and caches it; else the copy on disk.</summary>
        private async Task<CdnAsset?> FetchAndKeepAsync(CdnSource src, string source, string path, CancellationToken cancellationToken)
        {
            CdnAsset? fetched;
            await _fetchGate.WaitAsync(cancellationToken).ConfigureAwait(false);
            try
            {
                fetched = await FetchAsync(src, source, path, cancellationToken).ConfigureAwait(false);
            }
            finally
            {
                _fetchGate.Release();
            }

            var key = $"{source}/{path}";
            if (fetched != null)
            {
                _negativeCache.Remove(key); // a forced refresh may have revived a previously-missing key
                var (binPath, metaPath) = CachePaths(source, path);
                WriteDisk(source, binPath, metaPath, fetched);
                Promote(key, fetched);
                return fetched;
            }

            // Nothing upstream and nothing on disk: remember the miss briefly so repeats are cheap.
            var stale = StaleCopy(source, path);
            if (stale == null) _negativeCache[key] = true;
            return stale;
        }

        /// <summary>Upstream failed: a stale-but-usable disk copy if we have one (resilience against transient CDN outages).</summary>
        private CdnAsset? StaleCopy(string source, string path)
        {
            var (binPath, metaPath) = CachePaths(source, path);
            if (!TryReadDisk(source, binPath, metaPath, out var staleAsset, out _)) return null;
            var key = $"{source}/{path}";
            if (IsNews(source, "stale")) _logger.Debug($"[CDN] Serving stale cached copy of '{key}' after upstream fetch failure.");
            Promote(key, staleAsset);
            return staleAsset with { IsStale = true };
        }

        // Everybody may ask here, for what is there and what is not: a failure is said once an hour for each source and reason. That
        // counts for debug lines too, which JE's own file always keeps. The reason names no file, or each would be a new one.
        private static bool IsNews(string source, string reason) => OutageLog.IsNews("CDN " + source, reason, OutageLog.Reminder);

        private void Warn(string source, string reason, string line)
        {
            if (IsNews(source, reason)) _logger.Warning(line);
        }

        /// <summary>
        /// Downloads a single asset from its fixed upstream base, validating the
        /// content-type against the source whitelist and enforcing the size cap.
        /// </summary>
        private async Task<CdnAsset?> FetchAsync(CdnSource src, string source, string path, CancellationToken cancellationToken)
        {
            try
            {
                // Sources with a fixed-path map resolve the whole URL from the key (their
                // real URL isn't a simple base+path append); all others append the path.
                string url;
                if (src.FixedPaths != null)
                {
                    if (!src.FixedPaths.TryGetValue(path, out var fixedUrl))
                    {
                        _logger.Warning($"[CDN] Unknown fixed-path key for source '{source}'.");
                        return null;
                    }

                    url = fixedUrl;
                }
                else
                {
                    url = $"{src.BaseUrl}/{path}";
                }

                using var deadline = new CancellationTokenSource(FetchTimeout, Clock);
                using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, deadline.Token);

                using var response = await SendAsync(new Uri(url), source, limit.Token).ConfigureAwait(false);
                if (response == null)
                {
                    return null;
                }

                if (!response.IsSuccessStatusCode)
                {
                    if (IsNews(source, response.StatusCode.ToString())) _logger.Debug($"[CDN] Upstream returned {(int)response.StatusCode} for source '{source}'.");
                    return null;
                }

                // A client that followed a redirect anyway: the answer may come from anywhere.
                if (response.RequestMessage?.RequestUri is Uri final && !IsAllowedUrl(final))
                {
                    Warn(source, "redirected", $"[CDN] Upstream for source '{source}' redirected off the allow-listed hosts.");
                    return null;
                }

                var contentType = response.Content.Headers.ContentType?.MediaType ?? string.Empty;
                if (!src.AllowedTypes.Contains(contentType))
                {
                    Warn(source, "type " + contentType, $"[CDN] Upstream content-type '{contentType}' not allowed for source '{source}'.");
                    return null;
                }

                // Enforce the size cap even when the server lies about / omits Content-Length.
                var declared = response.Content.Headers.ContentLength;
                var cap = Math.Min(src.MaxBytes, MaxAssetBytes);
                if (declared.HasValue && declared.Value > cap)
                {
                    Warn(source, "size", $"[CDN] Asset for source '{source}' exceeds size cap ({declared.Value} bytes).");
                    return null;
                }

                var bytes = await ReadCappedAsync(response, cap, limit.Token).ConfigureAwait(false);
                if (bytes == null)
                {
                    Warn(source, "size", $"[CDN] Asset for source '{source}' exceeded the size cap while streaming.");
                    return null;
                }

                var etag = $"\"{Convert.ToHexString(SHA256.HashData(bytes))}\"";
                return new CdnAsset(bytes, contentType, etag);
            }
            // The fetch's own time limit also throws OperationCanceledException. Only
            // caller cancellation should abort the refresh or bypass stale cache.
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                Warn(source, ex.Message, $"[CDN] Fetch failed for source '{source}': {ex.Message}");
                return null;
            }
        }

        /// <summary>
        /// Asks for an address and follows at most <see cref="MaxRedirects"/> redirects, none of them to an address
        /// <see cref="IsAllowedUrl"/> refuses: such a host gets no request at all.
        /// </summary>
        /// <returns>The last answer, which the caller disposes, or null when an address was refused.</returns>
        private async Task<HttpResponseMessage?> SendAsync(Uri address, string source, CancellationToken cancellationToken)
        {
            // The client that never follows a redirect itself.
            var client = _httpClientFactory.CreateClient(Shared.Arr.ConfiguredAddressHttp.ClientName);
            client.Timeout = Timeout.InfiniteTimeSpan;
            for (var redirects = 0; ; redirects++)
            {
                if (!IsAllowedUrl(address))
                {
                    Warn(source, "address", $"[CDN] Refused a fetch for source '{source}': an address is not https on an allow-listed host.");
                    return null;
                }

                using var request = new HttpRequestMessage(HttpMethod.Get, address);
                // The hosts are asked under JE's own name, "JellyfinEnhanced/<version>".
                request.Headers.UserAgent.ParseAdd(Shared.Seerr.SeerrHttpHelper.UserAgent);
                var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken).ConfigureAwait(false);
                // One redirect too many is returned as it is: an answer without success, like any error status.
                if (redirects == MaxRedirects || Shared.Arr.ConfiguredAddressHttp.NextAddress(response, address) is not { } next)
                {
                    return response;
                }

                response.Dispose();
                address = next;
            }
        }

        /// <summary>Reads the response body, aborting if it grows past the size cap.</summary>
        internal static async Task<byte[]?> ReadCappedAsync(HttpResponseMessage response, long cap, CancellationToken cancellationToken)
        {
            await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
            using var buffer = new MemoryStream();
            var chunk = new byte[81920];
            int read;
            while ((read = await stream.ReadAsync(chunk, cancellationToken).ConfigureAwait(false)) > 0)
            {
                if (buffer.Length + read > cap)
                {
                    return null;
                }

                buffer.Write(chunk, 0, read);
            }

            return buffer.ToArray();
        }

        /// <summary>Forces a fresh download of every <see cref="KnownAssets"/> entry.</summary>
        public async Task RefreshKnownAsync(IProgress<double>? progress, CancellationToken cancellationToken)
        {
            EnsureCacheDir();
            var total = KnownAssets.Count;
            var done = 0;
            var ok = 0;
            var stale = 0;

            foreach (var (source, path) in KnownAssets)
            {
                cancellationToken.ThrowIfCancellationRequested();

                var asset = await GetAsync(source, path, forceRefresh: true, cancellationToken).ConfigureAwait(false);
                if (asset is { IsStale: true })
                {
                    stale++;
                }
                else if (asset != null)
                {
                    ok++;
                }
                else
                {
                    _logger.Warning($"[CDN] Failed to refresh known asset '{source}/{path}'.");
                }

                done++;
                progress?.Report((double)done / total * 100);
            }

            var refreshed = $"[CDN] Refreshed {ok}/{total} known assets into the local cache{(stale > 0 ? $"; {stale} could not be fetched, so their older copies stay in use" : string.Empty)}.";
            if (ok == total) _logger.Debug(refreshed);
            else _logger.Info(refreshed);
        }

        // ── Disk cache helpers ──────────────────────────────────────────────────────

        private (string BinPath, string MetaPath) CachePaths(string source, string path)
        {
            var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(path))).ToLowerInvariant();
            var dir = Path.Combine(_cacheDir, source);
            return (Path.Combine(dir, hash + ".bin"), Path.Combine(dir, hash + ".meta.json"));
        }

        private void EnsureCacheDir()
        {
            try
            {
                Directory.CreateDirectory(_cacheDir);
            }
            catch (Exception ex)
            {
                _logger.Warning($"[CDN] Could not create cache directory: {ex.Message}");
            }
        }

        private bool TryReadDisk(string source, string binPath, string metaPath, out CdnAsset asset, out DateTime cachedAt)
        {
            asset = null!;
            cachedAt = DateTime.MinValue;
            try
            {
                if (!File.Exists(binPath) || !File.Exists(metaPath))
                {
                    return false;
                }

                var meta = JsonConvert.DeserializeObject<CacheMeta>(File.ReadAllText(metaPath));
                if (meta == null || string.IsNullOrEmpty(meta.ContentType) || string.IsNullOrEmpty(meta.ETag))
                {
                    return false;
                }

                var content = File.ReadAllBytes(binPath);
                // Cut short, or not the one its note is about: as good as not there.
                if (meta.ETag != $"\"{Convert.ToHexString(SHA256.HashData(content))}\"")
                {
                    return false;
                }

                asset = new CdnAsset(content, meta.ContentType, meta.ETag);
                cachedAt = DateTimeOffset.FromUnixTimeMilliseconds(meta.FetchedAt).UtcDateTime;
                return true;
            }
            catch (Exception ex)
            {
                if (IsNews(source, "read " + ex.GetType().Name)) _logger.Debug($"[CDN] Failed to read disk cache entry: {ex.Message}");
                return false;
            }
        }

        private void WriteDisk(string source, string binPath, string metaPath, CdnAsset asset)
        {
            var n = Interlocked.Increment(ref _tmpCounter);
            var binTmp = $"{binPath}.{n}.tmp";
            var metaTmp = $"{metaPath}.{n}.tmp";
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(binPath)!);
                var meta = JsonConvert.SerializeObject(new CacheMeta
                {
                    ContentType = asset.ContentType,
                    ETag = asset.ETag,
                    FetchedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                });

                // Write to temp files then atomically rename into place (rename is atomic on
                // the same filesystem), so a concurrent reader never sees a half-written or
                // truncated file. The bin is published before the meta, so the only possible
                // interleaving a reader can catch is new content paired with the old ETag,
                // which it takes for nothing and fetches — never a corrupt body.
                File.WriteAllBytes(binTmp, asset.Content);
                File.Move(binTmp, binPath, overwrite: true);
                File.WriteAllText(metaTmp, meta);
                File.Move(metaTmp, metaPath, overwrite: true);

                MaybeEnforceCacheBudget(asset.Content.Length);
            }
            catch (Exception ex)
            {
                Warn(source, "write " + ex.GetType().Name, $"[CDN] Failed to write disk cache entry: {ex.Message}");
                // What did not take its place is in nobody's count of the cache.
                try { File.Delete(binTmp); File.Delete(metaTmp); }
                catch { /* best effort */ }
            }
        }

        /// <summary>
        /// After enough bytes have been written, sweep the cache back under
        /// <see cref="MaxCacheBytes"/> by evicting the oldest entries. Non-blocking: if a
        /// sweep is already running, this returns immediately.
        /// </summary>
        private void MaybeEnforceCacheBudget(long bytesWritten)
        {
            if (Interlocked.Add(ref _bytesSinceSweep, bytesWritten) < SweepThresholdBytes)
            {
                return;
            }

            Interlocked.Exchange(ref _bytesSinceSweep, 0);
            if (!Monitor.TryEnter(_sweepLock))
            {
                return; // a sweep is already in progress
            }

            try
            {
                EnforceCacheBudget();
            }
            catch (Exception ex)
            {
                _logger.Warning($"[CDN] Cache budget sweep failed: {ex.Message}");
            }
            finally
            {
                Monitor.Exit(_sweepLock);
            }
        }

        private void EnforceCacheBudget()
        {
            if (!Directory.Exists(_cacheDir))
            {
                return;
            }

            var bins = new DirectoryInfo(_cacheDir).GetFiles("*.bin", SearchOption.AllDirectories);
            long total = 0;
            foreach (var f in bins)
            {
                total += f.Length;
            }

            if (total <= MaxCacheBytes)
            {
                return;
            }

            // Evict oldest-written entries (bin + its sibling meta) until back under 80% of budget.
            var target = MaxCacheBytes * 8 / 10;
            var evicted = 0;
            foreach (var f in bins.OrderBy(f => f.LastWriteTimeUtc))
            {
                if (total <= target)
                {
                    break;
                }

                try
                {
                    total -= f.Length;
                    f.Delete();
                    // bin is "<hash>.bin"; its meta sibling is "<hash>.meta.json".
                    var meta = f.FullName[..^4] + ".meta.json";
                    if (File.Exists(meta))
                    {
                        File.Delete(meta);
                    }

                    evicted++;
                }
                catch { /* best effort; a file held open elsewhere is skipped */ }
            }

            _logger.Info($"[CDN] Cache over budget; evicted {evicted} oldest entries.");
        }

        private static void Promote(string key, CdnAsset asset) => _hot[key] = asset;

        /// <summary>
        /// Validates a client-supplied path: printable safe characters only, no traversal,
        /// no protocol-relative escape, no CR/LF. The base host is fixed per source, so a
        /// valid path can only ever address a different file on the same trusted CDN.
        /// </summary>
        private static bool IsSafePath(string path)
        {
            if (string.IsNullOrWhiteSpace(path) || path.Length > 512)
            {
                return false;
            }

            if (path.Contains("..", StringComparison.Ordinal)
                || path.Contains("//", StringComparison.Ordinal)
                || path.StartsWith('/'))
            {
                return false;
            }

            return SafePathRegex.IsMatch(path);
        }

        private sealed class CacheMeta
        {
            public string ContentType { get; set; } = string.Empty;
            public string ETag { get; set; } = string.Empty;
            public long FetchedAt { get; set; }
        }
    }
}
