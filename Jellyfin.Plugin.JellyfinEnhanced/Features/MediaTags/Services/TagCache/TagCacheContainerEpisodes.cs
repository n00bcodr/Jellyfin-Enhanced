using System.Collections.Concurrent;
using Jellyfin.Data.Enums;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Model.Querying;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// What Series and Season entries take from their episodes: the representative episode, language unions, Status
    /// facts and quality summary, from one read per episode however many containers it belongs to.
    /// </summary>
    public partial class TagCacheService
    {
        private readonly LanguageIdentities _languageIdentities;

        /// <summary>
        /// What one episode contributes to its parents' Series/Season entries:
        /// its audio languages (null when it has no audio/video streams, so it
        /// can't be a tag source) and, when its own entry was built in the same
        /// pass, that entry's stream data. Kept per episode id for the length of
        /// one full build, reconcile or incremental batch (see
        /// <see cref="BuildEntryForItem"/>), so an episode's streams are read once
        /// however many of its parents are rebuilt alongside it.
        /// <see cref="Placement"/> is what the full build needs to file the
        /// episode under its containers without re-querying them; set whenever
        /// the episode's own entry was built in the pass (or the full build
        /// hydrated it for its containers).
        /// <see cref="Subtitles"/> is the episode's subtitle languages (empty,
        /// never null, for an episode without usable streams: it adds nothing
        /// to the union).
        /// </summary>
        private readonly record struct EpisodeScan(string[]? Languages, TagStreamData? StreamData, EpisodePlacement? Placement = null, MediaNamingTags? NamingTags = null, string[]? Subtitles = null);

        /// <summary>
        /// The fields of an episode its parents' entries read: where it sits in
        /// the tree (<see cref="ParentId"/>, <see cref="SeasonId"/> — together
        /// they decide which containers it belongs to, see
        /// <see cref="BuildContainerEpisodeIndex"/>), whether it is a special
        /// (<see cref="ParentIndexNumber"/>), the genres a container without its
        /// own falls back to, when it was added (<see cref="DateCreated"/>, for the
        /// container's LatestEpisodeAdded), and its scan sort key (<see cref="SortDate"/>,
        /// <see cref="SortName"/>, only compared to break ties). All are stored
        /// columns of the episode's row, so they are what the container's own
        /// episode query would have hydrated.
        /// </summary>
        private readonly record struct EpisodePlacement(
            Guid ParentId,
            Guid SeasonId,
            int? ParentIndexNumber,
            string[] Genres,
            DateTime? SortDate,
            int? SortYear,
            string? SortName,
            DateTime DateCreated,
            DateTime? PremiereDate = null,
            int? IndexNumber = null,
            int? IndexNumberEnd = null)
        {
            public static EpisodePlacement Of(MediaBrowser.Controller.Entities.TV.Episode episode)
            {
                // Jellyfin's PremiereDate sort key: the premiere date, else
                // January 1st of the production year. A year that has no such
                // date is kept as itself so it only ties with the same year.
                var year = episode.PremiereDate == null ? episode.ProductionYear : null;
                var sortDate = episode.PremiereDate
                    ?? (year is >= 1 and <= 9999 ? DateTime.MinValue.AddYears(year.Value - 1) : null);
                return new(
                    episode.ParentId,
                    episode.SeasonId,
                    episode.ParentIndexNumber,
                    episode.Genres,
                    sortDate,
                    sortDate == null ? year : null,
                    episode.SortName,
                    episode.DateCreated,
                    episode.PremiereDate,
                    episode.IndexNumber,
                    episode.IndexNumberEnd);
            }

            /// <summary>Whether the scan's ORDER BY ranks the two equal.</summary>
            public bool SortsEqualTo(in EpisodePlacement other) =>
                SortDate == other.SortDate
                && SortYear == other.SortYear
                && string.Equals(SortName, other.SortName, StringComparison.Ordinal);
        }

        /// <summary>
        /// Per-pass <see cref="EpisodeScan"/> memo, keyed by episode id.
        /// Concurrent because the full build fills it from parallel workers.
        /// <see cref="Pending"/> is set by the incremental passes (flush batch,
        /// reconcile) to the ids being rebuilt in that pass: every other episode
        /// already has a current entry in the live cache, so a container scan
        /// takes its languages from there instead of re-reading its streams (a
        /// 400-episode series touched by one episode change would otherwise open
        /// 400 files). Null for the full build, whose live cache is the previous
        /// generation. <see cref="ContainerIndex"/> is set by the full build only,
        /// between its episode and container passes (see
        /// <see cref="BuildFullCacheBody"/>); while it is set, container scans
        /// read their episodes from it instead of querying the library (all but
        /// its <see cref="ContainerEpisodeIndex.PagedScan"/> containers).
        /// </summary>
        private sealed class EpisodeScanMemo : ConcurrentDictionary<Guid, EpisodeScan>
        {
            public IReadOnlySet<Guid>? Pending { get; init; }

            /// <summary>The media sources read along with the page being built (see <see cref="HydrateWithMedia"/>); any other item is asked itself.</summary>
            public IReadOnlyDictionary<Guid, MediaBrowser.Model.Dto.MediaSourceInfo> Media { get; set; } = System.Collections.Immutable.ImmutableDictionary<Guid, MediaBrowser.Model.Dto.MediaSourceInfo>.Empty;

            public ContainerEpisodeIndex? ContainerIndex { get; set; }

            /// <summary>Library id per series id (see <see cref="ItemLibraryResolver"/>), shared by a show's seasons and episodes.</summary>
            public ConcurrentDictionary<Guid, string?> LibraryBySeries { get; } = new();
            public Dictionary<Guid, StatusSiblingFacts> StatusSiblings { get; } = new();

            /// <summary>
            /// Items whose languages rest on a file header that could not be read in this pass, their own or (series,
            /// seasons, collections) one of their members': built, but to be tried again like a failed build. With each its files.
            /// </summary>
            public ConcurrentDictionary<Guid, string[]> LanguagesUnread { get; } = new();
        }

        /// <summary>
        /// The full build's answer to every container's episode query, computed
        /// once from one library-wide ordered episode list: for each Series/
        /// Season id, its non-virtual episodes in scan order
        /// (<see cref="Members"/>), plus the few episodes that had no entry of
        /// their own in the episode pass (<see cref="Late"/>, e.g. added after
        /// its id query), hydrated here so a container can read them the way its
        /// scan would have. <see cref="PagedScan"/> lists the containers whose
        /// scan order the list can't reproduce (sort-key ties across one of the
        /// scan's page boundaries); they run their own scan instead. Read-only
        /// once built, so parallel container builds share it without locking.
        /// </summary>
        private sealed class ContainerEpisodeIndex
        {
            public ContainerEpisodeIndex(
                Dictionary<Guid, List<Guid>> members,
                Dictionary<Guid, MediaBrowser.Controller.Entities.TV.Episode> late,
                HashSet<Guid> pagedScan)
            {
                Members = members;
                Late = late;
                PagedScan = pagedScan;
            }

            public Dictionary<Guid, List<Guid>> Members { get; }

            public Dictionary<Guid, MediaBrowser.Controller.Entities.TV.Episode> Late { get; }

            public HashSet<Guid> PagedScan { get; }
        }

        /// <summary>
        /// A container's representative episode, as its entry needs it: genres
        /// for the fallback and the stream data its quality tags come from —
        /// shared from the episode's own entry when this pass built it,
        /// otherwise read from <see cref="Item"/>.
        /// </summary>
        private sealed record RepresentativeEpisode(string[] Genres, TagStreamData? StreamData, BaseItem? Item, MediaNamingTags? NamingTags);

        // Page size for hydrating library items during full builds and
        // reconciliation. Fetching the whole library with one GetItemList call
        // materializes every BaseItem (full metadata, people, streams) at once,
        // which on very large libraries (tens of thousands of items) can exceed
        // the server's memory and OOM-kill Jellyfin. Fetching ids first and then
        // hydrating in fixed-size pages bounds peak memory to one page of items
        // regardless of library size. The resulting TagCacheEntry objects are
        // small (a few hundred bytes) so the cache itself stays cheap.
        private const int HydrationPageSize = 500;

        // What HydrateInPages loads per item: the stored columns (genres,
        // ratings, name, path, series/season ids and numbers, the version and
        // linked-children data GetMediaSources reads) plus provider ids for the
        // TMDB ids. The default options would also join every image row and
        // every user's user-data row, which no entry reads; the hydrated items
        // are never saved back. A fresh instance per query: Jellyfin may adjust
        // a query's options.
        private static DtoOptions HydrationOptions => new(false)
        {
            Fields = new[] { ItemFields.ProviderIds },
            EnableImages = false,
            EnableUserData = false
        };

        /// <summary>What <see cref="ScanContainerEpisodes"/> finds in a Series' or Season's episodes.</summary>
        private sealed record ContainerFacts(RepresentativeEpisode? FirstEpisode, string[] Languages, string[]? Partial, long? LatestAdded, string? LatestEpisodeId,
            StatusTagsEpisodeFacts StatusFacts, TagQualitySummary? QualitySummary, string[] QualityIds, string[] Subtitles, string[] SdhSubtitles, string[]? OtherFiles);

        /// <summary>
        /// One pass over a Series/Season's episodes: picks the representative
        /// episode (same rule as <see cref="TagEpisodeSelector.GetFirstEpisode"/>)
        /// and aggregates audio languages across every episode with streams.
        /// Returns the union as <c>Languages</c> and, as <c>Partial</c>, the
        /// languages missing from at least one episode — so the card can show a
        /// dub that only covers part of the show differently from one that covers
        /// all of it (#557). <c>Partial</c> is null when every language is full.
        /// Specials don't count against a Series' full languages (an untranslated
        /// special shouldn't demote a complete dub) unless the container is the
        /// Specials season itself or the series has nothing but specials. Episodes
        /// whose audio has no language tag are neutral: an untagged track says
        /// nothing about which language it is, so it neither adds to the union nor
        /// marks every other language as partial.
        /// The "on every episode" test is <see cref="ContainerLanguages"/>'s <c>Covers</c> over
        /// <see cref="LanguageIdentities.Of"/>, not raw-code equality: one season
        /// tagged "eng" and the next "en" (or "fr-FR" vs "fre") is still one
        /// complete English/French dub, while an "es-ES" track that sits next to
        /// "es-419" on some episodes stays partial even if "es-419" is on all.
        /// <paramref name="episodeScans"/> is the pass's per-episode memo (see
        /// <see cref="BuildEntryForItem"/>); episodes missing from it are taken
        /// from their live cache entry when the pass allows it (see
        /// <see cref="EpisodeScanMemo"/>) or read here, and recorded for the
        /// next container. In the full build the episodes come from the memo's
        /// <see cref="EpisodeScanMemo.ContainerIndex"/> rather than a query per
        /// container (except for its <see cref="ContainerEpisodeIndex.PagedScan"/>
        /// containers); both walks feed the same per-episode step in the same
        /// order, so they produce the same entry. An episode that cannot be read
        /// fails the whole scan (it throws) and leaves no memo record: without
        /// it the languages and quality would describe a different show.
        /// </summary>
        private ContainerFacts ScanContainerEpisodes(
            BaseItem container,
            EpisodeScanMemo? episodeScans, JUser? user = null)
        {
            episodeScans ??= new EpisodeScanMemo();
            var qualityEpisodes = new List<SeriesQualityAggregation.Episode>();
            // Status Tags schedule/milestone facts over the same walk (newest
            // aired episode, season premiere, a season's added span).
            var statusFacts = new StatusTagsEpisodeFacts(
                container is MediaBrowser.Controller.Entities.TV.Season,
                (container as MediaBrowser.Controller.Entities.TV.Season)?.IndexNumber);

            // Newest DateCreated over every episode the walk visits (with or
            // without streams), for the Status Tags "New Episode" badge, and the
            // episode it came from (the per-user filter drops the date for a
            // user who can't see that episode, see GetCacheForUserCore).
            DateTime? latestAdded = null;
            Guid latestId = Guid.Empty;
            void NoteAdded(Guid id, DateTime dateCreated)
            {
                if (dateCreated != default && (latestAdded == null || dateCreated > latestAdded))
                {
                    latestAdded = dateCreated;
                    latestId = id;
                }
            }

            var containerIsSeason = container is MediaBrowser.Controller.Entities.TV.Season;
            var containerLanguages = new ContainerLanguages(containerIsSeason, _languageIdentities.Of);
            bool Accumulate(int? parentIndexNumber, string[]? languages, string[]? subtitles) => containerLanguages.Add(parentIndexNumber, languages, subtitles);

            RepresentativeEpisode? firstEp;
            if (episodeScans.ContainerIndex is { } index && !index.PagedScan.Contains(container.Id))
            {
                // Full build: the container's episodes come from the index, in
                // the order its scan would have returned them, and every one of
                // them already has its memo record (or is a Late episode, read
                // here exactly as the scan's callback below would).
                var members = index.Members.TryGetValue(container.Id, out var ids) ? ids : new List<Guid>();
                var first = TagEpisodeSelector.SelectRepresentative(
                    members.Select(id => ReadIndexedEpisode(id, index, episodeScans)),
                    containerIsSeason,
                    episode => episode.ParentIndexNumber,
                    episode =>
                    {
                        qualityEpisodes.Add(new(episode.Id.ToString("N"), ToUnixMilliseconds(episode.PremiereDate), episode.StreamData, episode.NamingTags?.Source, episode.NamingTags?.Edition));
                        NoteAdded(episode.Id, episode.DateCreated);
                        statusFacts.Note(episode.Id, episode.DateCreated, episode.PremiereDate, episode.ParentIndexNumber, episode.IndexNumber, episode.IndexNumberEnd);
                        return Accumulate(episode.ParentIndexNumber, episode.Languages, episode.Subtitles);
                    });
                firstEp = first == null ? null : new RepresentativeEpisode(first.Genres, first.StreamData, first.Item, first.NamingTags);
            }
            else
            {
                var first = TagEpisodeSelector.ScanEpisodes(_libraryManager, container, user, episode =>
                {
                    NoteAdded(episode.Id, episode.DateCreated);
                    statusFacts.Note(episode.Id, episode.DateCreated, episode.PremiereDate, episode.ParentIndexNumber, episode.IndexNumber, (episode as MediaBrowser.Controller.Entities.TV.Episode)?.IndexNumberEnd);
                    string[]? languages;
                    string[]? subtitles;
                    TagStreamData? qualityStreams;
                    MediaNamingTags? qualityNaming;
                    if (episodeScans.TryGetValue(episode.Id, out var scan))
                    {
                        languages = scan.Languages;
                        subtitles = scan.Subtitles;
                        qualityStreams = scan.StreamData;
                        qualityNaming = scan.NamingTags;
                    }
                    else if (episodeScans.Pending != null
                        && !episodeScans.Pending.Contains(episode.Id)
                        && _cache.TryGetValue(episode.Id.ToString("N"), out var cached)
                        && string.Equals(cached.Type, "Episode", StringComparison.Ordinal))
                    {
                        // Same "has streams" rule as the episode's own build: its
                        // stream list only ever holds audio/video streams.
                        languages = cached.StreamData?.Streams?.Any(s => s.Type is "Video" or "Audio") == true ? cached.AudioLanguages ?? Array.Empty<string>() : null;
                        subtitles = cached.SubtitleLanguages;
                        qualityStreams = cached.StreamData;
                        qualityNaming = new(cached.Source, cached.Edition);
                        episodeScans[episode.Id] = new EpisodeScan(languages, cached.StreamData, NamingTags: new(cached.Source, cached.Edition), Subtitles: subtitles);
                    }
                    else
                    {
                        var (streams, sources, audioLanguages, namingTags, extractedSubtitles) = ExtractMediaData(episode, episodeScans, user: user);
                        languages = streams.Any(s => s.Type is "Video" or "Audio") ? audioLanguages : null;
                        subtitles = extractedSubtitles;
                        qualityStreams = BuildStreamData(episode, streams, sources);
                        qualityNaming = namingTags;
                        episodeScans[episode.Id] = new EpisodeScan(languages, qualityStreams, NamingTags: namingTags, Subtitles: subtitles);
                    }

                    qualityEpisodes.Add(new(episode.Id.ToString("N"), ToUnixMilliseconds(episode.PremiereDate), qualityStreams, qualityNaming?.Source, qualityNaming?.Edition));
                    return Accumulate(episode.ParentIndexNumber, languages, subtitles);
                }, stopAtFirstRegular: false);

                // Stream data the pass already built for this episode (its own
                // entry, or the live cache entry recorded above), if any.
                firstEp = first == null
                    ? null
                    : new RepresentativeEpisode(
                        first.Genres,
                        episodeScans.TryGetValue(first.Id, out var firstScan) ? firstScan.StreamData : null,
                        first,
                        episodeScans.TryGetValue(first.Id, out var namingScan) ? namingScan.NamingTags : null);
            }

            // The first of them is enough: every other one brings the container along with its own retry.
            if (!episodeScans.LanguagesUnread.IsEmpty
                && qualityEpisodes.Select(episode => episodeScans.LanguagesUnread.GetValueOrDefault(Guid.Parse(episode.Id))).FirstOrDefault(files => files != null) is { } unread)
                episodeScans.LanguagesUnread[container.Id] = unread;

            var otherFiles = qualityEpisodes.Where(episode => episode.Streams?.Sources is { Count: > 1 }).SelectMany(episode => OtherFiles(Guid.Parse(episode.Id), episode.Streams!.Sources) ?? []).ToArray();
            var (languagesUnion, partial, subtitleLanguages) = containerLanguages.Result();
            return new ContainerFacts(firstEp, languagesUnion, partial, ToUnixMilliseconds(latestAdded), latestAdded == null ? null : latestId.ToString("N"), statusFacts,
                SeriesQualityAggregation.Build(qualityEpisodes), qualityEpisodes.Select(episode => episode.Id).ToArray(), subtitleLanguages,
                qualityEpisodes.SelectMany(episode => SubtitleAccessibility.Languages(episode.Streams?.Streams)).Distinct(StringComparer.Ordinal).ToArray(), otherFiles.Length == 0 ? null : otherFiles);
        }

        /// <summary>
        /// What a container's scan callback reads from one of its episodes, in
        /// the full build (see <see cref="ReadIndexedEpisode"/>).
        /// </summary>
        private sealed record IndexedEpisode(Guid Id, int? ParentIndexNumber, string[]? Languages, string[] Genres, TagStreamData? StreamData, BaseItem? Item, DateTime DateCreated, DateTime? PremiereDate, int? IndexNumber, MediaNamingTags? NamingTags, string[]? Subtitles, int? IndexNumberEnd = null);

        /// <summary>
        /// One indexed episode as the scan callback in
        /// <see cref="ScanContainerEpisodes"/> would see it: the memo record its
        /// own entry left, or — for a Late episode no earlier container has read
        /// yet — its audio languages read now and recorded for the next
        /// container, the same as the callback does for an episode it can't find
        /// in the memo (a read that throws fails this container's scan, as it
        /// did there). Safe to call from parallel container builds.
        /// </summary>
        private IndexedEpisode ReadIndexedEpisode(Guid id, ContainerEpisodeIndex index, EpisodeScanMemo episodeScans)
        {
            index.Late.TryGetValue(id, out var late);
            if (episodeScans.TryGetValue(id, out var scan) && scan.Placement is { } placement)
            {
                return new IndexedEpisode(id, placement.ParentIndexNumber, scan.Languages, placement.Genres, scan.StreamData, late, placement.DateCreated, placement.PremiereDate, placement.IndexNumber, scan.NamingTags, scan.Subtitles, placement.IndexNumberEnd);
            }

            // The index only lists episodes that have a placement or a Late item.
            var episode = late ?? throw new InvalidOperationException($"Episode {id} is missing from the container index");
            var (streams, sources, audioLanguages, namingTags, subtitles) = ExtractMediaData(episode, episodeScans);
            var languages = streams.Any(s => s.Type is "Video" or "Audio") ? audioLanguages : null;
            var streamData = BuildStreamData(episode, streams, sources);
            episodeScans[id] = new EpisodeScan(languages, streamData, EpisodePlacement.Of(episode), namingTags, subtitles);
            return new IndexedEpisode(id, episode.ParentIndexNumber, languages, episode.Genres, streamData, episode, episode.DateCreated, episode.PremiereDate, episode.IndexNumber, namingTags, subtitles, episode.IndexNumberEnd);
        }

        /// <summary>
        /// Files every non-virtual episode under the Series/Season entries the
        /// full build is about to create, in the order each container's own scan
        /// (<see cref="TagEpisodeSelector.ScanEpisodes"/>) returns them, with one
        /// ordered library-wide id query instead of a paged query per container.
        /// Each of those hydrated its episodes again and filtered on an ancestor
        /// id across the library's episode rows, so their total cost grew with
        /// containers x library episodes (most of a 58k-item build).
        /// <para>
        /// Membership is the scan's own: a recursive ParentId query on a Series
        /// or Season is rewritten by Jellyfin into an AncestorIds filter on that
        /// one id, and an episode's ancestor rows are written with the episode
        /// (<c>Episode.GetAncestorIds</c> at save time): every item up its
        /// ParentId chain, plus its <c>SeasonId</c> (the season it is filed
        /// under even when it sits directly in the series folder). Both are
        /// stored columns, read here from the episode pass's memo; the chain's
        /// folders are the containers themselves (their ParentId read from one
        /// light hydration) and, above or between them, a few library folders
        /// resolved through Jellyfin's item cache. Episodes with no memo record
        /// (no entry of their own this pass, e.g. added after the id query) are
        /// hydrated here and kept as <see cref="ContainerEpisodeIndex.Late"/>,
        /// standing in for the scan's own hydration of them.
        /// </para>
        /// </summary>
        private ContainerEpisodeIndex BuildContainerEpisodeIndex(IReadOnlyList<Guid> containerIds, EpisodeScanMemo episodeScans, CancellationToken cancellationToken)
        {
            // Same library filter as the build's id queries: episodes of an excluded
            // library belong to no container this build makes, and would otherwise all
            // be hydrated below as late episodes.
            var orderedIds = TagEpisodeSelector.GetOrderedEpisodeIds(_libraryManager, IncludedLibraryIds());

            var late = new Dictionary<Guid, MediaBrowser.Controller.Entities.TV.Episode>();
            var lateIds = orderedIds.Where(id => !(episodeScans.TryGetValue(id, out var scan) && scan.Placement != null)).ToList();
            foreach (var page in HydrateInPages(lateIds, cancellationToken))
            {
                foreach (var item in page)
                {
                    if (item is MediaBrowser.Controller.Entities.TV.Episode episode) late[episode.Id] = episode;
                }
            }

            var containerSet = containerIds.ToHashSet();
            var parentOf = new Dictionary<Guid, Guid>();
            foreach (var page in HydrateInPages(containerIds, cancellationToken))
            {
                foreach (var item in page) parentOf[item.Id] = item.ParentId;
            }

            // Containers on a folder's ParentId chain (the folder included),
            // nearest first; memoized per folder, so a season's episodes walk it once.
            var chains = new Dictionary<Guid, Guid[]>();
            Guid[] ContainersOnChain(Guid folderId)
            {
                var path = new List<Guid>();
                var tail = Array.Empty<Guid>();
                for (var id = folderId; id != Guid.Empty;)
                {
                    if (chains.TryGetValue(id, out var known))
                    {
                        tail = known;
                        break;
                    }

                    // Jellyfin's own walk (BaseItem.GetParents) has no guard; a
                    // cycle or absurd depth here just ends the chain.
                    if (path.Count >= 64 || path.Contains(id)) break;
                    path.Add(id);
                    id = ParentIdOf(id);
                }

                for (var i = path.Count - 1; i >= 0; i--)
                {
                    if (containerSet.Contains(path[i])) tail = tail.Prepend(path[i]).ToArray();
                    chains[path[i]] = tail;
                }

                return path.Count > 0 ? chains[folderId] : tail;
            }

            // Same lookup BaseItem.GetParent does; an unresolvable parent ends the chain there too.
            Guid ParentIdOf(Guid id)
            {
                if (!parentOf.TryGetValue(id, out var parentId))
                {
                    try
                    {
                        parentId = _libraryManager.GetItemById(id)?.ParentId ?? Guid.Empty;
                    }
                    catch (Exception ex)
                    {
                        _logger.Warning($"[TagCache] Failed to resolve folder {id} while grouping episodes: {ex.Message}");
                        parentId = Guid.Empty;
                    }

                    parentOf[id] = parentId;
                }

                return parentId;
            }

            var placed = new List<(Guid Id, EpisodePlacement Placement)>(orderedIds.Count);
            var placementOf = new Dictionary<Guid, EpisodePlacement>(orderedIds.Count);
            foreach (var id in orderedIds)
            {
                if (episodeScans.TryGetValue(id, out var scan) && scan.Placement is { } recorded)
                {
                    placed.Add((id, recorded));
                    placementOf[id] = recorded;
                }
                else if (late.TryGetValue(id, out var episode))
                {
                    var placement = EpisodePlacement.Of(episode);
                    placed.Add((id, placement));
                    placementOf[id] = placement;
                }

                // Otherwise gone since the id query (or not loadable): no scan would return it.
            }

            // Episodes the sort ranks equal (e.g. two versions of one episode,
            // stored as separate items) have no order of their own in the id
            // query. A container's scan loads its items with their provider
            // rows joined in (TagEpisodeSelector's scan options keep that join
            // for this reason), and Entity Framework orders
            // such a query by the item key after the requested keys, so within
            // its page the scan returned them by id (as stored: the GUID's
            // string form, which orders the same in either letter case). Do the
            // same here, so the representative and the language order match.
            // That only holds within one page: the page's LIMIT is applied
            // before the key ordering, so which of a tied run lands on each
            // side of a page boundary is up to the database (see PagedScan below).
            for (var start = 0; start < placed.Count;)
            {
                var end = start + 1;
                while (end < placed.Count && placed[end].Placement.SortsEqualTo(placed[start].Placement)) end++;
                if (end - start > 1)
                {
                    placed.Sort(start, end - start, Comparer<(Guid Id, EpisodePlacement Placement)>.Create(
                        (a, b) => string.CompareOrdinal(a.Id.ToString("D"), b.Id.ToString("D"))));
                }

                start = end;
            }

            var members = new Dictionary<Guid, List<Guid>>();
            void Add(Guid containerId, Guid episodeId)
            {
                if (!members.TryGetValue(containerId, out var list)) members[containerId] = list = new List<Guid>();
                list.Add(episodeId);
            }

            foreach (var (id, placement) in placed)
            {
                var chain = placement.ParentId == Guid.Empty ? Array.Empty<Guid>() : ContainersOnChain(placement.ParentId);
                foreach (var containerId in chain) Add(containerId, id);
                if (placement.SeasonId != Guid.Empty
                    && containerSet.Contains(placement.SeasonId)
                    && Array.IndexOf(chain, placement.SeasonId) < 0)
                {
                    Add(placement.SeasonId, id);
                }
            }

            // A tied run that starts on one page of a container's scan and ends
            // on the next can come back in either order across the boundary, so
            // its id order above isn't necessarily the scan's. Only those
            // containers (a run inside one page is fully on that page, so its
            // order there is the id order) are left to their own paged scan,
            // which gives them exactly the entry it always did. A tie needs the
            // same premiere date and sort name (which carries the season and
            // episode numbers), in practice several versions of one episode, and
            // must also cross a 50-episode boundary, so this is rare.
            var pagedScan = new HashSet<Guid>();
            foreach (var (containerId, list) in members)
            {
                for (var start = 0; start < list.Count;)
                {
                    var end = start + 1;
                    while (end < list.Count && placementOf[list[end]].SortsEqualTo(placementOf[list[start]])) end++;
                    if (start / TagEpisodeSelector.ScanPageSize != (end - 1) / TagEpisodeSelector.ScanPageSize)
                    {
                        pagedScan.Add(containerId);
                        break;
                    }

                    start = end;
                }
            }

            return new ContainerEpisodeIndex(members, late, pagedScan);
        }

        /// <summary>
        /// Hydrate library items for the given ids in fixed-size pages
        /// (<see cref="HydrationPageSize"/>). Only one page of full BaseItems is
        /// referenced at a time, which keeps full builds and reconciliation
        /// memory-bounded on arbitrarily large libraries. An id that no longer
        /// resolves (deleted between the id query and its page) is simply absent
        /// from the returned page.
        /// Items are loaded with <see cref="HydrationOptions"/>: the stored
        /// columns plus provider ids, which is everything an entry reads.
        /// </summary>
        private IEnumerable<IReadOnlyList<BaseItem>> HydrateInPages(IReadOnlyList<Guid> ids, CancellationToken cancellationToken)
        {
            foreach (var pageIds in ids.Chunk(HydrationPageSize))
            {
                cancellationToken.ThrowIfCancellationRequested();
                yield return HydratePage(pageIds);
            }
        }

        private IReadOnlyList<BaseItem> HydratePage(Guid[] pageIds)
            => _libraryManager.GetItemList(new InternalItemsQuery { ItemIds = pageIds, DtoOptions = HydrationOptions });

        // Smaller than HydrationPageSize: a page and all its streams stay referenced until its entries are built, and the
        // more of that a garbage collection finds alive, the longer it holds up every request the server answers meanwhile.
        private const int MediaPageSize = 50;

        /// <summary>
        /// <see cref="HydrateInPages"/> for the full build, in pages of <see cref="MediaPageSize"/> with the media sources
        /// of each read at once into <see cref="EpisodeScanMemo.Media"/>. The next page is read while the caller works on
        /// this one, and no more than that: more readers finish sooner, but Jellyfin's own answers wait for them.
        /// </summary>
        private IEnumerable<IReadOnlyList<BaseItem>> HydrateWithMedia(IReadOnlyList<Guid> ids, EpisodeScanMemo pass, CancellationToken cancellationToken)
        {
            var none = pass.Media;
            Task<(IReadOnlyList<BaseItem> Items, IReadOnlyDictionary<Guid, MediaBrowser.Model.Dto.MediaSourceInfo> Media)>? next = null;
            using var chunks = ids.Chunk(MediaPageSize).GetEnumerator();
            void ReadNext()
            {
                next = null;
                if (!chunks.MoveNext()) return;
                var pageIds = chunks.Current;
                next = Task.Run(
                    () =>
                    {
                        var items = HydratePage(pageIds);
                        return (items, _mediaReader?.Read(items) ?? none);
                    },
                    cancellationToken);
            }

            try
            {
                for (ReadNext(); next != null;)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    var page = next.GetAwaiter().GetResult();
                    ReadNext();
                    pass.Media = page.Media;
                    yield return page.Items;
                }
            }
            finally
            {
                pass.Media = none;
                // A caller that stopped early leaves a read running; how it ends is of no interest.
                _ = next?.ContinueWith(ended => ended.Exception, CancellationToken.None, TaskContinuationOptions.OnlyOnFaulted, TaskScheduler.Default);
            }
        }

        /// <summary>
        /// All Season items of a series, for the reconcile sweep's parent repair.
        /// Query failures propagate — the caller logs them and requeues what it
        /// can, so swallowing here would silently disable that retry path.
        /// </summary>
        private IReadOnlyList<BaseItem> GetSeasonsOfSeries(Guid seriesId)
        {
            // IsVirtualItem must match the build/sweep queries: including a
            // virtual season here would add an entry the next sweep's live-id
            // set (virtual-excluded) doesn't contain, so it would be removed,
            // trigger this repair again, and churn the cache version forever.
            return _libraryManager.GetItemList(new InternalItemsQuery
            {
                ParentId = seriesId,
                IncludeItemTypes = new[] { BaseItemKind.Season },
                IsVirtualItem = false,
                Recursive = true,
                DtoOptions = HydrationOptions,
            });
        }
    }
}
