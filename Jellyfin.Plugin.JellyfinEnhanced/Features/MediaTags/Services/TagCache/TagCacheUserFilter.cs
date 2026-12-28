using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// One entry as one user may see it, for the readers that ask for single items (native posters, the batch
    /// endpoint), including with the server cache off.
    /// </summary>
    public partial class TagCacheService
    {
        /// <summary>
        /// A cache entry (or an on-demand build) as <paramref name="user"/> may see it: every fact that came from
        /// another item (episodes, collections) follows the user's access to that item. The filters share one
        /// access answer; the shared entry is never changed.
        /// </summary>
        /// <param name="entry">The entry.</param>
        /// <param name="itemId">The entry's item id.</param>
        /// <param name="user">The viewer.</param>
        /// <param name="container">The Series or Season itself, to scan the episodes the viewer can see when the cache does not hold them; or null.</param>
        /// <param name="includeStatus">Whether the Status facts are read, and so must be filtered.</param>
        /// <returns>The entry or a filtered clone.</returns>
        public TagCacheEntry FilterForUser(TagCacheEntry entry, Guid itemId, JUser user, BaseItem? container = null, bool includeStatus = false)
        {
            var id = itemId.ToString("N");
            entry = SignsFor(user, [id]).On(id, entry);
            var everything = VisibleItems.SeesEverything(_libraryManager, user);
            var sources = everything ? CollectionsNaming(entry, itemId) : SourcesOf(entry, itemId, includeStatus);
            if (sources.Count == 0) return entry;
            var access = AccessTo(user, everything, sources);
            entry = FilterQuality(entry, access, _cache, container, user);
            if (includeStatus) entry = WithoutHiddenLatestEpisode(entry, access);
            return WithVisibleLeaving(WithVisibleCustomTags(entry, itemId, access), access);
        }

        /// <summary>
        /// The other items the facts of <paramref name="entry"/> came from: its episodes (a collection: its members and theirs), the
        /// further versions of any of them, and the collections that name it. What is not in here is told to everybody.
        /// </summary>
        /// <param name="entry">The entry.</param>
        /// <param name="itemId">The entry's item id.</param>
        /// <param name="includeStatus">Whether the Status facts are read, and so their episodes count.</param>
        /// <returns>The item ids (N format), possibly repeated.</returns>
        private List<string> SourcesOf(TagCacheEntry entry, Guid itemId, bool includeStatus)
        {
            var sources = new List<string>();
            void Add(TagCacheEntry of)
            {
                sources.AddRange(of.QualityEpisodeIds ?? Array.Empty<string>());
                sources.AddRange(of.OtherFileIds ?? Array.Empty<string>());
            }

            Add(entry);
            // A collection's languages come from its members, and a series member's from its episodes.
            if (entry.Type == nameof(Jellyfin.Data.Enums.BaseItemKind.BoxSet))
            {
                foreach (var member in entry.QualityEpisodeIds ?? Array.Empty<string>())
                {
                    if (_cache.TryGetValue(member, out var held)) Add(held);
                }
            }

            if (includeStatus)
            {
                if (entry.LatestEpisodeId != null) sources.Add(entry.LatestEpisodeId);
                sources.AddRange(entry.StatusEpisodeIds ?? Array.Empty<string>());
            }

            sources.AddRange(CollectionsNaming(entry, itemId));
            return sources;
        }

        /// <summary>The collections that name <paramref name="entry"/>'s title as leaving or give it a custom tag.</summary>
        private List<string> CollectionsNaming(TagCacheEntry entry, Guid itemId)
        {
            var sources = new List<string>(entry.Leaving?.Collections?.Split(',') ?? Array.Empty<string>());
            if (entry.CustomTags is { } tags && Array.Exists(tags, CustomTagRuleSet.IsCollectionId))
                sources.AddRange(RuleCollectionsOf(itemId, Guid.TryParse(entry.SeriesId, out var seriesId) ? seriesId : null).Select(collection => collection.Id.ToString("N")));
            return sources;
        }

        /// <summary>
        /// The live entries of <paramref name="ids"/> that <paramref name="user"/> may see, projected as in
        /// <see cref="GetCacheForUser(JUser, out long, out long, long?, Func{string, TagCacheEntry, bool}?)"/>: what a page asks for
        /// the posters it shows. It reads those entries only and never walks the cache. An id that is missing from the
        /// answer is not in the index or not the user's to see; the caller cannot tell which. Counts as demand and wakes
        /// an idle cache, without waiting for it.
        /// </summary>
        /// <param name="user">The viewer.</param>
        /// <param name="ids">Item ids in N format.</param>
        /// <param name="ready">Whether the cache is in service: loaded, or built at least in part, and caught up after having been idle.</param>
        /// <returns>The entries by id.</returns>
        public Dictionary<string, TagCacheEntry> GetEntriesForUser(JUser user, IEnumerable<string> ids, out bool ready)
        {
            var visible = new Dictionary<string, TagCacheEntry>(StringComparer.Ordinal);
            var caughtUp = IsLiveForRead();
            var generation = CaptureGeneration(out var live);
            ready = caughtUp && live && !generation.Cache.IsEmpty;
            if (!ready) return visible;
            var held = new Dictionary<string, TagCacheEntry>(StringComparer.Ordinal);
            var asked = new HashSet<string>(StringComparer.Ordinal);
            var everything = VisibleItems.SeesEverything(_libraryManager, user);
            var signs = SignsFor(user, ids);
            foreach (var id in ids)
            {
                if (!Guid.TryParseExact(id, "N", out var itemId) || !generation.Cache.TryGetValue(id, out var entry)) continue;
                entry = signs.On(id, entry);
                held[id] = entry;
                asked.Add(id);
                asked.UnionWith(everything ? CollectionsNaming(entry, itemId) : SourcesOf(entry, itemId, includeStatus: true));
            }

            if (held.Count == 0) return visible;
            var access = AccessForScreen(user, everything, asked, generation.Cache);
            foreach (var (id, entry) in held)
            {
                if (access.Contains(id)) visible[id] = ProjectForUser(id, entry, access, generation.Cache);
            }

            return visible;
        }

        /// <summary>
        /// Up to this many items are asked about by id (<see cref="AccessForScreen"/>). A page of a hundred series carries the
        /// ids of all their episodes; past this many, listing everything the user can see costs less and is kept.
        /// </summary>
        internal const int AccessByIdLimit = 10_000;

        /// <summary>
        /// Which of <paramref name="ids"/> the user can see: by their library where nothing else decides, from the user's
        /// whole access set while a current one is held, else from one query about exactly these items. Somebody waits for
        /// these posters, and listing the whole library for them would take longer than everything else in the answer.
        /// </summary>
        private ItemAccess AccessForScreen(JUser user, bool everything, HashSet<string> ids, IReadOnlyDictionary<string, TagCacheEntry> cache)
            => AccessByLibrary(user, everything, ids, cache, asked => AccessById(user, asked))
                ?? (TryGetCurrentAccess(user.Id.ToString("N"), user, null, out var held) ? held.Opens
                : ids.Count > AccessByIdLimit ? ResolveUserAccess(user).Opens
                : (ItemAccess)AccessById(user, ids));

        /// <summary>
        /// Which of <paramref name="ids"/> the user can see when only their libraries decide (<see cref="VisibleItems.LimitedByTitle"/>),
        /// else null. Who sees everything sees all but some collections: no question. For the others seasons and episodes are
        /// where their series is, so a hundred series are a hundred ids and not those of all their episodes. A collection
        /// has rules of its own and is always asked about, like an id the index does not have.
        /// </summary>
        /// <param name="user">The viewer.</param>
        /// <param name="everything">Whether nothing hides a title from the user (<see cref="VisibleItems.SeesEverything"/>): the collections among the items are enough then.</param>
        /// <param name="ids">The items.</param>
        /// <param name="cache">The index.</param>
        /// <param name="ask">Jellyfin's answer for some items; it may name more than those.</param>
        private static ItemAccess? AccessByLibrary(JUser user, bool everything, IEnumerable<string> ids, IReadOnlyDictionary<string, TagCacheEntry> cache, Func<HashSet<string>, HashSet<string>> ask)
        {
            if (VisibleItems.LimitedByTitle(user)) return null;
            var asked = new HashSet<string>(StringComparer.Ordinal);
            var inSeries = new List<(string Id, string Series)>();
            foreach (var id in ids)
            {
                var title = cache.TryGetValue(id, out var entry) && entry.Type != nameof(Jellyfin.Data.Enums.BaseItemKind.BoxSet);
                if (title && everything) continue;
                if (title && !string.IsNullOrEmpty(entry!.SeriesId)) inSeries.Add((id, entry.SeriesId));
                else asked.Add(id);
            }

            asked.UnionWith(inSeries.Select(item => item.Series));
            if (asked.Count > AccessByIdLimit && !everything) return null;
            var answer = asked.Count == 0 ? asked : ask(asked);
            if (everything) return ItemAccess.AllBut(asked.Where(id => !answer.Contains(id)).ToHashSet(StringComparer.Ordinal));
            var visible = asked.Where(answer.Contains).ToHashSet(StringComparer.Ordinal);
            visible.UnionWith(inSeries.Where(item => answer.Contains(item.Series)).Select(item => item.Id));
            return visible;
        }

        /// <summary>
        /// Which of <paramref name="ids"/> the user can see. With a cache published: by their library where nothing else
        /// decides, else their whole access set, which it keeps. Until then, and with the cache off, nothing is kept, so one
        /// query asks about exactly these items instead of listing the whole library for each poster. For a user from whom
        /// nothing hides a title only the collections are asked about, so everything else has to be in the answer.
        /// </summary>
        private ItemAccess AccessTo(JUser user, bool everything, IReadOnlyCollection<string> ids)
        {
            var kept = ServerModeEnabled && !_cacheReleased;
            ItemAccess? unlimited = everything ? AccessByLibrary(user, true, ids, _cache, asked => kept ? ResolveUserAccess(user).Ids : AccessById(user, asked)) : null;
            return unlimited ?? (kept ? ResolveUserAccess(user).Opens : (ItemAccess)AccessById(user, ids));
        }

        private ItemAccess AccessTo(JUser user, IReadOnlyCollection<string> ids) => AccessTo(user, VisibleItems.SeesEverything(_libraryManager, user), ids);

        /// <summary>
        /// Everything of the kinds the index knows that the user can see. Further files of a title count too: left out, as in
        /// Jellyfin's lists, a file in the same folder would look closed to everybody. Grouping runs after the access rules:
        /// with it on, two versions of one title would answer as one.
        /// </summary>
        private static InternalItemsQuery AccessQuery(JUser user)
            => new(user) { IncludeItemTypes = TaggableTypes.ToArray(), Recursive = true, GroupByPresentationUniqueKey = false, IncludeOwnedItems = true };

        private HashSet<string> AccessById(JUser user, IEnumerable<string> ids)
        {
            var asked = ids.Select(id => Guid.TryParse(id, out var parsed) ? parsed : Guid.Empty).Where(id => id != Guid.Empty).Distinct().ToArray();
            return VisibleItems.Among(_libraryManager, user, asked, () => AccessQuery(user))
                .Select(id => id.ToString("N")).ToHashSet();
        }
    }
}
