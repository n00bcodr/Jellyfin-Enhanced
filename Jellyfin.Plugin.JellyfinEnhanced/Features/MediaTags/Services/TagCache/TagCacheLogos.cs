using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// The Logos tag group's data: which logos an item gets (provider, network
    /// or studio, per the administrator's mode), projected into cache entries
    /// from <see cref="TagLogoService"/>'s stored lookups and Jellyfin's studio
    /// names without network I/O, plus the bounded TMDB warming before builds,
    /// reconciles and batch lookups.
    /// </summary>
    public partial class TagCacheService
    {
        private readonly TagLogoService? _logoService;
        private static readonly TimeSpan LogoDemandTtl = TimeSpan.FromMinutes(1);
        private long _logoDemandCheckedTicks;
        private volatile bool _logoDemand;
        private string _logoFingerprint = string.Empty;
        private Task _logoRefreshQueue = Task.CompletedTask;
        private readonly object _logoRefreshLock = new();

        /// <summary>Request-path warming waits at most this long; the rest finishes in the background.</summary>
        private static readonly TimeSpan LogoRequestBudget = TimeSpan.FromSeconds(3);

        // Owners native posters found missing logo data, waiting for one background warm.
        private readonly ConcurrentDictionary<Guid, BaseItem> _pendingLogoOwners = new();
        private int _logoWarmQueued;

        /// <summary>How long owners queued by poster reads gather before their background warm runs.</summary>
        internal TimeSpan LogoWarmDelay { get; set; } = TimeSpan.FromSeconds(2);

        /// <summary>Owners waiting for the background warm (tests).</summary>
        internal int PendingLogoWarms => _pendingLogoOwners.Count;

        /// <summary>Raised after a background warm with the ids of the movies and series it warmed.</summary>
        internal event Action<IReadOnlyCollection<Guid>>? LogosWarmed;

        /// <summary>The settings refreshes and background warms queued so far (tests).</summary>
        internal Task LogoWorkQueue
        {
            get
            {
                lock (_logoRefreshLock) return _logoRefreshQueue;
            }
        }

        /// <summary>Longer names show as an initialism on text chips (web and native).</summary>
        public const int LogoTextMaxLength = 12;

        /// <summary>
        /// True while anyone can see the Logos group: the administrator's default
        /// or at least one user has it on, and a mode is not off. Re-read at most
        /// once a minute, and at once after a settings save
        /// (<see cref="OnLogoSettingsChanged"/>).
        /// </summary>
        internal bool HasLogoDemand()
        {
            var now = DateTime.UtcNow.Ticks;
            if (now - Interlocked.Read(ref _logoDemandCheckedTicks) < LogoDemandTtl.Ticks) return _logoDemand;
            _logoDemand = ComputeLogoDemand(readAgain: true);
            Interlocked.Exchange(ref _logoDemandCheckedTicks, now);
            return _logoDemand;
        }

        /// <summary>
        /// True when a logo warm can fetch anything: a lookup service, a TMDB key
        /// and someone who shows the Logos group. Without a key cards show the
        /// names Jellyfin has, so there is nothing to warm.
        /// </summary>
        [MemberNotNullWhen(true, nameof(_logoService))]
        private bool LogoWarmPossible([NotNullWhen(true)] PluginConfiguration? config)
            => _logoService != null && config != null && !string.IsNullOrWhiteSpace(config.TMDB_API_KEY) && HasLogoDemand();

        private bool ComputeLogoDemand(bool readAgain)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null) return false;
            if (LogoTagRules.MovieMode(config.LogoTagsMovieMode) == LogoTagRules.Off && LogoTagRules.SeriesMode(config.LogoTagsSeriesMode) == LogoTagRules.Off) return false;
            return config.LogoTagsEnabled || AnyUserShows(ShownTags.Logos, readAgain);
        }

        /// <summary>
        /// A user or the administrator saved settings: re-check who shows the
        /// Logos group and the administrator's logo choices, and when either
        /// changed, warm the new lookups and republish every entry's logos in the
        /// background (strictly in save order, never blocking the save).
        /// </summary>
        internal void OnLogoSettingsChanged()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null) return;
            var demand = ComputeLogoDemand(readAgain: false);
            var fingerprint = demand + "|" + LogoTagRules.Fingerprint(config);
            Interlocked.Exchange(ref _logoDemandCheckedTicks, DateTime.UtcNow.Ticks);
            var changed = fingerprint != _logoFingerprint;
            _logoDemand = demand;
            _logoFingerprint = fingerprint;
            if (!changed || _cacheReleased || !ServerModeEnabled) return;
            lock (_logoRefreshLock)
            {
                _logoRefreshQueue = _logoRefreshQueue.ContinueWith(async _ =>
                {
                    try
                    {
                        // The lookups run outside the rebuild lock (they can take minutes on
                        // a large library); only the republish needs it. A later save has a turn of its own.
                        if (ShouldAbortCacheWork || _cacheReleased || fingerprint != _logoFingerprint) return;
                        WarmLogos(CancellationToken.None);
                        await RepublishWhileLiveAsync(RefreshLogos).ConfigureAwait(false);
                    }
                    catch (Exception ex)
                    {
                        _logger.Warning($"[LogoTags] Refreshing logos after a settings change failed: {ex.Message}");
                    }
                }, CancellationToken.None, TaskContinuationOptions.None, TaskScheduler.Default).Unwrap();
            }
        }

        /// <summary>
        /// Record the logo settings the cache's entries were built with (after a
        /// disk load or a full build), so the next save only refreshes on a change.
        /// </summary>
        private void NoteLogoBaseline(bool readAgain)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null) return;
            _logoDemand = ComputeLogoDemand(readAgain);
            Interlocked.Exchange(ref _logoDemandCheckedTicks, DateTime.UtcNow.Ticks);
            _logoFingerprint = _logoDemand + "|" + LogoTagRules.Fingerprint(config);
        }

        /// <summary>The Movie or Series an item's logos come from (seasons and episodes use their series).</summary>
        private BaseItem? LogoOwner(BaseItem item, BaseItem? series)
        {
            if (item is Season or Episode) return series ?? GetParentSeries(item);
            return item is Movie or Series ? item : null;
        }

        /// <summary>The administrator's mode for a logo owner.</summary>
        private static string LogoMode(BaseItem owner, PluginConfiguration config) =>
            owner is Series ? LogoTagRules.SeriesMode(config.LogoTagsSeriesMode) : LogoTagRules.MovieMode(config.LogoTagsMovieMode);

        private static string? TmdbIdOf(BaseItem item) =>
            item.ProviderIds?.TryGetValue("Tmdb", out var id) == true && TagLogoService.IsValidId(id) ? id : null;

        /// <summary>
        /// The logos an item's cache entry and batch lookup carry, from stored
        /// lookups and Jellyfin's studio names only (no network I/O); null when
        /// nobody shows the group, the mode is off, or nothing is known.
        /// </summary>
        public TagLogo[]? GetLogos(BaseItem item, BaseItem? series = null)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !HasLogoDemand()) return null;
            var owner = LogoOwner(item, series);
            return owner == null ? null : ResolveLogos(owner, config, _logoService);
        }

        /// <summary>
        /// Provider mode: the region's flat-rate providers when a lookup has them,
        /// else (no key, no lookup yet, nothing streaming) the studio or network
        /// as in that mode. Network/studio mode: Jellyfin's studio names, each
        /// with the TMDB company/network logo of the same name when the details
        /// lookup has one; TMDB's own list when Jellyfin has no studios.
        /// </summary>
        internal static TagLogo[]? ResolveLogos(BaseItem owner, PluginConfiguration config, TagLogoService? logos)
        {
            var mode = LogoMode(owner, config);
            if (mode == LogoTagRules.Off) return null;
            var max = LogoTagRules.Max(config.LogoTagsMaxLogos);
            var mediaType = owner is Series ? "tv" : "movie";
            var tmdbId = TmdbIdOf(owner);
            var region = LogoTagRules.Region(config);
            if (mode == LogoTagRules.Provider && tmdbId != null && logos != null
                && logos.TryGet(mediaType, tmdbId, TagLogoService.LookupKind.Providers, region, out var providers) && providers.Items.Length > 0)
            {
                return providers.Items.Take(max).Select(p => new TagLogo { Kind = LogoTagRules.Provider, Name = p.Name, Logo = p.Logo }).ToArray();
            }

            var kind = owner is Series ? LogoTagRules.Network : LogoTagRules.Studio;
            TagLogoService.LogoRef[] known = Array.Empty<TagLogoService.LogoRef>();
            if (tmdbId != null && logos != null && logos.TryGet(mediaType, tmdbId, TagLogoService.LookupKind.Details, region, out var details)) known = details.Items;
            var names = (owner.Studios ?? Array.Empty<string>()).Where(n => !string.IsNullOrWhiteSpace(n)).Select(n => n.Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase).Take(max).ToArray();
            var result = names.Length > 0
                ? names.Select(name => new TagLogo { Kind = kind, Name = name, Logo = known.FirstOrDefault(k => SameName(k.Name, name))?.Logo }).ToArray()
                : known.Take(max).Select(k => new TagLogo { Kind = kind, Name = k.Name, Logo = k.Logo }).ToArray();
            return result.Length > 0 ? result : null;
        }

        /// <summary>Studio names compare without case, spaces or punctuation ("Warner Bros." = "Warner Bros").</summary>
        internal static bool SameName(string a, string b)
        {
            static string Key(string s) => new string(s.Where(char.IsLetterOrDigit).Select(char.ToLowerInvariant).ToArray());
            return Key(a) == Key(b);
        }

        /// <summary>The lookups an owner needs: providers in provider mode, details otherwise (and when no provider streams it).</summary>
        private IEnumerable<(string MediaType, string TmdbId, TagLogoService.LookupKind Kind)> LogoLookups(BaseItem owner, PluginConfiguration config, bool fallbackPass)
        {
            var tmdbId = TmdbIdOf(owner);
            var mode = LogoMode(owner, config);
            if (tmdbId == null || mode == LogoTagRules.Off) yield break;
            var mediaType = owner is Series ? "tv" : "movie";
            if (mode != LogoTagRules.Provider)
            {
                yield return (mediaType, tmdbId, TagLogoService.LookupKind.Details);
                yield break;
            }

            if (!fallbackPass)
            {
                yield return (mediaType, tmdbId, TagLogoService.LookupKind.Providers);
            }
            else if (_logoService != null && _logoService.TryGet(mediaType, tmdbId, TagLogoService.LookupKind.Providers, LogoTagRules.Region(config), out var providers)
                && !providers.Failed && providers.Items.Length == 0)
            {
                yield return (mediaType, tmdbId, TagLogoService.LookupKind.Details);
            }
        }

        /// <summary>
        /// Warm the lookups and logo images of these owners (two passes: providers,
        /// then details for titles nothing streams). No key, no demand: nothing.
        /// </summary>
        private async Task WarmLogoOwnersAsync(IReadOnlyCollection<BaseItem> owners, CancellationToken cancellationToken)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (owners.Count == 0 || !LogoWarmPossible(config)) return;
            var region = LogoTagRules.Region(config);
            await _logoService.WarmAsync(config.TMDB_API_KEY, owners.SelectMany(o => LogoLookups(o, config, false)), region, cancellationToken).ConfigureAwait(false);
            await _logoService.WarmAsync(config.TMDB_API_KEY, owners.SelectMany(o => LogoLookups(o, config, true)), region, cancellationToken).ConfigureAwait(false);
            var paths = owners.SelectMany(o => ResolveLogos(o, config, _logoService) ?? Array.Empty<TagLogo>()).Select(l => l.Logo);
            await _logoService.WarmImagesAsync(paths, cancellationToken).ConfigureAwait(false);
        }

        /// <summary>
        /// Batch lookups and single-item rebuilds: warm the requested items'
        /// owners, waiting at most <see cref="LogoRequestBudget"/> (the rest
        /// completes in the background and reaches later requests).
        /// </summary>
        public async Task WarmLogosForItemsAsync(IEnumerable<BaseItem> items, CancellationToken cancellationToken)
        {
            if (!LogoWarmPossible(JellyfinEnhanced.Instance?.Configuration)) return;
            var owners = items.Select(item => LogoOwner(item, null)).Where(o => o != null).Select(o => o!)
                .GroupBy(o => o.Id).Select(g => g.First()).ToArray();
            if (owners.Length == 0) return;
            try
            {
                await WarmLogoOwnersAsync(owners, CancellationToken.None).WaitAsync(LogoRequestBudget, cancellationToken).ConfigureAwait(false);
            }
            catch (TimeoutException)
            {
                // The rest reaches later requests.
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                // The caller went away; the warm continues for the next request.
            }
            catch (Exception ex)
            {
                _logger.Debug($"[LogoTags] Warming logos failed: {ex.Message}");
            }
        }

        /// <summary>
        /// Native poster reads: never warm during the request. The items'
        /// owners whose lookups are due or whose logo image is not cached are
        /// queued, and one background warm runs after <see cref="LogoWarmDelay"/>
        /// on the logo work queue (behind settings refreshes), within the lookup
        /// service's concurrency and rate limits. The poster meanwhile draws what
        /// is stored: a name chip, or no chip.
        /// </summary>
        public void QueueLogoWarm(IEnumerable<BaseItem> items)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (_disposed || !LogoWarmPossible(config)) return;
            var region = LogoTagRules.Region(config);
            foreach (var item in items)
            {
                var owner = LogoOwner(item, null);
                if (owner == null || _pendingLogoOwners.ContainsKey(owner.Id) || !NeedsLogoWarm(owner, config, region)) continue;
                _pendingLogoOwners.TryAdd(owner.Id, owner);
            }

            if (_pendingLogoOwners.IsEmpty || Interlocked.Exchange(ref _logoWarmQueued, 1) == 1) return;
            lock (_logoRefreshLock)
            {
                _logoRefreshQueue = _logoRefreshQueue.ContinueWith(_ => RunQueuedLogoWarmAsync(), CancellationToken.None, TaskContinuationOptions.None, TaskScheduler.Default).Unwrap();
            }
        }

        /// <summary>True when an owner has a due lookup, or a stored logo whose image is not cached.</summary>
        private bool NeedsLogoWarm(BaseItem owner, PluginConfiguration config, string region)
        {
            var logos = _logoService!;
            if (LogoLookups(owner, config, false).Concat(LogoLookups(owner, config, true)).Any(l => logos.IsDue(l.MediaType, l.TmdbId, l.Kind, region))) return true;
            return (ResolveLogos(owner, config, logos) ?? Array.Empty<TagLogo>()).Any(l => l.Logo != null && !logos.IsCached(TagLogoService.DefaultSize, l.Logo[1..]));
        }

        private async Task RunQueuedLogoWarmAsync()
        {
            try
            {
                await Task.Delay(LogoWarmDelay).ConfigureAwait(false);
                // Reset before taking the owners: one queued after this starts its own run.
                Volatile.Write(ref _logoWarmQueued, 0);
                var owners = new List<BaseItem>();
                foreach (var id in _pendingLogoOwners.Keys)
                {
                    if (_pendingLogoOwners.TryRemove(id, out var owner)) owners.Add(owner);
                }

                if (owners.Count == 0 || _disposed) return;
                await WarmLogoOwnersAsync(owners, CancellationToken.None).ConfigureAwait(false);
                LogosWarmed?.Invoke(owners.Select(o => o.Id).ToArray());
            }
            catch (Exception ex)
            {
                _logger.Debug($"[LogoTags] Background logo warm failed: {ex.Message}");
            }
        }

        /// <summary>Full builds and reconciles: warm every movie and series due for a lookup.</summary>
        private void WarmLogos(CancellationToken cancellationToken)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (!LogoWarmPossible(config)) return;
            try
            {
                // A page at a time: the lookups of a whole library can take hours, and hold their titles until they are done.
                foreach (var page in _libraryManager.ReadPages(_libraryManager.GetItemIds(new InternalItemsQuery
                {
                    IncludeItemTypes = new[] { BaseItemKind.Movie, BaseItemKind.Series },
                    IsVirtualItem = false,
                    Recursive = true,
                }), cancellationToken))
                {
                    WarmLogoOwnersAsync(page.Where(item => !IsInExcludedLibrary(item)).ToArray(), cancellationToken).GetAwaiter().GetResult();
                }
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                _logger.Warning($"[LogoTags] Warming logos failed: {ex.Message}");
            }
        }

        /// <summary>
        /// Republish every entry's logos from the stored lookups (after a warm or
        /// a settings change), under the caller's rebuild lock. Seasons and
        /// episodes take their series' logos. The movies and series are read in
        /// pages, and not at all while nobody shows the group. Returns whether an entry changed.
        /// </summary>
        private bool RefreshLogos()
        {
            if (_cacheReleased) return false;
            using var writes = BeginInPlaceWrites();
            var changed = false;
            static Guid OwnerOf(string key, TagCacheEntry entry) => Guid.TryParse(entry.Type switch
            {
                "Season" or "Episode" => entry.SeriesId,
                "Movie" or "Series" => key,
                _ => null,
            }, out var owner) ? owner : Guid.Empty;

            var byOwner = new Dictionary<Guid, TagLogo[]?>();
            if (HasLogoDemand())
            {
                var owners = _cache.Select(pair => OwnerOf(pair.Key, pair.Value)).Where(id => id != Guid.Empty).Distinct().ToArray();
                foreach (var page in HydrateInPages(owners, CancellationToken.None))
                {
                    foreach (var owner in page) byOwner[owner.Id] = GetLogos(owner);
                }

                // A film that is another version of one is in no query's answer; its id finds it.
                foreach (var id in owners.Where(id => !byOwner.ContainsKey(id)))
                {
                    if (_libraryManager.FindItem(id) is { } version) byOwner[version.Id] = GetLogos(version);
                }
            }

            foreach (var pair in _cache)
            {
                var entry = pair.Value;
                if (entry.Type is not ("Movie" or "Series" or "Season" or "Episode")) continue;
                var logos = byOwner.GetValueOrDefault(OwnerOf(pair.Key, entry));
                if (TagLogo.SequencesEqual(logos, entry.Logos)) continue;
                var updated = entry.Clone();
                updated.Logos = logos;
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
