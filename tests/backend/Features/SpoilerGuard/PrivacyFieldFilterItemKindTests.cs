using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Activity;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.MediaInfo;
using MediaBrowser.Model.Querying;
using MediaBrowser.Model.Search;
using Microsoft.AspNetCore.Mvc;
using Moq;
using Fixture = JE.Tests.Features.SpoilerGuard.PrivacyFieldFilterTests.Fixture;

namespace JE.Tests.Features.SpoilerGuard;

/// <summary>
/// What the field strip does for items that only point at a guarded title: the other files of a split title, the season
/// an episode names, a downloaded file, and the Jellyfin actions that hand items out.
/// </summary>
[Collection("Plugin singleton")]
public class PrivacyFieldFilterItemKindTests
{
    /// <summary>A guarded film and a guarded episode in the library, each with a second file, for one viewer.</summary>
    private sealed class Titles : IDisposable
    {
        private readonly ILibraryManager? _previous = BaseItem.LibraryManager;
        private readonly MediaBrowser.Controller.Configuration.IServerConfigurationManager? _previousConfiguration = BaseItem.ConfigurationManager;
        private readonly List<BaseItem> _items = [];

        public Titles()
        {
            BaseItem.LibraryManager = F.Library.Object;
            BaseItem.ConfigurationManager = Mock.Of<MediaBrowser.Controller.Configuration.IServerConfigurationManager>(c => c.Configuration == new MediaBrowser.Model.Configuration.ServerConfiguration());
            Series = Add(new Series { Id = F.Series, Name = "Show", PresentationUniqueKey = "show" });
            F.Library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns(_items);
            F.Library.Setup(l => l.Sort(It.IsAny<IEnumerable<BaseItem>>(), It.IsAny<User>(), It.IsAny<IEnumerable<ItemSortBy>>(), It.IsAny<Jellyfin.Database.Implementations.Enums.SortOrder>()))
                .Returns((IEnumerable<BaseItem> items, User _, IEnumerable<ItemSortBy> _, Jellyfin.Database.Implementations.Enums.SortOrder _) => items);
            F.Users.Setup(u => u.GetUserById(F.User)).Returns(Viewer);
            Episode = new Episode { Id = Guid.NewGuid(), SeriesId = F.Series, SeriesName = "Show", ParentIndexNumber = 2, IndexNumber = 3, Name = "Secret ending", Path = "/media/Show - Secret ending - part1.mkv", Container = "mkv" };
            Film = new Movie { Id = Guid.NewGuid(), Name = "Film" };
            Viewer.Id = F.User;
            Add(Episode);
            Add(Film);
            (EpisodePart, FilmPart) = (AddPart(Episode, "/media/Show - Secret ending - part2.mkv"), AddPart(Film, "/media/Film - part2.mkv"));
            var state = new UserSpoilerBlur();
            state.Series[F.Series.ToString("N")] = new();
            state.Movies[Film.Id.ToString("N")] = new();
            F.Save(state);
        }

        public Fixture F { get; } = new();

        /// <summary>How often it was read which seasons were started or which episode is next, for however many series.</summary>
        public int ProgressReads => F.Progress.Reads.Count;

        public User Viewer { get; } = new("viewer", "default", "default");

        public Series Series { get; }

        public Episode Episode { get; }

        public Movie Film { get; }

        public Video EpisodePart { get; }

        public Video FilmPart { get; }

        public T Add<T>(T item) where T : BaseItem
        {
            F.Library.Setup(l => l.GetItemById(item.Id)).Returns(item);
            return item;
        }

        public T AddNew<T>(T item) where T : BaseItem
        {
            item.Id = Guid.NewGuid();
            return Add(item);
        }

        public Video AddPart(Video owner, string path)
        {
            var part = Add(new Video { Id = Guid.NewGuid(), OwnerId = owner.Id, Path = path, Name = System.IO.Path.GetFileNameWithoutExtension(path), Overview = "Secret plot", Container = "mkv" });
            owner.AdditionalParts = [.. owner.AdditionalParts, path];
            return part;
        }

        public Video AddExtra(BaseItem owner, ExtraType kind, string path)
        {
            var extra = kind == ExtraType.Trailer ? new Trailer() : new Video();
            (extra.Id, extra.OwnerId, extra.ExtraType, extra.Path) = (Guid.NewGuid(), owner.Id, kind, path);
            (extra.Name, extra.Container) = (System.IO.Path.GetFileNameWithoutExtension(path), "mkv");
            return Add(extra);
        }

        /// <summary>A season of the guarded series with <paramref name="episodes"/>, which count as watched or not.</summary>
        public Season AddSeason(int number, params (Episode Episode, bool Watched)[] episodes)
        {
            var season = Add(new Season { Id = Guid.NewGuid(), SeriesId = F.Series, IndexNumber = number, Name = $"Season {number}: The Fall of X" });
            _items.Add(season);
            _items.AddRange(episodes.Select(e => e.Episode));
            foreach (var (episode, watched) in episodes) SetWatched(episode, watched);
            return season;
        }

        public void SetWatched(BaseItem item, bool watched)
            => F.Data.Setup(d => d.GetUserData(Viewer, item)).Returns(new UserItemData { Key = item.Id.ToString("N"), Played = watched });

        /// <summary>The item as Jellyfin sends it.</summary>
        public static BaseItemDto Dto(BaseItem item, bool withUserData = true) => new()
        {
            Id = item.Id, Type = item.GetBaseItemKind(), Name = item.Name, Overview = "Secret plot", Path = item.Path, Container = item.Container,
            UserData = withUserData ? new UserItemDataDto { Key = "own", Played = false } : null,
        };

