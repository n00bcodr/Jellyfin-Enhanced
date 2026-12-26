using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using MediaBrowser.Controller.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>MDBList enrichment, isolated from the media stream and status cache builders.</summary>
    public partial class TagCacheService
    {
        private readonly MdblistService? _mdblistService;

        /// <summary>Availability only; the configured key never enters client metadata or cache keys.</summary>
        internal static bool SourceRatingsConfigured => !string.IsNullOrWhiteSpace(JellyfinEnhanced.Instance?.Configuration.MdblistApiKey);

        /// <summary>Drop stale source facts after a key is removed, without mutating shared metadata.</summary>
        internal static TagCacheEntry ApplySourceRatingAvailability(TagCacheEntry entry)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            var hideRatings = !SourceRatingsConfigured && entry.Ratings != null;
            var hideAwards = config?.AwardsTagsEnabled != true && entry.Awards != null;
            // A removed Leaving soon source retires its facts before the next publish.
            var hideLeaving = entry.Leaving != null && !LeavingSoonSources.Configured(config);
            if (!hideRatings && !hideAwards && !hideLeaving) return entry;
            var copy = entry.Clone();
            if (hideRatings) copy.Ratings = null;
            if (hideAwards) copy.Awards = null;
            if (hideLeaving) copy.Leaving = null;
            return copy;
        }

        /// <summary>Publish a key-availability transition using existing MDBList data, without network I/O.</summary>
        internal void RefreshRatingSourceAvailability()
        {
            _rebuildLock.Wait();
            try { RefreshSourceRatings(); }
            finally { _rebuildLock.Release(); }
        }

        /// <summary>Cache-only projection for batch DTOs, cache builds and native posters. Children use the series.</summary>
        public TagSourceRatings? GetSourceRatings(BaseItem item)
        {
            if (_mdblistService == null || string.IsNullOrWhiteSpace(JellyfinEnhanced.Instance?.Configuration.MdblistApiKey)) return null;
            if (item is MediaBrowser.Controller.Entities.TV.Season or MediaBrowser.Controller.Entities.TV.Episode)
                item = GetParentSeries(item) ?? item;
            if (item is not (MediaBrowser.Controller.Entities.Movies.Movie or MediaBrowser.Controller.Entities.TV.Series)) return null;
            var id = item.ProviderIds?.TryGetValue("Tmdb", out var tmdb) == true ? tmdb : null;
            return id == null ? null : TagSourceRatings.FromMdblist(_mdblistService.GetCachedEntry(item is MediaBrowser.Controller.Entities.TV.Series ? "tv" : "movie", id));
        }

        private static readonly TimeSpan SourceRatingDemandTtl = TimeSpan.FromMinutes(1);
        private long _userSourceRatingDemandCheckedTicks;
        private volatile bool _userSourceRatingDemand;
        private int _userSourceRatingDemandScans;

        /// <summary>How many times the users' settings were read for the demand check (tests).</summary>
        internal int UserSourceRatingDemandScans => Volatile.Read(ref _userSourceRatingDemandScans);

        private static bool NamesSource(string[]? sources) => RatingSourceSettings.NormalizeSources(sources)?.Any(id => id is not ("community" or "critic")) == true;

        /// <summary>
        /// Only named-source consumers may trigger upstream enrichment; legacy scores remain cache-only.
        /// The key and the administrator's choice are read live; whether any user names a source is
        /// re-read at most once a minute, and at once after a user's save or a reset
        /// (<see cref="OnRatingSourceSettingsChanged"/>), so hot paths never read every settings file.
        /// </summary>
        private bool HasSourceRatingDemand()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !SourceRatingsConfigured) return false;
            if (config.RatingTagsEnabled && NamesSource(config.RatingTagsSources)) return true;
            var now = DateTime.UtcNow.Ticks;
            if (now - Interlocked.Read(ref _userSourceRatingDemandCheckedTicks) < SourceRatingDemandTtl.Ticks) return _userSourceRatingDemand;
            _userSourceRatingDemand = ComputeUserSourceRatingDemand(readAgain: true);
            Interlocked.Exchange(ref _userSourceRatingDemandCheckedTicks, now);
            return _userSourceRatingDemand;
        }

        private bool ComputeUserSourceRatingDemand(bool readAgain)
        {
            Interlocked.Increment(ref _userSourceRatingDemandScans);
            return AnyUserShows(ShownTags.NamedRatings, readAgain);
        }

        /// <summary>
        /// A user saved Rating Tags settings, or every user's settings were reset: re-check who names a source now. The
        /// first who does has the scores looked up at once.
        /// </summary>
        internal void OnRatingSourceSettingsChanged()
        {
            var before = _userSourceRatingDemand;
            _userSourceRatingDemand = ComputeUserSourceRatingDemand(readAgain: false);
            Interlocked.Exchange(ref _userSourceRatingDemandCheckedTicks, DateTime.UtcNow.Ticks);
            if (_userSourceRatingDemand && !before && SourceRatingsConfigured) QueueSourceRatings();
        }

        /// <summary>
        /// Which named-source scores a configuration by itself asks MDBList for: with which key, and whether the
        /// administrator's own choice names a source. Another answer after a save has them looked up or removed.
        /// </summary>
        /// <param name="config">The configuration.</param>
        /// <returns>Something to compare.</returns>
        internal static (string? Key, bool Named) RatingSourceDemand(PluginConfiguration config)
            => string.IsNullOrWhiteSpace(config.MdblistApiKey) ? (null, false)
                : (config.MdblistApiKey, config.RatingTagsEnabled && NamesSource(config.RatingTagsSources));

        /// <summary>Warm only accessible request items, deduplicating children by series. Used without the bulk cache too.</summary>
        public void WarmSourceRatingsForItems(IEnumerable<BaseItem> items, CancellationToken cancellationToken)
            => WarmSourceRatingsAsync(items, cancellationToken).GetAwaiter().GetResult();

        private Task WarmSourceRatingsAsync(IEnumerable<BaseItem> items, CancellationToken cancellationToken, Action? batchesStored = null)
            => _mdblistService == null || !HasSourceRatingDemand() ? Task.CompletedTask
                : _mdblistService.WarmTagRatingsAsync(RatingTitles(items), cancellationToken, JellyfinEnhanced.Instance!.Configuration.MdblistFetchReserve, batchesStored: batchesStored);

        /// <summary>How long a tag-data request waits for its titles' MDBList scores before answering with the cached ones.</summary>
        internal TimeSpan RequestRatingWait { get; set; } = TimeSpan.FromSeconds(2);

        /// <summary>How long of that is for the titles MDBList's batches left out: one or two are looked up by then, a long row is not.</summary>
        internal TimeSpan RequestLookupWait { get; set; } = TimeSpan.FromMilliseconds(500);

        /// <summary>
        /// The tag-data path: warm the request's titles, but answer after at most
        /// <see cref="RequestRatingWait"/> (or when the request ends) with the scores
        /// cached by then, and <see cref="RequestLookupWait"/> after MDBList's batches are in: the titles they left out are
        /// looked up one by one and are pending meanwhile (<see cref="SourceRatingsPending"/>). A slow or failing MDBList never holds back the item's other
        /// facts; the fetch carries on in the background, so the next request (or the
        /// server cache's delta) has the scores.
        /// </summary>
        public async Task WarmSourceRatingsForRequestAsync(IEnumerable<BaseItem> items, CancellationToken requestAborted)
        {
            var service = _mdblistService;
            if (service == null || !HasSourceRatingDemand()) return;
            var batches = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var warm = service.WarmTagRatingsAsync(RatingTitles(items), CancellationToken.None, JellyfinEnhanced.Instance!.Configuration.MdblistFetchReserve, batchesStored: batches.SetResult);
            try
            {
                var began = Stopwatch.GetTimestamp();
                await Task.WhenAny(warm, batches.Task).Unwrap().WaitAsync(RequestRatingWait, requestAborted).ConfigureAwait(false);
                var left = Math.Clamp((RequestRatingWait - Stopwatch.GetElapsedTime(began)).TotalMilliseconds, 0, RequestLookupWait.TotalMilliseconds);
                await warm.WaitAsync(TimeSpan.FromMilliseconds(left), requestAborted).ConfigureAwait(false);
                return;
            }
            catch (Exception ex) when (ex is TimeoutException or OperationCanceledException) { /* time is up, or the request ended: the fetch goes on */ }
            catch (Exception ex)
            {
                _logger.Warning($"[TagCache] MDBList scores for a tag-data request failed: {ex.Message}");
                return;
            }
            _ = warm.ContinueWith(t => _logger.Warning($"[TagCache] Background MDBList scores for a tag-data request failed: {t.Exception?.InnerException?.Message}"),
                CancellationToken.None, TaskContinuationOptions.OnlyOnFaulted, TaskScheduler.Default);
        }

        /// <summary>
        /// Whether the named-source scores <paramref name="item"/> shows are still being fetched: someone
        /// names a source, the title (or its series) has a TMDB id, and MDBList has no current answer for it.
        /// A tag-data answer says so, so a browser keeps that answer only briefly and asks again.
        /// </summary>
        public bool SourceRatingsPending(BaseItem item)
        {
            var service = _mdblistService;
            if (service == null || !HasSourceRatingDemand()
                || string.IsNullOrWhiteSpace(JellyfinEnhanced.Instance?.Configuration.MdblistApiKey)) return false;
            var owner = RatingOwner(item);
            var id = owner == null ? null : RatingTmdbId(owner);
            return id != null && service.NeedsFetch(owner is MediaBrowser.Controller.Entities.TV.Series ? "tv" : "movie", id);
        }

        /// <summary>
        /// When a browser should ask again for <paramref name="item"/>'s named-source scores (Unix ms): a
        /// minute from now while they are still being fetched or are due, else when MDBList's answer for the
        /// title stops being current (its found/missing lifetime, or the retry time after a failure, with any
        /// last good scores kept meanwhile). Null when no named source is in use or the title has no TMDB id.
        /// </summary>
        public long? SourceRatingsRefreshAt(BaseItem item)
        {
            var service = _mdblistService;
            if (service == null || !HasSourceRatingDemand()
                || string.IsNullOrWhiteSpace(JellyfinEnhanced.Instance?.Configuration.MdblistApiKey)) return null;
            var owner = RatingOwner(item);
            var id = owner == null ? null : RatingTmdbId(owner);
            if (id == null) return null;
            var type = owner is MediaBrowser.Controller.Entities.TV.Series ? "tv" : "movie";
            var soon = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + (long)PendingRatingRetry.TotalMilliseconds;
            return service.NeedsFetch(type, id) ? soon : Math.Max(service.RefreshAtUnixMs(type, id) ?? soon, soon);
        }

        /// <summary>How soon a browser asks again for scores still on their way.</summary>
        internal static readonly TimeSpan PendingRatingRetry = TimeSpan.FromMinutes(1);

        private (string MediaType, string Id)[] RatingTitles(IEnumerable<BaseItem> items) => items.Select(RatingOwner).OfType<BaseItem>()
            .Select(item => (MediaType: item is MediaBrowser.Controller.Entities.TV.Series ? "tv" : "movie", Id: RatingTmdbId(item)))
            .Where(title => title.Id != null)
            .Select(title => (title.MediaType, Id: title.Id!)).Distinct().ToArray();

        /// <summary>The movie or series whose MDBList scores an item shows (children use their series), or null.</summary>
        private BaseItem? RatingOwner(BaseItem item)
        {
            var owner = item is MediaBrowser.Controller.Entities.TV.Season or MediaBrowser.Controller.Entities.TV.Episode ? GetParentSeries(item) ?? item : item;
            return owner is MediaBrowser.Controller.Entities.Movies.Movie or MediaBrowser.Controller.Entities.TV.Series ? owner : null;
        }

        private static string? RatingTmdbId(BaseItem owner)
            => owner.ProviderIds?.TryGetValue("Tmdb", out var id) == true && Shared.Tmdb.TmdbId.IsUsable(id) ? id : null;

        // With the scores each had when it was queued, which is what its poster was drawn with.
        private readonly ConcurrentDictionary<Guid, (BaseItem Owner, TagSourceRatings? Before)> _pendingRatingOwners = new();
        private readonly object _ratingWarmLock = new();
        private Task _ratingWarmQueue = Task.CompletedTask;
        private Task _ratingLookups = Task.CompletedTask;
        private int _ratingWarmQueued;

        /// <summary>How long owners queued by on-demand builds gather before their background warm runs.</summary>
        internal TimeSpan RatingWarmDelay { get; set; } = TimeSpan.FromSeconds(2);

        /// <summary>The background rating warms queued so far, with their single lookups (tests).</summary>
        internal Task RatingWarmQueue
        {
            get
            {
                lock (_ratingWarmLock) return WithLookupsAsync(_ratingWarmQueue);

                async Task WithLookupsAsync(Task queue)
                {
                    await queue.ConfigureAwait(false);
                    Task lookups;
                    lock (_ratingWarmLock) lookups = _ratingLookups;
                    await lookups.ConfigureAwait(false);
                }
            }
        }

        /// <summary>Raised after a background warm with the ids of the movies and series whose scores changed.</summary>
        internal event Action<IReadOnlyCollection<Guid>>? SourceRatingsWarmed;

        /// <summary>
        /// On-demand builds (native posters): never wait on MDBList during the
        /// request. Owners whose scores are due are queued, and one background
        /// warm runs after <see cref="RatingWarmDelay"/> in MDBList's bounded
        /// batches (same reserve and pacing); <see cref="SourceRatingsWarmed"/>
        /// then lets the native memo rebuild the owners whose scores changed.
        /// The poster meanwhile draws the scores already cached.
        /// </summary>
        public void QueueSourceRatingWarm(IEnumerable<BaseItem> items)
        {
            var service = _mdblistService;
            if (service == null || _disposed || !HasSourceRatingDemand()) return;
            foreach (var item in items)
            {
                var owner = RatingOwner(item);
                var id = owner == null ? null : RatingTmdbId(owner);
                if (owner == null || id == null || _pendingRatingOwners.ContainsKey(owner.Id)
                    || !service.NeedsFetch(owner is MediaBrowser.Controller.Entities.TV.Series ? "tv" : "movie", id)) continue;
                _pendingRatingOwners.TryAdd(owner.Id, (owner, GetSourceRatings(owner)));
            }

            if (_pendingRatingOwners.IsEmpty || Interlocked.Exchange(ref _ratingWarmQueued, 1) == 1) return;
            lock (_ratingWarmLock)
            {
                _ratingWarmQueue = _ratingWarmQueue.ContinueWith(_ => RunQueuedRatingWarmAsync(), CancellationToken.None, TaskContinuationOptions.None, TaskScheduler.Default).Unwrap();
            }
        }

        private async Task RunQueuedRatingWarmAsync()
        {
            try
            {
                await Task.Delay(RatingWarmDelay).ConfigureAwait(false);
                // Reset before taking the owners: one queued after this starts its own run.
                Volatile.Write(ref _ratingWarmQueued, 0);
                var owners = new Dictionary<BaseItem, TagSourceRatings?>();
                foreach (var id in _pendingRatingOwners.Keys)
                {
                    if (_pendingRatingOwners.TryRemove(id, out var owner)) owners[owner.Owner] = owner.Before;
                }

                if (owners.Count == 0 || _disposed) return;
                // The scores of the batches at once, and the next page after them; those of the titles they left out later.
                var batches = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                var warm = WarmAsync();
                lock (_ratingWarmLock) _ratingLookups = _ratingLookups.IsCompleted ? warm : Task.WhenAll(_ratingLookups, warm);
                await Task.WhenAny(batches.Task, warm).ConfigureAwait(false);

                async Task WarmAsync()
                {
                    try
                    {
                        await WarmSourceRatingsAsync(owners.Keys, CancellationToken.None, () =>
                        {
                            TellOfWarmedRatings(owners);
                            batches.SetResult();
                        }).ConfigureAwait(false);
                        TellOfWarmedRatings(owners);
                    }
                    catch (Exception ex)
                    {
                        _logger.Debug($"[MDBList] Background rating warm failed: {ex.Message}");
                    }
                }
            }
            catch (Exception ex)
            {
                _logger.Debug($"[MDBList] Background rating warm failed: {ex.Message}");
            }
        }

        /// <summary>Says which of these titles have other scores than when it was last said.</summary>
        private void TellOfWarmedRatings(Dictionary<BaseItem, TagSourceRatings?> owners)
        {
            var changed = new List<Guid>();
            foreach (var (item, before) in owners.ToArray())
            {
                var ratings = GetSourceRatings(item);
                // A poster that asked for one of them again meanwhile was drawn before this is said, and needs no second word.
                if (_pendingRatingOwners.TryGetValue(item.Id, out var again)) _pendingRatingOwners.TryUpdate(item.Id, again with { Before = ratings }, again);
                if (ratings == before) continue;
                owners[item] = ratings;
                changed.Add(item.Id);
            }

            if (changed.Count > 0) SourceRatingsWarmed?.Invoke(changed);
        }

        /// <summary>
        /// Warm one batch's MDBList scores and logos before its entries are
        /// rebuilt (the monitor's flush, due Status containers): one MDBList
        /// request per 150 titles and one bounded logo wait for the whole batch,
        /// instead of a request and a wait per item.
        /// </summary>
        private void WarmForRebuild(IEnumerable<Guid> ids)
        {
            // No demand (the default: no key or named source, no logos): resolving the
            // ids here would only repeat the rebuild's own lookups.
            if (!HasRebuildWarmDemand()) return;
            BaseItem[] items;
            try
            {
                items = ids.Select(id => _libraryManager.GetItemById<BaseItem>(id)).OfType<BaseItem>()
                    .Where(item => TaggableTypes.Contains(item.GetBaseItemKind()) && !IsInExcludedLibrary(item)).ToArray();
            }
            catch (Exception ex)
            {
                // The rebuild asks for each of them by itself, and tries the ones it cannot read again.
                _logger.Warning($"[TagCache] Failed to read the changed items before fetching their scores and logos: {ex.Message}");
                return;
            }

            if (items.Length == 0) return;
            try
            {
                WarmSourceRatingsForItems(items, CancellationToken.None);
            }
            catch (Exception ex)
            {
                _logger.Warning($"[TagCache] Warming MDBList scores for {items.Length} changed items failed: {ex.Message}");
            }

            WarmLogosForItemsAsync(items, CancellationToken.None).GetAwaiter().GetResult(); // on the rebuild's own thread
        }

        /// <summary>True when <see cref="WarmForRebuild"/> has anything to fetch: MDBList named-source demand, or a logo warm that can fetch.</summary>
        private bool HasRebuildWarmDemand()
            => (_mdblistService != null && HasSourceRatingDemand()) || LogoWarmPossible(JellyfinEnhanced.Instance?.Configuration);

        /// <summary>Reuse MDBList's bounded batches, seven-day TTL, pacing and quota reserve before a build.</summary>
        private void WarmSourceRatings(CancellationToken cancellationToken, Action? batchesStored = null)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (_mdblistService == null || config == null || !HasSourceRatingDemand()) return;
            MdblistRatingsFetchRunner.RunAsync(_libraryManager, _mdblistService, _logger,
                Math.Max(MdblistService.SafetyMargin, config.MdblistFetchReserve), null, cancellationToken, batchesStored).GetAwaiter().GetResult();
        }

        /// <summary>
        /// Looks up the scores and sets them on the entries of a live cache, outside the rebuild lock: those of the batches
        /// at once, those of the titles the batches left out after their single lookups.
        /// </summary>
        /// <returns>False when the cache was let go meanwhile.</returns>
        private Task<bool> WarmAndRepublishSourceRatingsAsync()
        {
            Task<bool> RepublishAsync() => RepublishWhileLiveAsync(() => RefreshSourceRatings());
            WarmSourceRatings(CancellationToken.None, () => RepublishAsync().GetAwaiter().GetResult());
            return RepublishAsync();
        }

        /// <summary>
        /// The remote lookups of a full build or reconcile (MDBList scores, logos, scene keywords), run before
        /// either takes the rebuild lock: on a large library they take an hour or more. Only applying their
        /// answers needs the lock, so item updates, the other tag refreshes and configuration saves never wait
        /// behind the network.
        /// </summary>
        private void WarmRemoteFacts(CancellationToken cancellationToken)
        {
            WarmSourceRatings(cancellationToken);
            WarmLogos(cancellationToken);
            WarmScenes(cancellationToken);
        }

        /// <summary>
        /// A details-page lookup changed one title's MDBList scores: publish them to its entries now. Never waits:
        /// while a build or reconcile holds the lock, the next reconcile publishes them.
        /// </summary>
        internal void PublishSourceRatings(string tmdbId)
        {
            if (_disposed || !_rebuildLock.Wait(0)) return;
            try { RefreshSourceRatings(tmdbId); }
            finally { _rebuildLock.Release(); }
        }

        /// <summary>Publish changed source facts (of every title, or of one TMDB id) under the caller's rebuild lock, including the reader mutation scope. Returns whether an entry changed.</summary>
        private bool RefreshSourceRatings(string? onlyTmdbId = null)
        {
            using var writes = BeginInPlaceWrites();
            var changed = false;
            foreach (var pair in _cache)
            {
                var entry = pair.Value;
                var id = entry.Type is "Season" or "Episode" ? entry.SeriesTmdbId : entry.TmdbId;
                if (onlyTmdbId != null && id != onlyTmdbId) continue;
                var ratings = entry.Type is not ("Movie" or "Series" or "Season" or "Episode")
                    || !SourceRatingsConfigured || id == null || _mdblistService == null
                    ? null : TagSourceRatings.FromMdblist(_mdblistService.GetCachedEntry(entry.Type == "Movie" ? "movie" : "tv", id));
                if (ratings == entry.Ratings) continue;
                var updated = entry.Clone();
                updated.Ratings = ratings;
                updated.LastUpdated = NextStamp();
                RaiseMaxLastUpdated(updated.LastUpdated);
                StoreEntry(pair.Key, updated);
                changed = true;
            }
            if (!changed) return false;
            // Changed entries reach clients as a delta (their LastUpdated); only removals and rebuild swaps change the version.
            TouchLastModified();
            ScheduleDebouncedSave();
            return true;
        }
    }
}
