using System.Text.RegularExpressions;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services
{
    /// <summary>
    /// What a page gets that asks for a script with the cache key of another build (its <c>?v=</c>): it was opened before
    /// the plugin was updated, and a script of this build does not fit the ones it runs. 12.19 and older do not notice an
    /// update themselves. The rest is in client/src/bootstrap/loader/page-update.ts, which plugin.js brings into that page.
    /// </summary>
    internal static partial class OtherBuildScript
    {
        // Version, then the file's time (JellyfinEnhanced.ScriptCacheKey). Anything else in v= was not put there by a build.
        [GeneratedRegex(@"^\d+(\.\d+){1,3}(-\d+)?\z", RegexOptions.CultureInvariant)]
        private static partial Regex KeyShape();

        internal static bool IsOther(string? asked, string own)
            => !string.IsNullOrEmpty(asked) && asked != own && KeyShape().IsMatch(asked);

        /// <param name="key">This build's cache key.</param>
        /// <param name="first">
        /// The page asked for plugin.js itself: it was given out old, by a proxy or a browser, and nothing of JE runs in it
        /// yet. Its script tag is replaced by the right one, and it starts like any other.
        /// </param>
        internal static string For(string key, bool first) => Script + $"(\"{key}\", {(first ? "true" : "false")});\n";

        private const string Script = """
            (function (key, first) {
                var tag = document.querySelector('script[plugin="Jellyfin Enhanced"]'), right = document.createElement('script');
                if (!tag || !tag.src || tag.getAttribute('version') === key || window.__JE_OTHER_BUILD) return;
                right.src = tag.src.split('?')[0] + '?v=' + key + (/&old=1/.test(tag.src) ? '&old=1' : '');
                if (first) {
                    right.setAttribute('plugin', 'Jellyfin Enhanced');
                    right.setAttribute('version', key);
                    right.setAttribute('dev', 'false');
                    // It asks again as the tag of any page does (JellyfinEnhanced.BuildScriptTag).
                    ['onload', 'onerror'].forEach(function (name) { if (tag.hasAttribute(name)) right.setAttribute(name, tag.getAttribute(name)); });
                    tag.parentNode.replaceChild(right, tag);
                } else {
                    window.__JE_OTHER_BUILD = key;
                    document.head.appendChild(right);
                }
            })
            """;
    }
}