        public void Dispose()
        {
            BaseItem.LibraryManager = _previous!;
            BaseItem.ConfigurationManager = _previousConfiguration!;
            F.Dispose();
        }
    }

    // Opening a part from Additional Parts, or playing on into it, asks for it by its own id: a plain video with the
    // title's description and its file's name.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task AnotherFileOfAGuardedTitleIsStrippedLikeTheTitleUntilThatIsWatched(bool film)
    {
        using var t = new Titles();
        var (owner, part) = film ? ((BaseItem)t.Film, t.FilmPart) : (t.Episode, t.EpisodePart);
        var name = film ? "Film - part2" : "Part 2";
        var page = Titles.Dto(part);
        await t.F.Invoke(page, "UserLibrary", "GetItem");
        Assert.Equal(name, page.Name);
        Assert.NotEqual("Secret plot", page.Overview);
        Assert.DoesNotContain("Secret", page.Path);

        // The list on the title's own page.
        var listed = Titles.Dto(part);
        await t.F.Invoke(new QueryResult<BaseItemDto> { Items = [listed] }, "Videos", "GetAdditionalPart", routeItem: owner.Id);
        Assert.Equal(name, listed.Name);
        Assert.NotEqual("Secret plot", listed.Overview);

        // Someone is playing it: a stripped copy, since the session's own item is everyone's.
        var playing = Titles.Dto(part, withUserData: false);
        var session = Assert.Single(Assert.IsAssignableFrom<IEnumerable<SessionInfoDto>>(await t.F.Invoke(new List<SessionInfoDto> { new() { Id = "tv", NowPlayingItem = playing } }, "Session", "GetSessions")));
        Assert.Equal(name, session.NowPlayingItem!.Name);
        Assert.NotEqual("Secret plot", session.NowPlayingItem.Overview);
        Assert.Equal("Secret plot", playing.Overview);

        PlaybackInfoResponse Playback() => new() { MediaSources = [new MediaSourceInfo { Name = part.Name, Path = part.Path }] };
        var playback = Playback();
        await t.F.Invoke(playback, "MediaInfo", "GetPlaybackInfo", routeItem: part.Id);
        Assert.Null(playback.MediaSources[0].Path);
        var image = new MediaBrowser.Model.Dto.ImageInfo { Path = "/media/Show - Secret ending - part2.jpg" };
        await t.F.Invoke(new[] { image }, "Image", "GetItemImageInfos", routeItem: part.Id);
        Assert.Null(image.Path);

        // The part's own watched mark is not what counts: Jellyfin keeps it on the title.
        t.SetWatched(owner, true);
        var watched = Titles.Dto(part);
        await t.F.Invoke(watched, "UserLibrary", "GetItem");
        Assert.Equal((part.Name, "Secret plot", part.Path), (watched.Name, watched.Overview, watched.Path));
        playback = Playback();
        await t.F.Invoke(playback, "MediaInfo", "GetPlaybackInfo", routeItem: part.Id);
        Assert.Equal(part.Path, playback.MediaSources[0].Path);
    }

    [Fact]
    public async Task AVideoThatBelongsToNoGuardedTitleIsLeftAlone()
    {
        using var t = new Titles();
        var other = t.Add(new Episode { Id = Guid.NewGuid(), SeriesId = Guid.NewGuid() });
        // A theme video is a moving backdrop, not a scene.
        var theme = t.AddExtra(t.Episode, ExtraType.ThemeVideo, "/media/Show/backdrops/theme.mkv");
        var extra = t.AddExtra(other, ExtraType.DeletedScene, "/media/Other - The end.mkv");
        foreach (var video in new[] { t.AddPart(other, "/media/Other - part2.mkv"), t.Add(new Video { Id = Guid.NewGuid(), Name = "Holiday", Path = "/home/holiday.mkv" }), theme, extra })
        {
            var dto = Titles.Dto(video);
            await t.F.Invoke(dto, "UserLibrary", "GetItem");
            Assert.Equal((video.Name, "Secret plot", video.Path), (dto.Name, dto.Overview, dto.Path));
        }
    }

    // Special Features and trailers: named after their files, with a description, chapters and tracks of their own.
    [Theory]
    [InlineData("series", ExtraType.Trailer, "Trailer")]
    [InlineData("season", ExtraType.DeletedScene, "Deleted Scene")]
    [InlineData("episode", ExtraType.BehindTheScenes, "Behind the Scenes")]
    [InlineData("film", ExtraType.Featurette, "Featurette")]
    [InlineData("film", ExtraType.Unknown, "Extra")]
    public async Task AnExtraOfAGuardedTitleIsNamedByItsKindUntilTheTitleIsWatched(string of, ExtraType kind, string name)
    {
        using var t = new Titles();
        BaseItem owner = of switch { "series" => t.Series, "season" => t.AddSeason(1), "episode" => t.Episode, _ => t.Film };
        var extra = t.AddExtra(owner, kind, "/media/extras/Secret ending.mkv");
        foreach (var (controller, action, listed) in new[] { ("UserLibrary", "GetItem", false), ("UserLibrary", "GetSpecialFeatures", true), ("UserLibrary", "GetLocalTrailers", true), ("Items", "GetItems", true), ("Trailers", "GetTrailers", true) })
        {
            var dto = Titles.Dto(extra);
            dto.MediaSources = [new MediaSourceInfo { Name = extra.Name, Path = extra.Path }];
            await t.F.Invoke(!listed ? dto : action is "GetItems" or "GetTrailers" ? new QueryResult<BaseItemDto> { Items = [dto] } : new List<BaseItemDto> { dto }, controller, action, routeItem: owner.Id);
            Assert.Equal((name, "Spoiler Guard activated"), (dto.Name, dto.Overview));
            Assert.DoesNotContain("Secret", dto.Path + dto.MediaSources[0].Name + dto.MediaSources[0].Path);
        }

        var download = new PhysicalFileResult(extra.Path, "video/x-matroska") { FileDownloadName = "Secret ending.mkv" };
        await t.F.Invoke(download, "Library", "GetDownload", routeItem: extra.Id);
        Assert.Equal(name + ".mkv", download.FileDownloadName);

        // Titles kept visible: so is this one.
        t.F.Plugin.Plugin.Configuration.SpoilerReplaceTitle = false;
        var kept = Titles.Dto(extra);
        await t.F.Invoke(kept, "UserLibrary", "GetItem");
        Assert.Equal(("Secret ending", "Spoiler Guard activated"), (kept.Name, kept.Overview));
        t.F.Plugin.Plugin.Configuration.SpoilerReplaceTitle = true;

        if (owner is not Video) return;
        t.SetWatched(owner, true);
        var watched = Titles.Dto(extra);
        await t.F.Invoke(watched, "UserLibrary", "GetItem");
        Assert.Equal((extra.Name, "Secret plot", extra.Path), (watched.Name, watched.Overview, watched.Path));
    }

