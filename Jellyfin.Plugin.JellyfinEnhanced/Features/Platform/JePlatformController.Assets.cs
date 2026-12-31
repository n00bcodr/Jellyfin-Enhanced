using Microsoft.AspNetCore.Mvc;
using System.Reflection;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Assets;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Platform
{
    public partial class JePlatformController
    {
        [HttpGet("script")]
        public ActionResult GetMainScript() => ScriptForOtherBuild(first: true) ?? GetScriptResource("js/plugin.js");
        [HttpGet("js/{**path}")]
        public ActionResult GetScript(string path)
            => (path?.EndsWith(".js", StringComparison.OrdinalIgnoreCase) == true ? ScriptForOtherBuild(first: false) : null) ?? GetScriptResource($"js/{path}");
        [HttpGet("Configuration/jeAdmin.css")]
        public ActionResult GetAdminStylesheet() => ServeConcatenated(ref _adminStylesheet, "jeAdmin.css", ".css", "text/css");

        [HttpGet("Configuration/jeAdmin.js")]
        public ActionResult GetAdminScript() => ServeConcatenated(ref _adminScript, "jeAdmin.js", ".js", "application/javascript");

        // What the plugin brings with it does not change while it runs: each is put together and packed once, when it is first asked for.
        private static readonly object _adminFilesLock = new();
        private static Features.Platform.Services.ServedFile? _adminStylesheet, _adminScript;

        private ActionResult ServeConcatenated(ref Features.Platform.Services.ServedFile? kept, string engineFile, string ext, string contentType)
        {
            Features.Platform.Services.ServedFile file;
            if (JellyfinEnhanced.Instance?.Configuration?.DevMode == true)
            {
                file = Concatenate(engineFile, ext);
            }
            else
            {
                lock (_adminFilesLock) file = kept ??= Concatenate(engineFile, ext);
            }

            return Serve(file.Select(Request.Headers.AcceptEncoding.ToString()), contentType);
        }

        // Engine file first, then every embedded Configuration/admin/*<ext> file (sorted), so adding a tab's sections or
        // styles never needs a route or csproj change.
        private Features.Platform.Services.ServedFile Concatenate(string engineFile, string ext)
        {
            const string prefix = "Jellyfin.Plugin.JellyfinEnhanced.Configuration.";
            var asm = Assembly.GetExecutingAssembly();
            var names = new[] { prefix + engineFile }
                .Concat(PackedResources.Names(asm)
                    .Where(n => n.StartsWith(prefix + "admin.", StringComparison.Ordinal) && n.EndsWith(ext, StringComparison.Ordinal))
                    .OrderBy(n => n, StringComparer.Ordinal));
            var sb = new System.Text.StringBuilder();
            foreach (var name in names)
            {
                using var stream = PackedResources.Open(asm, name);
                if (stream == null) continue;
                using var reader = new StreamReader(stream);
                sb.Append(reader.ReadToEnd()).Append('\n');
            }

            return new Features.Platform.Services.ServedFile(System.Text.Encoding.UTF8.GetBytes(sb.ToString()), Features.Platform.Services.ServedFile.ScriptLevels, upgradeBrotli: JellyfinEnhanced.Instance?.Configuration?.DevMode != true, _logger);
        }

        /// <summary>Whether the address carries the cache key of a build that is not the one running (never in dev mode, which sends no key).</summary>
        private bool AskedByOtherBuild()
            => JellyfinEnhanced.Instance is { } plugin && plugin.Configuration?.DevMode != true
               && Features.Platform.Services.OtherBuildScript.IsOther(Request.Query["v"], plugin.ScriptCacheKey);

        /// <summary>
        /// Whether the address asks for the copy in older JavaScript, for browsers that cannot read today's (scripts/old-scripts.mjs):
        /// the tag of the page and the loader of that copy write it (JellyfinEnhanced.BuildScriptTag). An address of its own, not the
        /// browser's name, and not for a cache on the way (<see cref="KeepAsLongAsTheKey"/>), which may leave out the query and
        /// hand it to everybody.
        /// </summary>
        private bool AskedForOldCopy() => Request.Query["old"] == "1";

        /// <summary>For a page from before an update: what brings it up to date in place of a script that does not fit it. Null for everybody else.</summary>
        private ContentResult? ScriptForOtherBuild(bool first)
        {
            if (!AskedByOtherBuild()) return null;
            Response.Headers["Cache-Control"] = "no-store";
            return Content(Features.Platform.Services.OtherBuildScript.For(JellyfinEnhanced.Instance!.ScriptCacheKey, first), "application/javascript; charset=utf-8");
        }

        /// <summary>
        /// The address carries ?v={version}-{dllTimestamp}, so it changes with every build and its answer can be kept for
        /// good. Not in dev mode (fetched again after every restart), and not what another build's key was answered with.
        /// The copy for old browsers is for the browser that asked alone.
        /// </summary>
        private void KeepAsLongAsTheKey()
            => Response.Headers["Cache-Control"] = JellyfinEnhanced.Instance?.Configuration?.DevMode == true || AskedByOtherBuild()
                ? "no-store" : AskedForOldCopy() ? "private, max-age=31536000, immutable" : "public, max-age=31536000, immutable";

        /// <summary>
        /// The concatenated component scripts (see Services/ClientScriptBundle):
        /// the groups named by <paramref name="g"/> ("core,tags"), or the whole
        /// manifest without it. An unknown, repeated or malformed group list is 404.
        /// Same Cache-Control as GetScriptResource: immutable in production (the URL
        /// carries the cache key), no-store and rebuilt per request in dev mode.
        /// Sent pre-compressed (br, else gzip, per Accept-Encoding; Vary: Accept-Encoding)
        /// with a strong ETag per representation; a matching If-None-Match gets a 304.
        /// A response that already has Content-Encoding is left alone by ASP.NET Core's
        /// response compression, so it is never compressed twice.
        /// </summary>
        [HttpGet("bundle.js")]
        public ActionResult GetScriptBundle([FromQuery] string? g = null) => ScriptForOtherBuild(first: false) ?? GetScriptBundleResource(map: false, g);

        [HttpGet("bundle.js.map")]
        public ActionResult GetScriptBundleMap([FromQuery] string? g = null) => GetScriptBundleResource(map: true, g);

        private ActionResult GetScriptBundleResource(bool map, string? groupList)
        {
            var plugin = JellyfinEnhanced.Instance;
            if (plugin == null)
            {
                return StatusCode(503);
            }

            var devMode = plugin.Configuration?.DevMode == true;
            var caller = CallerBudget.AddressOf(HttpContext);
            // (The old copy has no map.)
            var old = !map && AskedForOldCopy();
            Features.Platform.Services.EncodedBody body;
            try
            {
                Features.Platform.Services.ServedBundle bundle;
                if (groupList == null)
                {
                    bundle = Features.Platform.Services.ClientScriptBundle.GetServedBundle(plugin.ScriptCacheKey, rebuild: devMode, _logger, caller, old);
                }
                else
                {
                    var groups = Features.Platform.Services.ClientScriptBundle.ParseGroupRequest(groupList);
                    if (groups == null)
                    {
                        return NotFound();
                    }

                    bundle = Features.Platform.Services.ClientScriptBundle.GetServedGroupBundle(plugin.ScriptCacheKey, groups, rebuild: devMode, _logger, caller, old);
                }

                body = (map ? bundle.SourceMapFor(caller) : bundle.Script).Select(Request.Headers.AcceptEncoding.ToString());
            }
            catch (Features.Platform.Services.ClientScriptBundle.TooManyCombinationsException)
            {
                // As below: the page then loads the scripts one by one. Developer tools show a script without its map as it was sent.
                Response.Headers.RetryAfter = "60";
                return StatusCode(429);
            }
            catch (Exception ex)
            {
                // The client falls back to loading the component scripts individually.
                _logger.Error($"[ClientScript] Failed to build the component bundle: {ex.Message}");
                return StatusCode(500);
            }

            return Serve(body, map ? "application/json" : "application/javascript");
        }

        /// <summary>One representation of a <see cref="Features.Platform.Services.ServedFile"/>, or a 304 for a browser that has it.</summary>
        private ActionResult Serve(Features.Platform.Services.EncodedBody body, string contentType)
        {
            KeepAsLongAsTheKey();
            Response.Headers["Vary"] = "Accept-Encoding";
            Response.Headers["ETag"] = body.ETag;
            if (Features.Platform.Services.ServedFile.NotModified(Request.Headers.IfNoneMatch.ToString(), body))
            {
                return StatusCode(304);
            }

            if (body.Encoding != null)
            {
                Response.Headers["Content-Encoding"] = body.Encoding;
            }

            return File(body.Bytes, contentType);
        }

        [HttpGet("locales")]
        [Authorize]
        [ResponseCache(Duration = 86400)]
        public ActionResult GetAvailableLocales()
        {
            var prefix = "Jellyfin.Plugin.JellyfinEnhanced.js.locales.";
            var suffix = ".json";
            var locales = PackedResources.Names(Assembly.GetExecutingAssembly())
                .Where(n => n.StartsWith(prefix, StringComparison.Ordinal) && n.EndsWith(suffix, StringComparison.Ordinal))
                .Select(n => n.Substring(prefix.Length, n.Length - prefix.Length - suffix.Length))
                .Where(code => code != "en") // Exclude base English (en-GB and en-US are the usable variants)
                .OrderBy(code => code, StringComparer.OrdinalIgnoreCase)
                .ToArray();

            return Ok(locales);
        }

        /// <summary>
        /// Local CDN route. Serves a third-party static asset (icon, flag, theme
        /// sheet, remote locale, …) from the plugin's on-disk cache, fetching it from the
        /// fixed upstream CDN on a cache miss. This is the ONLY endpoint clients use for
        /// these assets — they never contact an external host directly.
        ///
        /// Anonymous by design: these are public assets loaded via &lt;img&gt;, CSS
        /// @import and &lt;link&gt;, none of which can carry a Jellyfin auth token, and no
        /// user data is exposed. The {source} is validated against a fixed allow-list and
        /// {path} is strictly sanitized in the service, so this cannot be used as an open
        /// proxy.
        /// </summary>
        [HttpGet("cdn/{source}/{**path}")]
        public async Task<IActionResult> GetCdnAsset(string source, string path, CancellationToken cancellationToken)
        {
            if (!_cdnAssetService.IsValidSource(source))
            {
                return NotFound();
            }

            Features.Platform.Services.CdnAssetService.CdnAsset? asset;
            try
            {
                asset = await _cdnAssetService.GetAsync(source, path ?? string.Empty, forceRefresh: false, cancellationToken, CallerBudget.AddressOf(HttpContext)).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                return StatusCode(499); // the browser went away; thrown on, Jellyfin writes an error with the address
            }

            if (asset == null)
            {
                return NotFound();
            }

            // Long-lived immutable caching: after the first hit the browser serves these
            // from its own cache and rarely re-requests. Conditional requests get a 304.
            Response.Headers["Cache-Control"] = "public, max-age=86400";
            Response.Headers["ETag"] = asset.ETag;
            // Defence in depth for SVG served same-origin: forbid MIME sniffing and, for
            // SVG specifically, sandbox it so an embedded <script> can never execute if it
            // were opened directly.
            Response.Headers["X-Content-Type-Options"] = "nosniff";
            if (asset.ContentType.Equals("image/svg+xml", StringComparison.OrdinalIgnoreCase))
            {
                Response.Headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
            }

            if (Shared.Tmdb.TmdbResponseCache.IfNoneMatchMatches(Request.Headers["If-None-Match"], asset.ETag))
            {
                return StatusCode(304);
            }

            return File(asset.Content, asset.ContentType);
        }

        // Material Symbols glyph fonts, bundled with the plugin instead of proxied
        // from Google Fonts (see #830). The -subset files hold only the icons the
        // client uses (scripts/material-symbols/subset.py) under JE-private family
        // names; the full fonts back the public family names for themes and custom
        // CSS that rely on JE providing them.
        private static readonly HashSet<string> BundledFontNames = new(StringComparer.OrdinalIgnoreCase)
        {
            "materialsymbolsrounded-subset.woff2",
            "materialsymbolsoutlined-subset.woff2",
            "materialsymbolsrounded.woff2",
            "materialsymbolsoutlined.woff2"
        };

        [HttpGet("fonts/{name}")]
        public IActionResult GetBundledFont(string name)
        {
            var sanitized = Path.GetFileName(name);
            if (!BundledFontNames.Contains(sanitized))
            {
                return NotFound();
            }

            var stream = PackedResources.Open(Assembly.GetExecutingAssembly(), $"Jellyfin.Plugin.JellyfinEnhanced.js.fonts.{sanitized}");
            if (stream == null)
            {
                return NotFound();
            }

            Response.Headers["Cache-Control"] = "public, max-age=31536000, immutable";
            return File(stream, "font/woff2");
        }

        // The client's rule for what a language is called (features/shared/translations.ts isLanguageTag).
        [GeneratedRegex(@"^[a-z]{2,3}(?:[-_][a-z0-9]{2,8}){0,4}\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
        private static partial Regex LanguageName();

        // Anybody may ask for a language, and for made-up ones without end. Each is said once, so many a day for one address
        // that it does not use up the lines of the others.
        private static readonly BoundedMap<string, bool> _languagesSaid = new(512, comparer: StringComparer.OrdinalIgnoreCase);
        private static readonly CallerBudget _languageLines = new(20, TimeSpan.FromDays(1), together: 200);

        private bool IsNewLanguage(string lang)
            => LanguageName().IsMatch(lang) && !_languagesSaid.TryGetValue(lang, out _)
               && _languageLines.TryUse(CallerBudget.AddressOf(HttpContext), out _) && _languagesSaid.TryAdd(lang, true);

        [HttpGet("locales/{lang}.json")]
        public ActionResult GetLocale(string lang)
        {
            var sanitizedLang = Path.GetFileName(lang); // Basic sanitization
            var resourcePath = $"Jellyfin.Plugin.JellyfinEnhanced.js.locales.{sanitizedLang}.json";
            var stream = OpenForClient(resourcePath);

            if (stream == null && sanitizedLang.Contains('-'))
            {
                // Fall back from regional variant (e.g. de-DE) to the base language (de).
                // Jellyfin reports BCP-47 codes like de-DE when the user picks "Auto" or a
                // regional locale, but the plugin only ships base-language files for most
                // languages. Without this fallback the user gets English instead of German.
                var baseLang = sanitizedLang.Split('-')[0];
                var fallbackPath = $"Jellyfin.Plugin.JellyfinEnhanced.js.locales.{baseLang}.json";
                stream = OpenForClient(fallbackPath);
                if (stream != null && IsNewLanguage(sanitizedLang))
                {
                    _logger.Info($"[Locales] Locale file not found for {sanitizedLang}, falling back to base language {baseLang}");
                }
            }

            if (stream == null)
            {
                if (IsNewLanguage(sanitizedLang)) _logger.Warning($"[Locales] Locale file not found for language: {sanitizedLang}");
                return NotFound();
            }

            return new FileStreamResult(stream, "application/json");
        }

        /// <summary>
        /// An embedded client file, or null when there is none. A packed one goes out as it is embedded to a client that
        /// takes brotli: nothing is unpacked and compressed again for it, and over HTTPS, where Jellyfin's own response
        /// compression is off, it is a quarter of the size.
        /// </summary>
        private Stream? OpenForClient(string resource)
        {
            var assembly = Assembly.GetExecutingAssembly();
            Response.Headers.Vary = "Accept-Encoding";
            var brotli = Features.Platform.Services.ServedFile.Preferred(Request.Headers.AcceptEncoding.ToString()) == "br" ? PackedResources.OpenBrotli(assembly, resource) : null;
            if (brotli != null) Response.Headers.ContentEncoding = "br";
            return brotli ?? PackedResources.Open(assembly, resource);
        }

        /// <summary>
        /// What every page loads by its own address in front of Jellyfin's first view goes out as its minified twin
        /// (scripts/client-build.mjs `startScripts`), with the twin's own map: half the text for a phone to fetch and read.
        /// In dev mode, and for the component scripts (loaded one by one only when the bundle fails), the readable file.
        /// A browser that asks for the old copy gets that of each script, in dev mode too: it could not read any other.
        /// </summary>
        private static bool HasTwin(string resourcePath)
            => JellyfinEnhanced.Instance?.Configuration?.DevMode != true && StartScripts.Contains(resourcePath.EndsWith(".map", StringComparison.Ordinal) ? resourcePath[..^4] : resourcePath);

        private static readonly HashSet<string> StartScripts = new(StringComparer.Ordinal)
        {
            "js/plugin.js", "js/contracts/bootstrap.js", "js/enhanced/translations.js", "js/others/splashscreen.js", "js/extras/login-image.js"
        };

        private ActionResult GetScriptResource(string resourcePath)
        {
            var name = resourcePath.Replace('/', '.');
            var stream = (AskedForOldCopy() ? OpenForClient($"Jellyfin.Plugin.JellyfinEnhanced.old.{name}") : null)
                ?? OpenForClient($"Jellyfin.Plugin.JellyfinEnhanced.{(HasTwin(resourcePath) ? "min." : "")}{name}");
            if (stream == null) return NotFound();

            // Pick a content type that matches the requested file. Defaults to JS for the
            // legacy /js/* callers; adds CSS so /css/* doesn't get served as application/javascript
            // (which breaks <link rel="stylesheet"> in strict-MIME browsers).
            string contentType = "application/javascript";
            if (resourcePath.EndsWith(".css", StringComparison.OrdinalIgnoreCase))
                contentType = "text/css";
            else if (resourcePath.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
                contentType = "application/json";
            else if (resourcePath.EndsWith(".html", StringComparison.OrdinalIgnoreCase))
                contentType = "text/html";

            // The scripts name their maps without a key: kept, a developer's browser would go on with those of the build before.
            if (resourcePath.EndsWith(".map", StringComparison.Ordinal)) Response.Headers.CacheControl = "no-cache";
            else KeepAsLongAsTheKey();
            // Say it is UTF-8: these files carry characters such as "·" and "★", and a script or stylesheet
            // with no charset is decoded with the page's encoding, which has shown them as "Â·" and "â˜…".
            return new FileStreamResult(stream, contentType + "; charset=utf-8");
        }
    }
}
