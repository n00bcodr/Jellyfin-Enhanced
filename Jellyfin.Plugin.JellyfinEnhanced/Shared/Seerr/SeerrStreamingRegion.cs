using System;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// The streaming region Seerr itself shows watch providers for (upstream e550fe19 made it one method, read by the
    /// Seerr streaming-region route and by the Requests page's release dates).
    /// </summary>
    public static class SeerrStreamingRegion
    {
        // By Seerr and its account.
        private static readonly Arr.SharedRead<Known> LastKnown = new(512);

        private sealed record Known(string Region, string Source);

        /// <summary>Seerr did not say what region the account has. The server's will do for whoever waits, and is not kept as theirs.</summary>
        private sealed class OwnUnknownException(Known server) : HttpRequestException("Seerr did not say which streaming region the account has.")
        {
            public Known Server { get; } = server;
        }

        /// <summary>
        /// The user's Seerr "Streaming Region": their own (<paramref name="user"/>), else Seerr's global one, else US
        /// (what Seerr itself falls back to). Kept for as long as Seerr's other answers. Both values are null when no
        /// configured Seerr URL can be read. Throws <see cref="OperationCanceledException"/> only when
        /// <paramref name="aborted"/> is cancelled.
        /// </summary>
        /// <param name="config">The Seerr addresses and API key.</param>
        /// <param name="httpClient">The Seerr client.</param>
        /// <param name="user">The Seerr account, a kept one will do; null for somebody without one.</param>
        /// <param name="confirm">Looks that account up for the moment in which Seerr is asked about it.</param>
        /// <param name="last">What was last read will do, however old: the caller asks again at once.</param>
        /// <param name="logger">The plugin's log.</param>
        /// <param name="aborted">Stops waiting.</param>
        /// <returns>The region and where it came from: <c>user</c>, <c>seerr</c> or <c>default</c>.</returns>
        internal static async Task<(string? Region, string? Source)> ReadAsync(
            Configuration.PluginConfiguration config, HttpClient httpClient, JellyseerrUser? user, Func<Task<(JellyseerrUser? User, bool Failed)>> confirm, bool last, Logger logger, CancellationToken aborted)
        {
            var keepFor = SeerrMainSettings.KeepFor(config);
            try
            {
                var (known, _) = await LastKnown.GetOrLastAsync(
                    FormattableString.Invariant($"{SeerrCaches.SourceOf(config.JellyseerrUrls, config.JellyseerrApiKey)}:{user?.Id}"),
                    _ => keepFor,
                    last ? _ => TimeSpan.MaxValue : null,
                    // (An account that turns up only now is not whom this is kept for.)
                    async () => await AskAsync(config, httpClient, user == null || config.JellyseerrDisableCache ? (user, false) : await confirm().ConfigureAwait(false), logger).ConfigureAwait(false),
                    aborted).ConfigureAwait(false);
                return (known.Region, known.Source);
            }
            catch (OwnUnknownException unknown)
            {
                return (unknown.Server.Region, unknown.Server.Source);
            }
            catch (HttpRequestException)
            {
                return (null, null); // each address has said why in the log
            }
        }

        /// <summary>Forgets every region: the Seerr settings were saved.</summary>
        internal static void Forget() => LastKnown.Clear();

        private static async Task<Known> AskAsync(Configuration.PluginConfiguration config, HttpClient httpClient, (JellyseerrUser? User, bool Failed) account, Logger logger)
        {
            foreach (var url in SeerrAddresses.Parse(config.JellyseerrUrls, SeerrAddressSeparators.Lines))
            {
                Known server;
                var ownUnknown = account.Failed;
                try
                {
                    if (account.User != null)
                    {
                        var (own, error) = await SeerrMainSettings.GetAsync(httpClient, FormattableString.Invariant($"{url}/api/v1/user/{account.User.Id}/settings/main"), config.JellyseerrApiKey, "username").ConfigureAwait(false);
                        if (own != null && SeerrMainSettings.RegionOf(own) is { } region) return new Known(region, "user");
                        // An account Seerr does not have has no region of its own. A 404 that is not Seerr's is a proxy's, and says nothing.
                        ownUnknown = own == null && error is not { Code: SeerrErrorCode.UpstreamError, HttpStatus: 404 };
                    }

                    // Not the settings kept for the dialogs: a region made from them would grow twice as old, and a Seerr that is away would seem to answer.
                    var global = (await SeerrMainSettings.ReadAsync(httpClient, url, config, CancellationToken.None, anew: true).ConfigureAwait(false)).StreamingRegion;

                    // Seerr itself shows US when neither the user nor the server sets one.
                    server = global != null ? new Known(global, "seerr") : new Known("US", "default");
                }
                catch (Exception ex)
                {
                    logger.Warning($"[Seerr] Could not read the Seerr streaming region from a Seerr URL: {ex.Message}");
                    continue;
                }

                return ownUnknown ? throw new OwnUnknownException(server) : server;
            }

            throw new HttpRequestException("No configured Seerr address could be read.");
        }
    }
}