    [Fact]
    public async Task AVideoWhoseTitleCannotBeLookedUpIsStrippedAndSoIsTheRestOfTheList()
    {
        using var t = new Titles();
        t.F.Library.Setup(l => l.GetItemById(t.EpisodePart.Id)).Throws(new InvalidOperationException("fixture: database is locked"));
        var (part, episode) = (Titles.Dto(t.EpisodePart), t.F.Episode());
        await t.F.Invoke(new QueryResult<BaseItemDto> { Items = [part, episode], TotalRecordCount = 2 });
        Assert.DoesNotContain("Secret", part.Name + part.Overview + part.Path);
        Assert.Equal("Season 2, Episode 3", episode.Name);
    }

    // Web prints an episode's SeasonName as the season link and in the "More from ..." heading.
    [Theory]
    [InlineData(3, false, true)]
    [InlineData(3, true, false)] // the season is under way: its own card shows its name too
    [InlineData(1, false, false)] // the first season's name is never hidden
    public async Task AnEpisodeNamesAnUnstartedLaterSeasonByNumberOnly(int number, bool started, bool hidden)
    {
        using var t = new Titles();
        var first = t.Add(new Episode { Id = Guid.NewGuid(), SeriesId = t.F.Series, ParentIndexNumber = number, IndexNumber = 1 });
        var season = t.AddSeason(number, (first, started));
        BaseItemDto Episode(int index)
        {
            var dto = t.F.Episode();
            (dto.SeasonId, dto.SeasonName, dto.ParentIndexNumber, dto.IndexNumber) = (season.Id, season.Name, number, index);
            return dto;
        }

        var page = Enumerable.Range(2, 20).Select(Episode).ToArray();
        await t.F.Invoke(new QueryResult<BaseItemDto> { Items = page, TotalRecordCount = page.Length }, "TvShows", "GetEpisodes");
        Assert.All(page, dto => Assert.Equal(hidden ? $"Season {number}" : season.Name, dto.SeasonName));
        // One look at the season for the whole page.
        Assert.Equal(number == 1 ? 0 : 1, t.ProgressReads);

        // Titles kept visible: so is this one.
        t.F.Plugin.Plugin.Configuration.SpoilerReplaceTitle = false;
        var shown = Episode(2);
        await t.F.Invoke(shown, "UserLibrary", "GetItem");
        Assert.Equal(season.Name, shown.SeasonName);
    }

    // Next Up and Continue Watching name an episode of a different season on each card, every time the home page opens.
    [Fact]
    public async Task ARowOfDifferentSeasonsIsReadOnceUntilAWatchedMarkChanges()
    {
        using var t = new Titles();
        var seasons = Enumerable.Range(2, 20).Select(number =>
        {
            var first = t.Add(new Episode { Id = Guid.NewGuid(), SeriesId = t.F.Series, ParentIndexNumber = number, IndexNumber = 1 });
            return (First: first, Season: t.AddSeason(number, (first, number == 2)));
        }).ToArray();
        foreach (var (first, season) in seasons) first.SeasonId = season.Id;
        async Task<string[]> Row()
        {
            var row = seasons.Select(s =>
            {
                var dto = t.F.Episode();
                (dto.SeasonId, dto.SeasonName, dto.ParentIndexNumber, dto.IndexNumber) = (s.Season.Id, s.Season.Name, s.Season.IndexNumber, 2);
                return dto;
            }).ToArray();
            await t.F.Invoke(new QueryResult<BaseItemDto> { Items = row, TotalRecordCount = row.Length }, "TvShows", "GetNextUp");
            return row.Select(dto => dto.SeasonName).ToArray();
        }

        void Mark(BaseItem episode, bool watched)
        {
            t.SetWatched(episode, watched);
            t.F.Data.Raise(d => d.UserDataSaved += null, t.F.Data.Object, new UserDataSaveEventArgs { UserId = t.Viewer.Id, Item = episode });
        }

        string[] Names(params int[] started) => seasons.Select(s => started.Contains(s.Season.IndexNumber!.Value) ? s.Season.Name : $"Season {s.Season.IndexNumber}").ToArray();
        // One look for the whole row, and none for the next one.
        Assert.Equal(Names(2), await Row());
        Assert.Equal(Names(2), await Row());
        Assert.Equal(1, t.ProgressReads);
        // Marked and unmarked: the very next answer knows.
        Mark(seasons[1].First, true);
        Assert.Equal(Names(2, 3), await Row());
        Mark(seasons[0].First, false);
        Mark(seasons[1].First, false);
        Assert.Equal(Names(), await Row());
    }

