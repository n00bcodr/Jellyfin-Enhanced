using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// Seerr's lists of its Radarr and Sonarr servers, for an account that does not read their names
    /// (<see cref="Arr.ArrServiceNames"/>). A server and a folder are often called after who may see what is in them
    /// ("Radarr for adults", "/films/adults"), and Seerr gives the lists to whoever may request. Such an account reads
    /// "Radarr 1" and "Radarr 2", in Seerr's order, and in place of a folder's path the number it has in Radarr or Sonarr
    /// ("#7"). A request made with that number gets the path back here, on its way to Seerr.
    /// </summary>
    internal static class SeerrServices
    {
        private const string Address = "/api/v1/service/";

        // What the request window reads of a server. Its folders are told by their numbers below.
        private static readonly string[] ServerFields = ["id", "name", "is4k", "isDefault", "activeProfileId", "activeTags", "activeAnimeProfileId", "activeAnimeTags"];
        private static readonly string[] DefaultFolders = ["activeDirectory", "activeAnimeDirectory"];

        // The series Sonarr finds for a title. One it has already is its own record, with the folder it is kept in.
        private const string Series = "series";
        private static readonly string[] SeriesFields = ["tvdbId", "title", "year", "overview", "remotePoster"];

        /// <summary>What a Seerr path lists: the servers of a kind ("Radarr", "Sonarr"), or the details of one; Sonarr's series; null for any other path.</summary>
        /// <param name="apiPath">The Seerr path.</param>
        internal static string? KindIn(string apiPath)
            => !apiPath.StartsWith(Address, StringComparison.OrdinalIgnoreCase) ? null : apiPath[Address.Length..].Split('/') switch
            {
                ["radarr"] or ["radarr", _] => "Radarr",
                ["sonarr"] or ["sonarr", _] => "Sonarr",
                ["sonarr", "lookup", _] => Series,
                _ => null
            };

        /// <summary>Leaves the names of servers and folders out of such an answer, and everything the request window does not read.</summary>
        /// <param name="json">Seerr's answer: the list of servers, the details of one, or the series.</param>
        /// <param name="kind">What <see cref="KindIn"/> gave.</param>
        /// <param name="apiKey">Seerr's API key, the secret in each server's key. Without it nothing is sent: a name could be tried out.</param>
        /// <param name="unnamed">The answer to send, or an empty string when this returns false.</param>
        /// <returns>False when the answer cannot be read, so it must not be sent.</returns>
        internal static bool TryUnname(string json, string kind, string apiKey, out string unnamed)
        {
            try
            {
                ArgumentException.ThrowIfNullOrWhiteSpace(apiKey);
                var answer = JsonNode.Parse(json);
                if (kind == Series)
                {
                    foreach (var series in List(answer)) Only(Record(series), SeriesFields);
                }
                else if (answer is JsonArray servers) UnnameList(servers, kind, apiKey);
                else UnnameDetails(Record(answer));
                unnamed = answer!.ToJsonString();
                return true;
            }
            catch (Exception ex) when (IsUnreadable(ex))
            {
                unnamed = string.Empty;
                return false;
            }
        }

        /// <summary>Whether a request names its folder by the number told here.</summary>
        /// <param name="folder">The folder of a request.</param>
        internal static bool IsNumber(string? folder) => folder is ['#', ..];

        /// <summary>The number that stands for a path; "#", which is no folder's, when the server does not offer it.</summary>
        /// <param name="folders">The folders of the server.</param>
        /// <param name="path">The path.</param>
        internal static string NumberOf(IEnumerable<(string Number, string Path)> folders, string path)
            => folders.FirstOrDefault(folder => folder.Path == path).Number ?? "#";

        /// <summary>Reads the folders of a server.</summary>
        /// <param name="client">The Seerr client.</param>
        /// <param name="addresses">Seerr's addresses; the next one is asked when one does not answer.</param>
        /// <param name="apiKey">The API key.</param>
        /// <param name="asUser">The Seerr user to ask as.</param>
        /// <param name="mediaType">The type of the title a request is about.</param>
        /// <param name="serverId">The server's number in Seerr. Null is the default server, which Seerr sends such a request to.</param>
        /// <param name="is4k">Whether the request is for 4K, which has a default server of its own.</param>
        /// <param name="ct">Ends the read.</param>
        /// <returns>The folders; none when Seerr does not know the server; null when it did not say.</returns>
        internal static async Task<IReadOnlyList<(string Number, string Path)>?> FoldersAsync(
            HttpClient client, IReadOnlyList<string> addresses, string apiKey, string asUser, string? mediaType, int? serverId, bool is4k, CancellationToken ct)
        {
            var kind = string.Equals(mediaType, "tv", StringComparison.OrdinalIgnoreCase) ? "sonarr" : "radarr";
            if (serverId == null)
            {
                var servers = await AskAsync(client, addresses, apiKey, asUser, kind, answer => List(answer).Select(Record)
                    .Where(server => Is(server, "isDefault") && Is(server, "is4k") == is4k).Select(server => Value<int>(server, "id")).ToArray(), ct).ConfigureAwait(false);
                if (servers is not [var first, ..]) return servers == null ? null : [];
                serverId = first;
            }

            return await AskAsync(client, addresses, apiKey, asUser, $"{kind}/{serverId.Value.ToString(CultureInfo.InvariantCulture)}", answer => FoldersIn(Record(answer)), ct).ConfigureAwait(false);
        }

        // None when Seerr answers 404; null when it did not say.
        private static async Task<IReadOnlyList<T>?> AskAsync<T>(
            HttpClient client, IReadOnlyList<string> addresses, string apiKey, string asUser, string what, Func<JsonNode?, IReadOnlyList<T>> read, CancellationToken ct)
        {
            foreach (var address in addresses)
            {
                try
                {
                    var uri = $"{address}{Address}{what}";
                    using var request = SeerrHttpHelper.BuildRequest(HttpMethod.Get, uri, apiKey, asUser);
                    using var response = await client.SendAsync(request, ct).ConfigureAwait(false);
                    var (json, error) = await SeerrHttpHelper.ReadResponseAsync(response, uri, ct).ConfigureAwait(false);
                    if (error is { Code: SeerrErrorCode.UpstreamError, HttpStatus: 404 }) return [];
                    if (error == null && json != null) return read(JsonNode.Parse(json));
                }
                catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or UriFormatException || IsUnreadable(ex))
                {
                    if (ct.IsCancellationRequested) return null;
                }
            }

            return null;
        }

        /// <summary>
        /// Which Seerr the settings are of. A server, a quality profile, a folder and a tag are only numbers and names, and every
        /// Seerr has the same ones. A page keeps this with a choice and sends it along, so that no other Seerr gets that choice.
        /// It tells nothing about the address or the API key.
        /// </summary>
        /// <param name="config">The settings.</param>
        internal static string SeerrOf(PluginConfiguration config)
            => Convert.ToHexString(HMACSHA256.HashData(
                Encoding.UTF8.GetBytes(config.JellyseerrApiKey ?? string.Empty),
                Encoding.UTF8.GetBytes(string.Join('\n', SeerrAddresses.Parse(config.JellyseerrUrls, SeerrAddressSeparators.LinesAndCommas)))), 0, 8);

        /// <summary>Why a request whose folder has no path is not sent, or one with a choice made in another Seerr (no folders).</summary>
        /// <param name="folders">What <see cref="FoldersAsync"/> gave.</param>
        /// <param name="undone">What did not happen.</param>
        internal static (int Status, SeerrProxyErrorResponse Body) NoFolder(IReadOnlyList<(string Number, string Path)>? folders, string undone) => folders == null
            ? (502, SeerrProxyErrorResponse.Create("unreachable", "Can't reach Seerr right now. Please try again in a moment.", SeerrRequestOutcome.NotSent))
            : (409, SeerrProxyErrorResponse.Create("folder_unknown", $"The chosen folder is not there any more. {undone}", SeerrRequestOutcome.NotSent));

        private static void UnnameList(JsonArray servers, string kind, string apiKey)
        {
            for (var place = 0; place < servers.Count; place++)
            {
                var server = Record(servers[place]);
                // Every Seerr has a "Radarr 1". An open request window tells by this whether it is still the same server; without
                // the API key nobody can try out which name it stands for.
                var key = HMACSHA256.HashData(Encoding.UTF8.GetBytes(apiKey), Encoding.UTF8.GetBytes($"{kind}|{server["id"]}|{server["name"]}"));
                Only(server, ServerFields);
                // One alone has nothing to be told apart from.
                server["name"] = servers.Count > 1 ? $"{kind} {(place + 1).ToString(CultureInfo.InvariantCulture)}" : kind;
                server["key"] = Convert.ToHexString(key, 0, 8);
            }
        }

        private static void UnnameDetails(JsonObject details)
        {
            Only(details, ["server", "profiles", "rootFolders", "tags"]);
            var folders = FoldersIn(details);
            var server = Record(details["server"]);
            foreach (var field in DefaultFolders)
            {
                if (server[field] is { } path) server[field] = folders.FirstOrDefault(folder => folder.Path == path.GetValue<string>()).Number;
            }

            Only(server, [.. ServerFields.Where(field => field != "name"), .. DefaultFolders.Where(field => server[field] != null)]);
            for (var place = 0; place < folders.Count; place++)
            {
                var folder = Record(details["rootFolders"]![place]);
                Only(folder, ["id", "freeSpace"]);
                folder["path"] = folders[place].Number;
            }
        }

        private static List<(string Number, string Path)> FoldersIn(JsonObject details)
            => details["rootFolders"]?.AsArray().Select(Record).Select(folder => (
                "#" + Value<int>(folder, "id").ToString(CultureInfo.InvariantCulture), Value<string>(folder, "path"))).ToList() ?? [];

        private static JsonArray List(JsonNode? node) => node?.AsArray() ?? throw new InvalidOperationException("nothing where a list should be");

        private static JsonObject Record(JsonNode? node) => node?.AsObject() ?? throw new InvalidOperationException("nothing where a record should be");

        private static bool Is(JsonObject record, string field) => record[field]?.GetValue<bool>() == true;

        private static T Value<T>(JsonObject record, string field)
            => record[field] is { } value ? value.GetValue<T>() : throw new InvalidOperationException($"a record without {field}");

        private static void Only(JsonObject record, string[] fields)
        {
            foreach (var (field, _) in record.ToList())
            {
                if (!fields.Contains(field)) record.Remove(field);
            }
        }

        // Not JSON, cut short, a property given twice, or a value of another kind.
        private static bool IsUnreadable(Exception ex) => ex is JsonException or ArgumentException or InvalidOperationException or FormatException;
    }
}
