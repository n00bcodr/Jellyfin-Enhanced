using System;
using System.Globalization;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// Seerr's request lists as Seerr gave them, before anything is decided for a caller: who may see which row, parental
    /// limits and the Spoiler Guard are applied to a kept list each time it is given, as to a new one. A kept list is only
    /// for a page that opens, which shows it while it asks for the current one. Seerr answers for the account a list was
    /// read as, so that is part of what is asked. Forgotten when the Seerr settings are saved and when a person
    /// requests a title, or decides on or removes a request, through JE (<see cref="SeerrCaches.ForgetRequests"/>); what
    /// changed elsewhere is in the current list.
    /// </summary>
    internal static class SeerrRequestLists
    {
        /// <summary>
        /// How old a list may be shown until the current one is there. Nobody can approve, decline or remove anything on it.
        /// </summary>
        internal static readonly TimeSpan ShownFor = SharedReads.ShownNextDay;

        /// <summary>
        /// How long a list that was given before its title details stays the current one: that page asks for the whole answer
        /// at once.
        /// </summary>
        internal static readonly TimeSpan JustRead = TimeSpan.FromSeconds(2);

        // A few filters and pages of everybody's list, and of the own lists of some people.
        private static readonly SharedRead<Answer> Kept = new(32);

        /// <summary>One answer.</summary>
        /// <param name="Json">Seerr's own text.</param>
        /// <param name="Address">The Seerr address that gave it.</param>
        /// <param name="Ahead">It was read to be given before its title details; the whole answer is asked for next.</param>
        internal sealed record Answer(string Json, string Address, bool Ahead);

        /// <summary>What Seerr last said to this question, if that may still be shown.</summary>
        /// <param name="addresses">The addresses the caller works with, as for <see cref="ReadAsync"/>.</param>
        /// <param name="apiKey">The key the caller works with.</param>
        /// <param name="query">The query of <c>/api/v1/request</c>, with its question mark.</param>
        /// <param name="seerrUserId">The account it is asked as; null for the list of everybody.</param>
        /// <returns>The answer, or null.</returns>
        internal static Answer? Last(string[] addresses, string? apiKey, string query, int? seerrUserId)
            => Kept.Last(Key(addresses, apiKey, query, seerrUserId), ShownFor);

        /// <summary>Forgets every list, and what is still being read for one.</summary>
        internal static void Forget() => Kept.Clear();

        /// <summary>
        /// Asks Seerr now, for this caller alone: a read under way may be from before what they have just changed. Only one
        /// that has just been given ahead (<see cref="JustRead"/>) is not asked again. Each configured address is asked in turn
        /// until one answers.
        /// </summary>
        /// <param name="client">The Seerr client.</param>
        /// <param name="addresses">The configured addresses.</param>
        /// <param name="apiKey">Seerr's API key.</param>
        /// <param name="query">The query of <c>/api/v1/request</c>, with its question mark.</param>
        /// <param name="seerrUserId">The account to ask as; null for the list of everybody.</param>
        /// <param name="ahead">The list is given before its title details, and asked for again at once.</param>
        /// <param name="logger">The plugin's log.</param>
        /// <returns>The answer, or why the last address gave none.</returns>
        internal static async Task<(Answer? Answer, SeerrError? Error)> ReadAsync(HttpClient client, string[] addresses, string apiKey, string query, int? seerrUserId, bool ahead, Logger logger)
        {
            SeerrError? lastError = null;
            var key = Key(addresses, apiKey, query, seerrUserId);
            if (Kept.Last(key, JustRead) is { Ahead: true } read) return (read, null);
            var answer = await Kept.ReadAloneAsync(key, async () =>
            {
                foreach (var address in addresses)
                {
                    // An address that cannot be reached, or whose answer cannot be read, does not keep the next from being asked.
                    var uri = $"{address}/api/v1/request{query}";
                    try
                    {
                        using var request = SeerrHttpHelper.BuildRequest(HttpMethod.Get, uri, apiKey, seerrUserId?.ToString(CultureInfo.InvariantCulture));
                        using var response = await client.SendAsync(request, CancellationToken.None).ConfigureAwait(false);
                        var (json, error) = await SeerrHttpHelper.ReadResponseAsync(response, uri).ConfigureAwait(false);
                        if (error == null && json != null)
                        {
                            if (IsList(json)) return new Answer(json, address, ahead);
                            error = SeerrError.UnusableReadAnswer((int)response.StatusCode, uri);
                        }

                        lastError = error;
                        // An open page asks again and again: said once a minute, with what the proxied reads meet.
                        if (OutageLog.IsNews("Seerr " + address, $"{error!.Code} {error.HttpStatus}"))
                            logger.Warning($"[Seerr] Seerr requests fetch failed at {address}: code={error!.Code} status={error.HttpStatus} cf-ray={error.CfRay} — {error.Message}");
                    }
                    catch (Exception ex)
                    {
                        lastError = new SeerrError
                        {
                            Code = SeerrErrorCode.Unreachable,
                            HttpStatus = 0,
                            Url = address,
                            Message = $"Failed to reach {address}: {ex.Message}",
                            UserMessage = "Can't reach Seerr right now. Please try again in a moment."
                        };
                        if (OutageLog.IsNews("Seerr " + address, ex.Message)) logger.Warning($"[Seerr] Seerr requests fetch threw at {address}: {ex.Message}");
                    }
                }

                return null;
            }).ConfigureAwait(false);
            return (answer, lastError);
        }

        // A proxy in front of Seerr can cut an answer short, or answer itself, and still call that a success.
        private static bool IsList(string json)
        {
            try
            {
                using var answer = JsonDocument.Parse(json);
                return answer.RootElement.ValueKind == JsonValueKind.Object
                    && answer.RootElement.TryGetProperty("results", out var rows) && rows.ValueKind == JsonValueKind.Array;
            }
            catch (JsonException)
            {
                return false;
            }
        }

        // With the Seerr it was asked of: a caller who looked themself up before a save may still ask the former one after it,
        // where their number is somebody else's.
        private static string Key(string[] addresses, string? apiKey, string query, int? seerrUserId)
            => FormattableString.Invariant($"{SeerrCaches.SourceOf(string.Join('\n', addresses), apiKey)}:{seerrUserId}{query}");
    }
}
