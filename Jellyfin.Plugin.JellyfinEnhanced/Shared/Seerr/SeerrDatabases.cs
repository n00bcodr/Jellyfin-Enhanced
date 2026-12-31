using System;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>What a kept Seerr account is wanted for, which says how sure it has to be that its number is still theirs.</summary>
    internal enum SeerrAccountUse
    {
        /// <summary>To find what was kept with it. Seerr is not asked, so whoever asks it afterwards in this user's name confirms the account first.</summary>
        Kept,

        /// <summary>To show what JE knows of the user. Their number is not sent, so the kept account will do and nobody waits for Seerr; it is asked behind that.</summary>
        Shown,

        /// <summary>To ask Seerr in their name.</summary>
        Asked,

        /// <summary>To change something in Seerr in their name.</summary>
        Changed,
    }

    /// <summary>
    /// Which database answers at a Seerr address. Each one numbers its accounts from one, so when another takes over an address with its
    /// key, a number that was kept can be somebody else's. When the first account of each was made tells two apart. Nothing is
    /// asked in somebody's name with a kept number that <see cref="IsStillAsync"/> has not confirmed.
    /// </summary>
    internal static class SeerrDatabases
    {
        /// <summary>How long a look is good for, for what is only read.</summary>
        internal static readonly TimeSpan GoodFor = TimeSpan.FromSeconds(30);

        /// <summary>The same for what changes something in Seerr.</summary>
        internal static readonly TimeSpan GoodForWrite = TimeSpan.FromSeconds(5);

        // What the look with the highest number said, of those that have an answer.
        private static readonly BoundedMap<string, (DateTimeOffset FirstMade, long Look, long At)> Known = new(64);
        private static readonly BoundedMap<(string Source, bool ForWrite), Task<(bool Same, string? Mark)>> Looks = new(64);
        private static readonly Lock Gate = new();

        private static long _changes;
        private static long _looks;

        /// <summary>Rises when another database was found, and when the settings were saved: a number read before is not good any more, whatever a later look says.</summary>
        internal static long Changes => Interlocked.Read(ref _changes);

        /// <summary>The clock (tests have their own).</summary>
        internal static TimeProvider Clock { get; set; } = TimeProvider.System;

        /// <summary>
        /// Whether the database that answers is the one that answered before. When it is another, everything kept of Seerr is forgotten.
        /// Everybody who asks meanwhile shares one look. Not what is read with what changes something: a read gives up soon, and may have
        /// asked before the other database took over.
        /// </summary>
        /// <param name="httpClientFactory">Client source for Seerr calls.</param>
        /// <param name="addresses">The address, or all of them: the first that answers counts.</param>
        /// <param name="apiKey">The API key.</param>
        /// <param name="forWrite">Whether something is to be changed in Seerr.</param>
        /// <returns>False when it is another, and when nobody said: Seerr is away, slow, or gives an error or half an answer. The accounts have
        /// to be read again then, but only another database makes what was kept be forgotten.</returns>
        internal static async Task<bool> IsStillAsync(IHttpClientFactory httpClientFactory, string? addresses, string? apiKey, bool forWrite)
            => (await LookAsync(httpClientFactory, addresses, apiKey, forWrite).ConfigureAwait(false)).Same;

        /// <summary>As <see cref="IsStillAsync"/>, for what the database that answers now is told by.</summary>
        /// <param name="httpClientFactory">Client source for Seerr calls.</param>
        /// <param name="addresses">The address, or all of them: the first that answers counts.</param>
        /// <param name="apiKey">The API key.</param>
        /// <param name="forWrite">Whether something is to be changed in Seerr.</param>
        /// <returns>The mark, which is the same after a restart; null when nobody said.</returns>
        internal static async Task<string?> MarkAsync(IHttpClientFactory httpClientFactory, string? addresses, string? apiKey, bool forWrite)
            => (await LookAsync(httpClientFactory, addresses, apiKey, forWrite).ConfigureAwait(false)).Mark;

        /// <summary>The mark of the database that answered last. Nobody is asked.</summary>
        /// <param name="addresses">The address, or all of them.</param>
        /// <param name="apiKey">The API key.</param>
        /// <returns>The mark, or null when none is known.</returns>
        internal static string? MarkOf(string? addresses, string? apiKey)
        {
            lock (Gate) return Known.TryGetValue(SeerrCaches.SourceOf(addresses, apiKey), out var last) ? MarkOf(last.FirstMade) : null;
        }

        private static string MarkOf(DateTimeOffset firstMade)
            => Convert.ToHexStringLower(SHA256.HashData(BitConverter.GetBytes(firstMade.UtcTicks)).AsSpan(0, 8));

        private static Task<(bool Same, string? Mark)> LookAsync(IHttpClientFactory httpClientFactory, string? addresses, string? apiKey, bool forWrite)
        {
            var source = SeerrCaches.SourceOf(addresses, apiKey);
            lock (Gate)
            {
                if (Known.TryGetValue(source, out var last) && Clock.GetElapsedTime(last.At) < (forWrite ? GoodForWrite : GoodFor)) return Task.FromResult((true, (string?)MarkOf(last.FirstMade)));
                if (Looks.TryGetValue((source, forWrite), out var underWay)) return underWay;
                var look = ++_looks;
                // On a thread of its own: this is under the lock.
                return Looks[(source, forWrite)] = Task.Run(async () =>
                {
                    try
                    {
                        return await FirstMadeAsync(httpClientFactory, addresses, apiKey, forWrite).ConfigureAwait(false) is { } firstMade
                            ? (IsSame(source, firstMade, look), MarkOf(addresses, apiKey) ?? MarkOf(firstMade)) : default;
                    }
                    finally
                    {
                        lock (Gate) Looks.Remove((source, forWrite));
                    }
                });
            }
        }

        /// <summary>Everything kept of Seerr is forgotten: whoever has a number in hand from before that asks again whose it is.</summary>
        internal static void Forget()
        {
            Interlocked.Increment(ref _changes);
            lock (Gate) Known.Clear();
        }

        private static bool IsSame(string source, DateTimeOffset firstMade, long look)
        {
            // A look that began later has said it already: a late answer does not bring the former database back.
            bool IsLate() => Known.TryGetValue(source, out var last) && last.Look > look;
            bool same;
            lock (Gate)
            {
                same = !Known.TryGetValue(source, out var last) || firstMade == last.FirstMade;
                if (IsLate()) return same;
            }

            if (!same)
            {
                SeerrCaches.ClearAllSeerrCachesOnConfigChange();
                // The rights an open page goes by were those of the former account.
                Live.LiveState.Current.EverybodyChanged();
            }

            lock (Gate)
            {
                if (!IsLate()) Known[source] = (firstMade, look, Clock.GetTimestamp());
            }

            return same;
        }

        // Seerr lists its accounts by number, and the first cannot be deleted.
        private static async Task<DateTimeOffset?> FirstMadeAsync(IHttpClientFactory httpClientFactory, string? addresses, string? apiKey, bool forWrite)
        {
            var client = SeerrHttpHelper.CreateClient(httpClientFactory);
            client.Timeout = TimeSpan.FromSeconds(15);
            foreach (var address in SeerrAddresses.Parse(addresses, SeerrAddressSeparators.LinesAndCommas))
            {
                var uri = $"{address}/api/v1/user?take=1";
                try
                {
                    using var request = SeerrHttpHelper.BuildRequest(HttpMethod.Get, uri, apiKey ?? string.Empty);
                    if (forWrite) Infrastructure.Http.SilentServiceHandler.BeforeChange(request);
                    using var response = await client.SendAsync(request).ConfigureAwait(false);
                    var (json, error) = await SeerrHttpHelper.ReadResponseAsync(response, uri).ConfigureAwait(false);
                    if (error != null) continue;
                    using var list = JsonDocument.Parse(json!);
                    // Anything but a time is half an answer, and says nothing.
                    return list.RootElement.GetProperty("results")[0].GetProperty("createdAt").GetDateTimeOffset();
                }
                catch (Exception)
                {
                    // Whoever asks next goes to the same Seerr and says in the log what is wrong with it.
                }
            }

            return null;
        }
    }
}