    // A mark taken back while the season is being read: that answer is used by no later request.
    [Fact]
    public void AnAnswerReadWhileAMarkIsTakenBackIsNotKept()
    {
        using var t = new Titles();
        var first = t.Add(new Episode { Id = Guid.NewGuid(), SeriesId = t.F.Series, ParentIndexNumber = 2, IndexNumber = 1 });
        var season = t.AddSeason(2, (first, true));
        using var service = SeriesProgressFake.Service(t.F.Library.Object, t.F.Users.Object, t.F.Data.Object, t.F.Plugin.Core.Logger);
        t.F.Data.Setup(d => d.GetUserData(t.Viewer, first)).Returns(() =>
        {
            t.SetWatched(first, false);
            t.F.Data.Raise(d => d.UserDataSaved += null, t.F.Data.Object, new UserDataSaveEventArgs { UserId = t.Viewer.Id, Item = first });
            return new UserItemData { Key = "first", Played = true };
        });
        service.HasStartedSeason(t.Viewer, season);
        Assert.False(service.HasStartedSeason(t.Viewer, season));
    }

    [Theory]
    [InlineData(BaseItemKind.Episode)]
    [InlineData(BaseItemKind.Season)]
    [InlineData(BaseItemKind.Series)]
    public void AWatchedMarkOnAnyLevelMovesTheNextEpisodeAtOnce(BaseItemKind marked)
    {
        using var t = new Titles();
        using var service = SeriesProgressFake.Service(t.F.Library.Object, t.F.Users.Object, t.F.Data.Object, t.F.Plugin.Core.Logger, out var reader);
        var number = 1;
        reader.Next = (_, _) => new(Guid.NewGuid(), 2, number);
        int? Next() => service.NextEpisodes(t.Viewer.Id, [t.F.Series])[t.F.Series]?.EpisodeNumber;
        Assert.Equal(1, Next());
        number = 2;
        Assert.Equal(1, Next());
        BaseItem item = marked switch
        {
            BaseItemKind.Episode => new Episode { Id = Guid.NewGuid(), SeriesId = t.F.Series },
            BaseItemKind.Season => new Season { Id = Guid.NewGuid(), SeriesId = t.F.Series },
            _ => new Series { Id = t.F.Series },
        };
        t.F.Data.Raise(d => d.UserDataSaved += null, t.F.Data.Object, new UserDataSaveEventArgs { UserId = t.Viewer.Id, Item = item });
        Assert.Equal(2, Next());
    }

    // Which episode comes next depends on which ones the user may see.
    [Fact]
    public void ALimitAnAdministratorChangedMovesTheNextEpisodeAtOnce()
    {
        using var t = new Titles();
        using var service = SeriesProgressFake.Service(t.F.Library.Object, t.F.Users.Object, t.F.Data.Object, t.F.Plugin.Core.Logger, out var reader);
        var number = 1;
        reader.Next = (_, _) => new(Guid.NewGuid(), 2, number);
        int? Next() => service.NextEpisodes(t.Viewer.Id, [t.F.Series])[t.F.Series]?.EpisodeNumber;
        Assert.Equal(1, Next());
        number = 2;
        t.Viewer.MaxParentalRatingScore = 12;
        Assert.Equal(2, Next());
        number = 3;
        Assert.Equal(2, Next());
    }

    // As for a season: a mark saved while the next episode is being looked up.
    [Fact]
    public void ANextEpisodeFoundWhileAMarkIsSavedIsNotKept()
    {
        using var t = new Titles();
        using var service = SeriesProgressFake.Service(t.F.Library.Object, t.F.Users.Object, t.F.Data.Object, t.F.Plugin.Core.Logger, out var reader);
        var number = 0;
        int? Next() => service.NextEpisodes(t.Viewer.Id, [t.F.Series])[t.F.Series]?.EpisodeNumber;
        reader.Next = (_, _) =>
        {
            if (++number == 1) t.F.Data.Raise(d => d.UserDataSaved += null, t.F.Data.Object, new UserDataSaveEventArgs { UserId = t.Viewer.Id, Item = new Season { Id = Guid.NewGuid(), SeriesId = t.F.Series } });
            return new(Guid.NewGuid(), 2, number);
        };
        Next();
        Assert.Equal(2, Next());
        Assert.Equal(2, Next());
    }

    [Fact]
    public async Task ShowingTheNextEpisodesTitleDoesNotShowItsSeasonsName()
    {
        using var t = new Titles();
        var next = t.Add(new Episode { Id = Guid.NewGuid(), SeriesId = t.F.Series, ParentIndexNumber = 2, IndexNumber = 1 });
        var season = t.AddSeason(2, (next, false));
        var config = t.F.Plugin.Plugin.Configuration;
        (config.SpoilerAdvancedMode, config.SpoilerNextEpisodeStripTitle, config.SpoilerCurrentSeasonStripTitle) = (true, false, false);
        var dto = t.F.Episode();
        (dto.Id, dto.SeasonId, dto.SeasonName, dto.IndexNumber) = (next.Id, season.Id, season.Name, 1);
        await t.F.Invoke(dto, "UserLibrary", "GetItem");
        Assert.Equal("Secret ending", dto.Name);
        Assert.Equal("Season 2", dto.SeasonName);
    }

