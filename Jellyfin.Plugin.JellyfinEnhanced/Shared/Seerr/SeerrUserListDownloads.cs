using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// Downloads of a page of Seerr's user list (<see cref="SeerrUserPages"/>), which <see cref="SeerrUserLookup"/> matches a Jellyfin user against.
    /// Lookups that start together share one; no list is kept once its download ends.
    /// </summary>
    internal static class SeerrUserListDownloads
    {
        // Seerr user-list downloads, keyed by generation, API-key hash and URL (GetAsync):
        // the one on its way and the one queued behind it. A lookup that misses the user cache
        // joins the queued download, which is sent only after every lookup in it started, so no
        // lookup reads a list Seerr answered before it asked (a permission or link changed in
        // Seerr shows exactly as soon as before). The entry goes once its downloads end, so no
        // answer is kept.
        private static readonly Dictionary<string, Flights> _userListFlights = new(StringComparer.Ordinal);
        private static readonly object _userListFlightsLock = new();

        // How long a queued user-list download waits for the one ahead of it to end before it is
        // sent anyway, so a Seerr that does not answer delays a queued lookup by this much at most.
        private static readonly TimeSpan QueuedUserListMaxWait = TimeSpan.FromSeconds(1);

        // How long a user-list download waits, when none is on its way, before it is sent, so
        // lookups that miss the user cache together (one page load) share it.
        internal static TimeSpan UserListBatchWindow { get; set; } = TimeSpan.FromMilliseconds(25);

        // The clock both waits run on (tests have their own).
        internal static TimeProvider Clock { get; set; } = TimeProvider.System;

        /// <summary>
        /// The body of Seerr's <c>GET /api/v1/user</c>, parsed in one pass. Only the user rows
        /// and the total are read; a body without <c>results</c> leaves <see cref="Results"/> null.
        /// </summary>
        private sealed class UserListPage
        {
            private List<JellyseerrUser>? _results;

            /// <summary>The user rows; when <c>results</c> is given more than once, the last one.</summary>
            [JsonPropertyName("results")]
            public List<JellyseerrUser>? Results
            {
                get => _results;
                set
                {
                    _results = value;
                    ResultsRead++;
                }
            }

            /// <summary>What the page says about the whole list.</summary>
            [JsonPropertyName("pageInfo")]
            public JsonElement? PageInfo { get; set; }

            /// <summary>How many times the body gave <c>results</c> (Seerr gives it once).</summary>
            [JsonIgnore]
            public int ResultsRead { get; private set; }
        }

        /// <summary>
        /// One download of a page of a Seerr URL's user list: the users, or why there are none.
        /// </summary>
        /// <param name="Users">The users of the page; empty with an error.</param>
        /// <param name="Total">How many users Seerr says it has, when it says so.</param>
        /// <param name="Error">The error Seerr answered with, or that its answer has no <c>results</c>; else null.</param>
        /// <param name="Reusable">
        /// True only for Seerr's usual answer (a <c>results</c> array without empty rows), which
        /// a Permission Audit run may match again for later users.
        /// </param>
        internal sealed record SeerrUserList(List<JellyseerrUser> Users, int? Total, SeerrError? Error, bool Reusable);

        /// <summary>The error of an answer that is JSON, but no user list.</summary>
        internal static SeerrError NoUserList(string requestUri)
            => new() { Code = SeerrErrorCode.ParseError, Url = requestUri, Message = $"The answer from {requestUri} has no user list." };

        /// <summary>
        /// What one Permission Audit run has of Seerr's user lists. A usable list is matched again for the users after it. A download that
        /// failed, or gave no usual list, is tried once more by the next user. One that then fails again, or that waited until its
        /// time was up, is what the rest of the run gets too: with many users the audit would wait that long for each of them.
        /// </summary>
        internal sealed class AuditLists
        {
            private readonly Dictionary<string, Task<SeerrUserList>> _kept = new(StringComparer.Ordinal);
            private readonly HashSet<string> _failedOnce = new(StringComparer.Ordinal);

            /// <summary>The list kept under <paramref name="key"/>, or the one <paramref name="download"/> gives.</summary>
            /// <returns>The list. A failure that is kept is thrown again.</returns>
            internal async Task<SeerrUserList> GetAsync(string key, Func<Task<SeerrUserList>> download)
            {
                if (_kept.TryGetValue(key, out var kept))
                {
                    return await kept;
                }

                var started = download();
                var keep = false;
                try
                {
                    var list = await started;
                    keep = list.Reusable;
                    return list;
                }
                catch (OperationCanceledException)
                {
                    keep = true;
                    throw;
                }
                finally
                {
                    if (keep || !_failedOnce.Add(key))
                    {
                        _kept[key] = started;
                    }
                }
            }
        }

        /// <summary>
        /// The user-list downloads of one key (see <see cref="_userListFlights"/>), guarded by
        /// <see cref="_userListFlightsLock"/>.
        /// </summary>
        private sealed class Flights
        {
            /// <summary>The download on its way. Nobody joins it any more: Seerr may already have read it.</summary>
            public Task<SeerrUserList>? Sent { get; set; }

            /// <summary>The download not sent yet, which lookups that start now share.</summary>
            public TaskCompletionSource<SeerrUserList>? Queued { get; set; }
        }

        /// <summary>
        /// Seerr's user list at <paramref name="requestUri"/>.
        /// With <paramref name="shareInFlight"/> (the user cache is on), lookups for the same URL
        /// and API key share a download that is not sent yet: with none on its way, it is sent
        /// after <see cref="UserListBatchWindow"/>; while one is on its way, the next is sent when
        /// that one ends (or after <see cref="QueuedUserListMaxWait"/> at most). A lookup never
        /// gets a list requested before it started, and nothing is kept once the download ends.
        /// With <paramref name="userLists"/> (one Permission Audit run), what that run already has
        /// is reused (<see cref="AuditLists"/>). Otherwise it downloads.
        /// </summary>
        /// <param name="httpClient">The lookup's Seerr client (15 s timeout).</param>
        /// <param name="requestUri">The URL of one page of one configured Seerr URL's user list.</param>
        /// <param name="apiKey">The Seerr API key the request is sent with.</param>
        /// <param name="generation">The user-cache generation the lookup started in.</param>
        /// <param name="shareInFlight">Whether a download may be shared with other lookups.</param>
        /// <param name="userLists">The audit run's lists, or null.</param>
        /// <returns>The list, or the error Seerr answered with. Transport and parse failures throw.</returns>
        internal static async Task<SeerrUserList> GetAsync(HttpClient httpClient, string requestUri, string apiKey, long generation, bool shareInFlight, AuditLists? userLists)
        {
            if (userLists == null && !shareInFlight)
            {
                return await DownloadAsync(httpClient, requestUri, apiKey);
            }

            // Generation, then a short hash of the API key (never the key itself), then the URL.
            var key = $"{generation}|{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(apiKey)))[..16]}|{requestUri}";
            if (userLists != null)
            {
                return await userLists.GetAsync(key, () => DownloadAsync(httpClient, requestUri, apiKey));
            }

            Flights flights;
            Task<SeerrUserList> answer;
            TaskCompletionSource<SeerrUserList>? mine = null;
            Task<SeerrUserList>? ahead = null;
            lock (_userListFlightsLock)
            {
                if (!_userListFlights.TryGetValue(key, out flights!))
                {
                    flights = new Flights();
                    _userListFlights[key] = flights;
                }

                if (flights.Queued != null)
                {
                    // Not sent yet, so Seerr reads it after this lookup started.
                    answer = flights.Queued.Task;
                }
                else
                {
                    // A new download, which lookups that start before it is sent share. The one
                    // on its way, if any, may hold a list Seerr read before this lookup started.
                    mine = new TaskCompletionSource<SeerrUserList>(TaskCreationOptions.RunContinuationsAsynchronously);
                    answer = mine.Task;
                    ahead = flights.Sent;
                    flights.Queued = mine;
                }
            }

            if (mine != null)
            {
                // Lookups join until it is sent: when the download ahead ends (or after
                // QueuedUserListMaxWait), or with none ahead after the short batching window.
                await (ahead != null
                    ? Task.WhenAny(ahead, Task.Delay(QueuedUserListMaxWait, Clock))
                    : Task.Delay(UserListBatchWindow, Clock));
                lock (_userListFlightsLock)
                {
                    // From now on a lookup queues behind this download instead of joining it.
                    flights.Queued = null;
                    flights.Sent = answer;
                }

                SeerrUserList? list = null;
                Exception? failure = null;
                try
                {
                    list = await DownloadAsync(httpClient, requestUri, apiKey);
                }
                catch (Exception ex)
                {
                    failure = ex;
                }

                // Step aside before answering, so a lookup that starts now downloads afresh.
                lock (_userListFlightsLock)
                {
                    if (flights.Sent == answer)
                    {
                        flights.Sent = null;
                        if (flights.Queued == null)
                        {
                            _userListFlights.Remove(key);
                        }
                    }
                }

                if (failure != null)
                {
                    mine.SetException(failure);
                }
                else
                {
                    mine.SetResult(list!);
                }
            }

            // Every lookup in a download gets the same list, error or exception it ended with.
            return await answer;
        }

        /// <summary>
        /// One <c>GET /api/v1/user</c> and one parse of its body. A body that is not
        /// Seerr's usual list is read again the way the lookup always read it, so it keeps the
        /// same users, or the same exception.
        /// </summary>
        /// <param name="httpClient">The lookup's Seerr client.</param>
        /// <param name="requestUri">The user-list URL.</param>
        /// <param name="apiKey">The Seerr API key.</param>
        /// <returns>The list, or the error Seerr answered with. Transport and parse failures throw.</returns>
        private static async Task<SeerrUserList> DownloadAsync(HttpClient httpClient, string requestUri, string apiKey)
        {
            using var request = SeerrHttpHelper.BuildRequest(
                HttpMethod.Get, requestUri, apiKey);
            using var response = await httpClient.SendAsync(request);
            var (json, error) = await SeerrHttpHelper.ReadResponseAsync(response, requestUri);
            if (error != null)
            {
                return new SeerrUserList([], null, error, false);
            }

            UserListPage? page = null;
            try
            {
                page = JsonSerializer.Deserialize<UserListPage>(json!);
            }
            catch (JsonException)
            {
                // Not Seerr's usual list: read below.
            }

            if (page?.Results is { } results)
            {
                // The last results counts, as in the old read; a repeated one is never reused.
                return new SeerrUserList(results, SeerrUserPages.Total(page.PageInfo), null, page.ResultsRead == 1 && results.TrueForAll(u => u != null));
            }

            // Any other body (no results, a null or non-object body, or results that are null, a
            // string or given twice) gets the old two-step read, so it keeps its old users,
            // exception and log line.
            var usersResponse = JsonSerializer.Deserialize<JsonElement>(json!);
            if (!usersResponse.TryGetProperty("results", out var usersArray))
            {
                return new SeerrUserList([], null, NoUserList(requestUri), false);
            }

            var users = JsonSerializer.Deserialize<List<JellyseerrUser>>(usersArray.ToString());
            JsonElement? pageInfo = usersResponse.TryGetProperty("pageInfo", out var info) ? info : null;
            return new SeerrUserList(users ?? [], SeerrUserPages.Total(pageInfo), null, false);
        }
    }
}
