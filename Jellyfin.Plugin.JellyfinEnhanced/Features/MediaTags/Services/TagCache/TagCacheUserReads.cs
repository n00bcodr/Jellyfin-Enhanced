using Jellyfin.Data.Enums;
using MediaBrowser.Controller.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// What one user reads from the cache: whole loads, pages and deltas filtered to the entries the user can see,
    /// with the facts drawn from other items projected to that user's access.
    /// </summary>
    public partial class TagCacheService
    {
        /// <summary>
        /// Get cache entries filtered by a user's library access, together with
        /// the version and timestamp belonging to the SAME cache generation.
        /// User access IDs are cached for 60 seconds to avoid expensive DB queries.
        /// Optionally returns only entries modified after a given timestamp, plus
        /// any older entry <paramref name="alsoInclude"/> asks for (the controller
        /// uses it to carry the caller's Spoiler-Guarded entries with every delta,
        /// since what those serve depends on the user's played state, not on
        /// <see cref="TagCacheEntry.LastUpdated"/>). Both come from the one
        /// generation capture, so a delta never mixes two cache generations.
        /// The out values must come from the same _publishLock-guarded capture as
        /// the dictionary reference: pairing a freshly published cache with the
        /// previous generation's version/timestamp would let a client store a
        /// pre-first-publish timestamp of 0 (which disables its delta refresh)
        /// or a version the next poll can't detect a rebuild against.
        /// </summary>
        public Dictionary<string, TagCacheEntry> GetCacheForUser(JUser user, out long version, out long timestamp, long? since = null, Func<string, TagCacheEntry, bool>? alsoInclude = null)
            => GetCacheForUser(user, out version, out timestamp, out _, since, alsoInclude);

        /// <summary>
        /// As <see cref="GetCacheForUser(JUser, out long, out long, long?, Func{string, TagCacheEntry, bool}?)"/>,
        /// also returning <paramref name="accessRevision"/>: a fingerprint of the
        /// cache entries this user can NOT see, computed from the very access set
        /// used to filter the result. It changes whenever an entry stops being
        /// visible to the user (library access, parental limits or tags changed
        /// on the user or on the item), which a filtered delta cannot express,
        /// and not when visible items are added.
        /// </summary>
        public Dictionary<string, TagCacheEntry> GetCacheForUser(JUser user, out long version, out long timestamp, out string accessRevision, long? since = null, Func<string, TagCacheEntry, bool>? alsoInclude = null)
            => GetCacheForUserCore(user, out version, out timestamp, out accessRevision, out _, out _, since, alsoInclude);

        /// <summary>
        /// As <see cref="GetCacheForUser(JUser, out long, out long, out string, long?, Func{string, TagCacheEntry, bool}?)"/>,
        /// also returning, for a delta, the keys removed after <paramref name="since"/> (empty for a full load).
        /// They are ids only, sent to every user whatever their access: a removed item has no facts left to hide.
        /// </summary>
        public Dictionary<string, TagCacheEntry> GetCacheForUser(JUser user, out long version, out long timestamp, out string accessRevision, out string[] removed, long? since, Func<string, TagCacheEntry, bool>? alsoInclude)
            => GetCacheForUserCore(user, out version, out timestamp, out accessRevision, out _, out removed, since, alsoInclude);

        /// <summary>
        /// As <see cref="GetCacheForUser(JUser, out long, out long, out string, out string[], long?, Func{string, TagCacheEntry, bool}?)"/>,
        /// also naming in <paramref name="facetOnly"/> the returned delta entries a facet patch can carry
        /// (<see cref="FacetPatchable"/>, and not picked by <paramref name="alsoInclude"/>),
        /// with their effective content stamps and the generation's floor, from the same walk.
        /// </summary>
        public Dictionary<string, TagCacheEntry> GetCacheForUser(JUser user, out long version, out long timestamp, out string accessRevision, out string[] removed, long? since, Func<string, TagCacheEntry, bool>? alsoInclude, TagCacheFacetCandidates? facetOnly)
            => GetCacheForUserCore(user, out version, out timestamp, out accessRevision, out _, out removed, since, alsoInclude, facetOnly: facetOnly);

        /// <summary>
        /// A whole-cache <see cref="GetCacheForUser(JUser, out long, out long, out string, long?, Func{string, TagCacheEntry, bool}?)"/>
        /// (no delta, no riders) whose serialized form may be shared:
        /// <paramref name="shareKey"/> is set only when the walk saw one
        /// unchanged cache state from capture to finish (see
        /// <see cref="IsUnchangedSince"/>), and is what
        /// <see cref="StoreSerializedItems"/> files the bytes under. Null means
        /// the result is still right for this request but may mix two states,
        /// so it must not be shared.
        /// </summary>
        public Dictionary<string, TagCacheEntry> GetShareableCacheForUser(JUser user, out long version, out long timestamp, out string accessRevision, out SerializedItemsKey? shareKey)
            => GetShareableCacheForUser(user, false, out version, out timestamp, out accessRevision, out shareKey);

        /// <summary>
        /// <see cref="GetShareableCacheForUser(JUser, out long, out long, out string, out SerializedItemsKey?)"/>
        /// whose <paramref name="shareKey"/> files the bytes as the given form:
        /// the caller serializes the result as the lean form (TagCacheLeanWire)
        /// when <paramref name="lean"/> is set.
        /// </summary>
        public Dictionary<string, TagCacheEntry> GetShareableCacheForUser(JUser user, bool lean, out long version, out long timestamp, out string accessRevision, out SerializedItemsKey? shareKey)
            => GetCacheForUserCore(user, out version, out timestamp, out accessRevision, out shareKey, out _, null, null, lean);

        private Dictionary<string, TagCacheEntry> GetCacheForUserCore(JUser user, out long version, out long timestamp, out string accessRevision, out SerializedItemsKey? shareKey, out string[] removed, long? since, Func<string, TagCacheEntry, bool>? alsoInclude, bool lean = false, TagCacheFacetCandidates? facetOnly = null)
        {
            accessRevision = "none";
            shareKey = null;
            removed = Array.Empty<string>();
            var generation = CaptureGeneration(out var live);
            version = generation.Version;
            timestamp = generation.Timestamp;
            if (facetOnly != null) facetOnly.Floor = generation.FacetFloor;
            if (!live)
            {
                return new Dictionary<string, TagCacheEntry>();
            }

            var access = ResolveUserAccess(user);
            var accessibleSet = access.Ids;
            var signs = SignsFor(user, access);

            // A delta whose cursor is at or past the newest stamp in this
            // generation, with no guarded riders to pick out, would walk every
            // entry to return none of them; its accessRevision is the one the
            // last walk with this access set produced for this exact cache
            // state (the digest depends only on which keys the set excludes).
            // Every navigation sends such a delta, so this is the common case.
            if (since.HasValue && alsoInclude == null && since.Value >= generation.MaxLastUpdated
                && since.Value >= Interlocked.Read(ref _maxTombstone)
                && TryGetAccessDigest(access, generation, out var memoizedRevision))
            {
                accessRevision = memoizedRevision + CollectionAccessSuffix(accessibleSet) + LeavingAccessSuffix(accessibleSet, signs, generation.Cache);
                return new Dictionary<string, TagCacheEntry>();
            }

            var result = new Dictionary<string, TagCacheEntry>();
            // Order-independent digest of the excluded keys (sum of a stable
            // 64-bit hash per key, plus the count), so no sort or list is needed.
            ulong excludedSum = 0;
            var excludedCount = 0;
            Interlocked.Increment(ref _accessDigestWalks);
            var opens = access.Opens;
            foreach (var kvp in generation.Cache)
            {
                if (!accessibleSet.Contains(kvp.Key))
                {
                    // A version that opens is behind its title: not in the list, and not hidden either.
                    if (opens.Contains(kvp.Key)) continue;
                    excludedSum = unchecked(excludedSum + StableKeyHash(kvp.Key));
                    excludedCount++;
                    continue;
                }
                if (since.HasValue && kvp.Value.LastUpdated <= since.Value
                    && (alsoInclude == null || !alsoInclude(kvp.Key, kvp.Value)))
                {
                    continue;
                }

                result[kvp.Key] = ProjectForUser(kvp.Key, signs.On(kvp.Key, kvp.Value), opens, generation.Cache);
                if (facetOnly != null && since.HasValue && FacetPatchable(kvp.Value, since.Value)
                    && (alsoInclude == null || !alsoInclude(kvp.Key, kvp.Value)))
                {
                    facetOnly.ContentStamps[kvp.Key] = EffectiveContentStamp(kvp.Value);
                }
            }

            if (since.HasValue) removed = RemovedSince(since.Value, generation.Cache);
            var keyRevision = FormatAccessRevision(excludedCount, excludedSum);
            // The collection matches' access is part of the revision (not of the memo,
            // which covers the cache keys only).
            accessRevision = keyRevision + CollectionAccessSuffix(accessibleSet) + LeavingAccessSuffix(accessibleSet, signs, generation.Cache);
            // Only a walk that saw one unchanged state leaves results for other
            // requests: its digest as the memo and, for a whole-cache walk, its
            // result as shareable.
            if (StoreAccessDigest(access, generation, keyRevision) && !since.HasValue && alsoInclude == null && signs.Unstamped.Length == 0)
            {
                var shared = accessRevision + HiddenOutside(user, access, generation);
                if (IsUnchangedSince(generation)) shareKey = new SerializedItemsKey(generation.Version, generation.Timestamp, generation.Epoch, shared, lean);
            }

            return result;
        }

        /// <summary>
        /// One entry as a user with <paramref name="accessibleSet"/> may see it (every per-user projection, in order).
        /// No projection changes Type or SeriesId: a paged full load reads its guarded keys from the stored entries
        /// (<see cref="GetAccessibleKeysWhere"/>).
        /// </summary>
        private TagCacheEntry ProjectForUser(string key, TagCacheEntry entry, ItemAccess accessibleSet, IReadOnlyDictionary<string, TagCacheEntry> cache)
        {
            var visible = WithVisibleLeaving(WithVisibleCustomTags(entry, Guid.TryParse(key, out var itemId) ? itemId : Guid.Empty, accessibleSet), accessibleSet);
            return ApplySourceRatingAvailability(FilterQuality(WithoutHiddenLatestEpisode(visible, accessibleSet), accessibleSet, cache));
        }

        /// <summary>
        /// One page of a full load: the entries <paramref name="user"/> may see whose keys sort (ordinally) after
        /// <paramref name="after"/>, at most <paramref name="limit"/> of them, projected as in
        /// <see cref="GetCacheForUser(JUser, out long, out long, out string, long?, Func{string, TagCacheEntry, bool}?)"/>,
        /// with the version, timestamp and access revision of the same generation. <paramref name="next"/> is the
        /// last key of the page while more follow, else null. A client pages through one generation (same version
        /// and filter on every page) and then asks for a delta since the first page's timestamp, which carries any
        /// entry changed or removed while it paged; no single response holds the whole library.
        /// </summary>
        public Dictionary<string, TagCacheEntry> GetCachePageForUser(JUser user, string? after, int limit, out long version, out long timestamp, out string accessRevision, out string? next)
        {
            accessRevision = "none";
            next = null;
            var generation = CaptureGeneration(out var live);
            version = generation.Version;
            timestamp = generation.Timestamp;
            var result = new Dictionary<string, TagCacheEntry>();
            if (!live) return result;
            var access = ResolveUserAccess(user);
            var accessibleSet = access.Ids;
            var signs = SignsFor(user, access);
            // The shared sorted index (one read per key set, not one sort per page): the page starts after the
            // cursor and takes the next visible keys still in the cache.
            var keys = SortedKeys(generation.Cache);
            var take = Math.Max(limit, 1);
            var i = FirstAfter(keys, after);
            for (; i < keys.Length && result.Count < take; i++)
            {
                var key = keys[i];
                if (!accessibleSet.Contains(key) || !generation.Cache.TryGetValue(key, out var entry)) continue;
                result[key] = ProjectForUser(key, signs.On(key, entry), access.Opens, generation.Cache);
                next = key;
            }

            // The cursor is the page's last key, only while a visible key follows (it never names a key the user
            // cannot see).
            var more = false;
            for (; i < keys.Length && !more; i++) more = accessibleSet.Contains(keys[i]) && generation.Cache.ContainsKey(keys[i]);
            if (!more) next = null;
            // The excluded-key digest: memoized per access set and cache state, computed by a keys-only walk otherwise.
            accessRevision = ResolveAccessDigest(access, generation) + CollectionAccessSuffix(accessibleSet) + LeavingAccessSuffix(accessibleSet, signs, generation.Cache);
            return result;
        }

        /// <summary>
        /// The keys of every entry <paramref name="user"/> may see in the current generation whose stored entry
        /// <paramref name="predicate"/> accepts, unordered (ordinal set); empty when the cache is not live. The
        /// predicate sees the shared entry before any per-user projection (which never changes its Type or
        /// SeriesId), and nothing is projected, cloned or returned but the keys: a paged full load reads its
        /// Spoiler Guard fingerprint's guarded keys here instead of fetching and stripping every guarded entry
        /// on each page, and its page strip then treats those keys as guarded.
        /// </summary>
        /// <param name="user">The user whose access set filters the keys.</param>
        /// <param name="predicate">Which entries to name, given the key and the stored entry.</param>
        /// <returns>The matching keys.</returns>
        public HashSet<string> GetAccessibleKeysWhere(JUser user, Func<string, TagCacheEntry, bool> predicate)
        {
            var generation = CaptureGeneration(out var live);
            var keys = new HashSet<string>(StringComparer.Ordinal);
            if (!live) return keys;
            var accessibleSet = ResolveUserAccess(user).Ids;
            foreach (var kvp in generation.Cache)
            {
                if (accessibleSet.Contains(kvp.Key) && predicate(kvp.Key, kvp.Value)) keys.Add(kvp.Key);
            }

            return keys;
        }

        /// <summary>
        /// A Series/Season entry (or a BoxSet, whose "episode" is its newest member) as one user may see it: its
        /// LatestEpisodeAdded is built over every episode, so when the episode it came from is not
        /// in the user's access set the date is dropped (a clone, the shared
        /// entry is untouched) rather than recomputed from the episodes they can
        /// see. That episode's exclusion is already part of the accessRevision
        /// (its own entry is excluded), so a stored copy is replaced when it
        /// changes.
        /// </summary>
        private static TagCacheEntry WithoutHiddenLatestEpisode(TagCacheEntry entry, ItemAccess accessibleSet)
        {
            var hideLatest = entry.LatestEpisodeId != null && !accessibleSet.Contains(entry.LatestEpisodeId);
            // The Status Tags schedule/milestone facts follow the same rule, as
            // one group: any of their source episodes hidden drops them all.
            var hideStatusFacts = entry.StatusEpisodeIds != null && !Array.TrueForAll(entry.StatusEpisodeIds, accessibleSet.Contains);
            if (!hideLatest && !hideStatusFacts) return entry;
            var filtered = entry.Clone();
            if (hideLatest)
            {
                filtered.LatestEpisodeAdded = null;
                filtered.LatestEpisodeId = null;
            }

            if (hideStatusFacts)
            {
                filtered.EpisodeIndex = null;
                filtered.LatestEpisodeAired = null;
                filtered.LatestEpisodeIndex = null;
                filtered.SeasonPremiere = null;
                filtered.SeasonAddedSpan = null;
                filtered.StatusEpisodeIds = null;
            }

            return filtered;
        }

        /// <summary>
        /// Quality, languages and tracks as a user with <paramref name="access"/> may see them: a film or episode without its
        /// hidden files, a series or season from the episodes the user sees, each as that user sees it.
        /// </summary>
        private TagCacheEntry FilterQuality(TagCacheEntry entry, ItemAccess access, IReadOnlyDictionary<string, TagCacheEntry> cache, BaseItem? container = null, JUser? user = null)
        {
            if (access.Everything) return entry;
            var everyFile = entry.OtherFileIds is not { } others || Array.TrueForAll(others, access.Contains);
            if (entry.QualityEpisodeIds is not { } ids) return everyFile ? entry : WithoutHiddenFiles(entry, access);
            if (entry.Type == nameof(Jellyfin.Data.Enums.BaseItemKind.BoxSet)) return FilterCollectionLanguages(entry, ids, access, cache, container == null ? null : user);
            if (everyFile && Array.TrueForAll(ids, access.Contains)) return entry;
            var filtered = entry.Clone();
            var accessible = ids.Where(access.Contains).ToArray();
            // Each entry is read once: an event may remove it from the live cache at any moment.
            var visible = new List<TagCacheEntry>(accessible.Length);
            foreach (var id in accessible)
            {
                if (cache.TryGetValue(id, out var episode)) visible.Add(FilterQuality(episode, access, cache));
            }

            if (container != null && user != null && visible.Count < accessible.Length && TryScanForUser(container, user) is { } scan)
            {
                filtered.QualitySummary = scan.QualitySummary;
                filtered.AudioLanguages = scan.Languages;
                filtered.PartialAudioLanguages = scan.Partial;
                filtered.SubtitleLanguages = scan.Subtitles;
                filtered.SdhSubtitleLanguages = scan.SdhSubtitles;
                filtered.StreamData = scan.FirstEpisode?.StreamData;
                if (entry.GenresFromEpisode) filtered.Genres = scan.FirstEpisode?.Genres;
                filtered.Source = scan.FirstEpisode?.NamingTags?.Source;
                filtered.Edition = scan.FirstEpisode?.NamingTags?.Edition;
            }
            else
            {
                filtered.QualitySummary = SeriesQualityAggregation.Build(visible.Select(episode => new SeriesQualityAggregation.Episode("", episode.PremiereDate, episode.StreamData, episode.Source, episode.Edition)).ToList());
                // Usable streams, as the full scan judges them: audio or video (an external subtitle alone describes nothing).
                static bool Usable(TagCacheEntry episode) => episode.StreamData?.Streams?.Any(stream => stream?.Type is "Video" or "Audio") == true;
                var representative = visible.FirstOrDefault(episode => Usable(episode) && (entry.Type == "Season" || episode.SeasonNumber != 0))
                    ?? visible.FirstOrDefault(Usable);
                filtered.StreamData = representative?.StreamData;
                if (entry.GenresFromEpisode) filtered.Genres = representative?.Genres;
                filtered.SdhSubtitleLanguages = visible.SelectMany(e => e.SdhSubtitleLanguages ?? Array.Empty<string>()).Distinct(StringComparer.Ordinal).ToArray();
                // Languages from the visible episodes only, by the same union and partial rule as the full scan.
                var languages = new ContainerLanguages(entry.Type == "Season", _languageIdentities.Of);
                foreach (var episode in visible) languages.Add(episode.SeasonNumber, episode.AudioLanguages, episode.SubtitleLanguages);
                (filtered.AudioLanguages, filtered.PartialAudioLanguages, filtered.SubtitleLanguages) = languages.Result();
                filtered.Source = representative?.Source;
                filtered.Edition = representative?.Edition;
            }
            filtered.QualityEpisodeIds = accessible;
            filtered.OtherFileIds = entry.OtherFileIds == null ? null : Array.FindAll(entry.OtherFileIds, access.Contains);
            return filtered;
        }

        /// <summary>What the tags of a Series, Season or collection say of everything in it that one user may see, under the names an entry has for it.</summary>
        public sealed record ContainerTags(TagQualitySummary? QualitySummary, string[]? AudioLanguages, string[]? PartialAudioLanguages, string[]? SubtitleLanguages, string[]? SdhSubtitleLanguages);

        /// <summary>
        /// Batch path: reuse a live entry with user filtering, or build from one user-scoped episode walk. A collection is only said
        /// something of when it has an entry: without one every member's media would be read while a list of posters waits.
        /// </summary>
        public ContainerTags? GetContainerTagsForUser(BaseItem container, JUser user)
        {
            var collection = container.GetBaseItemKind() == BaseItemKind.BoxSet;
            if (TryGetEntry(container.Id, out var entry) && (collection || entry.QualitySummary != null))
            {
                entry = FilterForUser(entry, container.Id, user, container);
                return new(entry.QualitySummary, entry.AudioLanguages, entry.PartialAudioLanguages, entry.SubtitleLanguages, entry.SdhSubtitleLanguages);
            }

            return !collection && TryScanForUser(container, user) is { } facts
                ? new(facts.QualitySummary, facts.Languages, facts.Partial, facts.Subtitles, facts.SdhSubtitles) : null;
        }

        /// <summary>
        /// The container's facts from the episodes this user can see, or null when they cannot be read: the caller
        /// then uses only what it already knows of those episodes, and one container never fails a whole request.
        /// </summary>
        private ContainerFacts? TryScanForUser(BaseItem container, JUser user)
        {
            try
            {
                return ScanContainerEpisodes(container, null, user);
            }
            catch (Exception ex)
            {
                _logger.Warning($"[TagCache] Failed to read the episodes of {container.Id} for a user: {ex.Message}");
                return null;
            }
        }
    }
}