    // Native apps keep a picture by its address, whatever the answer says: it changes with what the picture shows.
    [Fact]
    public async Task TheNextEpisodesPictureHasAnotherAddressWhileItIsShown()
    {
        using var t = new Titles();
        var next = t.Add(new Episode { Id = Guid.NewGuid(), SeriesId = t.F.Series, ParentIndexNumber = 2, IndexNumber = 1 });
        t.AddSeason(2, (next, false));
        var config = t.F.Plugin.Plugin.Configuration;
        async Task<string> Tag(bool advanced, bool strip)
        {
            (config.SpoilerAdvancedMode, config.SpoilerNextEpisodeStripImage) = (advanced, strip);
            var dto = t.F.Episode();
            (dto.Id, dto.IndexNumber, dto.ImageTags) = (next.Id, 1, new() { [ImageType.Primary] = "original" });
            await t.F.Invoke(dto, "UserLibrary", "GetItem");
            return dto.ImageTags[ImageType.Primary];
        }

        var hidden = await Tag(advanced: true, strip: true);
        Assert.NotEqual(hidden, await Tag(advanced: true, strip: false));
        Assert.Equal(hidden, await Tag(advanced: false, strip: false));
    }

    // Daily shows and unsorted specials: Jellyfin has no season or episode number for them.
    [Theory]
    [InlineData(null, null)]
    [InlineData(2, null)]
    [InlineData(null, 4)]
    public async Task ATitleWithoutNumbersIsHiddenBehindThePlaceholder(int? seasonNumber, int? number)
    {
        using var t = new Titles();
        const string Hidden = "Spoiler Guard activated";
        var config = t.F.Plugin.Plugin.Configuration;
        config.SpoilerOverviewPlaceholder = Hidden;
        var season = t.AddSeason(9);
        season.IndexNumber = seasonNumber;
        var episode = t.Add(new Episode { Id = Guid.NewGuid(), SeriesId = t.F.Series, SeasonId = season.Id, ParentIndexNumber = seasonNumber, IndexNumber = number, Name = "Secret ending" });
        BaseItemDto Card(BaseItem item)
        {
            var dto = t.F.Episode();
            (dto.Id, dto.Type, dto.Name, dto.ParentIndexNumber, dto.IndexNumber) = (item.Id, item.GetBaseItemKind(), item.Name, item.ParentIndexNumber, item.IndexNumber);
            return dto;
        }

        async Task<(string Episode, string OfSeason, string Season, string Hint)> Names()
        {
            var (card, seasonCard) = (Card(episode), Card(season));
            (card.SeasonId, card.SeasonName) = (season.Id, season.Name);
            await t.F.Invoke(new QueryResult<BaseItemDto> { Items = [card, seasonCard], TotalRecordCount = 2 });
            var hint = new SearchHint { Id = episode.Id, Type = BaseItemKind.Episode, Name = episode.Name, ParentIndexNumber = seasonNumber, IndexNumber = number };
            await t.F.Invoke(new SearchHintResult([hint], 1), "Search", "GetSearchHints");
            return (card.Name, card.SeasonName, seasonCard.Name, hint.Name);
        }

        var seasonName = seasonNumber == null ? Hidden : $"Season {seasonNumber}";
        Assert.Equal((Hidden, seasonName, seasonName, Hidden), await Names());
        config.SpoilerReplaceTitle = false;
        Assert.Equal((episode.Name, season.Name, season.Name, episode.Name), await Names());
    }

    // The dashboard's activity list: "ben is playing Show - Secret ending on TV", in the server's language.
    [Fact]
    public async Task TheActivityLogNamesAGuardedEpisodeAsEveryListDoes()
    {
        using var t = new Titles();
        const string Hidden = "Spoiler Guard activated";
        t.F.Plugin.Plugin.Configuration.SpoilerOverviewPlaceholder = Hidden;
        var extra = t.AddExtra(t.Series, ExtraType.DeletedScene, "/media/extras/Secret scene.mkv");
        var outside = t.AddNew(new Episode { SeriesId = Guid.NewGuid(), SeriesName = "Other", Name = "Secret ending" });
        async Task<string[]> Log(params (Guid? Item, string Text)[] entries)
        {
            var log = entries.Select(e => new ActivityLogEntry(e.Text, "VideoPlayback", Guid.NewGuid()) { ItemId = e.Item?.ToString("N") }).ToArray();
            await t.F.Invoke(new QueryResult<ActivityLogEntry> { Items = log, TotalRecordCount = log.Length }, "ActivityLog", "GetLogEntries");
            return log.Select(e => e.Name).ToArray();
        }

        var playing = (t.Episode.Id, "ben is playing Show - Secret ending on TV");
        Assert.Equal(
            ["ben is playing Show - Season 2, Episode 3 on TV", "Show - Season 2, Episode 3", "ben is playing Deleted Scene on TV", "ben is playing Film on TV", "ben is playing Other - Secret ending on TV", "ben is online"],
            await Log(playing, (t.Episode.Id, "ben is playing Show - S02E03 The old Secret on TV"), (extra.Id, "ben is playing Secret scene on TV"), (t.Film.Id, "ben is playing Film on TV"), (outside.Id, "ben is playing Other - Secret ending on TV"), (null, "ben is online")));

        t.F.Plugin.Plugin.Configuration.SpoilerReplaceTitle = false;
        Assert.Equal([playing.Item2], await Log(playing));
        t.F.Plugin.Plugin.Configuration.SpoilerReplaceTitle = true;
        t.SetWatched(t.Episode, true);
        Assert.Equal([playing.Item2], await Log(playing));
        t.F.Library.Setup(l => l.GetItemById(t.Episode.Id)).Throws(new InvalidOperationException("fixture: database is locked"));
        Assert.Equal([Hidden], await Log(playing));
    }

