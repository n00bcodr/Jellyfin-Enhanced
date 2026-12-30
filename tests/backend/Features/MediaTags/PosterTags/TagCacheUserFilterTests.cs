using System.Collections;
using System.Diagnostics.CodeAnalysis;
using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using Jellyfin.Data;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using JE.Tests.Features.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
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
using FiledEpisode = JE.Tests.Features.MediaTags.TagCacheSubtitleLanguagesTests.Episode;
using FiledFilm = JE.Tests.Features.MediaTags.TagCacheSubtitleLanguagesTests.Movie;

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
        BoxSet Box(string name) => new PlacedLibrary.BoxSet(shows: true) { Id = Guid.NewGuid(), Name = name, LinkedChildren = [new LinkedChild { ItemId = series.Id }] };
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

    private static MediaSourceInfo File(Guid id, string name, int height, string audio, string subtitles) => new()
    {
        Id = id.ToString("N"), Path = "/media/" + name, Name = name,
        MediaStreams = [new() { Type = MediaStreamType.Video, Height = height }, new() { Type = MediaStreamType.Audio, Language = audio }, new() { Type = MediaStreamType.Subtitle, Language = subtitles, IsHearingImpaired = true }],
    };

    /// <summary>
    /// Jellyfin's lists as its queries answer: another file of a title in the same library is left out unless it is asked for,
    /// and titles that are shown as one are one, unless they are not to be grouped. Who opens an item one by one is told the same.
    /// </summary>
    private static Mock<ILibraryManager> Lists(BaseItem[] all, Func<User, BaseItem, bool> opens)
    {
        var library = new Mock<ILibraryManager>();
        IEnumerable<BaseItem> Select(InternalItemsQuery q)
        {
            var selected = all.Where(item => q.User == null || opens(q.User, item));
            if (!q.IncludeOwnedItems) selected = selected.Where(item => item.OwnerId == Guid.Empty);
            if (q.ItemIds.Length > 0) selected = selected.Where(item => q.ItemIds.Contains(item.Id));
            if (q.IncludeItemTypes.Length > 0) selected = selected.Where(item => q.IncludeItemTypes.Contains(item.GetBaseItemKind()));
            if (q.ParentId != Guid.Empty) selected = selected.OfType<FiledEpisode>().Where(e => q.ParentId == e.SeriesId || q.ParentId == e.SeasonId);
            if (q.User != null && q.GroupByPresentationUniqueKey) selected = selected.DistinctBy(item => (item as Video)?.PrimaryVersionId ?? item.Id);
            return selected.Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue);
        }

        library.Setup(l => l.GetUserRootFolder()).Returns(new PlacedLibrary.Root(_ => [new CollectionFolder { Id = Guid.NewGuid(), PhysicalFolderIds = [Guid.NewGuid()] }]));
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).Select(i => i.Id).ToArray());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).ToArray());
        library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User>())).Returns((Guid id, User user) => all.SingleOrDefault(i => i.Id == id && opens(user, i)));
        return library;
    }

    /// <summary>The ways in which tags reach somebody: a page's cards one by one, or from the index; all of the index; a drawn poster, with the index and without.</summary>
    public enum Answer { TagData, Ids, WholeList, Poster, PosterWithoutIndex }

    /// <summary>A server with these items whose users ask for tags in one <see cref="Answer"/>'s way.</summary>
    private sealed class Asker : IDisposable
    {
        private readonly (ApiPluginFixture Server, Answer Way, Mock<ILibraryManager> Library, LibraryManagerScope Statics, PosterTagDataProvider Posters, Mock<IUserManager> Users) _;

        public Asker(ApiPluginFixture server, Answer way, BaseItem[] all, Func<User, BaseItem, bool> opens, params User[] users)
        {
            server.Plugin.Configuration.TagCacheServerMode = way != Answer.PosterWithoutIndex;
            var library = Lists(all, opens);
            var statics = new LibraryManagerScope(library.Object);
            Cache = new TagCacheService(library.Object, server.Core.Paths.Object, Mock.Of<ILocalizationManager>(), server.Core.Logger, new MatroskaLanguageCache(server.Core.Paths.Object, server.Core.Logger));
            if (way != Answer.PosterWithoutIndex) Cache.BuildFullCache(null, CancellationToken.None);
            var resolver = new SpoilerUserResolver(server.Core.Manager, library.Object, server.Core.Logger, null!);
            var posters = new PosterTagDataProvider(Cache, library.Object, SeriesProgressFake.Stripper(library.Object, Mock.Of<IUserDataManager>(), resolver), resolver,
                new PosterTagReviewRatings(server.Core.Manager, new PosterTagUserCache(Mock.Of<IUserManager>()), server.Core.Logger), server.Core.Logger);
            var known = new Mock<IUserManager>();
            foreach (var user in users) known.Setup(u => u.GetUserById(user.Id)).Returns(user);
            _ = (server, way, library, statics, posters, known);
        }

        public TagCacheService Cache { get; }

        /// <summary>What the user is told of the item, as text.</summary>
        public async Task<string> Said(User user, BaseItem item)
        {
            var id = item.Id.ToString("N");
            if (_.Way == Answer.Ids) return JsonSerializer.Serialize(Cache.GetEntriesForUser(user, [id], out var ready)[id]);
            if (_.Way == Answer.WholeList) return JsonSerializer.Serialize(Cache.GetCacheForUser(user, out var version, out var timestamp)[id]);
            if (_.Way != Answer.TagData) return JsonSerializer.Serialize((await _.Posters.GetRenderDataAsync(new DefaultHttpContext(), item, user, null, CancellationToken.None, includeStatus: true))!.Entry);
            var controller = ApiAssetTests.Controller(_.Server.Core, _.Users.Object, _.Library.Object, Cache);
            controller.HttpContext.User = PrivacyPolicyTests.Principal(user.Id, user.HasPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.IsAdministrator));
            return JsonSerializer.Serialize(Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(await ApiAssetTests.SiblingOf<JeMediaTagsController>(controller).GetTagData(user.Id, [id])).Value);
        }

        public void Dispose()
        {
            _.Posters.Dispose();
            Cache.Dispose();
            _.Statics.Dispose();
        }
    }

    /// <summary>
    /// A closed 4K library beside an open HD one, the two files of a film joined in Jellyfin: Jellyfin tells who may not open
    /// the 4K one nothing of it, and neither do the tags, whichever way they are asked for. The file beside it in the same
    /// folder is theirs, and an administrator is told of all three. The same for an episode, and for its show and season,
    /// whose facts are their episodes'.
    /// </summary>
    [Theory]
    [InlineData(Answer.TagData)]
    [InlineData(Answer.Ids)]
    [InlineData(Answer.WholeList)]
    [InlineData(Answer.Poster)]
    [InlineData(Answer.PosterWithoutIndex)]
    public async Task TagsSayNothingOfAFileTheViewerMayNotOpen(Answer way)
    {
        using var f = new ApiPluginFixture();
        // Ids of one letter, and below the text without its times: a random id or the clock can have a 2160 in it that tells nothing.
        // The closed files come first where ids decide the order.
        static Guid Id(char letter) => new(new string(letter, 32));
        Guid film = Id('c'), beside = Id('b'), closed = Id('a'), part = Id('e'), closedPart = Id('d');
        var series = new Series { Id = Id('f'), Name = "Show" };
        var season = new Season { Id = Id('1'), Name = "Season", SeriesId = series.Id, ParentId = series.Id, IndexNumber = 1 };
        List<MediaSourceInfo> films = [File(film, "Film.2001.1080p.WEB-DL.mkv", 1080, "eng", "eng"), File(beside, "Film.2001.720p.Extended.mkv", 720, "fre", "fre"), File(closed, "Film.2001.2160p.REMUX.Closed.mkv", 2160, "kor", "kor")];
        List<MediaSourceInfo> parts = [File(part, "Show.S01E01.1080p.WEB-DL.mkv", 1080, "eng", "eng"), File(closedPart, "Show.S01E01.2160p.REMUX.Closed.mkv", 2160, "kor", "kor")];
        FiledEpisode Part(Guid id, Guid? of = null) => new() { Id = id, Name = "Part", SeriesId = series.Id, SeasonId = season.Id, ParentId = season.Id, ParentIndexNumber = 1, IndexNumber = 1, PrimaryVersionId = of, Sources = parts };
        BaseItem[] all =
        [
            new FiledFilm { Id = film, Name = "Film", Path = films[0].Path, Sources = films }, new FiledFilm { Id = beside, Name = "Film", OwnerId = film, PrimaryVersionId = film, Sources = films },
            new FiledFilm { Id = closed, Name = "Film", PrimaryVersionId = film, Sources = films }, series, season, Part(part), Part(closedPart, part),
        ];
        var (viewer, admin) = (new User("viewer", "default", "default") { Id = Guid.NewGuid(), MaxParentalRatingScore = 10 }, new User("admin", "default", "default") { Id = Guid.NewGuid() });
        admin.AddDefaultPermissions();
        using var ask = new Asker(f, way, all, (user, item) => user == admin || (item.Id != closed && item.Id != closedPart), viewer, admin);
        var cache = ask.Cache;

        string[] secrets = ["Closed", "kor", "2160", "REMUX", "4K", closed.ToString("N"), closed.ToString(), closedPart.ToString("N"), closedPart.ToString()];
        foreach (var item in new[] { all[0], series, season, all[5] })
        {
            var (theirs, everything) = (Regex.Replace(await ask.Said(viewer, item), "\"LastUpdated\":[0-9]+", string.Empty), await ask.Said(admin, item));
            Assert.Equal($"{item.Name}: ", $"{item.Name}: {string.Join(", ", secrets.Where(theirs.Contains))}");
            Assert.Contains("kor", everything);
            Assert.Contains("eng", theirs);
            if (item is FiledFilm) Assert.All(["fre", "Extended", beside.ToString("N")], word => Assert.Contains(word, theirs));
        }

        if (way == Answer.WholeList)
        {
            // Like Jellyfin's own list it has a title once, not again for its other file, and a finished one is not handed to somebody who may open less.
            Assert.Equal(new[] { film, series.Id, season.Id, part }.Select(id => id.ToString("N")).Order(), cache.GetShareableCacheForUser(admin, out _, out _, out _, out var everythingKey).Keys.Order());
            cache.GetShareableCacheForUser(viewer, out _, out _, out _, out var theirKey);
            Assert.NotNull(everythingKey);
            Assert.NotEqual(everythingKey, theirKey);
        }

        // The languages on a title's own page are read from the same files.
        string Languages(User user, BaseItem item) => string.Join(",", cache.GetAudioLanguages(item, user, _ => true)![string.Empty]);
        Assert.Equal("eng,fre eng eng", $"{Languages(viewer, all[0])} {Languages(viewer, season)} {Languages(viewer, all[5])}");
        Assert.Equal("eng,fre,kor eng,kor", $"{Languages(admin, all[0])} {Languages(admin, season)}");
    }

    /// <summary>
    /// A show without genres of its own wears those of its first episode, and so do its seasons. When that episode is hidden
    /// from somebody (an age limit), they are told those of the first one they see, or none; everybody else the first one's.
    /// </summary>
    [Theory]
    [InlineData(Answer.TagData)]
    [InlineData(Answer.Ids)]
    [InlineData(Answer.WholeList)]
    [InlineData(Answer.Poster)]
    [InlineData(Answer.PosterWithoutIndex)]
    public async Task AShowTakesNoGenresFromAnEpisodeTheViewerMayNotSee(Answer way)
    {
        using var f = new ApiPluginFixture();
        (Series Series, Season Season, FiledEpisode[] Episodes) Show(string name, params string[] genres)
        {
            var series = new Series { Id = Guid.NewGuid(), Name = name };
            var season = new Season { Id = Guid.NewGuid(), Name = name + ", season", SeriesId = series.Id, ParentId = series.Id, IndexNumber = 1 };
            return (series, season, genres.Select((genre, i) => new FiledEpisode { Id = Guid.NewGuid(), Name = "Part " + (i + 1), Genres = [genre], SeriesId = series.Id, SeasonId = season.Id, ParentId = season.Id, ParentIndexNumber = 1, IndexNumber = i + 1, Sources = [File(Guid.NewGuid(), $"{i}.mkv", 1080, "eng", "eng")] }).ToArray());
        }

        var (mixed, hidden) = (Show("Mixed", "Hidden genre", "Second genre"), Show("Hidden", "Hidden genre"));
        var (viewer, everybody) = (new User("viewer", "default", "default") { Id = Guid.NewGuid(), MaxParentalRatingScore = 10 }, new User("everybody", "default", "default") { Id = Guid.NewGuid() });
        everybody.AddDefaultPermissions();
        using var ask = new Asker(f, way, [mixed.Series, mixed.Season, .. mixed.Episodes, hidden.Series, hidden.Season, .. hidden.Episodes], (user, item) => user == everybody || item is not FiledEpisode { Genres: ["Hidden genre"] }, viewer, everybody);
        async Task<string> Genres(User user, BaseItem item)
        {
            var said = await ask.Said(user, item);
            return string.Join(", ", new[] { "Hidden genre", "Second genre" }.Where(said.Contains));
        }

        foreach (var item in new BaseItem[] { mixed.Series, mixed.Season })
        {
            Assert.Equal((item.Name, "Second genre"), (item.Name, await Genres(viewer, item)));
            Assert.Equal((item.Name, "Hidden genre"), (item.Name, await Genres(everybody, item)));
        }

        foreach (var item in new BaseItem[] { hidden.Series, hidden.Season }) Assert.Equal((item.Name, ""), (item.Name, await Genres(viewer, item)));
    }

    /// <summary>
    /// The tags of a collection of which the viewer may open nothing are not told: not when it is asked for alone or beside one
    /// they see, and not in the list of everything, whose sign of what they may see says so too.
    /// </summary>
    [Fact]
    public void ACollectionTheViewerMayNotSeeHasNoTagsForThem()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var library = new PlacedLibrary();
        var (open, closed) = (library.In(PlacedLibrary.Collections, adult: false).Id.ToString("N"), (library.Hidden = library.In(PlacedLibrary.Collections, adult: true)).Id.ToString("N"));
        Directory.CreateDirectory(f.Core.ConfigRoot);
        System.IO.File.WriteAllText(Path.Combine(f.Core.ConfigRoot, "tag-cache.json"), JsonSerializer.Serialize(new
        {
            SchemaVersion = TagCacheService.CurrentCacheSchemaVersion, Version = 9, LastModified = 200,
            Items = library.Titles.ToDictionary(title => title.Id.ToString("N"), title => new TagCacheEntry { Type = title.TopParent == PlacedLibrary.Collections ? "BoxSet" : "Movie", Genres = ["Drama"], LastUpdated = 100 }),
        }));
        using var cache = new TagCacheService(library.Library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        cache.LoadFromDisk();
        var viewer = PlacedLibrary.Viewer(everyLibrary: false, rating: null);

        Assert.Equal([open], cache.GetEntriesForUser(viewer, [open, closed], out _).Keys);
        Assert.Empty(cache.GetEntriesForUser(viewer, [closed], out _));
        Assert.Equal(library.SeenBy(viewer).Select(id => id.ToString("N")).Order(), cache.GetCacheForUser(viewer, out _, out _).Keys.Order());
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
