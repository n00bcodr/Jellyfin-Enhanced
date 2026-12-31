using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using Jellyfin.Data.Enums;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Model.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    // Collection language flags follow their members. A BoxSet has no streams of its own: its
    // languages are the union of its linked Movie and Series members', and Jellyfin raises no
    // event for the BoxSet when only a member's file changes or a member is deleted. So each
    // collection records the members its languages were built from (saved with the snapshot),
    // and a member whose languages change, or which is removed, queues the collections built
    // from it. The other parts of the class keep only the call sites.
    public partial class TagCacheService
    {
        // Keys of members whose language facts or added date changed (false), or which were
        // removed (true), since the collections linking to them were last queued (see
        // QueueCollectionsOfChangedMembers). A BoxSet's languages are its members', and so is its
        // "Just Added" date (GetCollectionLanguages), and Jellyfin raises no event for the BoxSet
        // when only a member's file or date changes.
        private readonly ConcurrentDictionary<string, bool> _collectionMemberChanges = new(StringComparer.Ordinal);

        // The folder of each movie and series stored for the first time, until the collections above it were queued
        // (QueueCollectionsHoldingNewTitles). Every other title was in the library when its collections were built.
        private readonly ConcurrentDictionary<Guid, Guid> _newTitles = new();

        // The members each collection was last built from (GetCollectionLanguages): the movies and
        // series its languages come from, and every member whose added date can be its own. By
        // collection key, saved with the snapshot. Matching a member change against it needs no
        // collection lookup, and still finds a member Jellyfin has already unlinked: Jellyfin 12
        // deletes a removed item's link rows, so a collection reloaded afterwards no longer names it.
        private readonly ConcurrentDictionary<string, Guid[]> _collectionMembers = new(StringComparer.Ordinal);
        // 1 when _collectionMembers changed since the last save: a flush whose collections
        // rebuilt to the same languages still has to save what they are built from.
        private int _collectionMembersDirty;
        // Per collection, the language fingerprints of the members without an entry of their own
        // (in an excluded library) it was built from: their re-saves are frequent, and only a
        // change from what a collection was built with counts. Kept per collection, so a member
        // shared by several collections is compared with what each of them read.
        private readonly ConcurrentDictionary<string, IReadOnlyDictionary<Guid, string>> _collectionEntrylessLanguages = new(StringComparer.Ordinal);
        // The reverse of _collectionMembers: member id → keys of the collections built from it.
        // Written only through SetCollectionMembers/ForgetCollection, under _collectionIndexLock.
        // Values are replaced, never changed in place, so readers outside the lock see a whole array.
        private readonly ConcurrentDictionary<Guid, string[]> _memberCollections = new();
        private readonly object _collectionIndexLock = new();
        // Collections not built since a snapshot without DatedCollectionMembers was loaded. Until
        // they are, the snapshot is saved without the index, so a restart repeats the repair.
        private readonly ConcurrentDictionary<string, byte> _collectionsAwaitingBuild = new(StringComparer.Ordinal);
        // While a full build runs its collection pass, the series entries it has just built.
        private volatile ConcurrentDictionary<string, TagCacheEntry>? _buildingCache;

        /// <summary>
        /// The BoxSets of a full build, built after everything else: their languages include
        /// their series members', read from this build, and a member changed after its own
        /// entry was built then differs from it, so its next rebuild queues the collection.
        /// </summary>
        private IReadOnlyList<Guid> CollectionIdsForFullBuild() => TaggableTypes.Contains(BaseItemKind.BoxSet)
            ? _libraryManager.GetItemIds(new InternalItemsQuery
            {
                IncludeItemTypes = new[] { BaseItemKind.BoxSet },
                TopParentIds = IncludedLibraryIds(),
                IsVirtualItem = false,
                Recursive = true
            })
            : new List<Guid>();

        /// <summary>
        /// After a full build is published: drop the collections it no longer has (deleted while
        /// nothing listened) from the member index and from the one-time repair still waiting
        /// for them. Collections the build kept stay waiting until one of their builds records them.
        /// </summary>
        private void ForgetCollectionsMissingFrom(ConcurrentDictionary<string, TagCacheEntry> newCache)
        {
            _newTitles.Clear(); // the collections of the build were built after them
            foreach (var collectionKey in _collectionMembers.Keys)
            {
                if (!newCache.TryGetValue(collectionKey, out var kept) || kept.Type != nameof(BaseItemKind.BoxSet)) ForgetCollection(collectionKey);
            }

            foreach (var collectionKey in _collectionsAwaitingBuild.Keys)
            {
                if ((!newCache.TryGetValue(collectionKey, out var kept) || kept.Type != nameof(BaseItemKind.BoxSet))
                    && _collectionsAwaitingBuild.TryRemove(collectionKey, out _) && _collectionsAwaitingBuild.IsEmpty)
                {
                    _collectionMembersUnsaved = true;
                    Interlocked.Exchange(ref _collectionMembersDirty, 1);
                }
            }
        }

        /// <summary>
        /// After a reconcile: a collection's own save time does not move when only a member
        /// changes, so queue the collections of the members it rebuilt, swept or repaired.
        /// Members with no entry of their own (in an excluded library) are not among the items a
        /// reconcile reads: each is checked against what its collections were built from, which
        /// also catches one deleted or changed while nothing was listening.
        /// </summary>
        private void QueueCollectionsAfterReconcile()
        {
            var entryless = _collectionMembers.Values.SelectMany(members => members)
                .Where(member => !_cache.ContainsKey(member.ToString("N").ToLowerInvariant()))
                .ToHashSet();
            foreach (var member in entryless)
            {
                try
                {
                    if (_libraryManager.GetItemById<BaseItem>(member) is { } item) RecordEntrylessMember(item);
                    else _collectionMemberChanges[member.ToString("N").ToLowerInvariant()] = true;
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[TagCache] Failed to check collection member {member}: {ex.Message}");
                    _collectionMemberChanges.TryAdd(member.ToString("N").ToLowerInvariant(), false);
                }
            }

            QueueCollectionsOfChangedMembers();
        }

        /// <summary>
        /// A rebuilt item in a library excluded from the tag cache has no entry of its own, but
        /// its collections still take its languages (<see cref="GetCollectionLanguages"/> reads
        /// every member): record a real change only. Drops an entry it had before the exclusion;
        /// the item itself still exists, so this is not the deleted-member path of RemoveEntry.
        /// </summary>
        private bool RemoveExcludedEntry(BaseItem item, BaseItemKind kind, Guid id)
        {
            if (kind is BaseItemKind.Movie or BaseItemKind.Series) RecordEntrylessMember(item);
            return TryRemoveEntry(id.ToString("N").ToLowerInvariant(), out _);
        }

        /// <summary>
        /// An entry was stored: when it changed what a collection takes from its members, the collections must
        /// follow. A movie or series gives its languages and its added date; any other member (a home video, an
        /// episode) only its added date, so only one that some collection was built from counts.
        /// </summary>
        private void NoteStoredEntry(string key, TagCacheEntry? previous, TagCacheEntry entry)
        {
            var dateChanged = previous == null || previous.DateCreated != entry.DateCreated;
            if (IsCollectionMemberType(entry.Type) ? dateChanged || !SameLanguageFacts(previous!, entry) : dateChanged && IsCollectionMember(key))
                _collectionMemberChanges.TryAdd(key, false);
        }

        /// <summary>An entry left the cache: a member's collections must follow, and a collection leaves the index.</summary>
        private void NoteRemovedEntry(string key, TagCacheEntry? removed)
        {
            if (IsCollectionMemberType(removed?.Type) || IsCollectionMember(key)) _collectionMemberChanges[key] = true;
            else if (removed?.Type == nameof(BaseItemKind.BoxSet))
            {
                ForgetCollection(key);
                _collectionsAwaitingBuild.TryRemove(key, out _);
            }
        }

        /// <summary>
        /// Restore the member index from a loaded snapshot and queue the collections whose
        /// members changed before the last shutdown. A snapshot without the index was written
        /// before collections followed every member (or before that one-time repair finished):
        /// every collection is rebuilt once, which repairs any left stale and records what it is
        /// built from.
        /// </summary>
        private void LoadCollectionMembers(Dictionary<string, string[]>? savedMembers, Dictionary<string, bool>? savedChanges)
        {
            lock (_collectionIndexLock)
            {
                _collectionMembers.Clear();
                _memberCollections.Clear();
                _collectionEntrylessLanguages.Clear();
            }

            _collectionsAwaitingBuild.Clear();
            if (savedMembers != null)
            {
                foreach (var (key, ids) in savedMembers)
                {
                    SetCollectionMembers(key, (ids ?? Array.Empty<string>())
                        .Select(id => Guid.TryParse(id, out var member) ? member : Guid.Empty)
                        .Where(member => member != Guid.Empty).ToArray());
                }
            }
            else
            {
                foreach (var collectionId in CachedCollectionIds())
                {
                    _collectionsAwaitingBuild[collectionId.ToString("N")] = 0;
                    EnqueueUpdate(collectionId);
                }
            }

            // A collection saved before its entry named the members its languages come from is built once more.
            foreach (var (key, entry) in _cache)
            {
                if (entry.Type == nameof(BaseItemKind.BoxSet) && entry.QualityEpisodeIds == null && Guid.TryParse(key, out var id)) EnqueueUpdate(id);
            }

            _collectionMembersUnsaved = false; // as it was read
            // Members recorded before the last shutdown whose collections were not rebuilt.
            foreach (var (key, removed) in savedChanges ?? new Dictionary<string, bool>())
            {
                if (removed) _collectionMemberChanges[key] = true;
                else _collectionMemberChanges.TryAdd(key, false);
            }

            QueueCollectionsOfChangedMembers();
        }

        /// <summary>
        /// The member index as a snapshot saves it. Left out (null) until the one-time repair
        /// after an older snapshot has rebuilt every collection, so a restart before then repeats it.
        /// </summary>
        private Dictionary<string, string[]>? CollectionMembersToSave() => !_collectionsAwaitingBuild.IsEmpty ? null : _collectionMembers
            .Where(pair => _cache.TryGetValue(pair.Key, out var entry) && entry.Type == nameof(BaseItemKind.BoxSet))
            .ToDictionary(pair => pair.Key, pair => pair.Value.Select(id => id.ToString("N")).ToArray(), StringComparer.Ordinal);

        /// <summary>Whether entries of this type feed a BoxSet's language union (see <see cref="GetCollectionLanguages"/>).</summary>
        /// <param name="type">A cache entry's Type.</param>
        private static bool IsCollectionMemberType(string? type) =>
            type == nameof(BaseItemKind.Movie) || type == nameof(BaseItemKind.Series);

        /// <summary>Whether two entries carry the same facts a collection's language union reads.</summary>
        private static bool SameLanguageFacts(TagCacheEntry a, TagCacheEntry b) =>
            SameStrings(a.AudioLanguages, b.AudioLanguages)
            && SameStrings(a.SubtitleLanguages, b.SubtitleLanguages)
            && SameStrings(a.SdhSubtitleLanguages, b.SdhSubtitleLanguages);

        /// <summary>Ordinal sequence equality, a missing array counting as empty.</summary>
        private static bool SameStrings(string[]? a, string[]? b) =>
            ReferenceEquals(a, b) || (a ?? Array.Empty<string>()).SequenceEqual(b ?? Array.Empty<string>(), StringComparer.Ordinal);

        /// <summary>Ids of the BoxSets in the cache (collections in excluded libraries have no entry).</summary>
        private List<Guid> CachedCollectionIds()
        {
            var ids = new List<Guid>();
            foreach (var (key, entry) in _cache)
            {
                if (entry.Type == nameof(BaseItemKind.BoxSet) && Guid.TryParse(key, out var id)) ids.Add(id);
            }

            return ids;
        }

        /// <summary>
        /// Queue the cached collections built from a Movie or Series recorded in
        /// <see cref="_collectionMemberChanges"/>, so a collection's language union follows
        /// a member's file change or removal. Called after a batch has been applied, so the
        /// queued collections rebuild from their members' new entries in the next flush.
        /// </summary>
        private void QueueCollectionsOfChangedMembers()
        {
            foreach (var collectionId in TakeCollectionsOfChangedMembers() ?? new List<Guid>()) EnqueueUpdate(collectionId);
        }

        /// <summary>
        /// Queue the collections kept as a folder that a new title was put into: its languages and Custom tags follow from
        /// them, and Jellyfin need not save a collection for a title that arrives in its folder. Once the collection is
        /// built with it, the title is one of its members and queues nothing more. One whose folders cannot be read is
        /// looked at again with the next changes or the next reconcile.
        /// </summary>
        private void QueueCollectionsHoldingNewTitles()
        {
            foreach (var id in _newTitles.Keys)
            {
                if (!_newTitles.TryRemove(id, out var folder) || !_cache.ContainsKey(id.ToString("N"))) continue;
                try
                {
                    var next = folder;
                    for (var hops = 0; hops < 8 && next != Guid.Empty; hops++)
                    {
                        var above = _libraryManager.GetItemById<BaseItem>(next);
                        next = above?.ParentId ?? Guid.Empty;
                        if (above is BoxSet { LinkedChildren.Length: 0 } collection
                            && !(_memberCollections.TryGetValue(id, out var built) && built.Contains(collection.Id.ToString("N")))) EnqueueUpdate(collection.Id);
                    }
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[TagCache] Failed to look for the collection {id} is in: {ex.Message}");
                    _newTitles.TryAdd(id, folder);
                }
            }
        }

        /// <summary>
        /// Drain <see cref="_collectionMemberChanges"/> and return the cached collections built
        /// from one of those members (see <see cref="_collectionMembers"/>), or null when none
        /// was recorded. A collection that can't be checked counts as one of them.
        /// </summary>
        private List<Guid>? TakeCollectionsOfChangedMembers()
        {
            if (_collectionMemberChanges.IsEmpty) return null;
            var members = new HashSet<Guid>();
            var anyRemoved = false;
            foreach (var key in _collectionMemberChanges.Keys)
            {
                // Removed one by one: a member recorded meanwhile stays for the next call.
                if (!_collectionMemberChanges.TryRemove(key, out var removed) || !Guid.TryParse(key, out var id)) continue;
                members.Add(id);
                anyRemoved |= removed;
            }

            if (members.Count == 0) return null;
            var found = new List<Guid>();
            foreach (var member in members)
            {
                if (!_memberCollections.TryGetValue(member, out var collections)) continue;
                foreach (var collectionKey in collections)
                {
                    if (_cache.TryGetValue(collectionKey, out var entry) && entry.Type == nameof(BaseItemKind.BoxSet)
                        && Guid.TryParse(collectionKey, out var collectionId) && !found.Contains(collectionId))
                    {
                        found.Add(collectionId);
                    }
                }
            }

            foreach (var collectionId in CachedCollectionIds())
            {
                if (_collectionMembers.ContainsKey(collectionId.ToString("N"))) continue;

                // Not built since its members were recorded: check its links.
                try
                {
                    if (_libraryManager.GetItemById<BaseItem>(collectionId) is Folder folder && LinksAny(folder, members, anyRemoved)) found.Add(collectionId);
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[TagCache] Failed to check collection {collectionId} for changed members: {ex.Message}");
                    found.Add(collectionId);
                }
            }

            return found;
        }

        /// <summary>
        /// Whether a collection may link to any of <paramref name="members"/>. A link naming a
        /// member's id matches, including one whose item has been deleted. A link without an id
        /// is either by path, resolved here, or one Jellyfin could not resolve (it clears the id
        /// of a link whose item is gone), which may be a removed member when
        /// <paramref name="anyRemoved"/> is set.
        /// </summary>
        private bool LinksAny(Folder folder, HashSet<Guid> members, bool anyRemoved)
        {
            var unresolved = false;
            foreach (var link in folder.LinkedChildren ?? Array.Empty<LinkedChild>())
            {
                if (link == null) continue;
                if (link.ItemId is { } id && id != Guid.Empty)
                {
                    if (members.Contains(id)) return true;
                }
                else
                {
                    unresolved = true;
                }
            }

            if (!unresolved) return false;
            return anyRemoved || _libraryManager.MemberIds(folder).Any(members.Contains);
        }

        /// <summary>Whether a cached collection was built from the item with this cache key.</summary>
        private bool IsCollectionMember(string key) => Guid.TryParse(key, out var id) && IsCollectionMember(id);

        /// <summary>Whether a cached collection's languages or added date were built from <paramref name="id"/>.</summary>
        private bool IsCollectionMember(Guid id) =>
            _memberCollections.TryGetValue(id, out var collections) && collections.Length > 0;

        /// <summary>
        /// Set what a collection was built from, keeping <see cref="_memberCollections"/> in step.
        /// Returns whether the members differ from those recorded before.
        /// </summary>
        private bool SetCollectionMembers(string collectionKey, Guid[] members)
        {
            lock (_collectionIndexLock)
            {
                var before = _collectionMembers.TryGetValue(collectionKey, out var previous) ? previous : null;
                if (before != null && before.SequenceEqual(members)) return false;
                foreach (var member in before ?? Array.Empty<Guid>())
                {
                    if (Array.IndexOf(members, member) < 0) UnlinkMember(member, collectionKey);
                }

                foreach (var member in members)
                {
                    var current = _memberCollections.TryGetValue(member, out var keys) ? keys : Array.Empty<string>();
                    if (Array.IndexOf(current, collectionKey) < 0) _memberCollections[member] = [.. current, collectionKey];
                }

                _collectionMembers[collectionKey] = members;
                _collectionMembersUnsaved = true;
                return true;
            }
        }

        /// <summary>Remove one collection from a member's reverse-index entry. Under _collectionIndexLock.</summary>
        private void UnlinkMember(Guid member, string collectionKey)
        {
            if (!_memberCollections.TryGetValue(member, out var keys) || Array.IndexOf(keys, collectionKey) < 0) return;
            var rest = Array.FindAll(keys, key => key != collectionKey);
            if (rest.Length == 0) _memberCollections.TryRemove(member, out _);
            else _memberCollections[member] = rest;
        }

        /// <summary>Drop a collection from the member index (it was removed from the cache).</summary>
        private void ForgetCollection(string collectionKey)
        {
            lock (_collectionIndexLock)
            {
                if (_collectionMembers.TryRemove(collectionKey, out var members))
                {
                    foreach (var member in members) UnlinkMember(member, collectionKey);
                    _collectionMembersUnsaved = true;
                }

                _collectionEntrylessLanguages.TryRemove(collectionKey, out _);
            }
        }

        /// <summary>
        /// Queued work discarded while the cache is off: a queued collection rebuild has no
        /// save time of its own for the re-enable reconcile to find, so its members are
        /// recorded again (<see cref="_collectionMemberChanges"/> outlives the release, and
        /// the reconcile queues their collections).
        /// </summary>
        private void KeepCollectionRebuilds(IReadOnlyList<(Guid Id, bool Removed)> discarded)
        {
            foreach (var (id, removed) in discarded)
            {
                if (removed || !_collectionMembers.TryGetValue(id.ToString("N").ToLowerInvariant(), out var members)) continue;
                foreach (var member in members) _collectionMemberChanges.TryAdd(member.ToString("N").ToLowerInvariant(), false);
            }
        }

        /// <summary>
        /// Union of audio languages, and of subtitle languages, across a BoxSet's
        /// movie and series members, linked or in its folder.
        /// LinkedChildren is a manual join (not a parent pointer), so this is
        /// resolved live rather than tracked per member. Membership edits re-enqueue
        /// the BoxSet itself (see TagCacheMonitor); a member whose languages change or
        /// which is removed queues the collections built from it (see
        /// QueueCollectionsOfChangedMembers and <see cref="_collectionMembers"/>, which
        /// this records). <c>NewestMember</c> is the most recently added member of any kind the
        /// cache holds, outside the excluded libraries (its DateCreated in Unix ms and its key), or
        /// null. A member whose added date changes queues the collection the same way.
        /// <c>From</c> is the members the languages come from, in the entry's id format, and <c>Within</c> those of
        /// them that have no entry of their own with the episodes and further files read in them, or null.
        /// Throws when a member cannot be read, before anything is recorded.
        /// </summary>
        private (string[] Audio, string[] Subtitles, string[] SdhSubtitles, (long Added, string Id)? NewestMember, string[] From, string[]? Within) GetCollectionLanguages(BaseItem collection, bool record, EpisodeScanMemo? pass)
        {
            if (collection is not Folder folder) return (Array.Empty<string>(), Array.Empty<string>(), Array.Empty<string>(), null, Array.Empty<string>(), null);

            var languages = new HashSet<string>();
            var subtitles = new HashSet<string>();
            var sdh = new HashSet<string>();
            var members = new HashSet<Guid>();
            var entryless = new Dictionary<Guid, string>();
            var from = new List<string>();
            var within = new List<string>();
            (long Added, string Id)? newest = null;
            var linked = _libraryManager.ReadInPages(_libraryManager.MemberIds(folder)).ToList();
            // A folder-based box set holds its members as real children, not links.
            var all = linked.Concat(folder.Children?.ToArray() ?? Array.Empty<BaseItem>()).DistinctBy(member => member.Id).ToList();
            foreach (var member in all)
            {
                if (!IsDatedCollectionMember(member) || IsInExcludedLibrary(member)) continue;
                members.Add(member.Id);
                if (ToUnixMilliseconds(member.DateCreated) is { } added && (newest == null || added > newest.Value.Added))
                {
                    newest = (added, member.Id.ToString("N").ToLowerInvariant());
                }
            }

            foreach (var member in all)
            {
                if (member.GetBaseItemKind() is not (BaseItemKind.Movie or BaseItemKind.Series)) continue;
                members.Add(member.Id);
                from.Add(member.Id.ToString("N"));
                var (memberAudio, memberSubtitles, memberSdh, inside, hasEntry) = MemberLanguages(member, pass);
                if (pass?.LanguagesUnread.GetValueOrDefault(member.Id) is { } unread) pass.LanguagesUnread[collection.Id] = unread;
                languages.UnionWith(memberAudio);
                subtitles.UnionWith(memberSubtitles);
                sdh.UnionWith(memberSdh);
                if (hasEntry) continue; // its entry says what it was read from
                entryless[member.Id] = LanguageFingerprint(memberAudio, memberSubtitles, memberSdh, inside);
                within.Add(member.Id.ToString("N"));
                within.AddRange(inside);
            }

            var read = within.Count == 0 ? null : within.Distinct(StringComparer.Ordinal).ToArray();

            // Only a build whose entry the cache stores records what it read: an on-demand
            // build (a native poster) racing a load or a rebuild must not stand for it.
            if (!record) return (languages.ToArray(), subtitles.ToArray(), sdh.ToArray(), newest, from.Distinct(StringComparer.Ordinal).ToArray(), read);
            var collectionKey = collection.Id.ToString("N").ToLowerInvariant();
            _collectionEntrylessLanguages[collectionKey] = entryless;
            if (SetCollectionMembers(collectionKey, members.ToArray()))
            {
                Interlocked.Exchange(ref _collectionMembersDirty, 1);
            }

            if (_collectionsAwaitingBuild.TryRemove(collectionKey, out _) && _collectionsAwaitingBuild.IsEmpty)
            {
                // The last collection of the one-time repair: the index can be saved now.
                _collectionMembersUnsaved = true;
                Interlocked.Exchange(ref _collectionMembersDirty, 1);
            }

            return (languages.ToArray(), subtitles.ToArray(), sdh.ToArray(), newest, from.Distinct(StringComparer.Ordinal).ToArray(), read);
        }

        /// <summary>
        /// Fill a BoxSet's entry from its members. A BoxSet has no media streams of its own: its language tags are
        /// the union of its manually-linked movie and series members'. "Just Added" on a collection follows its
        /// newest member (LatestEpisodeAdded / LatestEpisodeId), never its own DateCreated: Jellyfin's automatic
        /// TMDB collections can be created again by a library scan.
        /// </summary>
        private void SetCollectionFacts(TagCacheEntry entry, BaseItem collection, bool record, EpisodeScanMemo? pass)
        {
            (entry.AudioLanguages, entry.SubtitleLanguages, entry.SdhSubtitleLanguages, var newestMember, entry.QualityEpisodeIds, entry.OtherFileIds) = GetCollectionLanguages(collection, record, pass);
            entry.LatestEpisodeAdded = newestMember?.Added;
            entry.LatestEpisodeId = newestMember?.Id;
        }

        /// <summary>
        /// A collection's languages as one user may see them: from the members in <paramref name="access"/> only, each
        /// as that user sees it (a series without its hidden episodes). The shared entry when that changes nothing. A
        /// visible member without an entry of its own (the server's cache is off, or its library is left out of it) is
        /// read for <paramref name="reader"/>; without one, where a list of posters waits, it adds nothing.
        /// </summary>
        private TagCacheEntry FilterCollectionLanguages(TagCacheEntry entry, string[] members, ItemAccess access, IReadOnlyDictionary<string, TagCacheEntry> cache, JUser? reader)
        {
            var visible = Array.FindAll(members, access.Contains);
            var within = entry.OtherFileIds == null ? null : Array.FindAll(entry.OtherFileIds, access.Contains);
            var changed = visible.Length < members.Length || within?.Length < entry.OtherFileIds?.Length;
            var seen = new List<SeenLanguages>(visible.Length);
            var unread = new List<string>();
            foreach (var id in visible)
            {
                if (!cache.TryGetValue(id, out var member))
                {
                    unread.Add(id);
                    continue;
                }

                var filteredMember = FilterQuality(member, access, cache);
                changed |= !ReferenceEquals(filteredMember, member);
                seen.Add(new(filteredMember.AudioLanguages, filteredMember.SubtitleLanguages, filteredMember.SdhSubtitleLanguages));
            }

            // A member that lost its entry since is not among them: what it was read from is not known until the collection is built again.
            changed = changed || (unread.Count > 0 && unread.Except(entry.OtherFileIds ?? [], StringComparer.Ordinal).Any());
            if (!changed) return entry;
            if (reader != null) ReadMembers(unread, reader, seen);
            string[] Union(Func<SeenLanguages, IEnumerable<string>?> languages) => seen.SelectMany(member => languages(member) ?? Array.Empty<string>()).Distinct(StringComparer.Ordinal).ToArray();
            var filtered = entry.Clone();
            filtered.AudioLanguages = Union(member => member.Audio);
            filtered.SubtitleLanguages = Union(member => member.Subtitles);
            filtered.SdhSubtitleLanguages = Union(member => member.Sdh);
            filtered.QualityEpisodeIds = visible;
            filtered.OtherFileIds = within;
            return filtered;
        }

        /// <summary>What one member adds to a collection's languages for one user.</summary>
        private readonly record struct SeenLanguages(IEnumerable<string>? Audio, IEnumerable<string>? Subtitles, IEnumerable<string>? Sdh);

        /// <summary>
        /// Reads members without a cache entry as <paramref name="reader"/> sees them into <paramref name="seen"/>. One that
        /// cannot be read adds nothing.
        /// </summary>
        private void ReadMembers(List<string> ids, JUser reader, List<SeenLanguages> seen)
        {
            foreach (var id in ids)
            {
                try
                {
                    if (_libraryManager.GetItemById(Guid.ParseExact(id, "N")) is not { } member) continue;
                    if (member.GetBaseItemKind() == BaseItemKind.Series)
                    {
                        if (TryScanForUser(member, reader) is { } facts) seen.Add(new(facts.Languages, facts.Subtitles, facts.SdhSubtitles));
                        continue;
                    }

                    var (streams, _, audio, _, subtitles) = ExtractMediaData(member, null, user: reader);
                    seen.Add(new(audio, subtitles, SubtitleAccessibility.Languages(streams)));
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[TagCache] Failed to read collection member {id} for a user: {ex.Message}");
                }
            }
        }

        /// <summary>
        /// Whether a collection member's added date can stand for the collection's "Just Added": a kind the
        /// cache holds, so it gets an entry of its own (built already or not; the per-user filter reads it
        /// later). Never another collection: its own date is reset when a tool creates it again.
        /// </summary>
        /// <param name="member">A linked or real child of a BoxSet.</param>
        internal static bool IsDatedCollectionMember(BaseItem member) =>
            member.GetBaseItemKind() is var kind && kind != BaseItemKind.BoxSet && TaggableTypes.Contains(kind);

        /// <summary>
        /// The audio, subtitle and SDH languages one Movie or Series member adds to a
        /// collection: a movie's own streams; a series' cache entry (from the full build in
        /// progress, else the published cache), or its episodes' streams when it has none
        /// (a series in an excluded library, or not built yet). <c>HasEntry</c> is false
        /// when the member has no cache entry of its own; <c>Inside</c> then is the episodes and further files read
        /// (N format): what is said of them is only for who may open them.
        /// </summary>
        private (IEnumerable<string> Audio, IEnumerable<string> Subtitles, IEnumerable<string> Sdh, IReadOnlyCollection<string> Inside, bool HasEntry) MemberLanguages(BaseItem member, EpisodeScanMemo? pass)
        {
            var key = member.Id.ToString("N").ToLowerInvariant();
            if (member.GetBaseItemKind() == BaseItemKind.Movie)
            {
                var (streams, sources, audio, _, subtitles) = ExtractMediaData(member, pass);
                return (audio, subtitles, SubtitleAccessibility.Languages(streams), OtherFiles(member.Id, sources) ?? [], (_buildingCache ?? _cache).ContainsKey(key));
            }

            if ((_buildingCache ?? _cache).TryGetValue(key, out var seriesEntry) && seriesEntry.AudioLanguages != null)
            {
                return (seriesEntry.AudioLanguages, seriesEntry.SubtitleLanguages ?? Array.Empty<string>(), seriesEntry.SdhSubtitleLanguages ?? Array.Empty<string>(), [], true);
            }

            var audioSet = new HashSet<string>();
            var subtitleSet = new HashSet<string>();
            var sdhSet = new HashSet<string>();
            var inside = new List<string>();
            var episodes = _libraryManager.GetItemList(new InternalItemsQuery
            {
                ParentId = member.Id,
                IncludeItemTypes = new[] { BaseItemKind.Episode },
                IsVirtualItem = false,
                Recursive = true,
                DtoOptions = HydrationOptions,
            });
            foreach (var episode in episodes)
            {
                var (episodeStreams, episodeSources, episodeLanguages, _, episodeSubtitles) = ExtractMediaData(episode, pass);
                inside.Add(episode.Id.ToString("N"));
                inside.AddRange(OtherFiles(episode.Id, episodeSources) ?? []);
                if (pass?.LanguagesUnread.GetValueOrDefault(episode.Id) is { } unread) pass.LanguagesUnread[member.Id] = unread;
                sdhSet.UnionWith(SubtitleAccessibility.Languages(episodeStreams));
                audioSet.UnionWith(episodeLanguages ?? Array.Empty<string>());
                subtitleSet.UnionWith(episodeSubtitles);
            }

            return (audioSet, subtitleSet, sdhSet, inside, (_buildingCache ?? _cache).ContainsKey(key));
        }

        /// <summary>An order-independent key for a member's language facts and the episodes and files they were read from.</summary>
        private static string LanguageFingerprint(IEnumerable<string> audio, IEnumerable<string> subtitles, IEnumerable<string> sdh, IReadOnlyCollection<string> inside) =>
            string.Join(",", audio.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal)) + "|"
            + string.Join(",", subtitles.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal)) + "|"
            + string.Join(",", sdh.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal)) + "|"
            + FormatAccessRevision(inside.Count, inside.Aggregate(0UL, (sum, id) => unchecked(sum + StableKeyHash(id))));

        /// <summary>
        /// Record a collection member that has no entry of its own when its languages differ
        /// from those any of its collections was last built with (or that collection did not
        /// read it as entry-less). Only for an item some cached collection was built from;
        /// reads its streams.
        /// </summary>
        private void RecordEntrylessMember(BaseItem item)
        {
            if (item.GetBaseItemKind() is not (BaseItemKind.Movie or BaseItemKind.Series)) return; // gives no languages; its date counts once it has an entry
            if (!_memberCollections.TryGetValue(item.Id, out var collections) || collections.Length == 0) return;
            string? fingerprint = null; // unknown: differs from every fingerprint, so the collections read it themselves
            try
            {
                var (audio, subtitles, sdh, inside, _) = MemberLanguages(item, null);
                fingerprint = LanguageFingerprint(audio, subtitles, sdh, inside);
            }
            catch (Exception ex)
            {
                _logger.Warning($"[TagCache] Failed to read collection member {item.Id}: {ex.Message}");
            }

            foreach (var collectionKey in collections)
            {
                if (!_collectionEntrylessLanguages.TryGetValue(collectionKey, out var builtWith)
                    || !builtWith.TryGetValue(item.Id, out var before) || before != fingerprint)
                {
                    _collectionMemberChanges.TryAdd(item.Id.ToString("N").ToLowerInvariant(), false);
                    return;
                }
            }
        }
    }
}
