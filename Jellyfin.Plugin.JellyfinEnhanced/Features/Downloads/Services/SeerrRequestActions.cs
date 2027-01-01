using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads.Services
{
    /// <summary>
    /// The Seerr calls behind one action on the Requests page (options, approve, decline, remove). The read of the
    /// request tries each configured address, and the writes that follow go to the address that answered it. A write
    /// moves on to the next address only when it provably was not sent, as in the Seerr proxy: one that may have been
    /// applied is never repeated. No failure is thrown.
    /// The whole action has a time limit (<see cref="LongestAction"/>), and nothing is written for a caller who has
    /// already gone away; once the first write is under way the action runs to its end.
    /// </summary>
    internal sealed class SeerrRequestActions : IDisposable
    {
        /// <summary>How long one call waits for one address.</summary>
        internal static readonly TimeSpan AnswerWithin = TimeSpan.FromSeconds(15);

        /// <summary>From the start of the action: the caller's account and the request are read, and the first write starts, within this.</summary>
        internal static readonly TimeSpan StartWithin = TimeSpan.FromSeconds(45);

        /// <summary>
        /// The longest an action takes: a first write that starts at the last moment, and the approval after an edit.
        /// The Requests page waits longer than this (ACTION_TIMEOUT_MS in client/src/features/downloads/request-outcome.ts),
        /// or it would report on an action that is still going on.
        /// </summary>
        internal static readonly TimeSpan LongestAction = StartWithin + (2 * AnswerWithin);

        private readonly CancellationToken _callerGone;
        private readonly CancellationTokenSource _timeUp;
        private readonly CancellationTokenSource _mayStart;
        private readonly HttpClient _client;
        private readonly PluginConfiguration _config;
        private readonly string _apiKey;
        private readonly SeerrNumberSource _numbers;
        private readonly Logger _logger;
        private IReadOnlyList<string> _addresses;
        private bool _writing;
        private (string Type, int TmdbId)? _title;

        /// <param name="httpClientFactory">Gives the Seerr client.</param>
        /// <param name="config">The Seerr addresses and API key.</param>
        /// <param name="logger">The plugin's log.</param>
        /// <param name="callerGone">Cancelled when the browser has gone away.</param>
        /// <param name="clock">What <see cref="StartWithin"/> runs on, from now; null is the system's.</param>
        /// <param name="database">The mark of the database the request's number is from (<see cref="SeerrNumberSource"/>).</param>
        internal SeerrRequestActions(IHttpClientFactory httpClientFactory, PluginConfiguration config, Logger logger, CancellationToken callerGone, TimeProvider? clock = null, string? database = null)
        {
            _callerGone = callerGone;
            _timeUp = new CancellationTokenSource(StartWithin, clock ?? TimeProvider.System);
            _mayStart = CancellationTokenSource.CreateLinkedTokenSource(callerGone, _timeUp.Token);
            _client = SeerrHttpHelper.CreateClient(httpClientFactory);
            _client.Timeout = AnswerWithin;
            _config = config;
            _apiKey = config.JellyseerrApiKey;
            _numbers = new SeerrNumberSource(httpClientFactory, config, database);
            _logger = logger;
            _addresses = SeerrAddresses.Parse(config.JellyseerrUrls, SeerrAddressSeparators.LinesAndCommas)
                .Where(address => Uri.TryCreate(address, UriKind.Absolute, out var uri) && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps))
                .ToList();
        }

        /// <summary>Whether this is the Seerr a page made a choice in (<see cref="SeerrServices.SeerrOf"/>).</summary>
        /// <param name="seerr">Which one it was.</param>
        internal bool Is(string seerr) => seerr == SeerrServices.SeerrOf(_config);

        /// <summary>Whether any configured address can be asked at all.</summary>
        internal bool HasAddress => _addresses.Count > 0;

        /// <inheritdoc/>
        public void Dispose()
        {
            _mayStart.Dispose();
            _timeUp.Dispose();
        }

        /// <summary>Whether the request's number is from another database than the one that answers: nothing is done with it.</summary>
        internal bool IsOfFormerSeerr => _numbers.IsFormer;

        /// <summary>
        /// The caller's Seerr account, within the action's time. Failed as in <see cref="SeerrUserLookup.FindJellyseerrUser"/>, when time ran out,
        /// and when Seerr did not say that it still has the database the request's number is from.
        /// </summary>
        /// <param name="lookup">The user lookup.</param>
        /// <param name="jellyfinUserId">The caller.</param>
        internal async Task<(JellyseerrUser? User, bool Failed)> FindAccountAsync(SeerrUserLookup lookup, string jellyfinUserId)
        {
            try
            {
                if (!await _numbers.IsConfirmedAsync().WaitAsync(_mayStart.Token).ConfigureAwait(false)) return (null, true);
                return await lookup.FindJellyseerrUser(jellyfinUserId, _config, use: SeerrAccountUse.Changed).WaitAsync(_mayStart.Token).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (_mayStart.IsCancellationRequested)
            {
                return (null, true);
            }
        }

        /// <summary>A failed call: what went wrong, and for a write whether Seerr may have applied it.</summary>
        internal sealed record Failure(SeerrError Error, SeerrRequestOutcome? Outcome)
        {
            /// <summary>This failed read, as the end of an action that was to write next: nothing was sent.</summary>
            internal Failure BeforeAnyWrite() => this with { Outcome = SeerrRequestOutcome.NotSent };
        }

        /// <summary>Reads a request. Seerr's own refusal (a JSON 4xx, "no such request" included) is final; after anything else the next address is asked.</summary>
        /// <param name="requestId">The Seerr request.</param>
        /// <param name="asUser">The Seerr user to act as, or null for the API key's own rights.</param>
        internal async Task<(JObject? Request, Failure? Failure)> ReadAsync(int requestId, int? asUser)
        {
            SeerrError? lastError = null;
            foreach (var address in _addresses)
            {
                if (_mayStart.IsCancellationRequested) break;
                var uri = RequestUri(address, requestId);
                try
                {
                    using var message = SeerrHttpHelper.BuildRequest(HttpMethod.Get, uri, _apiKey, UserHeader(asUser));
                    using var response = await _client.SendAsync(message, _mayStart.Token).ConfigureAwait(false);
                    var (json, error) = await SeerrHttpHelper.ReadDocumentAsync(response, uri, "id").ConfigureAwait(false);
                    var request = error == null ? JObject.Parse(json!) : null;
                    // One about another request says nothing of this one, whose it is least of all.
                    if (request != null && request["id"]!.ToString() != requestId.ToString(CultureInfo.InvariantCulture)) error = SeerrError.UnusableReadAnswer((int)response.StatusCode, uri);
                    if (error == null)
                    {
                        _title = SeerrCaches.TitleOf(json);
                        _addresses = [address];
                        return (request, null);
                    }

                    lastError = error;
                }
                catch (JsonException ex)
                {
                    lastError = new SeerrError { Code = SeerrErrorCode.ParseError, Url = uri, Message = $"Seerr's answer from {uri} is not a request: {ex.Message}" };
                }
                catch (Exception ex)
                {
                    lastError = NoAnswer(uri, ex);
                }

                if (_callerGone.IsCancellationRequested) break; // nobody waits for the reason
                _logger.Warning($"[Requests] Reading Seerr request {requestId} failed: {Describe(lastError)}");
                if (SeerrRequestOutcomes.ForUpstreamError(lastError) == SeerrRequestOutcome.Rejected) break;
            }

            return (null, new Failure(lastError ?? OutOfTime(), null));
        }

        /// <summary>The folders of a server a request can go to, as <see cref="SeerrServices.FoldersAsync"/> gives them.</summary>
        /// <param name="mediaType">The request's type.</param>
        /// <param name="serverId">The server, or null when the request names none.</param>
        /// <param name="is4k">Whether the request is for 4K.</param>
        /// <param name="asUser">The Seerr user to act as.</param>
        internal Task<IReadOnlyList<(string Number, string Path)>?> FoldersAsync(string? mediaType, int? serverId, bool is4k, int asUser)
            => SeerrServices.FoldersAsync(_client, _addresses, _apiKey, UserHeader(asUser)!, mediaType, serverId, is4k, _mayStart.Token);

        /// <summary>Replaces what a request asks for.</summary>
        internal Task<Failure?> EditAsync(int requestId, JObject edit, int asUser)
            => WriteAsync(HttpMethod.Put, address => RequestUri(address, requestId), asUser, edit.ToString(Formatting.None));

        /// <summary>Approves or declines a request.</summary>
        internal Task<Failure?> DecideAsync(int requestId, string decision, int asUser)
            => WriteAsync(HttpMethod.Post, address => $"{RequestUri(address, requestId)}/{decision}", asUser);

        /// <summary>Deletes a request with the API key's own rights. One that is already gone counts as deleted.</summary>
        internal Task<Failure?> DeleteAsync(int requestId)
            => WriteAsync(HttpMethod.Delete, address => RequestUri(address, requestId), null);

        private async Task<Failure?> WriteAsync(HttpMethod method, Func<string, string> uriAt, int? asUser, string? body = null)
        {
            try
            {
                var failure = await SendWriteAsync(method, uriAt, asUser, body).ConfigureAwait(false);
                // Not when nothing changed: while Seerr is away the kept answers are all a page has.
                if (failure is null or { Outcome: SeerrRequestOutcome.Unknown }) SeerrCaches.ForgetTitle(_title);
                return failure;
            }
            finally
            {
                SeerrCaches.ForgetRequests();
            }
        }

        private async Task<Failure?> SendWriteAsync(HttpMethod method, Func<string, string> uriAt, int? asUser, string? body)
        {
            Failure? failure = null;
            foreach (var address in _addresses)
            {
                if (IsOfFormerSeerr) return new Failure(new SeerrError { Code = SeerrErrorCode.DatabaseChanged, Message = "another database answers" }, SeerrRequestOutcome.NotSent);
                if (!_writing && _mayStart.IsCancellationRequested) return failure ?? new Failure(OutOfTime(), SeerrRequestOutcome.NotSent);
                var uri = uriAt(address);
                try
                {
                    using var message = SeerrHttpHelper.BuildRequest(method, uri, _apiKey, UserHeader(asUser), body);
                    using var response = await _client.SendAsync(message).ConfigureAwait(false);
                    if (method == HttpMethod.Delete && SeerrHttpHelper.IsDeleted(response)) return null;
                    var (json, error) = await SeerrHttpHelper.ReadResponseAsync(response, uri).ConfigureAwait(false);
                    if (json != null && !SeerrRequestOutcomes.ConfirmsWrite(json, (int)response.StatusCode))
                        error = SeerrError.UnusableWriteAnswer((int)response.StatusCode, uri);
                    // An approval after it would go by the old options.
                    else if (json != null && response.StatusCode == HttpStatusCode.Accepted)
                        error = SeerrError.NothingChanged(json, uri);
                    if (error == null) _title ??= SeerrCaches.TitleOf(json);
                    failure = error == null ? null : new Failure(error, SeerrRequestOutcomes.ForUpstreamError(error));
                }
                catch (Exception ex)
                {
                    failure = new Failure(NoAnswer(uri, ex), SeerrRequestOutcomes.IsProvablyUnsent(ex) ? SeerrRequestOutcome.NotSent : SeerrRequestOutcome.Unknown);
                }

                if (failure != null) _logger.Warning($"[Requests] Seerr {method} {uri[address.Length..]} failed: {Describe(failure.Error)}");
                if (failure?.Outcome == SeerrRequestOutcome.NotSent) continue;
                _writing = true;
                break;
            }

            return failure;
        }

        private static string RequestUri(string address, int requestId) => $"{address}/api/v1/request/{requestId.ToString(CultureInfo.InvariantCulture)}";

        private static string? UserHeader(int? seerrUserId) => seerrUserId?.ToString(CultureInfo.InvariantCulture);

        private static SeerrError OutOfTime() => new() { Code = SeerrErrorCode.Timeout, Message = $"Seerr did not answer within {StartWithin.TotalSeconds:0} seconds." };

        private static SeerrError NoAnswer(string uri, Exception ex) => new()
        {
            Code = ex is OperationCanceledException ? SeerrErrorCode.Timeout : SeerrErrorCode.Unreachable,
            Url = uri,
            Message = $"Failed to reach {uri}: {ex.Message}",
        };

        private static string Describe(SeerrError error) => $"{error.Code} {error.HttpStatus} — {error.Message}";
    }
}
