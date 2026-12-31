using System;
using System.Net.Http;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// The database that the number in a change is from. Each one counts its requests, issues and titles from one, so with another
    /// one at the address the number is something else's (<see cref="SeerrDatabases"/>). What a page reads carries the database's
    /// mark beside the numbers, and the page sends it with the change (<see cref="Header"/>). A film or a series has it only for
    /// who asks: one number of theirs is ever sent back, with a report, and everybody else gets the answer as it is.
    /// </summary>
    internal sealed class SeerrNumberSource
    {
        /// <summary>The request header with the mark. With the read of a film or a series, whatever is in it, it asks for the mark.</summary>
        internal const string Header = "X-JE-Seerr";

        /// <summary>The failure code of a change that was not sent.</summary>
        internal const string ChangedCode = "seerr_changed";

        private const string Property = "seerrDatabase";
        private static readonly Regex Numbered = new("^/api/v1/(?:(?<title>movie|tv)|issue)/[0-9]+(?:$|\\?)", RegexOptions.CultureInvariant | RegexOptions.IgnoreCase);
        private static readonly JsonSerializerOptions AsWritten = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

        private readonly IHttpClientFactory _httpClientFactory;
        private readonly string? _addresses;
        private readonly string? _apiKey;
        private readonly bool _told;
        private readonly string? _mark;

        /// <param name="httpClientFactory">Client source for Seerr calls.</param>
        /// <param name="config">The addresses and the key the change goes to.</param>
        /// <param name="mark">The mark that came with the change. Without one (another app) it is the database known now: then a change is
        /// stopped when it finds another one itself.</param>
        internal SeerrNumberSource(IHttpClientFactory httpClientFactory, PluginConfiguration config, string? mark)
        {
            (_httpClientFactory, _addresses, _apiKey) = (httpClientFactory, config.JellyseerrUrls, config.JellyseerrApiKey);
            _told = !string.IsNullOrEmpty(mark);
            _mark = _told ? mark : SeerrDatabases.MarkOf(_addresses, _apiKey);
        }

        /// <summary>Whether another database is known to answer. Nobody is asked: that is for right before the change is sent.</summary>
        internal bool IsFormer => _mark != null && SeerrDatabases.MarkOf(_addresses, _apiKey) is { } present && present != _mark;

        /// <summary>
        /// Asks Seerr whether the database is the one of the mark that came with the change. Before anything else is asked or refused:
        /// the caller's account, their rights and the thing itself are the new database's by then.
        /// </summary>
        /// <returns>False when it is another (<see cref="IsFormer"/>), and when nobody said.</returns>
        internal async Task<bool> IsConfirmedAsync()
            => !_told || await SeerrDatabases.MarkAsync(_httpClientFactory, _addresses, _apiKey, forWrite: true).ConfigureAwait(false) == _mark;

        /// <summary>The answer to a change that was not sent because its number is from another database.</summary>
        /// <param name="outcome">Not sent, or null for a read.</param>
        /// <returns>The body; its status is 409.</returns>
        internal static SeerrProxyErrorResponse Changed(SeerrRequestOutcome? outcome)
            => SeerrProxyErrorResponse.Create(ChangedCode, "Seerr has changed, so nothing was sent. What was shown is from before: read it again.", outcome);

        /// <summary>Whether the answer to a question has numbers that a change can name.</summary>
        /// <param name="apiPath">What is asked.</param>
        /// <returns>True for a film, a series and an issue.</returns>
        internal static bool IsNumbered(string apiPath) => Numbered.IsMatch(apiPath);

        /// <summary>Puts the mark beside the numbers in an answer of Seerr's: in the <c>mediaInfo</c> of a title, or in the issue.</summary>
        /// <param name="json">The answer.</param>
        /// <param name="apiPath">What was asked.</param>
        /// <param name="mark">The database known before it was asked, null when none was.</param>
        /// <param name="wanted">Whether the reader sent <see cref="Header"/>.</param>
        /// <returns>The answer; as it was when it has no such number.</returns>
        internal static string Mark(string json, string apiPath, string? mark, bool wanted)
        {
            if (mark == null || Numbered.Match(apiPath) is not { Success: true } path) return json;
            var title = path.Groups["title"].Success;
            if (title && (!wanted || !json.Contains("\"mediaInfo\"", StringComparison.Ordinal))) return json;
            try
            {
                var answer = JsonNode.Parse(json) as JsonObject;
                if ((title ? answer?["mediaInfo"] as JsonObject : answer) is not { } numbered) return json;
                numbered[Property] = mark;
                return answer!.ToJsonString(AsWritten);
            }
            catch (Exception ex) when (ex is JsonException or ArgumentException)
            {
                return json; // whoever reads it next decides
            }
        }
    }
}
