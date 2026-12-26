using System.Collections.Concurrent;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using MediaBrowser.Model.Querying;
using Microsoft.AspNetCore.Mvc;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using JSortOrder = Jellyfin.Database.Implementations.Enums.SortOrder;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// Container episode scans (<see cref="TagEpisodeSelector.ScanEpisodes"/>) load each
/// episode's stored columns and provider ids, not its image, user-data and
/// locked-field rows, and still build the same entries, with multi-version episodes
/// in the same order, through the flush, on-demand, per-user and tag-data paths.
/// </summary>
[Collection("Plugin singleton")]
public class TagEpisodeScanHydrationTests
{
    private sealed class Episode : MediaBrowser.Controller.Entities.TV.Episode
    {
        public List<MediaSourceInfo> Sources { get; init; } = [];
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => Sources;
    }

    /// <summary>One episode-scan page request: who asked, from where, with which options.</summary>
    private sealed record ScanQuery(User? User, int StartIndex, DtoOptions Options);

    /// <summary>
    /// A series with one season whose episodes include two versions of one episode,
    /// stored as separate items that the scan's sort ranks equal (same premiere date
    /// and sort name), stored in the opposite order to their ids. <paramref name="lead"/>
    /// earlier episodes come first; 49 puts the tied pair across the scan's page boundary.
    /// </summary>
    private sealed class Show
    {
        public Series Series { get; }
        public Season Season { get; }
        public List<Episode> Lead { get; } = [];
        public Episode LowerId { get; }
        public Episode HigherId { get; }
        public List<Episode> Stored { get; } = [];
        public BaseItem[] All { get; }

        public Show(int lead)
        {
            Series = new Series { Id = Guid.NewGuid(), Name = "Show", SortName = "show", OfficialRating = "TV-14" };
            Season = new Season { Id = Guid.NewGuid(), ParentId = Series.Id, SeriesId = Series.Id, IndexNumber = 1, Name = "Season 1", SortName = "season 1" };
            for (var i = 0; i < lead; i++) Lead.Add(Make(Guid.NewGuid(), "Episode " + (i + 1), $"0001 - {i + 1:0000}", new DateTime(2020, 1, 1).AddDays(i), i + 1, "fra", 720));
            var ids = new[] { Guid.NewGuid(), Guid.NewGuid() }.OrderBy(id => id.ToString("D"), StringComparer.Ordinal).ToArray();
            var tie = new DateTime(2021, 6, 1);
            LowerId = Make(ids[0], "Pilot 1080p", "0001 - pilot", tie, lead + 1, "eng", 1080);
            HigherId = Make(ids[1], "Pilot 2160p", "0001 - pilot", tie, lead + 1, "jpn", 2160);
            var finale = Make(Guid.NewGuid(), "Finale", "0001 - zfinale", tie.AddDays(7), lead + 2, "deu", 720);
            Stored.AddRange(Lead);
            Stored.AddRange([HigherId, LowerId, finale]);
            All = new BaseItem[] { Series, Season }.Concat(Stored).ToArray();
        }

        private Episode Make(Guid id, string name, string sortName, DateTime premiere, int number, string language, int height) => new()
        {
            Id = id, Name = name, SortName = sortName, PremiereDate = premiere, DateCreated = premiere, IndexNumber = number, ParentIndexNumber = 1,
            SeriesId = Series.Id, SeasonId = Season.Id, ParentId = Season.Id, Genres = ["Drama"], Path = $"/media/Show/{name}.mkv",
            ProviderIds = new(StringComparer.OrdinalIgnoreCase) { ["Tvdb"] = number.ToString(System.Globalization.CultureInfo.InvariantCulture) },
            ImageInfos = [new ItemImageInfo { Path = $"/media/Show/{name}.jpg", Type = ImageType.Primary }],
            LockedFields = [MetadataField.Name],
            Sources = [new() { Id = id.ToString("N"), Path = $"/media/Show/{name}.mkv", MediaStreams = [new() { Type = MediaStreamType.Audio, Language = language }, new() { Type = MediaStreamType.Video, Height = height, Width = height * 16 / 9 }] }]
        };
    }

