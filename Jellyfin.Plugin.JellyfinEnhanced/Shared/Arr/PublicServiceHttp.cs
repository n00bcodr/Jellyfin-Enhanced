using System;
using System.Net.Http;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr
{
    /// <summary>
    /// The client for the services on the internet whose address is fixed in the code (TMDB, MDBList, DoesTheDogDie,
    /// AniList, Wikidata, the usage report). As for an address the administrator entered (<see cref="ConfiguredAddressHttp"/>)
    /// no redirect is followed, so a key never goes to another place, and every connection is checked; an answer has a
    /// time limit and a size limit; and nothing logs its address, which has the key in it for some.
    /// </summary>
    internal static class PublicServiceHttp
    {
        /// <summary>The named client.</summary>
        internal const string ClientName = "JellyfinEnhanced.PublicService";

        /// <summary>The largest answer that is read. The largest ordinary one, a series with all its people, has about 1 MB.</summary>
        internal const int MaxReplyBytes = 16 * 1024 * 1024;

        /// <summary>Registers <see cref="ClientName"/>.</summary>
        /// <param name="services">The plugin's service collection.</param>
        /// <returns>The client's builder.</returns>
        internal static IHttpClientBuilder AddHttpClient(IServiceCollection services)
            => services.AddHttpClient(ClientName).RemoveAllLoggers().ConfigurePrimaryHttpMessageHandler(GuardedConnect.CreateHandler);

        /// <summary>A client for one request, or for a few.</summary>
        /// <param name="clients">The client factory.</param>
        /// <param name="timeout">How long an answer may take, its body included.</param>
        /// <param name="maxReplyBytes">The largest answer that is read; a larger one throws <see cref="HttpRequestException"/>.</param>
        /// <returns>The client.</returns>
        internal static HttpClient CreateClient(IHttpClientFactory clients, TimeSpan timeout, int maxReplyBytes = MaxReplyBytes)
        {
            var client = clients.CreateClient(ClientName);
            client.Timeout = timeout;
            client.MaxResponseContentBufferSize = maxReplyBytes;
            return client;
        }
    }
}
