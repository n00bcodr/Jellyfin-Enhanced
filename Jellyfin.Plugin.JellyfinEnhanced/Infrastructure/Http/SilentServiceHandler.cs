using System;
using System.Collections.Concurrent;
using System.Net.Http;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http
{
    /// <summary>
    /// Keeps a service that does not answer (Seerr, Sonarr, Radarr, Shoko, Maintainerr, Reclaimerr) from making everybody wait
    /// for its time limit. A request that has been without an answer for a while, from a service that has answered nothing else
    /// since, has the root of the service's API asked beside it. When that says nothing either, or no connection can be made, the
    /// service is away: whoever waits for something they only read is told so, and later requests are at once. The next request
    /// asks there again, so a service that is back is used right away. Anything a service says counts as an answer,
    /// also an error, and one that is only slow is waited for as long as before. What changes something there (a request for a
    /// film, an approval) always has the service asked first, for all the time that may take, and is not given up once sent; so
    /// does what is asked just before it (<see cref="BeforeChange"/>). A request that asks whether the service is there
    /// (<see cref="Checks"/>) is always sent.
    /// </summary>
    internal sealed class SilentServiceHandler : DelegatingHandler
    {
        /// <summary>How long a request is waited for before the service is asked whether it is there.</summary>
        internal static readonly TimeSpan Patience = TimeSpan.FromSeconds(3);

        /// <summary>How long that root may take to say anything.</summary>
        internal static readonly TimeSpan ProbeTimeout = TimeSpan.FromSeconds(4);

        /// <summary>How long a request to a service that is away waits for that.</summary>
        internal static readonly TimeSpan Grace = TimeSpan.FromSeconds(1);

        /// <summary>How long after one look a service that is away is looked at again.</summary>
        internal static readonly TimeSpan Between = TimeSpan.FromSeconds(2);

        // What says to a service who asks: it writes a request without that into its log as an intruder's.
        private static readonly string[] Keys = ["X-Api-Key", "Authorization", "apikey"];

        private static readonly HttpRequestOptionsKey<bool> IsCheck = new("JellyfinEnhanced.IsCheck");
        private static readonly HttpRequestOptionsKey<bool> IsBeforeChange = new("JellyfinEnhanced.IsBeforeChange");

        // As many as anybody configures; an address that was changed stays until then.
        private const int MostServices = 64;

        private static readonly ConcurrentDictionary<string, Service> Services = new(StringComparer.OrdinalIgnoreCase);

        /// <summary>The clock (tests have their own).</summary>
        internal static TimeProvider Clock { get; set; } = TimeProvider.System;

        /// <summary>Forgets who is away: the settings may name another address or the same one repaired.</summary>
        internal static void Forget() => Services.Clear();

        /// <summary>
        /// Marks a request that itself asks whether the service is there (a Test button, the status check): it goes out whatever is
        /// known of the service, for as long as its sender waits, and its answer is news for all others.
        /// </summary>
        /// <param name="request">The request.</param>
        /// <returns>The same request.</returns>
        internal static HttpRequestMessage Checks(HttpRequestMessage request)
        {
            request.Options.Set(IsCheck, true);
            return request;
        }

        /// <summary>
        /// Marks a question whose answer something waits for that changes something there: it is waited for as that is, or the change
        /// would be refused by a service that has only been slow to answer.
        /// </summary>
        /// <param name="request">The request.</param>
        /// <returns>The same request.</returns>
        internal static HttpRequestMessage BeforeChange(HttpRequestMessage request)
        {
            request.Options.Set(IsBeforeChange, true);
            return request;
        }

        /// <summary>Whether a request failed because the service says nothing, as this handler or the system found.</summary>
        /// <param name="failure">Why it failed.</param>
        internal static bool SaysNothing(Exception failure) => failure is HttpRequestException { InnerException: SocketException { SocketErrorCode: SocketError.TimedOut } };

        /// <inheritdoc/>
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            if (RootOf(request.RequestUri) is not { } root) return await base.SendAsync(request, cancellationToken).ConfigureAwait(false);
            if (Services.Count >= MostServices) Services.Clear();
            var service = Services.GetOrAdd(root, _ => new Service());
            var checks = request.Options.TryGetValue(IsCheck, out _);
            var reads = request.Method == HttpMethod.Get && !checks && !request.Options.TryGetValue(IsBeforeChange, out _);
            var keys = Array.ConvertAll(Keys, name => (Name: name, Value: request.Headers.NonValidated.TryGetValues(name, out var value) ? value.ToString() : null));
            if (!checks && service.IsAway && !await service.IsBackAsync(() => ProbeAsync(root, keys), reads, cancellationToken).ConfigureAwait(false)) throw Away(root);

            using var given = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            var started = Clock.GetTimestamp();
            var sending = base.SendAsync(request, given.Token);

            // Only a read is given up: a check has its sender's time, and whether a write arrived is for the service to say, however late.
            if (await IsLateAsync(sending, given.Token).ConfigureAwait(false) && !service.HasAnsweredSince(started)
                && await SaysNothingAsync(service, root, keys, sending).ConfigureAwait(false) && reads)
            {
                await given.CancelAsync().ConfigureAwait(false);
                try { (await sending.ConfigureAwait(false)).Dispose(); }
                catch (Exception) { /* given up */ }

                cancellationToken.ThrowIfCancellationRequested();
                throw Away(root);
            }

            try
            {
                var response = await sending.ConfigureAwait(false);
                service.Answered();
                return response;
            }
            catch (HttpRequestException failure) when (failure.HttpRequestError is HttpRequestError.ConnectionError or HttpRequestError.NameResolutionError
                && failure.InnerException is not Shared.Arr.RefusedAddressException)
            {
                service.CouldNotBeReached();
                throw;
            }
        }

        private static async Task<bool> IsLateAsync(Task sending, CancellationToken ct)
        {
            using var over = CancellationTokenSource.CreateLinkedTokenSource(ct);
            var late = await Task.WhenAny(sending, Task.Delay(Patience, Clock, over.Token)).ConfigureAwait(false) != sending;
            await over.CancelAsync().ConfigureAwait(false);
            return late && !ct.IsCancellationRequested;
        }

        private async Task<bool> SaysNothingAsync(Service service, string root, (string Name, string? Value)[] keys, Task sending)
        {
            var look = service.LookAsync(() => ProbeAsync(root, keys));
            return await Task.WhenAny(sending, look).ConfigureAwait(false) == look && !await look.ConfigureAwait(false) && !sending.IsCompleted;
        }

        /// <summary>
        /// Where a service is asked whether it is there: everything up to "/api/" of the address, so a proxy sends it the
        /// same way as every request to it. Null for any other address (a picture, a list of a CDN): those are not looked
        /// after here. (Reclaimerr says its version beside its API.)
        /// </summary>
        private static string? RootOf(Uri? address)
        {
            const string api = "/api/", version = "/openapi.json";
            var path = address?.AbsolutePath ?? string.Empty;
            var at = path.EndsWith(version, StringComparison.OrdinalIgnoreCase) ? path.Length - version.Length : path.LastIndexOf(api, StringComparison.OrdinalIgnoreCase);
            return at < 0 ? null : string.Concat(address!.GetLeftPart(UriPartial.Authority), path.AsSpan(0, at), api);
        }

        private async Task<bool> ProbeAsync(string root, (string Name, string? Value)[] keys)
        {
            using var limit = new CancellationTokenSource(ProbeTimeout, Clock);
            try
            {
                using var request = new HttpRequestMessage(HttpMethod.Get, root);
                foreach (var (name, value) in keys)
                {
                    if (value != null) request.Headers.TryAddWithoutValidation(name, value);
                }

                using var response = await base.SendAsync(request, limit.Token).ConfigureAwait(false);
                return true;
            }
            catch (Exception)
            {
                return false;
            }
        }

        // As a connection that could not be made: nothing was sent, so a write may go to the next address or be tried again.
        private static HttpRequestException Away(string root)
            => new(HttpRequestError.ConnectionError, $"{new Uri(root).GetLeftPart(UriPartial.Authority)} does not answer", new SocketException((int)SocketError.TimedOut));

        /// <summary>What is known of one service.</summary>
        private sealed class Service
        {
            private readonly object _gate = new();
            private Task<bool>? _look;
            private long _answeredAt = long.MinValue;
            private long? _lookedAt;
            private bool _away;

            internal bool IsAway => Volatile.Read(ref _away);

            internal void Answered()
            {
                lock (_gate) (_away, _answeredAt) = (false, Clock.GetTimestamp());
            }

            internal void CouldNotBeReached()
            {
                lock (_gate) (_away, _lookedAt) = (true, null);
            }

            internal bool HasAnsweredSince(long started)
            {
                lock (_gate) return _answeredAt >= started;
            }

            /// <summary>One look at a time, shared by everybody who wants to know.</summary>
            internal Task<bool> LookAsync(Func<Task<bool>> probe)
            {
                lock (_gate)
                {
                    var started = Clock.GetTimestamp();
                    return _look ??= Task.Run(async () =>
                    {
                        var there = await probe().ConfigureAwait(false);
                        if (there) Answered();
                        lock (_gate)
                        {
                            // Another request got its answer meanwhile.
                            there = there || _answeredAt >= started;
                            if (!there) _away = true;
                            _lookedAt = Clock.GetTimestamp();
                            _look = null;
                        }

                        return there;
                    });
                }
            }

            /// <summary>
            /// Whether a service that was away is there again: for a read as far as that can be told soon, for anything else with
            /// a look that has all its time.
            /// </summary>
            internal async Task<bool> IsBackAsync(Func<Task<bool>> probe, bool soon, CancellationToken ct)
            {
                Task<bool> look;
                bool underWay;
                lock (_gate)
                {
                    if (!_away) return true;
                    if (soon && _look == null && _lookedAt is { } last && Clock.GetElapsedTime(last) < Between) return false;
                    underWay = _look != null;
                    look = LookAsync(probe);
                }

                if (!soon) return await look.WaitAsync(ct).ConfigureAwait(false) || (underWay && await LookAsync(probe).WaitAsync(ct).ConfigureAwait(false));
                try { return await look.WaitAsync(Grace, Clock, ct).ConfigureAwait(false); }
                catch (TimeoutException) { return false; }
            }
        }
    }
}