    /// <summary>
    /// Answers library queries the way Jellyfin's item repository does
    /// for what these tests depend on (BaseItemRepository.ApplyNavigations and
    /// GetItemList/GetItemIds): an item query joins provider rows only for
    /// <see cref="ItemFields.ProviderIds"/>, locked fields only for
    /// <see cref="ItemFields.Settings"/> and image rows only with
    /// <see cref="DtoOptions.EnableImages"/>; an ordered, paged query takes its page
    /// in the requested order with ties in storage order, and with any collection
    /// joined Entity Framework then orders the page by item id after the requested
    /// keys. Id-only queries join nothing. With <paramref name="honourOptions"/> off,
    /// every item query loads everything, as the default options did. Records every
    /// container scan page (a 50-row ParentId episode query in scan order).
    /// </summary>
    private static Mock<ILibraryManager> Library(Show show, ConcurrentQueue<ScanQuery> scans, bool honourOptions = true)
    {
        static int Compare(Episode a, Episode b, IReadOnlyList<(ItemSortBy OrderBy, JSortOrder SortOrder)> order)
        {
            foreach (var (by, direction) in order)
            {
                var c = by switch
                {
                    ItemSortBy.PremiereDate => Nullable.Compare(a.PremiereDate, b.PremiereDate),
                    ItemSortBy.SortName => string.CompareOrdinal(a.SortName, b.SortName),
                    ItemSortBy.DateCreated => a.DateCreated.CompareTo(b.DateCreated),
                    ItemSortBy.ParentIndexNumber => Nullable.Compare(a.ParentIndexNumber, b.ParentIndexNumber),
                    ItemSortBy.IndexNumber => Nullable.Compare(a.IndexNumber, b.IndexNumber),
                    _ => 0,
                };
                if (c != 0) return direction == JSortOrder.Descending ? -c : c;
            }

            return 0;
        }

        static bool JoinsCollection(DtoOptions options) =>
            options.EnableImages || options.EnableUserData || options.ContainsField(ItemFields.ProviderIds) || options.ContainsField(ItemFields.Settings);

        static BaseItem Hydrate(BaseItem item, DtoOptions options) => item is not Episode e ? item : new Episode
        {
            Id = e.Id, Name = e.Name, SortName = e.SortName, Path = e.Path, PremiereDate = e.PremiereDate, DateCreated = e.DateCreated,
            IndexNumber = e.IndexNumber, ParentIndexNumber = e.ParentIndexNumber, ParentId = e.ParentId, SeasonId = e.SeasonId, SeriesId = e.SeriesId,
            Genres = e.Genres, Sources = e.Sources,
            ProviderIds = options.ContainsField(ItemFields.ProviderIds) ? new(e.ProviderIds, StringComparer.OrdinalIgnoreCase) : new(StringComparer.OrdinalIgnoreCase),
            LockedFields = options.ContainsField(ItemFields.Settings) ? e.LockedFields : [],
            ImageInfos = options.EnableImages ? e.ImageInfos : [],
        };

        IEnumerable<BaseItem> Select(InternalItemsQuery q, bool joinsCollection)
        {
            IEnumerable<BaseItem> found = show.All;
            if (q.ItemIds?.Length > 0) return found.Where(i => q.ItemIds.Contains(i.Id));
            if (q.IncludeItemTypes?.Length > 0) found = found.Where(i => q.IncludeItemTypes.Contains(i.GetBaseItemKind()));
            if (q.ParentId != Guid.Empty) found = found.OfType<Episode>().Where(e => e.SeriesId == q.ParentId || e.SeasonId == q.ParentId);
            if (q.OrderBy.Count == 0 || !found.All(i => i is Episode)) return found.Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue);
            var order = Comparer<Episode>.Create((a, b) => Compare(a, b, q.OrderBy));
            var page = found.Cast<Episode>().OrderBy(e => e, order).Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue);
            if (joinsCollection) page = page.OrderBy(e => e, order).ThenBy(e => e.Id.ToString("D"), StringComparer.Ordinal);
            return page;
        }

        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q, joinsCollection: false).Select(i => i.Id).ToArray());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
        {
            var options = honourOptions ? q.DtoOptions : new DtoOptions();
            if (q.ParentId != Guid.Empty && q.Limit == TagEpisodeSelector.ScanPageSize && q.OrderBy.Count > 0 && q.OrderBy[0].OrderBy == ItemSortBy.PremiereDate)
            {
                scans.Enqueue(new ScanQuery(q.User, q.StartIndex ?? 0, q.DtoOptions));
            }

            return Select(q, JoinsCollection(options)).Select(i => Hydrate(i, options)).ToArray();
        });
        library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => show.All.SingleOrDefault(i => i.Id == id));
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => show.All.SingleOrDefault(i => i.Id == id));
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User>())).Returns((Guid id, User _) => show.All.SingleOrDefault(i => i.Id == id));
        return library;
    }

    private static TagCacheService Cache(ApiPluginFixture f, Mock<ILibraryManager> library) =>
        new(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));

    private static string Json(TagCacheEntry? entry)
    {
        Assert.NotNull(entry);
        var copy = entry.Clone();
        copy.LastUpdated = 0;
        return JsonSerializer.Serialize(copy);
    }

    private static void AssertLight(ScanQuery scan)
    {
        Assert.False(scan.Options.EnableImages);
        Assert.False(scan.Options.EnableUserData);
        // The provider join stays: it keeps Entity Framework's id order for tied episodes.
        Assert.Equal(new[] { ItemFields.ProviderIds }, scan.Options.Fields);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(49)]
    public void Flush_and_on_demand_scans_match_the_full_build_for_tied_versions(int lead)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var show = new Show(lead);
        var built = new Dictionary<Guid, string>();
        var cache = Cache(f, Library(show, new ConcurrentQueue<ScanQuery>()));
        using (cache)
        {
            cache.BuildFullCache(null, CancellationToken.None);
            foreach (var container in new BaseItem[] { show.Series, show.Season })
            {
                Assert.True(cache.TryGetEntry(container.Id, out var entry));
                built[container.Id] = Json(entry);
                Assert.Equal(built[container.Id], Json(cache.BuildEntryOnDemand(container)));
            }

            Assert.True(cache.TryGetEntry(show.Series.Id, out var series));
            if (lead == 0)
            {
                // Within one page the tied versions come back in id order.
                Assert.Equal("Pilot 1080p", series.StreamData?.ItemName);
                Assert.Equal(new[] { "eng", "jpn", "deu" }, series.AudioLanguages);
                Assert.Equal(show.LowerId.Id.ToString("N"), series.QualityEpisodeIds?[0]);
            }
            else
            {
                // Across a page boundary they come back as the database pages them.
                Assert.Equal("Episode 1", series.StreamData?.ItemName);
                Assert.Equal(new[] { "fra", "jpn", "eng", "deu" }, series.AudioLanguages);
            }

            // The flush path (an episode touched: its series and season are requeued);
            // shutdown applies the queued rebuilds synchronously.
            cache.EnqueueUpdate(show.Series.Id);
            cache.EnqueueUpdate(show.Season.Id);
        }

        foreach (var container in new BaseItem[] { show.Series, show.Season })
        {
            Assert.True(cache.TryGetEntry(container.Id, out var flushed));
            Assert.Equal(built[container.Id], Json(flushed));
        }
    }

    [Theory]
    [InlineData(0)]
    [InlineData(49)]
    public void Container_entries_do_not_depend_on_episode_images_user_data_or_locked_fields(int lead)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var show = new Show(lead);
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        string Build(bool honourOptions)
        {
            using var cache = Cache(f, Library(show, new ConcurrentQueue<ScanQuery>(), honourOptions));
            return string.Join("\n",
                Json(cache.BuildEntryOnDemand(show.Series)),
                Json(cache.BuildEntryOnDemand(show.Season)),
                JsonSerializer.Serialize(cache.GetContainerTagsForUser(show.Series, user)),
                TagEpisodeSelector.GetFirstEpisode(Library(show, new ConcurrentQueue<ScanQuery>(), honourOptions).Object, show.Season, user)?.Id.ToString());
        }

        Assert.Equal(Build(honourOptions: false), Build(honourOptions: true));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(49)]
    public void Every_container_scan_loads_only_stored_columns_and_provider_ids(int lead)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        f.Plugin.Configuration.SpoilerBlurEnabled = false;
        var show = new Show(lead);
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var expectedFirst = lead == 0 ? show.LowerId : show.Lead[0];

        // Full build (a tied run across a page boundary leaves its containers to their own
        // scan), on-demand builds and the flush.
        var scans = new ConcurrentQueue<ScanQuery>();
        using (var cache = Cache(f, Library(show, scans)))
        {
            cache.BuildFullCache(null, CancellationToken.None);
            Assert.Equal(lead == 0 ? 0 : 4, scans.Count);
            Assert.NotNull(cache.BuildEntryOnDemand(show.Series));
            Assert.NotNull(cache.BuildEntryOnDemand(show.Season));
            cache.EnqueueUpdate(show.Series.Id);
            cache.EnqueueUpdate(show.Season.Id);
        }

        Assert.NotEmpty(scans);
        Assert.All(scans, AssertLight);
        Assert.All(scans, scan => Assert.Null(scan.User));

        // The tag-data route: the representative episode and the per-user quality
        // summary, both still scanned as the user (Jellyfin's access filter).
        scans.Clear();
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(user.Id)).Returns(user);
        var library = Library(show, scans);
        using var routeCache = Cache(f, library);
        var controller = ApiAssetTests.Controller(f.Core, users.Object, library.Object, routeCache);
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", user.Id.ToString())], "test"));
        var result = Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(controller).GetTagData(user.Id, [show.Series.Id.ToString(), show.Season.Id.ToString()]).GetAwaiter().GetResult());
        var items = JsonDocument.Parse(JsonSerializer.Serialize(result.Value)).RootElement.GetProperty("Items");
        Assert.Equal(2, items.GetArrayLength());
        foreach (var item in items.EnumerateArray())
        {
            Assert.Equal(expectedFirst.Id, item.GetProperty("FirstEpisode").GetProperty("Id").GetGuid());
            Assert.NotEqual(JsonValueKind.Null, item.GetProperty("QualitySummary").ValueKind);
        }

        Assert.NotEmpty(scans);
        Assert.All(scans, AssertLight);
        Assert.All(scans, scan => Assert.Same(user, scan.User));
    }
}