    // The list's column "Overview": why the subtitles of an episode could not be saved stands there with the path of its file.
    [Fact]
    public async Task TheActivityLogHidesTheTitleInTheReasonOfAFailureToo()
    {
        using var t = new Titles();
        const string Hidden = "Spoiler Guard activated";
        t.F.Plugin.Plugin.Configuration.SpoilerOverviewPlaceholder = Hidden;
        var outside = t.AddNew(new Episode { SeriesId = Guid.NewGuid(), SeriesName = "Other", Name = "Secret ending", Path = "/media/Other - Secret ending.mkv" });
        async Task<string?> Reason(Guid item, string text)
        {
            var log = new ActivityLogEntry("Subtitles failed to download from Somewhere for Show - S2, Ep3 - Secret ending", "SubtitleDownloadFailure", Guid.Empty) { ItemId = item.ToString("N"), ShortOverview = text, Overview = text };
            await t.F.Invoke(new QueryResult<ActivityLogEntry> { Items = [log], TotalRecordCount = 1 }, "ActivityLog", "GetLogEntries");
            Assert.Equal(log.ShortOverview, log.Overview);
            return log.ShortOverview;
        }

        // The folder spells the title in another way than the file, as downloaded releases do.
        const string Denied = "Access to the path '/media/Show.S02E03.Secret.Ending-GRP/Show - Secret ending - part1.eng.srt' is denied.";
        const string Windows = @"Access to the path 'D:\Show\S02E03 The old Secret.eng.srt' is denied.";
        const string Limit = "Download limit reached.";
        Assert.Equal(Hidden, await Reason(t.Episode.Id, Denied));
        Assert.Equal(Hidden, await Reason(t.Episode.Id, Windows));
        Assert.Equal(Limit, await Reason(t.Episode.Id, Limit));
        Assert.Equal("Nothing found for Season 2, Episode 3.", await Reason(t.Episode.Id, "Nothing found for Secret ending."));
        Assert.Equal(Denied, await Reason(outside.Id, Denied));

        // The file was replaced since, so the entry's item is gone.
        Assert.Equal(Hidden, await Reason(Guid.NewGuid(), Denied));

        t.F.Plugin.Plugin.Configuration.SpoilerReplaceTitle = false;
        Assert.Equal(Denied, await Reason(t.Episode.Id, Denied));
        t.F.Plugin.Plugin.Configuration.SpoilerReplaceTitle = true;
        t.F.Library.Setup(l => l.GetItemById(t.Episode.Id)).Throws(new InvalidOperationException("fixture: database is locked"));
        Assert.Equal(Hidden, await Reason(t.Episode.Id, Denied));
    }

    // "ben is downloading Secret ending", without the series, and in the column beside it the app and the device.
    [Fact]
    public async Task TheActivityLogHidesTheTitleOfADownloadAndNothingOfItsDevice()
    {
        using var t = new Titles();
        const string Hidden = "Spoiler Guard activated";
        t.F.Plugin.Plugin.Configuration.SpoilerOverviewPlaceholder = Hidden;
        const string Device = "App: Jellyfin Web, Device: Ben / Work";
        async Task<string> Read(Guid item, string text = "ben is downloading Secret ending")
        {
            var log = new ActivityLogEntry(text, "UserDownloadingContent", Guid.NewGuid()) { ItemId = item.ToString("N"), ShortOverview = Device };
            await t.F.Invoke(new QueryResult<ActivityLogEntry> { Items = [log], TotalRecordCount = 1 }, "ActivityLog", "GetLogEntries");
            Assert.Equal(Device, log.ShortOverview);
            return log.Name;
        }

        Assert.Equal("ben is downloading Season 2, Episode 3", await Read(t.Episode.Id));
        Assert.Equal("ben is downloading Film", await Read(t.Film.Id, "ben is downloading Film"));
        // The file was replaced since: this could be an episode of the guarded series.
        Assert.Equal(Hidden, await Read(Guid.NewGuid()));
        t.F.Save(new UserSpoilerBlur());
        Assert.Equal("ben is downloading Secret ending", await Read(Guid.NewGuid()));
    }

    // An episode's id comes from its path: a better file under a new name is a new item, and the entries keep the old id.
    [Fact]
    public async Task TheActivityLogKeepsAGuardedSeriesTitlesHiddenOnceTheFileIsReplaced()
    {
        using var t = new Titles();
        t.F.Plugin.Plugin.Configuration.SpoilerOverviewPlaceholder = "Spoiler Guard activated";
        t.AddNew(new Series { Name = "Other" });
        async Task<string> Read(string text)
        {
            var log = new ActivityLogEntry(text, "VideoPlayback", Guid.NewGuid()) { ItemId = Guid.NewGuid().ToString("N") };
            await t.F.Invoke(new QueryResult<ActivityLogEntry> { Items = [log], TotalRecordCount = 1 }, "ActivityLog", "GetLogEntries");
            return log.Name;
        }

        Assert.Equal("ben is playing Show - Spoiler Guard activated", await Read("ben is playing Show - Secret ending on TV"));
        Assert.Equal("ben is playing Other - Secret ending on TV", await Read("ben is playing Other - Secret ending on TV"));
        Assert.Equal("ben is playing Film on TV", await Read("ben is playing Film on TV"));

        // The series is gone too, or was renamed since: the guard keeps the name it was set under.
        var state = new UserSpoilerBlur();
        state.Series[Guid.NewGuid().ToString("N")] = new() { SeriesName = "Gone" };
        t.F.Save(state);
        Assert.Equal("ben is playing Gone - Spoiler Guard activated", await Read("ben is playing Gone - Secret ending on TV"));
        t.F.Plugin.Plugin.Configuration.SpoilerReplaceTitle = false;
        Assert.Equal("ben is playing Gone - Secret ending on TV", await Read("ben is playing Gone - Secret ending on TV"));
    }

