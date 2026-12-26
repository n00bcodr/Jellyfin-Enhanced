using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr
{
    using AirTimes = Dictionary<int, DateTime>;

    /// <summary>
    /// When each series' next episode airs (UTC), by TVDB id. Sonarr only gives it with its whole library, so one read
    /// per instance is shared by everybody (<see cref="SharedRead{T}"/>); only the air times are kept.
    /// </summary>
    internal static class SonarrNextAiring
    {
        // By instance address and key.
        private static readonly SharedRead<Answer> Reads = new(32);

        // An air time moves when an episode has aired or a schedule changes. A read that failed is not kept.
        private static readonly TimeSpan KeepFor = TimeSpan.FromMinutes(5);

        // For a page that opens and asks again at once (see ArrReads): most air times are days away.
        private static readonly TimeSpan ShownFor = SharedReads.ShownNextDay;

        private sealed record Answer(AirTimes AirTimes, bool Failed);

        /// <summary>The instance's air times.</summary>
        /// <param name="client">Reads the instance.</param>
        /// <param name="instance">The Sonarr instance.</param>
        /// <param name="last">An older answer will do: the caller asks again at once.</param>
        /// <param name="ct">Stops waiting; the read goes on for whoever shares it.</param>
        /// <returns>The air times; empty when the instance could not be read.</returns>
        internal static async Task<AirTimes> GetAsync(ArrInstanceClient client, ArrInstance instance, bool last, CancellationToken ct)
        {
            var (answer, _) = await Reads.GetOrLastAsync(
                instance.Url + "\n" + instance.ApiKey,
                kept => kept.Failed ? TimeSpan.Zero : KeepFor,
                last ? kept => kept.Failed ? TimeSpan.Zero : ShownFor : null,
                () => ReadAsync(client, instance),
                ct).ConfigureAwait(false);
            return answer.AirTimes;
        }

        /// <summary>Forgets every read, including those under way: the configuration they used may be gone.</summary>
        internal static void Clear() => Reads.Clear();

        private static async Task<Answer> ReadAsync(ArrInstanceClient client, ArrInstance instance)
        {
            var (airTimes, error) = await client.FetchAndMapAsync<AirTimes?>(
                instance,
                "/api/v3/series",
                data =>
                {
                    var airing = new AirTimes();
                    foreach (var series in (JArray)ArrInstanceClient.ListIn(data))
                    {
                        if (series["tvdbId"]?.Value<int?>() is not > 0 || series["nextAiring"]?.Value<DateTime?>() is not { } next) continue;
                        var tvdbId = series["tvdbId"]!.Value<int>();
                        var at = next.ToUniversalTime();
                        airing[tvdbId] = airing.TryGetValue(tvdbId, out var earlier) && earlier < at ? earlier : at;
                    }

                    return airing;
                },
                emptyResult: null,
                timeout: TimeSpan.FromSeconds(5),
                contextLabel: "Sonarr next air times",
                ct: CancellationToken.None).ConfigureAwait(false);
            return new Answer(airTimes ?? new AirTimes(), error != null);
        }
    }
}
