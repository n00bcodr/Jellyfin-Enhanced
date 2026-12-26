using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>Leaving soon projection shared by cache builds, /tag-data and native data reads.</summary>
    /// <remarks>
    /// Per user: a fact that only the administrator's leaving collections produced is served
    /// to a user who can access one of those collections (<see cref="LeavingSoonService.Visible"/>,
    /// applied by the tag cache projection, /tag-data and native posters), like collection-matched
    /// custom badges; the leaving collections a user cannot access are part of their
    /// accessRevision (<see cref="LeavingAccessSuffix"/>). Maintainerr's facts have no
    /// collection provenance and are served to anyone who can see the item.
    /// </remarks>
    public partial class TagCacheService
    {
        private readonly LeavingSoonService? _leavingSoonService;

        // Whose stored settings still count (a deleted user's folder stays).
        private readonly IUserManager? _userManager;

        /// <summary>An item's Leaving soon facts with its Season's and Series' (cache-only).</summary>
        public TagLeaving? GetLeaving(BaseItem item)
        {
            if (_leavingSoonService == null) return null;
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (!LeavingSoonService.HasSource(config)) return null;
            return item switch
            {
                Episode e => _leavingSoonService.Resolve(e.Id, e.SeasonId == Guid.Empty ? null : e.SeasonId, e.SeriesId == Guid.Empty ? null : e.SeriesId, config),
                Season s => _leavingSoonService.Resolve(s.Id, null, s.SeriesId == Guid.Empty ? null : s.SeriesId, config),
                _ => _leavingSoonService.Get(item.Id, config),
            };
        }

        /// <summary>An item's Leaving soon facts as <paramref name="user"/> may see them (the /tag-data projection).</summary>
        public TagLeaving? GetLeavingForUser(BaseItem item, JUser user)
        {
            var leaving = GetLeaving(item);
            return leaving?.Collections == null ? leaving : LeavingSoonService.Visible(leaving, AccessTo(user, leaving.Collections.Split(',')));
        }

        private static TagCacheEntry WithVisibleLeaving(TagCacheEntry entry, ItemAccess access)
        {
            if (entry.Leaving?.Collections == null) return entry;
            var filtered = entry.Clone();
            filtered.Leaving = LeavingSoonService.Visible(entry.Leaving, access);
            return filtered;
        }

        /// <summary>
        /// The part of a user's accessRevision that covers collection-made Leaving facts: a digest
        /// of the leaving collections the user cannot access ("" when none), so a stored copy is
        /// replaced when a collection's access changes even if no cache entry did.
        /// </summary>
        private string LeavingAccessSuffix(HashSet<string> access)
        {
            if (_leavingSoonService == null) return string.Empty;
            ulong sum = 0;
            var count = 0;
            foreach (var id in _leavingSoonService.NamedCollectionIds(JellyfinEnhanced.Instance?.Configuration))
            {
                if (access.Contains(id)) continue;
                sum = unchecked(sum + StableKeyHash(id));
                count++;
            }

            return count == 0 ? string.Empty : ";l" + count.ToString(System.Globalization.CultureInfo.InvariantCulture) + ":" + sum.ToString("x16", System.Globalization.CultureInfo.InvariantCulture);
        }

        /// <summary>
        /// The scheduled refresh (when due) or a forced one; a changed answer is published to the
        /// cache, and so is one an earlier run saved but did not publish (cancelled while waiting
        /// for the cache, or the server stopped), even when this run asks nothing.
        /// </summary>
        /// <returns>Whether the answer changed.</returns>
        public async Task<bool> RefreshLeavingAsync(bool force, CancellationToken token)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (_leavingSoonService == null || config == null) return false;
            var changed = await _leavingSoonService.RefreshAsync(config, force, token).ConfigureAwait(false);
            if (!changed && !_leavingSoonService.PublishPending) return false;
            await _rebuildLock.WaitAsync(token).ConfigureAwait(false);
            try { PublishLeaving(); }
            finally { _rebuildLock.Release(); }
            return changed;
        }

        /// <summary>When what is leaving was last asked for and will be again, and why the last try failed (null when it did not).</summary>
        internal (long? At, long? Next, string? Error) LastLeavingAttempt()
            => _leavingSoonService?.Status(JellyfinEnhanced.Instance?.Configuration) is { } status ? (status.LastAttempt, status.NextRefresh, status.LastError) : default;

        /// <summary>
        /// After an item-menu action: stamp the cache entries with the facts the action already refreshed, in the
        /// background. The action's answer never waits for the cache's rebuild lock (a rebuild after a restart can
        /// hold it for minutes); badges and the row follow when the cache is free.
        /// </summary>
        internal void QueueLeavingPublish()
        {
            _ = Task.Run(async () =>
            {
                try { await RefreshLeavingAsync(force: false, CancellationToken.None).ConfigureAwait(false); }
                catch (Exception ex) { _logger.Warning($"[LeavingSoon] Publishing after an action failed: {ex.Message}"); }
            });
        }

        /// <summary>
        /// After a configuration save that changed the source: read the new one in the background. Until then nothing is
        /// known to leave; the open pages are told when it is.
        /// </summary>
        internal void QueueLeavingRefresh() => AfterSave("leaving soon", async () =>
        {
            if (await RefreshLeavingAsync(force: true, CancellationToken.None).ConfigureAwait(false)) LiveState.Current.EverybodyChanged();
        });

        /// <summary>
        /// After a disk load (rebuild lock held): restamp entries whose Leaving facts differ from
        /// the snapshot's. <see cref="LeavingSoonService.MarkPublished"/> acknowledges the
        /// in-memory publish, and the tag cache saves it later (debounced), so a crash or a failed
        /// save in between leaves an older cache on disk beside an acknowledged snapshot; the
        /// snapshot is the authority, so a load always re-applies it. One pass over the loaded
        /// entries; only differing entries are written.
        /// </summary>
        private void ReconcileLeaving()
        {
            if (_leavingSoonService != null) PublishLeaving();
        }

        /// <summary>
        /// Stamp every cache entry with its current facts (rebuild lock held), without library
        /// reads: an Episode finds its Season through the cached Season entries (series id and
        /// season number).
        /// </summary>
        private void PublishLeaving()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            long revision = 0;
            var items = _leavingSoonService?.Items(config, out revision) ?? new Dictionary<string, TagLeaving>();
            TagLeaving? Of(string? key) => key != null && items.TryGetValue(key, out var leaving) ? leaving : null;
            var seasons = new Dictionary<(string, int), string>();
            foreach (var pair in _cache)
            {
                if (pair.Value.Type == "Season" && pair.Value.SeriesId != null && pair.Value.SeasonNumber is { } number) seasons.TryAdd((pair.Value.SeriesId, number), pair.Key);
            }

            using var writes = BeginInPlaceWrites();
            var changed = false;
            foreach (var pair in _cache)
            {
                var entry = pair.Value;
                var leaving = Of(pair.Key);
                if (entry.Type is "Season" or "Episode")
                {
                    if (entry.Type == "Episode" && entry.SeriesId != null && (entry.EpisodeIndex?.Season ?? entry.SeasonNumber) is { } season
                        && seasons.TryGetValue((entry.SeriesId, season), out var seasonKey)) leaving = LeavingSoonService.Earliest(leaving, Of(seasonKey));
                    leaving = LeavingSoonService.Earliest(leaving, Of(entry.SeriesId));
                }

                if (leaving == entry.Leaving) continue;
                var copy = entry.Clone();
                copy.Leaving = leaving;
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

            _leavingSoonService?.MarkPublished(revision);
        }
    }
}