    // For the seconds Jellyfin needs to read in a new file it lists it under the file's name, without a series or numbers.
    [Fact]
    public async Task ANewEpisodeIsHiddenBeforeJellyfinHasReadItIn()
    {
        using var t = new Titles();
        const string Hidden = "Spoiler Guard activated";
        t.F.Plugin.Plugin.Configuration.SpoilerOverviewPlaceholder = Hidden;
        var season = t.AddSeason(1);
        season.ParentId = t.Series.Id;
        var episode = t.AddNew(new Episode { ParentId = season.Id, Name = "Show S01E05 Secret ending", Path = "/media/Show S01E05 Secret ending.mkv" });
        var outside = t.AddNew(new Episode { ParentId = t.AddNew(new Series()).Id, Name = episode.Name, Path = episode.Path });

        foreach (var (item, shown) in new[] { (episode, false), (outside, true) })
        {
            var (card, page, playing) = (Titles.Dto(item), Titles.Dto(item), Titles.Dto(item, withUserData: false));
            await t.F.Invoke(new List<BaseItemDto> { card }, "UserLibrary", "GetLatestMedia");
            await t.F.Invoke(page, "UserLibrary", "GetItem");
            var sessions = await t.F.Invoke(new List<SessionInfoDto> { new() { Id = "tv", NowPlayingItem = playing } }, "Session", "GetSessions");
            playing = Assert.IsAssignableFrom<IEnumerable<SessionInfoDto>>(sessions).Single().NowPlayingItem!;
            Assert.All([card, page, playing], dto => Assert.Equal((shown ? item.Name : Hidden, shown ? "Secret plot" : Hidden, shown), (dto.Name, dto.Overview, dto.Path == item.Path)));
            t.F.Library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns([item]);
            var hint = new SearchHint { Id = item.Id, Type = BaseItemKind.Episode, Name = item.Name };
            await t.F.Invoke(new SearchHintResult([hint], 1), "Search", "GetSearchHints");
            Assert.Equal(shown ? item.Name : Hidden, hint.Name);
        }

        t.F.Library.Setup(l => l.GetItemById(episode.Id)).Throws(new InvalidOperationException("fixture: database is locked"));
        var unknown = Titles.Dto(episode);
        await t.F.Invoke(new List<BaseItemDto> { unknown }, "UserLibrary", "GetLatestMedia");
        Assert.Equal((Hidden, Hidden), (unknown.Name, unknown.Overview));
    }

    [Theory]
    [InlineData(3, false, "Season 3", null)]
    [InlineData(3, true, "Season 3: The Fall of X", "Fall")]
    [InlineData(1, false, "Season 1: The Fall of X", "Fall")]
    public async Task ASearchHintNamesAnUnstartedLaterSeasonByNumberOnly(int number, bool started, string name, string? matched)
    {
        using var t = new Titles();
        var season = t.AddSeason(number, (t.Add(new Episode { Id = Guid.NewGuid(), SeriesId = t.F.Series, ParentIndexNumber = number, IndexNumber = 1 }), started));
        SearchHint Hint(Season of) => new() { Id = of.Id, Type = BaseItemKind.Season, Name = of.Name, IndexNumber = of.IndexNumber, MatchedTerm = "Fall" };
        var hint = Hint(season);
        await t.F.Invoke(new SearchHintResult([hint], 1), "Search", "GetSearchHints");
        Assert.Equal((name, matched), (hint.Name, hint.MatchedTerm));

        // A series nobody guards, and a season that cannot be looked up.
        var outside = t.AddSeason(number);
        outside.SeriesId = Guid.NewGuid();
        var kept = Hint(outside);
        var unknown = Hint(season);
        await t.F.Invoke(new SearchHintResult([kept], 1), "Search", "GetSearchHints");
        Assert.Equal((outside.Name, "Fall"), (kept.Name, kept.MatchedTerm));
        t.F.Library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Throws(new InvalidOperationException("fixture: database is locked"));
        await t.F.Invoke(new SearchHintResult([unknown], 1), "Search", "GetSearchHints");
        Assert.DoesNotContain("Fall", unknown.Name + unknown.MatchedTerm);
    }

