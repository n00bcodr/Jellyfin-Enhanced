using System.Collections;
using System.Diagnostics.CodeAnalysis;
using System.Reflection;
using Jellyfin.Data;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Http;
using Moq;

namespace JE.Tests.Features.MediaTags;

/// <summary>One entry as one user may see it (native posters, the batch endpoint), with the server tag cache on and off.</summary>
[Collection("Plugin singleton")]
public class TagCacheUserFilterTests
{
    private sealed class Episode : MediaBrowser.Controller.Entities.TV.Episode
    {
        public int Height { get; init; } = 1080;
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) =>
            [new() { MediaStreams = [new() { Type = MediaStreamType.Video, Height = Height }] }];
    }

    /// <summary>
    /// With the cache off, or on while its first build still runs, nothing remembers a user's access, and each of a
    /// series poster's filters listed the user's whole library to learn about a few episodes. One question about exactly
    /// those episodes, and the collections its Custom tags came from, answers all of them, under the user's library
    /// access: Jellyfin leaves that out of a query that names its items first. Two more, about what is left, tell that the
    /// rest is in a library the user may not open. A hidden episode's facts and a hidden collection's tag stay hidden, a
    /// visible one's stay shown. For somebody who sees everything the episodes are not asked about, and count as visible.
    /// </summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ANativePosterWithNoCachePublishedAsksOnlyAboutTheItemsItsFactsCameFrom(bool switchedOn)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = switchedOn;
        f.Plugin.Configuration.CustomTagRules = CustomTagRuleSet.Normalize(new[] { "Open", "Secret" }.Select(name => new CustomTagRule { Match = "collection", Value = name, Label = name }));
        string Rule(string name) => CustomTagMatcher.For(f.Plugin.Configuration).Match(null, [name])!.Single();
        var (root, closed) = (Guid.NewGuid(), Guid.NewGuid());
        var series = new Series { Id = Guid.NewGuid(), Name = "Show" };
        var season = new Season { Id = Guid.NewGuid(), SeriesId = series.Id, ParentId = series.Id, IndexNumber = 1 };
        Episode Make(int number, int height) => new() { Id = Guid.NewGuid(), SeriesId = series.Id, SeasonId = season.Id, ParentId = season.Id, ParentIndexNumber = 1, IndexNumber = number,
            Height = height, DateCreated = DateTime.UtcNow.AddDays(number - 9), PremiereDate = DateTime.UtcNow.AddDays(number - 10) };
        var seen = Make(1, 1080);
        var hidden = Make(2, 2160);
        BoxSet Box(string name) => new() { Id = Guid.NewGuid(), Name = name, LinkedChildren = [new LinkedChild { ItemId = series.Id }] };
        var open = Box("Open");
        var secret = Box("Secret");
        var all = new BaseItem[] { series, season, seen, hidden, open, secret, new Series { Id = Guid.NewGuid(), Name = "Another show" } };
        var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var admin = new User("admin", "default", "default") { Id = Guid.NewGuid() };
        admin.AddDefaultPermissions(); // every library, no limit: only the collections are asked about
        var asked = new List<InternalItemsQuery>();
        var library = new Mock<ILibraryManager>();
        IEnumerable<BaseItem> Select(InternalItemsQuery q)
        {
            // Jellyfin 12: a query naming items or a parent gets no library filter of its own.
            var scoped = q.TopParentIds.Length > 0 || q.ItemIds.Length == 0;
            var selected = all.Where(item => q.User != viewer || !scoped || (q.TopParentIds.Length == 0 ? root : q.TopParentIds.Single()) == (item == hidden || item == secret ? closed : root));
            if (q.ItemIds.Length > 0) selected = selected.Where(item => q.ItemIds.Contains(item.Id));
            if (q.IncludeItemTypes.Length > 0) selected = selected.Where(item => q.IncludeItemTypes.Contains(item.GetBaseItemKind()));
            if (q.ParentId != Guid.Empty) selected = selected.OfType<Episode>().Where(e => q.ParentId == series.Id || e.SeasonId == q.ParentId);
            return selected.Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue);
        }

        CollectionFolder Place(Guid folder) => new() { Id = Guid.NewGuid(), PhysicalFolderIds = [folder] };
        library.Setup(l => l.GetUserRootFolder()).Returns(new PlacedLibrary.Root(user => user == viewer ? [Place(root)] : [Place(root), Place(closed)]));
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => { if (q.User != null && q.ParentId == Guid.Empty) asked.Add(q); return Select(q).Select(i => i.Id).ToArray(); });
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).ToArray());
        library.Setup(l => l.GetCount(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).Count());
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        using var statics = new LibraryManagerScope(library.Object); // a collection resolves its members through it
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        var resolver = new SpoilerUserResolver(f.Core.Manager, library.Object, f.Core.Logger, null!);
        using var native = new PosterTagDataProvider(cache, library.Object, SeriesProgressFake.Stripper(library.Object, Mock.Of<IUserDataManager>(), resolver), resolver,
            new PosterTagReviewRatings(f.Core.Manager, new PosterTagUserCache(Mock.Of<IUserManager>()), f.Core.Logger), f.Core.Logger);

        async Task ViewerSeesOnlyTheirs()
        {
            var restricted = (await native.GetRenderDataAsync(new DefaultHttpContext(), series, viewer, null, CancellationToken.None, includeStatus: true))!.Entry;
            Assert.Equal("1080p", restricted.QualitySummary!.Categories["resolution"].Best);
            Assert.Null(restricted.LatestEpisodeAdded);
            Assert.Null(restricted.LatestEpisodeIndex);
            Assert.Equal(switchedOn ? [Rule("Open")] : null, restricted.CustomTags); // collection rules match only with the cache on
        }

        await ViewerSeesOnlyTheirs();
        Assert.Equal((switchedOn ? new[] { seen.Id, hidden.Id, open.Id, secret.Id } : [seen.Id, hidden.Id]).Order(), asked[0].ItemIds.Order());
        Assert.Equal([root], asked[0].TopParentIds);
        Assert.All(asked[1..], q => Assert.Equal((switchedOn ? new[] { hidden.Id, secret.Id } : [hidden.Id]).Order(), q.ItemIds.Order()));
        Assert.Equal(3, asked.Count);
        // It would make Jellyfin read every collection.
        library.Verify(l => l.ConfigureUserAccess(It.IsAny<InternalItemsQuery>(), It.IsAny<User>()), Times.Never);

        asked.Clear();
        var full = (await native.GetRenderDataAsync(new DefaultHttpContext(), series, admin, null, CancellationToken.None, includeStatus: true))!.Entry;
        Assert.Equal("4K", full.QualitySummary!.Categories["resolution"].Best);
        Assert.NotNull(full.LatestEpisodeAdded);
        Assert.Equal(2, full.LatestEpisodeIndex!.Episode);
        Assert.Equal(switchedOn ? new[] { Rule("Open"), Rule("Secret") }.Order() : null, full.CustomTags?.Order());
        Assert.Equal(switchedOn ? [[open.Id, secret.Id]] : Array.Empty<Guid[]>(), asked.Select(q => q.ItemIds.OrderBy(id => id != open.Id).ToArray()));
        if (!switchedOn) return;

        // Published, the same facts are filtered by the access set the cache keeps.
        cache.BuildFullCache(null, CancellationToken.None);
        await ViewerSeesOnlyTheirs();
        asked.Clear();
        await ViewerSeesOnlyTheirs();
        Assert.Empty(asked);
    }

    private sealed class LibraryManagerScope : IDisposable
    {
        private readonly ILibraryManager _previous = BaseItem.LibraryManager;
        public LibraryManagerScope(ILibraryManager library) => BaseItem.LibraryManager = library;
        public void Dispose() => BaseItem.LibraryManager = _previous;
    }

    /// <summary>The published dictionary while an event removes an episode right after a reader found it.</summary>
    private sealed class RemovedOnceFound(Dictionary<string, TagCacheEntry> entries) : IReadOnlyDictionary<string, TagCacheEntry>
    {
        public TagCacheEntry this[string key] => entries[key];
        public IEnumerable<string> Keys => entries.Keys;
        public IEnumerable<TagCacheEntry> Values => entries.Values;
        public int Count => entries.Count;
        public bool ContainsKey(string key) => entries.Remove(key);
        public bool TryGetValue(string key, [MaybeNullWhen(false)] out TagCacheEntry value) => entries.Remove(key, out value);
        public IEnumerator<KeyValuePair<string, TagCacheEntry>> GetEnumerator() => entries.GetEnumerator();
        IEnumerator IEnumerable.GetEnumerator() => entries.GetEnumerator();
    }

    [Fact]
    public void AnEpisodeRemovedWhileAContainerIsFilteredDoesNotFailTheRead()
    {
        using var f = new ApiPluginFixture();
        using var cache = new TagCacheService(Mock.Of<ILibraryManager>(), f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        var filter = typeof(TagCacheService).GetMethod("FilterQuality", BindingFlags.Instance | BindingFlags.NonPublic)!;
        var entries = new Dictionary<string, TagCacheEntry> { ["seen"] = new() { Type = "Episode", SeasonNumber = 1, AudioLanguages = ["eng"] } };
        var container = new TagCacheEntry { Type = "Series", AudioLanguages = ["eng", "fre"], QualityEpisodeIds = ["seen", "hidden"] };
        var filtered = (TagCacheEntry)filter.Invoke(cache, [container, (ItemAccess)new HashSet<string> { "seen" }, new RemovedOnceFound(entries), null, null])!;
        Assert.Equal(["eng"], filtered.AudioLanguages);
        Assert.Equal(["seen"], filtered.QualityEpisodeIds);
    }
}
