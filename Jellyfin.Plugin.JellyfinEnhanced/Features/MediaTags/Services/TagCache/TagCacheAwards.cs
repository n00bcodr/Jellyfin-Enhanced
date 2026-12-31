using System;
using Jellyfin.Data.Enums;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Model.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>Awards projection shared by cache builds, fallback DTOs and native data reads.</summary>
    public partial class TagCacheService
    {
        private readonly AwardTagsService? _awardTagsService;

        /// <summary>Only exact Movie/Series works receive awards; never inherit wins onto episodes.</summary>
        public TagAwards? GetAwards(BaseItem item)
        {
            if (item is not (Movie or Series)) return null;
            var id = item.ProviderIds?.TryGetValue("Tmdb", out var tmdb) == true ? tmdb : null;
            return id == null ? null : _awardTagsService?.GetCached(item is Series ? "tv" : "movie", id, JellyfinEnhanced.Instance?.Configuration);
        }

        /// <summary>On-demand or scheduled daily refresh; the shared cache publication uses the normal mutation boundary.</summary>
        /// <returns>The services that could not be read completely; null when there is none.</returns>
        public async Task<string?> RefreshAwardsAsync(IProgress<double> progress, CancellationToken token)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (_awardTagsService == null || config?.AwardsTagsEnabled != true) { progress.Report(100); return null; }
            var titles = _libraryManager.ReadInPages(_libraryManager.GetItemIds(new InternalItemsQuery
            {
                IncludeItemTypes = new[] { BaseItemKind.Movie, BaseItemKind.Series },
                Recursive = true,
                IsVirtualItem = false,
            }), token).Select(item => (Type: item is Series ? "tv" : "movie", Id: item.GetProviderId(MetadataProvider.Tmdb)))
                .Where(title => !string.IsNullOrWhiteSpace(title.Id)).Select(title => (title.Type, title.Id!)).ToArray();
            var unread = await _awardTagsService.RefreshAsync(titles, config, progress, token).ConfigureAwait(false);
            await _rebuildLock.WaitAsync(token).ConfigureAwait(false);
            try
            {
                PublishAwards();
            }
            finally { _rebuildLock.Release(); }

            return unread;
        }

        // The first look-up under one set of award settings, while it runs.
        private CancellationTokenSource? _awardsFirstLookup;
        // The settings whose first look-up did not get to its end: what it found is not all there is.
        private volatile string? _awardsCutShort;

        /// <summary>
        /// Awards was turned on or off, or its lists, awards or key changed: the facts known under the new settings are
        /// set on the entries (none when it is off), and when there are none yet they are looked up.
        /// </summary>
        internal void OnAwardSettingsChanged()
        {
            // Whatever is still being looked up is for the settings before this save.
            Interlocked.Exchange(ref _awardsFirstLookup, null)?.Cancel();
            QueueAwards();
        }

        /// <summary>
        /// Fetch the Awards facts in the background when Awards is on and nothing has been fetched yet under the current
        /// configuration (this is the first start with it on), instead of leaving every tag missing until the nightly task.
        /// </summary>
        internal void QueueAwardsFirstRefresh()
        {
            if (NeedsFirstAwards(JellyfinEnhanced.Instance?.Configuration)) QueueAwards();
        }

        private bool NeedsFirstAwards(PluginConfiguration? config) => _awardTagsService != null && config?.AwardsTagsEnabled == true
            && (!_awardTagsService.HasFacts(config) || _awardsCutShort == AwardTagsService.ConfigurationIdentity(config));

        private void QueueAwards() => AfterSave("awards", async () =>
        {
            await RepublishWhileLiveAsync(PublishAwards).ConfigureAwait(false);
            // Noted before the settings are read: a save after that finds it and stops it.
            var lookup = new CancellationTokenSource();
            Interlocked.Exchange(ref _awardsFirstLookup, lookup);
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (!NeedsFirstAwards(config)) return;
            _awardsCutShort = AwardTagsService.ConfigurationIdentity(config);
            await RefreshAwardsAsync(new Progress<double>(), lookup.Token).ConfigureAwait(false);
            _awardsCutShort = null;
            // Also without a cache: what the pages asked for until now had no awards.
            LiveState.Current.EverybodyChanged();
        });

        /// <summary>Set the known facts on every entry (rebuild lock held). Returns whether one changed.</summary>
        private bool PublishAwards()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            using var writes = BeginInPlaceWrites();
            var changed = false;
            foreach (var pair in _cache)
            {
                var entry = pair.Value;
                var facts = entry.Type is "Movie" or "Series" && entry.TmdbId != null
                    ? _awardTagsService?.GetCached(entry.Type == "Movie" ? "movie" : "tv", entry.TmdbId, config) : null;
                if (facts == entry.Awards) continue;
                var copy = entry.Clone();
                copy.Awards = facts;
                copy.LastUpdated = NextStamp();
                RaiseMaxLastUpdated(copy.LastUpdated);
                StoreEntry(pair.Key, copy);
                changed = true;
            }
            if (changed)
            {
                // Changed entries reach clients as a delta (their LastUpdated); only removals and rebuild swaps change the version.
                TouchLastModified();
                ScheduleDebouncedSave();
            }

            return changed;
        }
    }
}
