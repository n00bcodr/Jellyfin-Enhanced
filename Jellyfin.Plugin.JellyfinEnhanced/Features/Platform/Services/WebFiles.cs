using System.Text.RegularExpressions;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Chrome.PublicApi;
using Microsoft.AspNetCore.Http;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services
{
    /// <summary>
    /// How a browser may use a file of jellyfin-web that it has kept. Jellyfin does not say it. A browser then uses it for a tenth of the
    /// file's age, and after that asks about each file before it uses it: a hundred questions in front of the first page, every few hours
    /// or days in the first weeks after an update.
    ///
    /// Most files have a hash of their content in the name, or one of the whole build in the address index.html has for them: an update
    /// brings new addresses. So the browser may use such a file at once and ask behind the page. It asks as often as before, because another
    /// plugin can begin to change a file under the same name; when the answer is another file, the next page has it.
    ///
    /// A file that does not go out as it lies on the disk is left as Jellyfin and the plugin that changes it send it.
    /// (Jellyfin packs these files itself, over HTTPS too: ASP.NET's static files ask for it, StaticFileOptions.HttpsCompression.)
    /// </summary>
    internal static partial class WebFiles
    {
        /// <summary>For 30 days after the time a browser gives a file by itself; that time stays as it is.</summary>
        internal const string UseThenAsk = "stale-while-revalidate=2592000";

        internal static void Prepare(HttpContext context, string? webPath)
        {
            var request = context.Request;
            var path = request.Path.Value ?? string.Empty;
            var folder = path.LastIndexOf('/');
            if (string.IsNullOrEmpty(webPath) || !HttpMethods.IsGet(request.Method) || !path.AsSpan(0, Math.Max(folder, 0)).EndsWith("/web", StringComparison.OrdinalIgnoreCase)) return;
            var name = path[(folder + 1)..];
            // Neither sign is in a name of jellyfin-web, and Windows takes a name with one of them for a whole path.
            if (name.AsSpan().ContainsAny('\\', ':') || !Hash().IsMatch(name + request.QueryString.Value)) return;
            // JE itself hands out an administrator's upload under the address of these: the browser goes on asking before it uses them.
            if (ChromeApi.CanReplace(path)) return;
            context.Response.OnStarting(() =>
            {
                if (context.Response.Headers.CacheControl.Count == 0 && IsAsOnDisk(context.Response, Path.Combine(webPath, name))) context.Response.Headers.CacheControl = UseThenAsk;
                return Task.CompletedTask;
            });
        }

        /// <summary>
        /// Whether this is the file itself or the word that it is unchanged: it has the ETag that ASP.NET (StaticFileContext) makes of the
        /// file's time and length, and unless it is packed, that length.
        /// </summary>
        private static bool IsAsOnDisk(HttpResponse response, string path)
        {
            var unchanged = response.StatusCode == StatusCodes.Status304NotModified;
            if (!unchanged && response.StatusCode != StatusCodes.Status200OK) return false;
            try
            {
                var file = new FileInfo(path);
                if (!file.Exists || !(unchanged || response.Headers.ContentEncoding.Count > 0 || response.ContentLength == file.Length)) return false;
                var changed = DateTimeOffset.FromUnixTimeSeconds(new DateTimeOffset(file.LastWriteTimeUtc).ToUnixTimeSeconds());
                return response.Headers.ETag == $"\"{Convert.ToString(changed.ToFileTime() ^ file.Length, 16)}\"";
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
            {
                return false;
            }
        }

        /// <summary>In a name the hash of that file, behind it (as index.html has it) the hash of the whole build.</summary>
        [GeneratedRegex(@"^[^?]*(?:\.[0-9a-f]{16,40}\.|\?[0-9a-f]{16,40}\z)", RegexOptions.CultureInvariant)]
        private static partial Regex Hash();
    }
}
