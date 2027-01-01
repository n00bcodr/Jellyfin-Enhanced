using Jellyfin.Database.Implementations;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Reviews;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Persistence;
using MediaBrowser.Model.Entities;
using Microsoft.EntityFrameworkCore;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Activity.Services;

/// <summary>A merged activity row; preserves the existing activity endpoint's JSON shape.</summary>
internal sealed class ActivityFeedItem
{
    public string ActivityType { get; set; } = string.Empty;
    public string UserId { get; set; } = string.Empty;
    public string UserName { get; set; } = string.Empty;
    public bool UserHasPrimaryImage { get; set; }
    public long Timestamp { get; set; }
    public object Item { get; set; } = new { };
    public double? Rating { get; set; }
    public string? Content { get; set; }
    public bool Completed { get; set; }
    public double Progress { get; set; }
}

/// <summary>
/// Selects the newest permitted activity before hydrating card metadata. All lookup
/// caches live inside Build so permission, author and media changes are observed on
/// the next request, and no result can be reused across viewers.
/// </summary>
internal sealed class ActivityFeedBuilder(
    ILibraryManager libraryManager,
    IDbContextFactory<JellyfinDbContext> databases,
    IItemRepository itemRepository,
    Logger logger)
{
    private const int CandidatePageSize = 64;
    private const string TmdbProvider = nameof(MetadataProvider.Tmdb);

    /// <summary>The question <see cref="NumberedTitles"/> keeps these answers under: titles as Jellyfin lists them, so without the other versions of a film.</summary>
    private const string ReviewedTitles = "listed:";

    private sealed record Candidate(ActivityFeedItem Row, Guid ItemId, Guid AuthorId, string? TmdbId = null, string? MediaType = null, string? ReviewKey = null);

    /// <summary>
    /// Merges lightweight records in stable timestamp order. What the viewer may reach of the recorded activity is
    /// asked once for all of it (the store is capped), and for reviews in bounded pages, because each needs its own
    /// lookup; filtered and deleted records are passed over until limit is met.
    /// <paramref name="spoilerGuards"/> is the viewer's Spoiler Guard, as the other rows JE builds apply it.
    /// </summary>
    public List<ActivityFeedItem> Build(
        IEnumerable<ActivityEntry> activity,
        IEnumerable<UserReview> reviews,
        JUser viewer,
        bool viewerIsAdmin,
        PluginConfiguration config,
        int limit,
        CancellationToken cancellationToken = default,
        SpoilerSeerrRedactor.GuardedRows? spoilerGuards = null)
    {
        limit = Math.Clamp(limit, 1, 200);
        var candidates = new List<Candidate>();
        foreach (var entry in activity)
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (entry == null) continue;
            var enabled = entry.ActivityType switch
            {
                ActivityService.ActivityTypeWatched => config.ActivityFeedShowWatched,
                ActivityService.ActivityTypeFavorited => config.ActivityFeedShowFavorited,
                _ => false
            };
            if (!enabled || !Guid.TryParseExact(entry.ItemId, "N", out var itemId)
                || !Guid.TryParseExact(entry.UserId, "N", out var authorId) || authorId == Guid.Empty
                || !DateTimeOffset.TryParse(entry.OccurredAt, out var occurred)) continue;

            candidates.Add(new Candidate(new ActivityFeedItem
            {
                ActivityType = entry.ActivityType,
                UserId = entry.UserId,
                Timestamp = occurred.ToUnixTimeMilliseconds(),
                Completed = entry.Completed,
                Progress = entry.Progress
            }, itemId, authorId));
        }

        if (config.ActivityFeedShowReviewed)
        {
            foreach (var review in reviews)
            {
                cancellationToken.ThrowIfCancellationRequested();
                if (review == null || string.IsNullOrEmpty(review.TmdbId)) continue;
                var timestamp = string.IsNullOrEmpty(review.UpdatedAt) ? review.CreatedAt : review.UpdatedAt;
                if (!DateTimeOffset.TryParse(timestamp, out var occurred)) continue;
                Guid.TryParseExact(review.UserId, "N", out var authorId);
                candidates.Add(new Candidate(new ActivityFeedItem
                {
                    ActivityType = "Reviewed",
                    UserId = review.UserId,
                    Timestamp = occurred.ToUnixTimeMilliseconds(),
                    Rating = review.Rating,
                    Content = review.Content
                }, Guid.Empty, authorId, review.TmdbId.Split(':')[0], review.MediaType, $"{review.MediaType}:{review.TmdbId}"));
            }
        }

        var ownOnly = config.ActivityFeedOwnOnlyForNonAdmins && !viewerIsAdmin && !config.IsTrustedUser(viewer.Id);
        if (ownOnly) candidates.RemoveAll(c => c.AuthorId != viewer.Id);
        var authors = UserRow.Read(databases, candidates.Select(c => c.AuthorId).Where(id => id != Guid.Empty && id != viewer.Id));
        authors[viewer.Id] = UserRow.Of(viewer);

        // OrderBy is stable: equal timestamps retain activity-before-review and
        // store enumeration order, matching the previous merged feed.
        var ordered = candidates
            .Where(c => viewerIsAdmin || c.AuthorId == viewer.Id || !ShouldHideAuthor(authors.GetValueOrDefault(c.AuthorId), config, c.TmdbId != null))
            .OrderByDescending(c => c.Row.Timestamp).ToArray();
        var providerItems = new Dictionary<(string? MediaType, string TmdbId), Guid[]>();
        var items = new Dictionary<Guid, BaseItem?>();
        var summaries = new Dictionary<Guid, object>();
        var results = new List<ActivityFeedItem>(limit);
        // One Watched/Favorited row per person and title: two versions of one title
        // resolve to the same card (see the merge below).
        var shownRows = new Dictionary<(Guid Author, Guid Item, string Type), ActivityFeedItem>();

        // The candidates before it have been taken.
        var next = 0;

        BaseItem? GetItem(Guid id)
        {
            if (!items.TryGetValue(id, out var item))
                items[id] = item = libraryManager.GetItemById(id);
            return item;
        }

        // Every copy of the reviewed title; episode/season reviews use the parent TMDB id. TMDB numbers movies and
        // series separately, so the kind belongs to the number (a review without one matches either).
        Guid[] ReviewedItems(string tmdbId, string? mediaType)
        {
            if (!providerItems.ContainsKey((mediaType, tmdbId))) FindReviewedItems();
            if (!providerItems.TryGetValue((mediaType, tmdbId), out var ids))
            {
                providerItems[(mediaType, tmdbId)] = ids = itemRepository
                    .GetItemIdsByProviders(new Dictionary<string, string> { [TmdbProvider] = tmdbId }, KindsOf(mediaType))?.ToArray() ?? [];
            }
            return ids;
        }

        // The same for the titles of the next reviews at once. Jellyfin compares the numbers of every title of the kind with
        // the ones asked for, so it is asked only about the items that carry one of them, which an index knows. What fails
        // here is asked for one by one, above. Which copies carry a number is remembered, whoever asked; what the viewer may
        // open of them is asked anew each time.
        void FindReviewedItems()
        {
            var numbered = NumberedTitles.Of(libraryManager);
            var changes = numbered.Changes;
            var asked = ordered[(next - 1)..].Where(c => c.TmdbId != null).Take(CandidatePageSize).Select(c => (c.MediaType, TmdbId: c.TmdbId!)).Distinct().Where(k => !providerItems.ContainsKey(k)).ToArray();
            Guid[]? carriers = null;
            foreach (var kind in asked.GroupBy(k => k.MediaType))
            {
                var known = new Dictionary<(string Provider, string Value), List<ProviderMatch>>();
                var numbers = numbered.Recall(ReviewedTitles + kind.Key, kind.Select(k => (TmdbProvider, k.TmdbId)), known).Select(n => n.Value).ToArray();
                foreach (var (_, number) in kind.Where(k => !numbers.Contains(k.TmdbId)))
                    providerItems[(kind.Key, number)] = known.TryGetValue((TmdbProvider, number), out var titles) ? [.. titles.Select(t => t.ItemId)] : [];
                if (numbers.Length == 0) continue;
                cancellationToken.ThrowIfCancellationRequested();
                try
                {
                    carriers ??= databases.GetItemIdsByProviderValues(TmdbProvider, asked.Select(k => k.TmdbId).Distinct().ToArray());
                    var query = new InternalItemsQuery { ItemIds = carriers, HasAnyProviderIds = new() { [TmdbProvider] = numbers }, Recursive = true };
                    if (KindsOf(kind.Key) is { } kinds) query.IncludeItemTypes = kinds;
                    // Without an id Jellyfin would be asked about every item.
                    var copies = (carriers.Length == 0 ? [] : itemRepository.GetItemIdsList(query)).Select(id => (Id: id, TmdbId: GetItem(id)?.GetProviderId(MetadataProvider.Tmdb)))
                        .ToLookup(c => c.TmdbId, c => c.Id, StringComparer.OrdinalIgnoreCase);
                    foreach (var number in numbers) providerItems[(kind.Key, number)] = copies[number].ToArray();
                    numbered.Keep(ReviewedTitles + kind.Key, [.. numbers.Select(n => (TmdbProvider, n))],
                        numbers.ToDictionary(n => (TmdbProvider, n), n => copies[n].Select(id => new ProviderMatch(id, null)).ToList()), changes);
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    logger.Warning($"[ActivityFeed] Looking up reviewed titles one by one: {ex.Message}");
                }
            }
        }

        // What the viewer may reach of the ids asked about so far.
        var asked = new HashSet<Guid>();
        var permitted = new HashSet<Guid>();
        var shownAsOwner = new Dictionary<Guid, Guid>();
        var byNameFavorites = new HashSet<Guid>();
        void AskAccess(IEnumerable<Guid> ids)
        {
            var pageIds = ids.Where(asked.Add).ToArray();
            if (pageIds.Length == 0) return;
            // By-name items are in no library, so no question about libraries is ever about them; they have their own rule.
            var asPage = pageIds.ToHashSet();
            var byName = ByNameIds(ordered
                .Where(c => c.Row.ActivityType == ActivityService.ActivityTypeFavorited && asPage.Contains(c.ItemId))
                .Select(c => c.ItemId).Distinct().ToArray(), GetItem);
            asPage.ExceptWith(byName);
            permitted.UnionWith(PermittedIds(viewer, asPage));
            // Jellyfin 12 hides alternate versions from every user query, so entries stored
            // against them never pass the query above, even for their author. Only those are
            // resolved again, with the rule Jellyfin itself applies to them; the stored id stays
            // what was played or favorited (#1013).
            foreach (var (id, owner) in ResolveHiddenVersions(viewer, asPage.Where(id => !permitted.Contains(id)).ToArray(), GetItem))
                shownAsOwner[id] = owner;
            byNameFavorites.UnionWith(PermittedByNameIds(viewer, byName));
        }

        Guid ShownId(Candidate candidate, Guid itemId)
            => permitted.Contains(itemId) ? itemId
                : shownAsOwner.TryGetValue(itemId, out var owner) ? owner
                : candidate.Row.ActivityType == ActivityService.ActivityTypeFavorited && byNameFavorites.Contains(itemId) ? itemId
                : Guid.Empty;

        while (next < ordered.Length && results.Count < limit)
        {
            var page = new List<(Candidate Candidate, Guid[] ItemIds)>(CandidatePageSize);
            while (next < ordered.Length && page.Count < CandidatePageSize)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var candidate = ordered[next++];
                try
                {
                    var itemIds = candidate.TmdbId == null ? [candidate.ItemId] : ReviewedItems(candidate.TmdbId, candidate.MediaType);
                    if (itemIds.Length > 0) page.Add((candidate, itemIds));
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    logger.Warning($"[ActivityFeed] Skipping activity candidate for {candidate.Row.UserId}: {ex.Message}");
                }
            }

            // Empty/invalid/hidden-author-only feeds never enumerate the library.
            if (page.Count == 0) continue;
            cancellationToken.ThrowIfCancellationRequested();
            AskAccess(page.SelectMany(p => p.ItemIds).Concat(ordered.Where(c => c.TmdbId == null).Select(c => c.ItemId)));
            var about = page.Where(p => p.Candidate.ReviewKey != null).DistinctBy(p => p.Candidate.ReviewKey).ToDictionary(p => p.Candidate.ReviewKey!, p => p.ItemIds);
            // Jellyfin can hide a season or an episode from the viewer whose series is open. Who moderates the reviews reads them all.
            // Their own stay, like those about an episode that is not here: without them they would know that this one is.
            var closed = viewerIsAdmin || VisibleItems.OpensEverything(viewer) ? new HashSet<string>()
                : ReviewAccess.ClosedParts(libraryManager, viewer, ReviewAccess.PartsOf(databases, about.Keys, key => about[key]));
            foreach (var (candidate, itemIds) in page)
            {
                cancellationToken.ThrowIfCancellationRequested();
                if (candidate.ReviewKey != null && candidate.AuthorId != viewer.Id && closed.Contains(candidate.ReviewKey)) continue;
                // The first copy the viewer may open.
                var shownId = itemIds.Select(id => ShownId(candidate, id)).FirstOrDefault(id => id != Guid.Empty);
                if (shownId == Guid.Empty) continue;
                // Reviews keep one row each (per-season reviews share their series' card).
                // Other rows for one person and title merge into the newest, which keeps
                // the highest progress and any completion, as a rewatch of one item does.
                var rowKey = (candidate.AuthorId, shownId, candidate.Row.ActivityType);
                if (candidate.TmdbId == null && shownRows.TryGetValue(rowKey, out var newer))
                {
                    newer.Completed |= candidate.Row.Completed;
                    newer.Progress = Math.Max(newer.Progress, candidate.Row.Progress);
                    continue;
                }
                // Once the feed is full, the rest of this page only merges into shown rows.
                if (results.Count == limit) continue;
                try
                {
                    // What the page of a guarded title, season or episode does not show of its reviews stays out here too.
                    if (candidate.ReviewKey != null && spoilerGuards != null && GetItem(shownId) is { } reviewed
                        && spoilerGuards.HidesReview(IsSeries(candidate, reviewed), candidate.ReviewKey.Split(':', 2)[1], shownId)) continue;
                    if (!summaries.TryGetValue(shownId, out var summary))
                    {
                        var item = GetItem(shownId);
                        if (item == null) continue;
                        summaries[shownId] = summary = BuildSummary(item, GetItem, spoilerGuards);
                    }
                    var author = authors.GetValueOrDefault(candidate.AuthorId);
                    // Nobody's name for a deleted account; the page then says "User".
                    candidate.Row.UserName = author?.Name ?? string.Empty;
                    candidate.Row.UserHasPrimaryImage = author?.HasImage == true;
                    candidate.Row.Item = summary;
                    results.Add(candidate.Row);
                    if (candidate.TmdbId == null) shownRows[rowKey] = candidate.Row;
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    logger.Warning($"[ActivityFeed] Skipping activity item {shownId:N}: {ex.Message}");
                }
            }
        }

        // Watches past the page that filled the feed still count for the shown rows they belong to, so a row's progress
        // and completion never depend on the limit or on how many rows the viewer may see. They never add a row.
        foreach (var candidate in ordered[next..])
        {
            if (candidate.TmdbId != null || candidate.Row.ActivityType != ActivityService.ActivityTypeWatched
                || !shownRows.TryGetValue((candidate.AuthorId, ShownId(candidate, candidate.ItemId), candidate.Row.ActivityType), out var row)) continue;
            row.Completed |= candidate.Row.Completed;
            row.Progress = Math.Max(row.Progress, candidate.Row.Progress);
        }

        return results;
    }

    private static Jellyfin.Data.Enums.BaseItemKind[]? KindsOf(string? mediaType) => mediaType switch
    {
        "movie" => [Jellyfin.Data.Enums.BaseItemKind.Movie],
        "tv" => [Jellyfin.Data.Enums.BaseItemKind.Series],
        _ => null
    };

    private static bool IsSeries(Candidate review, BaseItem item) => review.MediaType switch
    {
        "tv" => true,
        "movie" => false,
        _ => item is not MediaBrowser.Controller.Entities.Movies.Movie
    };

    // Jellyfin's by-name kinds: items with no library of their own (its
    // BaseItemRepository and SimilarItemsAccessFilter use the same list).
    private static readonly Jellyfin.Data.Enums.BaseItemKind[] ItemByNameKinds =
    [
        Jellyfin.Data.Enums.BaseItemKind.Person,
        Jellyfin.Data.Enums.BaseItemKind.Genre,
        Jellyfin.Data.Enums.BaseItemKind.MusicGenre,
        Jellyfin.Data.Enums.BaseItemKind.MusicArtist,
        Jellyfin.Data.Enums.BaseItemKind.Studio
    ];

    /// <summary>
    /// Returns the ids in <paramref name="ids"/> the viewer may reach, by the library, parental and
    /// tag rules of a user's own query. <paramref name="owned"/> switches on Jellyfin's access mode
    /// for versions.
    /// </summary>
    private HashSet<Guid> PermittedIds(JUser viewer, IReadOnlyCollection<Guid> ids, bool owned = false)
        // A user query collapses items sharing a presentation key to one id, and every version
        // of a title shares its primary's key. Grouping runs after the access filters, so
        // turning it off only stops reachable ids from being dropped.
        => VisibleItems.Among(libraryManager, viewer, ids, () => new InternalItemsQuery(viewer) { Recursive = true, GroupByPresentationUniqueKey = false, IncludeOwnedItems = owned });

    /// <summary>
    /// Returns the people, genres, studios and music artists or genres in <paramref name="ids"/> that are in no
    /// library. A music artist can also be a folder in a music library (MusicArtist.IsAccessedByName is
    /// ParentId.IsEmpty()), and that one stays under the library rule.
    /// </summary>
    private HashSet<Guid> ByNameIds(Guid[] ids, Func<Guid, BaseItem?> getItem)
    {
        if (ids.Length == 0) return [];
        try
        {
            var named = libraryManager.GetItemIds(new InternalItemsQuery { IncludeItemTypes = ItemByNameKinds, ItemIds = ids }).ToHashSet();
            named.IntersectWith(ids);
            named.RemoveWhere(id =>
            {
                try
                {
                    return getItem(id) is not { } item || !item.ParentId.Equals(Guid.Empty);
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    logger.Warning($"[ActivityFeed] Skipping activity item {id:N}: {ex.Message}");
                    return true;
                }
            });
            return named;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // Optional rows: on failure they stay hidden and the rest of the feed still loads.
            logger.Warning($"[ActivityFeed] Skipping favorited people, genres and studios: {ex.Message}");
            return [];
        }
    }

    /// <summary>
    /// Returns the by-name items in <paramref name="ids"/> the viewer may reach. Naming their kinds in
    /// IncludeItemTypes makes Jellyfin apply its by-name rule instead of the library one: no restriction
    /// for users without content restrictions, otherwise an item behind the name the user can reach (as
    /// /Persons does).
    /// </summary>
    private HashSet<Guid> PermittedByNameIds(JUser viewer, HashSet<Guid> ids)
    {
        if (ids.Count == 0) return [];
        try
        {
            var query = new InternalItemsQuery(viewer) { Recursive = true, GroupByPresentationUniqueKey = false, IncludeItemTypes = ItemByNameKinds };
            // Only the second rule needs the viewer's libraries, and Jellyfin reads every collection to name them.
            // They come before the ids: a query that names its items gets none.
            if (query.UserHasContentRestrictions) libraryManager.ConfigureUserAccess(query, viewer);
            query.ItemIds = [.. ids];
            return [.. libraryManager.GetItemIds(query).Where(ids.Contains)];
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // Optional rows: on failure they stay hidden and the rest of the feed still loads.
            logger.Warning($"[ActivityFeed] Skipping favorited people, genres and studios: {ex.Message}");
            return [];
        }
    }

    /// <summary>
    /// Maps each denied id that is a hidden version of a title the viewer may reach to the item
    /// Jellyfin lists in its place: its primary version, or the owner of a local version or
    /// part. The version must pass the user query with Jellyfin's IncludeOwnedItems switch,
    /// which still applies library roots and parental and tag rules to the version itself
    /// (Jellyfin's own by-name access filter counts versions this way), and the item shown on
    /// the card must pass the ordinary query too. Anything else stays denied.
    /// </summary>
    private Dictionary<Guid, Guid> ResolveHiddenVersions(JUser viewer, Guid[] denied, Func<Guid, BaseItem?> getItem)
    {
        try
        {
            var owners = new Dictionary<Guid, Guid>();
            var reachable = PermittedIds(viewer, denied, owned: true);
            foreach (var id in denied)
            {
                if (!reachable.Contains(id)) continue;
                try
                {
                    if (getItem(id) is not Video video) continue;
                    var owner = video.PrimaryVersionId ?? video.OwnerId;
                    if (owner != Guid.Empty && owner != id) owners[id] = owner;
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    logger.Warning($"[ActivityFeed] Skipping activity item {id:N}: {ex.Message}");
                }
            }
            if (owners.Count == 0) return owners;

            var shown = PermittedIds(viewer, owners.Values.Distinct().ToArray());
            foreach (var id in owners.Where(o => !shown.Contains(o.Value)).Select(o => o.Key).ToList())
            {
                owners.Remove(id);
            }
            return owners;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // Optional rows: on failure they stay hidden and the rest of the feed still loads.
            logger.Warning($"[ActivityFeed] Skipping activity for alternate versions: {ex.Message}");
            return [];
        }
    }

    /// <summary>
    /// Preserves the configured missing-author fallback; the caller lets administrators and the author pass. The hidden/disabled author
    /// settings are review settings: they filter review entries only, so watched and favorited entries of a
    /// hidden or disabled user stay visible (#1160).
    /// </summary>
    private static bool ShouldHideAuthor(UserRow? author, PluginConfiguration config, bool isReview)
    {
        if (author == null)
            return config.HideReviewsFromHiddenUsers || config.HideReviewsFromDisabledUsers;
        if (!isReview) return false;
        if (config.HideReviewsFromHiddenUsers && author.IsHidden) return true;
        return config.HideReviewsFromDisabledUsers && author.IsDisabled;
    }

    /// <summary>
    /// Hydrates only emitted cards; series lookups share the request's item cache. An episode title or season name
    /// Spoiler Guard hides from the viewer becomes the name Jellyfin's own item responses give it.
    /// </summary>
    private static object BuildSummary(BaseItem item, Func<Guid, BaseItem?> getItem, SpoilerSeerrRedactor.GuardedRows? spoilerGuards)
    {
        var episode = item as MediaBrowser.Controller.Entities.TV.Episode;
        var series = episode != null && episode.SeriesId != Guid.Empty ? getItem(episode.SeriesId) : null;
        return new
        {
            Id = item.Id.ToString("N"),
            Name = item switch
            {
                MediaBrowser.Controller.Entities.TV.Episode when spoilerGuards != null => spoilerGuards.ShownEpisodeTitle(episode!, series),
                MediaBrowser.Controller.Entities.TV.Season season when spoilerGuards != null
                    => spoilerGuards.ShownSeasonName(season, season.SeriesId == Guid.Empty ? null : getItem(season.SeriesId)),
                _ => item.Name,
            },
            Type = item.GetBaseItemKind().ToString(),
            ProductionYear = item.ProductionYear,
            SeriesName = episode?.SeriesName,
            SeriesId = episode != null && episode.SeriesId != Guid.Empty ? episode.SeriesId.ToString("N") : null,
            SeasonNumber = episode?.ParentIndexNumber,
            EpisodeNumber = episode?.IndexNumber,
            HasPrimaryImage = item.HasImage(ImageType.Primary, 0),
            HasThumbImage = item.HasImage(ImageType.Thumb, 0),
            SeriesHasPrimaryImage = series?.HasImage(ImageType.Primary, 0) == true,
            SeriesHasThumbImage = series?.HasImage(ImageType.Thumb, 0) == true
        };
    }
}
