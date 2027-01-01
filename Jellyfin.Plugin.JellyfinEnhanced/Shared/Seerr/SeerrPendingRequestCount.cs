using System;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// How many requests wait for approval, by Seerr's own count (upstream 18d6f959). The number is the same for everyone
    /// who may see it, so one copy, kept briefly, answers the badge of every approver. Whether a caller may see it is the
    /// caller's question to answer first: this class knows no users.
    /// </summary>
    internal static class SeerrPendingRequestCount
    {
        /// <summary>How long a count is kept.</summary>
        internal static readonly TimeSpan KeptFor = TimeSpan.FromSeconds(20);

        /// <summary>How long one address may take to answer.</summary>
        private static readonly TimeSpan AnswerWithin = TimeSpan.FromSeconds(10);

        private static readonly object KeptLock = new();
        private static (int Count, long At, string Source)? _kept;
        private static long _generation;

        /// <summary>What <see cref="KeptFor"/> runs on; tests set their own.</summary>
        internal static TimeProvider Clock { get; set; } = TimeProvider.System;

        /// <summary>
        /// Raised by <see cref="Forget"/>. Read it before the configuration: a save replaces that first and forgets the
        /// count then, so a count of the former Seerr is never kept.
        /// </summary>
        internal static long Generation => Interlocked.Read(ref _generation);

        /// <summary>Drops the kept count, and keeps none that was asked for before now: the Seerr settings or a request changed.</summary>
        internal static void Forget()
        {
            lock (KeptLock)
            {
                Interlocked.Increment(ref _generation);
                _kept = null;
            }
        }

        /// <summary>The kept count, or Seerr's: each configured address is asked in turn until one gives a count.</summary>
        /// <param name="httpClientFactory">Gives the Seerr client.</param>
        /// <param name="config">The Seerr addresses and API key.</param>
        /// <param name="generation">The <see cref="Generation"/> from before <paramref name="config"/> was read.</param>
        /// <param name="logger">The plugin's log.</param>
        /// <param name="aborted">Cancelled when nobody waits for the answer any more; throws then.</param>
        /// <returns>The count, or null when no address gave one: unknown, which is not zero.</returns>
        internal static async Task<int?> ReadAsync(IHttpClientFactory httpClientFactory, Configuration.PluginConfiguration config, long generation, Logger logger, CancellationToken aborted)
        {
            // Whether the caller may see it was asked at this Seerr: a count of another one, saved meanwhile, is not for them.
            var source = SeerrCaches.SourceOf(config.JellyseerrUrls, config.JellyseerrApiKey);
            lock (KeptLock)
            {
                if (_kept is { } kept && kept.Source == source && Clock.GetElapsedTime(kept.At) < KeptFor) return kept.Count;
            }

            var client = SeerrHttpHelper.CreateClient(httpClientFactory);
            client.Timeout = AnswerWithin;
            foreach (var address in SeerrAddresses.Parse(config.JellyseerrUrls, SeerrAddressSeparators.LinesAndCommas))
            {
                try
                {
                    var count = await AskAsync(client, address, config.JellyseerrApiKey, logger, aborted).ConfigureAwait(false);
                    if (count == null) continue;
                    lock (KeptLock)
                    {
                        if (generation == Generation) _kept = (count.Value, Clock.GetTimestamp(), source);
                    }

                    return count;
                }
                catch (Exception ex) when (!aborted.IsCancellationRequested)
                {
                    logger.Warning($"[Seerr] Could not read the pending request count from Seerr at {address}: {ex.Message}");
                }
            }

            return null;
        }

        private static async Task<int?> AskAsync(HttpClient client, string address, string apiKey, Logger logger, CancellationToken aborted)
        {
            var uri = $"{address}/api/v1/request/count";
            using var request = SeerrHttpHelper.BuildRequest(HttpMethod.Get, uri, apiKey);
            using var response = await client.SendAsync(request, aborted).ConfigureAwait(false);
            var (json, error) = await SeerrHttpHelper.ReadResponseAsync(response, uri, aborted).ConfigureAwait(false);
            if (error != null || json == null)
            {
                logger.Warning($"[Seerr] Seerr gave no pending request count at {address}: code={error?.Code} status={error?.HttpStatus} — {error?.Message}");
                return null;
            }

            using var answer = JsonDocument.Parse(json);
            if (answer.RootElement.ValueKind == JsonValueKind.Object
                && answer.RootElement.TryGetProperty("pending", out var pending)
                && pending.ValueKind == JsonValueKind.Number && pending.TryGetInt32(out var count) && count >= 0)
            {
                return count;
            }

            logger.Warning($"[Seerr] Seerr's request counts at {address} name no number of pending requests.");
            return null;
        }
    }
}
