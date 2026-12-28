using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Model.Entities;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// What Radarr servers hold of a film, or Sonarr servers of a show, for one press: each is asked the same thing once, however often it is
    /// looked at, with the guard and the client of every *arr address (<see cref="ConfiguredAddressHttp"/>). Null is always "it
    /// could not be asked".
    /// </summary>
    internal sealed class RemovalServers
    {
        private readonly ConcurrentDictionary<string, Lazy<Task<IReadOnlyList<JsonElement>?>>> _asked = new(StringComparer.Ordinal);
        private readonly IHttpClientFactory _http;
        private readonly Logger _logger;
        private readonly string _tool;
        private readonly BaseItem _title;
        private readonly string? _number;
        private readonly CancellationToken _token;

        /// <summary>For <paramref name="title"/>, on behalf of the removal <paramref name="tool"/> (named in the log).</summary>
        public RemovalServers(IHttpClientFactory http, Logger logger, string tool, BaseItem title, CancellationToken token)
        {
            (_http, _logger, _tool, _title, _token) = (http, logger, tool, title, token);
            _number = title.GetProviderId(title is Movie ? MetadataProvider.Tmdb : MetadataProvider.Tvdb) is { Length: > 0 } number && number.All(char.IsAsciiDigit) ? number : null;
        }

        /// <summary>Whether the title has the number that these servers go by: without it none of them can ever say anything.</summary>
        public bool CanAsk => _number != null;

        /// <summary>What the server has under the title's number (<c>GET /api/v3/movie?tmdbId=</c>, <c>GET /api/v3/series?tvdbId=</c>).</summary>
        public Task<IReadOnlyList<JsonElement>?> HeldAsync(MaintainerrArrServer server)
            => _number == null || server.Url.Length == 0 ? Task.FromResult<IReadOnlyList<JsonElement>?>(null) : AskAsync(server, (_title is Movie ? "/api/v3/movie?tmdbId=" : "/api/v3/series?tvdbId=") + _number);

        /// <summary>The files of it: a film's is in the first answer, a show's episodes are asked for by its number there.</summary>
        public async Task<IReadOnlyList<CopyFile>?> FilesAsync(MaintainerrArrServer server)
        {
            if (await HeldAsync(server).ConfigureAwait(false) is not { } held) return null;
            if (_title is Movie) return held.Where(film => film.TryGetProperty("movieFile", out var file) && file.ValueKind == JsonValueKind.Object).Select(film => FileOf(film.GetProperty("movieFile"))).ToList();
            var files = new List<CopyFile>();
            foreach (var show in held)
            {
                if (RemovalToolJson.Int(show, "id") is not { } id) continue;
                if (await AskAsync(server, "/api/v3/episodefile?seriesId=" + id.ToString(CultureInfo.InvariantCulture)).ConfigureAwait(false) is not { } episodes) return null;
                files.AddRange(episodes.Select(FileOf));
            }

            return files;
        }

        private static CopyFile FileOf(JsonElement file) => new(RemovalToolJson.Text(file, "path"), file.TryGetProperty("size", out var size) && size.ValueKind == JsonValueKind.Number && size.TryGetInt64(out var bytes) ? bytes : null);

        private Task<IReadOnlyList<JsonElement>?> AskAsync(MaintainerrArrServer server, string path) => _asked.GetOrAdd(server.Url + path, url => new(() => ReadAsync(server, url))).Value;

        private async Task<IReadOnlyList<JsonElement>?> ReadAsync(MaintainerrArrServer server, string url)
        {
            try
            {
                if (!await ArrUrlGuard.IsAllowedUrlAsync(url, _token).ConfigureAwait(false)) return null;
                using var response = await ConfiguredAddressHttp.SendAsync(
                    _http, url, address =>
                    {
                        var request = new HttpRequestMessage(HttpMethod.Get, address);
                        request.Headers.Accept.ParseAdd("application/json");
                        if (server.ApiKey.Length > 0) request.Headers.TryAddWithoutValidation("X-Api-Key", server.ApiKey);
                        return request;
                    }, TimeSpan.FromSeconds(10), _token, maxReplyBytes: MaintainerrHttp.MaxResponseBytes).ConfigureAwait(false);
                if (!response.IsSuccessStatusCode) return null;
                using var doc = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(_token).ConfigureAwait(false));
                var root = doc.RootElement.Clone();
                return root.ValueKind == JsonValueKind.Array ? root.EnumerateArray().Where(one => one.ValueKind == JsonValueKind.Object).ToList() : root.ValueKind == JsonValueKind.Object ? [root] : [];
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !_token.IsCancellationRequested)
            {
                _logger.Warning($"[{_tool}] Could not ask the {server.Name} server whether it holds '{_title.Name}': {MaintainerrHttp.Describe(ex)}");
                return null;
            }
        }
    }
}
