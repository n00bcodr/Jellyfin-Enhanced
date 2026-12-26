using System;
using System.Diagnostics;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr
{
    /// <summary>
    /// Requests that carry a key to an address the administrator entered (Sonarr, Radarr, LibreTranslate). .NET follows
    /// a redirect to any host and drops only the Authorization header on the way, so an <c>X-Api-Key</c> header or a
    /// body with a key would go to wherever the server, or a login proxy in front of it, points. Here a redirect is
    /// followed only within the host that was entered (http to https, another port, a base path), each time after
    /// <see cref="ArrUrlGuard"/>; any other one fails with <see cref="RedirectedElsewhereException"/>.
    /// The CDN service uses the client and <see cref="NextAddress"/> with its own list of hosts.
    /// </summary>
    internal static class ConfiguredAddressHttp
    {
        /// <summary>The named client: automatic redirects and cookies off, every connection checked (<see cref="GuardedConnect"/>).</summary>
        internal const string ClientName = "JellyfinEnhanced.ConfiguredAddress";

        /// <summary>What an instance's error says when its address leads to another host.</summary>
        internal const string RedirectedElsewhere = "redirected to another address (enter the final address as the URL)";

        /// <summary>The largest answer that is read whole. Radarr sends its films in one, about 10 KB each: 50,000 of them.</summary>
        internal const int MaxReplyBytes = 512 * 1024 * 1024;

        private const int MaxRedirects = 5;

        /// <summary>Registers <see cref="ClientName"/>.</summary>
        /// <param name="services">The plugin's service collection.</param>
        /// <returns>The client's builder.</returns>
        internal static IHttpClientBuilder AddHttpClient(IServiceCollection services)
            => services.AddHttpClient(ClientName).RemoveAllLoggers().ConfigurePrimaryHttpMessageHandler(GuardedConnect.CreateHandler)
                .AddHttpMessageHandler(() => new Infrastructure.Http.SilentServiceHandler());

        /// <summary>
        /// Sends a request and returns the first answer that is not a redirect. The caller has checked
        /// <paramref name="url"/> with <see cref="ArrUrlGuard"/>.
        /// </summary>
        /// <param name="clients">The client factory.</param>
        /// <param name="url">The configured address with the path of the request.</param>
        /// <param name="build">Makes the request for an address; called again for each redirect that is followed.</param>
        /// <param name="timeout">The time limit for the answer, redirects included; running out throws <see cref="TaskCanceledException"/>.</param>
        /// <param name="ct">The caller's cancellation.</param>
        /// <param name="completion">Whether the body is part of the wait. With only the headers read, the time limit ends
        /// there, <paramref name="ct"/> alone limits the body, and the caller counts it.</param>
        /// <param name="maxReplyBytes">The largest answer that is read whole; a larger one throws <see cref="HttpRequestException"/>.</param>
        /// <returns>The answer; the caller disposes it.</returns>
        internal static async Task<HttpResponseMessage> SendAsync(
            IHttpClientFactory clients, string url, Func<Uri, HttpRequestMessage> build, TimeSpan timeout, CancellationToken ct,
            HttpCompletionOption completion = HttpCompletionOption.ResponseContentRead, int maxReplyBytes = MaxReplyBytes)
        {
            var started = Stopwatch.GetTimestamp();
            var target = new Uri(url);
            for (var redirects = 0; ; redirects++)
            {
                var left = redirects == 0 ? timeout : timeout - Stopwatch.GetElapsedTime(started);
                if (left <= TimeSpan.Zero) throw new TaskCanceledException($"No answer within {timeout.TotalSeconds:0} s.");
                var client = clients.CreateClient(ClientName);
                client.Timeout = left;
                client.MaxResponseContentBufferSize = maxReplyBytes;
                using var request = build(target);
                var response = await client.SendAsync(request, completion, ct).ConfigureAwait(false);
                if (NextAddress(response, target) is not { } next) return response;
                response.Dispose();

                // A 301, 302 or 303 turns a POST into a GET, which no caller means.
                var repeatable = request.Method == HttpMethod.Get
                    || response.StatusCode is HttpStatusCode.TemporaryRedirect or HttpStatusCode.PermanentRedirect;
                if (redirects == MaxRedirects || !repeatable || !StaysWithinHost(target, next)
                    || !await ArrUrlGuard.IsAllowedUrlAsync(next.AbsoluteUri, ct).ConfigureAwait(false))
                {
                    throw new RedirectedElsewhereException(target, next);
                }

                target = next;
            }
        }

        /// <summary>Where an answer redirects to.</summary>
        /// <param name="response">The answer.</param>
        /// <param name="current">The address it came from, for a relative redirect.</param>
        /// <returns>The absolute address, or null when the answer is not a redirect.</returns>
        internal static Uri? NextAddress(HttpResponseMessage response, Uri current)
            => response.StatusCode is HttpStatusCode.MovedPermanently or HttpStatusCode.Found or HttpStatusCode.SeeOther
                    or HttpStatusCode.TemporaryRedirect or HttpStatusCode.PermanentRedirect
                && response.Headers.Location is { } location
                ? new Uri(current, location)
                : null;

        // The same name, whatever the port, and never from https back to http.
        private static bool StaysWithinHost(Uri from, Uri to)
            => string.Equals(from.IdnHost, to.IdnHost, StringComparison.OrdinalIgnoreCase)
                && (to.Scheme == Uri.UriSchemeHttps || (to.Scheme == Uri.UriSchemeHttp && from.Scheme == Uri.UriSchemeHttp));
    }

    /// <summary>A configured address answered with a redirect that is not followed. The message names hosts only: a
    /// login redirect can carry tokens in its query.</summary>
    internal sealed class RedirectedElsewhereException(Uri from, Uri to)
        : HttpRequestException($"{from.Scheme}://{from.Authority} redirects to {to.Scheme}://{to.Authority}, which is not followed; enter the final address as the URL.")
    {
    }
}
