using System.Collections.Concurrent;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// The delta for a caller whose copy was made under another access revision: what a plain delta carries, plus
    /// every entry whose copy may be out of date, instead of a full load.
    /// </summary>
    public partial class TagCacheService
    {
        /// <summary>
        /// Whether what one user receives for <paramref name="entry"/> depends on their access set beyond the
        /// entry's own visibility: facts drawn from other files of the title, Series/Season facts drawn from episodes (quality and languages, the latest
        /// episode, the Status facts), an Episode's Status facts drawn from its season, a BoxSet's newest member,
        /// and matches made by a collection (Custom Tags, Leaving). Such an entry's projection changes with
        /// access while its LastUpdated stays; <see cref="GetReconcileForUser"/> decides which of them a delta
        /// answering a caller whose access revision differs must re-send.
        /// </summary>
        public static bool ProjectsAccess(TagCacheEntry entry)
            => entry.QualityEpisodeIds != null
                || entry.OtherFileIds != null
                || entry.LatestEpisodeId != null
                || entry.StatusEpisodeIds != null
                || HasCollectionFacts(entry);

        /// <summary>Whether <paramref name="entry"/> carries a fact made by a collection (a collection Custom Tag or Leaving collections).</summary>
        private static bool HasCollectionFacts(TagCacheEntry entry)
            => entry.Leaving?.Collections != null
                || (entry.CustomTags is { } tags && Array.Exists(tags, Configuration.CustomTagRuleSet.IsCollectionId));

        /// <summary>
        /// The delta for a caller whose copy was made under another access revision (the tag-cache route's access
        /// reconcile): the entries a <paramref name="since"/> delta carries (changed after the cursor, or asked for
        /// by <paramref name="alsoInclude"/>: the caller's Spoiler-Guarded entries), plus every visible entry whose
        /// copy may be out of date, all from one generation capture and projected as a full load projects them.
        /// The copy was projected under an access set the server no longer knows (only its digest), so an entry
        /// whose facts depend on access (<see cref="ProjectsAccess"/>) is re-sent when:
        /// <list type="bullet">
        /// <item>it has a collection-made fact (the collections' access is in the revision only as a digest);</item>
        /// <item>it is a film whose Leaving sign depends on the files the user can open (the same);</item>
        /// <item>a source it draws facts from (<see cref="TagCacheEntry.LatestEpisodeId"/>,
        /// <see cref="TagCacheEntry.StatusEpisodeIds"/>, <see cref="TagCacheEntry.QualityEpisodeIds"/>, <see cref="TagCacheEntry.OtherFileIds"/>) is not visible
        /// to the user now or has no entry: its projection depends on this access set, or on access to an id the
        /// revision does not cover;</item>
        /// <item>a source it draws facts from is re-sent by this delta, and so on (the closure): a re-sent entry may be
        /// newly visible, which the client would otherwise see as an id missing from its copy.</item>
        /// </list>
        /// Any other visible entry draws facts only from visible, cached entries this delta does not carry, so its
        /// projection is the shared entry. A copy of it made while one of those sources was hidden and cached lacks
        /// that source, which <paramref name="visible"/> names. That is a grant of an existing, unchanged item: the
        /// client then asks again with <paramref name="everyProjected"/>, which carries every visible entry that
        /// depends on access (the rule every reconcile used before), so a granted episode, season, series or
        /// collection is still reconciled in place, and only a grant that leaves the copy short after that (a
        /// movie) needs a full load (tags/tag-pipeline.js). A copy made while a source was hidden and had no entry
        /// is covered by the writers: an entry counting an id that then gets its first entry is restamped with it
        /// (<see cref="RestampEntriesCountingNewEntries"/>), so the delta that carries the new entry carries the
        /// entries counting it too, whatever kind of delta that is; before that, a source without an entry never
        /// settles an entry. A delta served while a stale access set hid a source just stored returns a cursor older
        /// than its stamp, because the writers that apply library changes drop the access sets before they move the
        /// timestamp, so the next delta re-sends it with its dependants instead of the client loading in full (in the
        /// other order the copy still ends right, through that full load). Typically, when an item the user
        /// cannot see is added or removed, this is only what changed since the cursor; the old rule re-sent every
        /// series, season and numbered episode the user can see.
        /// </summary>
        /// <param name="user">The caller (or the user an administrator reads for).</param>
        /// <param name="since">The caller's cursor.</param>
        /// <param name="alsoInclude">Older entries to carry anyway (the guarded rider), or null.</param>
        /// <param name="everyProjected">Carry every visible entry whose facts depend on access (<see cref="ProjectsAccess"/>), not only those whose copy may be out of date: asked for by a client whose copy lacks a visible id.</param>
        /// <param name="version">The generation's version.</param>
        /// <param name="timestamp">The generation's timestamp.</param>
        /// <param name="accessRevision">The user's access revision for this generation, as <see cref="GetCacheForUser(JUser, out long, out long, out string, long?, Func{string, TagCacheEntry, bool}?)"/> computes it.</param>
        /// <param name="removed">The keys removed after <paramref name="since"/>.</param>
        /// <param name="visible">Every key the user can see in this generation, ordinally sorted, from the same access set as the entries and the revision (see <see cref="VisibleKeysOf"/>); null when the cache is not live.</param>
        /// <returns>The entries to send, projected for <paramref name="user"/>.</returns>
        public Dictionary<string, TagCacheEntry> GetReconcileForUser(JUser user, long since, Func<string, TagCacheEntry, bool>? alsoInclude, bool everyProjected, out long version, out long timestamp, out string accessRevision, out string[] removed, out string[]? visible)
        {
            accessRevision = "none";
            removed = Array.Empty<string>();
            visible = null;
            var generation = CaptureGeneration(out var live);
            version = generation.Version;
            timestamp = generation.Timestamp;
            if (!live)
            {
                return new Dictionary<string, TagCacheEntry>();
            }

            var access = ResolveUserAccess(user);
            var accessibleSet = access.Ids;
            var cache = generation.Cache;
            var signs = SignsFor(user, access);
            // A source settles an entry when the user can see it and it has an entry. Source lists are shared (one
            // StatusEpisodeIds array per season), so each distinct list is checked once.
            var settledLists = new Dictionary<string[], bool>();
            var opens = access.Opens;
            bool Settled(string id) => opens.Contains(id) && cache.ContainsKey(id);
            bool AllSettled(string[]? ids)
            {
                if (ids == null) return true;
                if (!settledLists.TryGetValue(ids, out var all))
                {
                    all = Array.TrueForAll(ids, Settled);
                    settledLists[ids] = all;
                }

                return all;
            }

            // One walk: the entries to send, and the visible entries with settled sources, which only the closure
            // below can add.
            var send = new List<KeyValuePair<string, TagCacheEntry>>();
            var linked = new List<KeyValuePair<string, TagCacheEntry>>();
            foreach (var kvp in cache)
            {
                if (!accessibleSet.Contains(kvp.Key)) continue;

                var entry = kvp.Value;
                var projects = ProjectsAccess(entry);
                if (entry.LastUpdated > since
                    || (alsoInclude != null && alsoInclude(kvp.Key, entry))
                    || signs.Concern(kvp.Key, entry)
                    || (projects && (everyProjected
                        || HasCollectionFacts(entry)
                        || (entry.LatestEpisodeId != null && !Settled(entry.LatestEpisodeId))
                        || !AllSettled(entry.StatusEpisodeIds)
                        || !AllSettled(entry.QualityEpisodeIds)
                        || !AllSettled(entry.OtherFileIds))))
                {
                    send.Add(kvp);
                }
                else if (projects)
                {
                    linked.Add(kvp);
                }
            }

            // The closure, a layer at a time: an entry drawing facts from one added in the previous layer joins the
            // next (an episode's season siblings, its season and series, then a collection whose newest member is
            // that series).
            var frontier = new HashSet<string>(send.Select(kvp => kvp.Key), StringComparer.Ordinal);
            while (frontier.Count > 0 && linked.Count > 0)
            {
                var layer = frontier;
                var hitLists = new Dictionary<string[], bool>();
                bool AnyIn(string[]? ids)
                {
                    if (ids == null) return false;
                    if (!hitLists.TryGetValue(ids, out var hit))
                    {
                        hit = Array.Exists(ids, layer.Contains);
                        hitLists[ids] = hit;
                    }

                    return hit;
                }

                var next = new HashSet<string>(StringComparer.Ordinal);
                linked.RemoveAll(kvp =>
                {
                    var entry = kvp.Value;
                    if (!((entry.LatestEpisodeId != null && layer.Contains(entry.LatestEpisodeId)) || AnyIn(entry.StatusEpisodeIds) || AnyIn(entry.QualityEpisodeIds) || AnyIn(entry.OtherFileIds))) return false;
                    send.Add(kvp);
                    next.Add(kvp.Key);
                    return true;
                });
                frontier = next;
            }

            var result = new Dictionary<string, TagCacheEntry>(send.Count);
            foreach (var kvp in send)
            {
                result[kvp.Key] = ProjectForUser(kvp.Key, signs.On(kvp.Key, kvp.Value), opens, cache);
            }

            removed = RemovedSince(since, cache);
            // The excluded-key digest every other walk serves for this set and state (usually memoised by the
            // controller's first walk), so a reconcile never serves a revision a plain delta would not.
            accessRevision = ResolveAccessDigest(access, generation) + CollectionAccessSuffix(accessibleSet) + LeavingAccessSuffix(accessibleSet, signs, cache);
            // Under the same set: a set resolved again later (access changed meanwhile) could name an id this delta
            // was not chosen for, and the client would accept a copy no later reconcile repairs.
            visible = VisibleKeysOf(accessibleSet, cache);
            return result;
        }

        /// <summary>
        /// Every key of <paramref name="cache"/> in <paramref name="accessible"/>, ordinally sorted: the <c>visible</c>
        /// list an access reconcile sends (<see cref="GetReconcileForUser"/>), so a copy whose only change is access
        /// can drop what the user can no longer see instead of downloading everything. It names only items the user
        /// can see.
        /// </summary>
        private string[] VisibleKeysOf(HashSet<string> accessible, ConcurrentDictionary<string, TagCacheEntry> cache)
        {
            // In the shared sorted index's order: no sort per request.
            var keys = new List<string>(Math.Min(accessible.Count, cache.Count));
            foreach (var key in SortedKeys(cache))
            {
                if (accessible.Contains(key) && cache.ContainsKey(key)) keys.Add(key);
            }

            return keys.ToArray();
        }
    }
}
