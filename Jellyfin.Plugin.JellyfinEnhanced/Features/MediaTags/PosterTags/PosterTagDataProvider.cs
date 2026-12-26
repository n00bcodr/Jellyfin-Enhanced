using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Http;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags
{
    /// <summary>The tag data one poster is drawn from, already Spoiler Guard–stripped for its viewer.</summary>
    /// <param name="Entry">The (possibly stripped) tag-cache entry.</param>
    /// <param name="DataKey">Hash of everything here that can change the drawing (entry content and review data).</param>
    /// <param name="SpoilerStripped">True when Spoiler Guard removed something for this viewer.</param>
    /// <param name="Reviews">The viewer's user-review chip data.</param>
    public sealed record PosterTagRenderData(TagCacheEntry Entry, string DataKey, bool SpoilerStripped, PosterTagReviewSummary Reviews);

    /// <summary>
    /// The live tag data a variant token's data hash is checked against, kept so the composite is drawn from
    /// exactly the data that was validated (not from a re-read that may already have changed).
    /// </summary>
    /// <param name="Entry">The live, unstripped tag-cache entry.</param>
    /// <param name="Reviews">The viewer's user-review chip data for it.</param>
    /// <param name="PinnedHash">The 6-hex data hash a token pins for this data (never <see cref="PosterTagVariantToken.WeakDataHash"/>).</param>
    public sealed record PosterTagDataSnapshot(TagCacheEntry Entry, PosterTagReviewSummary Reviews, string PinnedHash);

    // Where native poster tags gets an item's tag data — the same data the web
    // overlays draw from with the server tag cache on (renderFromServerCache):
    //
    //   1. the live TagCacheService entry (one dictionary read), else
    //   2. an on-demand build with the cache's own derivation (cache off, or a
    //      new item the cache has not flushed yet), memoized because a
    //      Series/Season build scans every episode. Concurrency is bounded and
    //      identical builds are coalesced. Item events evict the memo for the
    //      item and its season/series.
    //
    // then Spoiler Guard's per-user strip (SpoilerTagDataStripper, the code
    // GET /tag-cache uses) and the user-review chip numbers.
    //
    // Visibility (library access, parental rating) is NOT decided here: callers
    // must only pass items they resolved with GetItemById<BaseItem>(id, user).
    public sealed class PosterTagDataProvider : IDisposable
    {
        private const int MaxMemoEntries = 4096;
        private static readonly TimeSpan MemoTtl = TimeSpan.FromMinutes(15);
        // A build that failed is tried again sooner, but not by every poster request.
        private static readonly TimeSpan FailedMemoTtl = TimeSpan.FromMinutes(1);
        private static readonly TimeSpan BuildWait = TimeSpan.FromSeconds(20);

        // Entries are replaced, never mutated (TagCacheEntry contract), so the
        // instance is a valid memo key for its content hash.
        private static readonly ConditionalWeakTable<TagCacheEntry, string> ContentHashes = new();

        // CustomTags: the Custom rule match fingerprint the entry's matches were made under.
        private sealed record MemoEntry(TagCacheEntry? Entry, DateTime BuiltAt, string CustomTags);

        private readonly TagCacheService _tagCache;
        private readonly ILibraryManager _libraryManager;
        private readonly SpoilerTagDataStripper _stripper;
        private readonly SpoilerUserResolver _spoilerResolver;
        private readonly PosterTagReviewRatings _reviews;
        private readonly Logger _logger;

        private readonly ConcurrentDictionary<Guid, MemoEntry> _memo = new();
        private readonly ConcurrentDictionary<Guid, Lazy<Task<(TagCacheEntry? Entry, string CustomTags)>>> _building = new();
        private readonly SemaphoreSlim _buildSlots = new(Math.Max(1, Environment.ProcessorCount / 2));

        // Bumped by every item event; a build that started before an event
        // (and may have read pre-change data) is returned but not memoized.
        // The bump + evictions and the check + publication each run under
        // _memoLock (short sections, never around a build), so an event can't
        // slip between a build's generation check and its write.
        private readonly object _memoLock = new();
        private long _memoGeneration;

        public PosterTagDataProvider(
            TagCacheService tagCache,
            ILibraryManager libraryManager,
            SpoilerTagDataStripper stripper,
            SpoilerUserResolver spoilerResolver,
            PosterTagReviewRatings reviews,
            Logger logger)
        {
            _tagCache = tagCache;
            _libraryManager = libraryManager;
            _stripper = stripper;
            _spoilerResolver = spoilerResolver;
            _reviews = reviews;
            _logger = logger;

            _libraryManager.ItemAdded += OnItemChanged;
            _libraryManager.ItemUpdated += OnItemChanged;
            _libraryManager.ItemRemoved += OnItemChanged;
            _tagCache.LogosWarmed += OnOwnerFactsChanged;
            _tagCache.SourceRatingsWarmed += OnOwnerFactsChanged;
            _tagCache.ScenesRefreshed += OnOwnerFactsChanged;
            _tagCache.CollectNativeScenesChanges += CollectScenesChanges;
        }

        /// <summary>
        /// The 6-hex data hash a variant token pins for an image owner, from the live tag cache entry
        /// (unstripped) and the viewer's review chip data; <see cref="PosterTagVariantToken.WeakDataHash"/>
        /// when the cache has no entry (cache off or not yet built). Cheap: no I/O.
        /// </summary>
        public string GetPinnedDataHash(Guid ownerId, JUser viewer, bool includeStatus = false)
            => GetPinnedSnapshot(ownerId, viewer, includeStatus)?.PinnedHash ?? PosterTagVariantToken.WeakDataHash;

        /// <summary>
        /// The live tag data (and the hash a token pins for it) for an image owner as <paramref name="viewer"/>
        /// sees it, or null when the tag cache has no entry (cache off or not yet built). Container quality and Custom collection matches use the memoized access set.
        /// </summary>
        public PosterTagDataSnapshot? GetPinnedSnapshot(Guid ownerId, JUser viewer, bool includeStatus = false)
        {
            if (!_tagCache.TryGetEntry(ownerId, out var entry)) return null;
            entry = _tagCache.FilterForUser(entry, ownerId, viewer, includeStatus: includeStatus);
            var reviews = _reviews.Get(entry, viewer);
            var hash = DataKey(entry, reviews).Substring(0, 6);
            // Never collide with the "not pinned" value.
            return new PosterTagDataSnapshot(entry, reviews, hash == PosterTagVariantToken.WeakDataHash ? "000001" : hash);
        }

        /// <summary>The live tag cache entry for an item, if any (no build).</summary>
        public bool TryGetCachedEntry(Guid itemId, out TagCacheEntry entry) => _tagCache.TryGetEntry(itemId, out entry);

        /// <summary>
        /// The render data for <paramref name="item"/> as <paramref name="user"/> sees it, or null when no
        /// entry exists or can be built. <paramref name="item"/> must come from a user-scoped lookup. With a
        /// <paramref name="snapshot"/> the entry and review data are taken from it (only the Spoiler Guard
        /// strip is applied), so the drawing matches the data a token was validated against.
        /// </summary>
        public async Task<PosterTagRenderData?> GetRenderDataAsync(HttpContext httpContext, BaseItem item, JUser user, PosterTagDataSnapshot? snapshot, CancellationToken cancellationToken, bool includeStatus = false)
        {
            _tagCache.QueueScenesRefresh(new[] { item });
            TagCacheEntry entry;
            if (snapshot != null)
            {
                entry = snapshot.Entry;
            }
            else if (!_tagCache.TryGetEntry(item.Id, out entry))
            {
                var built = await GetOrBuildAsync(item, cancellationToken).ConfigureAwait(false);
                if (built == null) return null;
                entry = built;
            }

            // A snapshot is already what the viewer sees; reading more now would draw what its token was not made for.
            entry = _tagCache.FilterForUser(TagCacheService.ApplySourceRatingAvailability(entry), item.Id, user, snapshot == null ? item : null, includeStatus);
            var stripped = false;
            var policy = CreateSpoilerPolicy(httpContext, user);
            if (policy != null)
            {
                entry = _stripper.StripEntry(policy, user, item, entry, out stripped);
            }

            // Reviews key on TmdbId and Type, which the strip never touches, so
            // the snapshot's chip (computed on the unstripped entry) is the same.
            var reviews = snapshot?.Reviews ?? _reviews.Get(entry, user);
            return new PosterTagRenderData(entry, DataKey(entry, reviews), stripped, reviews);
        }

        public void Dispose()
        {
            _libraryManager.ItemAdded -= OnItemChanged;
            _libraryManager.ItemUpdated -= OnItemChanged;
            _libraryManager.ItemRemoved -= OnItemChanged;
            _tagCache.LogosWarmed -= OnOwnerFactsChanged;
            _tagCache.SourceRatingsWarmed -= OnOwnerFactsChanged;
            _tagCache.ScenesRefreshed -= OnOwnerFactsChanged;
            _tagCache.CollectNativeScenesChanges -= CollectScenesChanges;
        }

        /// <summary>SHA-256 (hex) of an entry's content, ignoring its build timestamp. Memoized per instance.</summary>
        public static string ContentHash(TagCacheEntry entry)
            => ContentHashes.GetValue(entry, static e =>
            {
                var copy = e.Clone();
                copy.LastUpdated = 0;
                return Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(copy))).ToLowerInvariant();
            });

        /// <summary>
        /// Which of the entry's logo images the proxy has cached ("" without logos): a poster drawn
        /// with a name chip gets a new key once its logo image arrives.
        /// </summary>
        private static string LogoImageKey(TagCacheEntry entry)
        {
            if (entry.Logos is not { Length: > 0 } logos) return string.Empty;
            // "l1": posters drawn while the renderer refused logos past its decode cap show a name chip under a
            // key that says the logo is there; the new marker redraws every poster with logos once.
            var key = new StringBuilder("|l1:");
            foreach (var logo in logos)
            {
                key.Append(logo?.Logo is { } path && Rendering.PosterTagAssets.HasLogo(path) ? '1' : '0');
            }

            return key.ToString();
        }

        private static string DataKey(TagCacheEntry entry, PosterTagReviewSummary reviews)
        {
            var input = ContentHash(entry) + "|r:"
                + (reviews.Count?.ToString(System.Globalization.CultureInfo.InvariantCulture) ?? "-") + ":"
                + (reviews.Average?.ToString("R", System.Globalization.CultureInfo.InvariantCulture) ?? "-")
                + LogoImageKey(entry);
            return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(input))).ToLowerInvariant();
        }

        // Spoiler state comes from SpoilerUserResolver's cached lenient read (the
        // image filters' source), not the controller's strict read: the image
        // path must never quarantine files. A corrupt file reads as empty state,
        // i.e. no strip — the same outcome the endpoints reach.
        private SpoilerTagStripPolicy? CreateSpoilerPolicy(HttpContext httpContext, JUser user)
        {
            var cfg = JellyfinEnhanced.Instance?.Configuration;
            if (!SpoilerTagDataStripper.IsConfigured(cfg)) return null;
            return SpoilerTagDataStripper.CreatePolicy(cfg, _spoilerResolver.LoadUserState(httpContext, user.Id));
        }

        private async Task<TagCacheEntry?> GetOrBuildAsync(BaseItem item, CancellationToken cancellationToken)
        {
            var now = DateTime.UtcNow;
            if (_memo.TryGetValue(item.Id, out var memo) && now - memo.BuiltAt < (memo.Entry == null ? FailedMemoTtl : MemoTtl))
                return CurrentCustomTags(item, memo.Entry, memo.CustomTags);

            var mine = new Lazy<Task<(TagCacheEntry? Entry, string CustomTags)>>(() => BuildAsync(item), LazyThreadSafetyMode.ExecutionAndPublication);
            var leader = _building.GetOrAdd(item.Id, mine);
            var task = leader.Value;
            if (ReferenceEquals(leader, mine))
            {
                _ = task.ContinueWith(
                    _ => _building.TryRemove(new KeyValuePair<Guid, Lazy<Task<(TagCacheEntry? Entry, string CustomTags)>>>(item.Id, mine)),
                    CancellationToken.None,
                    TaskContinuationOptions.ExecuteSynchronously,
                    TaskScheduler.Default);
            }

            var built = await task.WaitAsync(cancellationToken).ConfigureAwait(false);
            // A build that started before a Custom rule edit matched under the old rules.
            return CurrentCustomTags(item, built.Entry, built.CustomTags);
        }

        // Custom rule edits raise no item event, and with the server tag cache off nothing
        // re-matches entries: an entry matched under other rules is matched again (tags
        // only, no media reads) and the memo keeps the re-matched entry. Label and icon
        // edits leave the fingerprint, and the entry, as they are.
        private TagCacheEntry? CurrentCustomTags(BaseItem item, TagCacheEntry? entry, string matchedUnder)
        {
            var fingerprint = _tagCache.CustomTagMatchFingerprint;
            if (entry == null || matchedUnder == fingerprint) return entry;
            var current = _tagCache.RematchCustomTags(item, entry);
            if (current == null) return entry; // not known now: the next read matches it again
            lock (_memoLock)
            {
                if (_memo.TryGetValue(item.Id, out var memo) && ReferenceEquals(memo.Entry, entry))
                    _memo[item.Id] = memo with { Entry = current, CustomTags = fingerprint };
            }

            return current;
        }

        // Runs detached from any one request (a waiter leaving must not cancel
        // the build the others are waiting for).
        private async Task<(TagCacheEntry? Entry, string CustomTags)> BuildAsync(BaseItem item)
        {
            if (!await _buildSlots.WaitAsync(BuildWait).ConfigureAwait(false))
            {
                _logger.Debug($"Native poster tags: tag data build for {item.Id} timed out waiting for a slot.");
                return (null, string.Empty);
            }

            try
            {
                var generation = Interlocked.Read(ref _memoGeneration);
                // Read before the build: a rule edit during it leaves this stale, so the read re-matches.
                var customTags = _tagCache.CustomTagMatchFingerprint;
                var entry = await Task.Run(() => _tagCache.BuildEntryOnDemand(item)).ConfigureAwait(false);
                lock (_memoLock)
                {
                    // A refresh may finish before this build has a live snapshot to compare.
                    // Unknown (null) facts must also be rechecked before publication.
                    if (generation == _memoGeneration && ScenesAreCurrent(item.Id, entry))
                    {
                        if (_memo.Count >= MaxMemoEntries) TrimMemo();
                        _memo[item.Id] = new MemoEntry(entry, DateTime.UtcNow, customTags);
                    }
                }

                return (entry, customTags);
            }
            catch (Exception ex)
            {
                _logger.Warning($"Native poster tags: tag data build failed for {item.Id}: {ex.Message}");
                return (null, string.Empty);
            }
            finally
            {
                _buildSlots.Release();
            }
        }

        // The memo entry itself is the baseline. Trimming, item events and rebuilds
        // therefore retire it without retaining a second, whole-history title map.
        private bool ScenesAreCurrent(Guid id, TagCacheEntry? entry)
            => entry?.Type != "Movie" || entry.Scenes == _tagCache.ReadScenes(id, entry.TmdbId);

        private void CollectScenesChanges(ISet<Guid> changedOwners)
        {
            lock (_memoLock)
            {
                foreach (var pair in _memo)
                    if (!ScenesAreCurrent(pair.Key, pair.Value.Entry)) changedOwners.Add(pair.Key);
            }
        }

        private void TrimMemo()
        {
            // Oldest quarter out; rare (only on a full memo).
            foreach (var key in _memo.OrderBy(kvp => kvp.Value.BuiltAt).Take(MaxMemoEntries / 4).Select(kvp => kvp.Key).ToList())
            {
                _memo.TryRemove(key, out _);
            }
        }

        // A background logo or MDBList score warm, or a changed Scenes projection: drop only these
        // owners and their seasons/episodes so the next request projects the new facts.
        private void OnOwnerFactsChanged(IReadOnlyCollection<Guid> owners)
        {
            if (_memo.IsEmpty && _building.IsEmpty) return;
            var seriesIds = owners.Select(id => id.ToString("N")).ToHashSet(StringComparer.OrdinalIgnoreCase);
            lock (_memoLock)
            {
                _memoGeneration++;
                foreach (var pair in _memo)
                {
                    if (owners.Contains(pair.Key) || (pair.Value.Entry?.SeriesId is { } seriesId && seriesIds.Contains(seriesId)))
                        _memo.TryRemove(pair.Key, out _);
                }
            }
        }

        // An episode change can change its season's and series' entries (quality
        // source, language union), mirroring TagCacheMonitor; a series change reaches
        // the children that inherit its scores and age rating.
        private void OnItemChanged(object? sender, ItemChangeEventArgs e)
        {
            if (e?.Item == null || (_memo.IsEmpty && _building.IsEmpty)) return;
            lock (_memoLock)
            {
                _memoGeneration++;
                _memo.TryRemove(e.Item.Id, out _);
                switch (e.Item)
                {
                    case Episode episode:
                        if (episode.SeasonId != Guid.Empty) _memo.TryRemove(episode.SeasonId, out _);
                        if (episode.SeriesId != Guid.Empty) _memo.TryRemove(episode.SeriesId, out _);
                        break;
                    case Season season:
                        if (season.SeriesId != Guid.Empty) _memo.TryRemove(season.SeriesId, out _);
                        break;
                    case Series series:
                        // Seasons and episodes copy a series' scores and age rating (TagCacheService.InheritFromSeries).
                        var seriesKey = series.Id.ToString("N");
                        foreach (var pair in _memo)
                        {
                            if (pair.Value.Entry?.SeriesId == seriesKey) _memo.TryRemove(pair.Key, out _);
                        }

                        break;
                }
            }
        }
    }
}
