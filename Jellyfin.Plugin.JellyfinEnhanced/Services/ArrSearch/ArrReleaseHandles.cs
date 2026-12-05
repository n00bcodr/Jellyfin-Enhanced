using System.Security.Cryptography;
using Jellyfin.Plugin.JellyfinEnhanced.Model.Arr;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch;

internal sealed class ArrReleaseHandles(TimeProvider clock)
{
    internal const int MaxRows = 2000;
    internal const int MaxListings = 16;
    private static readonly TimeSpan Ttl = TimeSpan.FromMinutes(30);

    private readonly object _gate = new();
    private readonly LinkedList<Listing> _listings = new();

    public bool TryStore(ArrResolvedItem item, ArrInstance instance, long generation, List<ArrReleaseRow> releases)
    {
        lock (_gate)
        {
            if (generation != ArrInstanceConfiguration.Generation)
                return false;
            var now = clock.GetUtcNow();
            Prune(now, generation);
            var rows = new Dictionary<string, Entry>(StringComparer.Ordinal);
            var urlHash = ArrInstanceConfiguration.Hash(instance.Url);
            foreach (var release in releases)
            {
                var key = Convert.ToBase64String(RandomNumberGenerator.GetBytes(16))
                    .TrimEnd('=').Replace('+', '-').Replace('/', '_');
                rows.Add(key, new(item.ItemId, instance.Name, item.Service, generation, urlHash, release.Guid, release.IndexerId));
                release.Dto.Key = key;
            }
            _listings.AddFirst(new Listing(generation, now + Ttl, rows));
            if (_listings.Count > MaxListings)
                _listings.RemoveLast();
            return true;
        }
    }

    public Entry? Get(string key, long generation)
    {
        if (key.Length != 22)
            return null;

        lock (_gate)
        {
            if (generation != ArrInstanceConfiguration.Generation)
                return null;
            Prune(clock.GetUtcNow(), generation);
            for (var listing = _listings.First; listing != null; listing = listing.Next)
            {
                if (!listing.Value.Rows.TryGetValue(key, out var entry))
                    continue;
                _listings.Remove(listing);
                _listings.AddFirst(listing);
                return entry;
            }
            return null;
        }
    }

    private void Prune(DateTimeOffset now, long generation)
    {
        for (var listing = _listings.First; listing != null;)
        {
            var next = listing.Next;
            if (listing.Value.Expires <= now || listing.Value.Generation < generation)
                _listings.Remove(listing);
            listing = next;
        }
    }

    private sealed record Listing(long Generation, DateTimeOffset Expires, Dictionary<string, Entry> Rows);
    internal sealed record Entry(Guid ItemId, string InstanceName, string Service, long Generation, string UrlHash, string Guid, int IndexerId);
}