    // In a browser the saved file is named by the response, not by the Path the item page was given.
    [Fact]
    public async Task ADownloadedGuardedEpisodeIsSavedUnderANameThatGivesNothingAway()
    {
        using var t = new Titles();
        async Task<string> SavedAs(BaseItem item)
        {
            var file = new PhysicalFileResult(item.Path, "video/x-matroska") { FileDownloadName = System.IO.Path.GetFileName(item.Path), EnableRangeProcessing = true };
            await t.F.Invoke(file, "Library", "GetDownload", routeItem: item.Id);
            Assert.Equal(item.Path, file.FileName);
            return file.FileDownloadName;
        }

        Assert.Equal("Show S02E03.mkv", await SavedAs(t.Episode));
        Assert.Equal("Show S02E03 Part 2.mkv", await SavedAs(t.EpisodePart));
        // A film's title is never hidden, nor is anything of a title that is watched or not guarded.
        t.Film.Path = "/media/Film.mkv";
        Assert.Equal("Film.mkv", await SavedAs(t.Film));
        var outside = t.Add(new Episode { Id = Guid.NewGuid(), SeriesId = Guid.NewGuid(), Path = "/media/Other - Its title.mkv" });
        Assert.Equal("Other - Its title.mkv", await SavedAs(outside));
        t.SetWatched(t.Episode, true);
        Assert.Equal("Show - Secret ending - part1.mkv", await SavedAs(t.Episode));
        Assert.Equal("Show - Secret ending - part2.mkv", await SavedAs(t.EpisodePart));
        t.SetWatched(t.Episode, false);
        t.F.Plugin.Plugin.Configuration.SpoilerReplaceTitle = false;
        Assert.Equal("Show - Secret ending - part1.mkv", await SavedAs(t.Episode));
        t.F.Plugin.Plugin.Configuration.SpoilerReplaceTitle = true;
        t.F.Library.Setup(l => l.GetItemById(t.Episode.Id)).Throws(new InvalidOperationException("fixture: database is locked"));
        Assert.DoesNotContain("Secret", await SavedAs(t.Episode));
    }

    /// <summary>
    /// Every action of Jellyfin 12.4 that answers with library items (Jellyfin.Api, read from the server's own assembly:
    /// the tests have no reference to it), and whether an episode in its answer is stripped. The others hold no episode,
    /// season, series or movie: channels, guide programmes, people, genres, studios, artists, years, folders,
    /// collections, theme videos and music.
    /// </summary>
    public static TheoryData<string, bool> ItemActions()
    {
        var data = new TheoryData<string, bool>();
        foreach (var action in (string[])[
            "Items.GetItems", "Items.GetItemsByUserIdLegacy", "Items.GetResumeItems", "Items.GetResumeItemsLegacy",
            "Library.GetAncestors", "Library.GetSimilarItems", "LiveTv.GetRecording", "LiveTv.GetRecordings", "Movies.GetMovieRecommendations",
            "Playlists.GetPlaylistItems", "Suggestions.GetSuggestions", "Suggestions.GetSuggestionsLegacy", "Trailers.GetTrailers",
            "TvShows.GetEpisodes", "TvShows.GetNextUp", "TvShows.GetSeasons", "TvShows.GetUpcomingEpisodes",
            "UserLibrary.GetIntros", "UserLibrary.GetIntrosLegacy", "UserLibrary.GetItem", "UserLibrary.GetItemLegacy",
            "UserLibrary.GetLatestMedia", "UserLibrary.GetLatestMediaLegacy", "UserLibrary.GetLocalTrailers", "UserLibrary.GetLocalTrailersLegacy",
            "UserLibrary.GetSpecialFeatures", "UserLibrary.GetSpecialFeaturesLegacy", "Videos.GetAdditionalPart"]) data.Add(action, true);
        foreach (var action in (string[])[
            "Artists.GetAlbumArtists", "Artists.GetArtistByName", "Artists.GetArtists", "Channels.GetChannelItems", "Channels.GetChannels",
            "Channels.GetLatestChannelItems", "Genres.GetGenre", "Genres.GetGenres", "InstantMix.GetInstantMixFromItem", "Library.GetItemCollections",
            "Library.GetMediaFolders", "Library.GetThemeMedia", "Library.GetThemeSongs", "Library.GetThemeVideos", "LiveTv.GetChannel",
            "LiveTv.GetLiveTvChannels", "LiveTv.GetLiveTvPrograms", "LiveTv.GetProgram", "LiveTv.GetPrograms", "LiveTv.GetRecommendedPrograms",
            "LiveTv.GetRecordingFolders", "LiveTv.GetRecordingGroups", "LiveTv.GetRecordingsSeries", "MusicGenres.GetMusicGenre",
            "MusicGenres.GetMusicGenres", "Persons.GetPerson", "Persons.GetPersons", "Studios.GetStudio", "Studios.GetStudios",
            "UserLibrary.GetRootFolder", "UserLibrary.GetRootFolderLegacy", "Years.GetYear", "Years.GetYears"]) data.Add(action, false);
        return data;
    }

    [Theory]
    [MemberData(nameof(ItemActions))]
    public async Task EveryJellyfinActionThatCanAnswerWithAGuardedEpisodeStripsIt(string action, bool stripped)
    {
        using var f = new Fixture();
        var (controller, name) = (action.Split('.')[0], action.Split('.')[1]);
        var episode = f.Episode();
        await f.Invoke(name.EndsWith('s') ? new QueryResult<BaseItemDto> { Items = [episode], TotalRecordCount = 1 } : episode, controller, name);
        Assert.Equal(stripped ? "Season 2, Episode 3" : "Secret ending", episode.Name);
    }

    [Fact]
    public async Task TheAncestorsOfAnEpisodeAreStrippedLikeTheirOwnPages()
    {
        using var t = new Titles();
        var season = t.AddSeason(2, (t.Episode, false));
        var ancestors = new[]
        {
            new BaseItemDto { Id = season.Id, SeriesId = t.F.Series, Type = BaseItemKind.Season, IndexNumber = 2, Name = season.Name, Overview = "Secret plot" },
            new BaseItemDto { Id = t.F.Series, Type = BaseItemKind.Series, Name = "Show", Overview = "Secret plot" },
        };
        await t.F.Invoke(ancestors.AsEnumerable(), "Library", "GetAncestors");
        Assert.Equal(["Season 2", "Show"], ancestors.Select(a => a.Name));
        Assert.All(ancestors, a => Assert.NotEqual("Secret plot", a.Overview));
    }
}
