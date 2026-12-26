using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags.Resolution;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Moq;
using Xunit;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace JE.Tests.Features.SpoilerGuard;

public class PrivacySpoilerStripTests
{
    [Theory]
    [InlineData(false)] [InlineData(true)]
    public void GuardedEpisodeStripsOnlyUnwatchedAndDoesNotMutateSharedEntry(bool watched)
    {
        var library = new Mock<ILibraryManager>(); var userData = new Mock<IUserDataManager>();
        var user = new User("test", "default", "default") { Id = Guid.NewGuid() };
        var episode = new Episode { Id = Guid.NewGuid(), SeriesId = Guid.NewGuid() };
        userData.Setup(x => x.GetUserData(user, episode)).Returns(new UserItemData { Key = "test", Played = watched });
        using var core = new CoreFixture();
        using var resolver = new SpoilerUserResolver(core.Manager, library.Object, core.Logger, null!);
        var stripper = SeriesProgressFake.Stripper(library.Object, userData.Object, resolver);
        var state = new UserSpoilerBlur(); state.Series[episode.SeriesId.ToString("N")] = new();
        var policy = SpoilerTagDataStripper.CreatePolicy(new PluginConfiguration { SpoilerBlurEnabled = true, SpoilerStripTags = true, SpoilerStripRatings = true }, state)!;
        var source = Entry(episode.SeriesId);
        var result = stripper.StripEntry(policy, user, episode, source, out var stripped);
        Assert.Equal(!watched, stripped);
        Assert.Equal(watched ? SpoilerTagDataStub.None : SpoilerTagDataStub.Episode, stripper.GetTagDataStub(policy, user, episode));
        if (watched) Assert.Same(source, result);
        else { Assert.NotSame(source, result); Assert.Empty(result.Genres!); Assert.Null(result.Logos); Assert.Null(result.CustomTags); Assert.Null(result.Leaving); Assert.Null(result.AudioLanguages); Assert.Null(result.SubtitleLanguages); Assert.Null(result.StreamData); Assert.Null(result.CommunityRating); Assert.Null(result.CriticRating); Assert.Null(result.Ratings); Assert.Null(result.QualitySummary); Assert.Null(result.QualityEpisodeIds); }
        Assert.Equal(new[] { "Mystery" }, source.Genres); Assert.Equal(8f, source.CommunityRating); Assert.Equal("The killer", source.StreamData!.ItemName); Assert.NotNull(source.Logos); Assert.NotNull(source.Leaving); Assert.Equal(new[] { "tag:5e5e5e5e5e5e5e5e" }, source.CustomTags);
        Assert.NotNull(source.QualitySummary); Assert.NotNull(source.QualityEpisodeIds);
        var unguarded = new UserSpoilerBlur(); unguarded.Series[Guid.NewGuid().ToString("N")] = new();
        var otherPolicy = SpoilerTagDataStripper.CreatePolicy(new PluginConfiguration { SpoilerBlurEnabled = true, SpoilerStripTags = true }, unguarded)!;
        Assert.Same(source, stripper.StripEntry(otherPolicy, user, episode, source, out var otherStripped));
        Assert.False(otherStripped);
    }

    // Season 1 and a started season show their tags. Those are read from one of its episodes, whose name is in them.
    [Theory]
    [InlineData(false, true)]
    [InlineData(true, true)]
    [InlineData(false, false)]
    public void AShownSeasonsEntryNamesTheEpisodeItWasReadFromOnlyOnceThatIsWatched(bool watched, bool titlesHidden)
    {
        var user = new User("test", "default", "default") { Id = Guid.NewGuid() };
        var (season, episode) = (new Season { Id = Guid.NewGuid(), SeriesId = Guid.NewGuid(), IndexNumber = 1 }, Guid.NewGuid());
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemById(season.Id)).Returns(season);
        library.Setup(l => l.GetItemById<MediaBrowser.Controller.Entities.BaseItem>(season.Id)).Returns(season);
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns([season]);
        library.Setup(l => l.GetItemIds(It.Is<InternalItemsQuery>(q => q.IsPlayed == true))).Returns((InternalItemsQuery q) => q.ItemIds.Where(id => watched && id == episode).ToArray());
        using var core = new CoreFixture();
        using var resolver = new SpoilerUserResolver(core.Manager, library.Object, core.Logger, null!);
        var stripper = SeriesProgressFake.Stripper(library.Object, Mock.Of<IUserDataManager>(), resolver);
        var state = new UserSpoilerBlur(); state.Series[season.SeriesId.ToString("N")] = new();
        var policy = SpoilerTagDataStripper.CreatePolicy(new PluginConfiguration { SpoilerBlurEnabled = true, SpoilerStripTags = true, SpoilerStripRatings = true,
            SpoilerReplaceTitle = titlesHidden, SpoilerStripOverview = titlesHidden }, state)!;
        var source = Entry(season.SeriesId); source.Type = "Season"; source.StreamData!.Sources![0].Id = episode.ToString("N");
        var items = new Dictionary<string, TagCacheEntry> { [season.Id.ToString("N")] = source };
        stripper.StripTagCache(policy, user, items);
        var sent = items.Values.Single();
        Assert.Equal(source.Genres, sent.Genres);
        Assert.Equal(source.StreamData.Streams![0].Codec, sent.StreamData!.Streams![0].Codec);
        var names = System.Text.Json.JsonSerializer.Serialize(sent.StreamData);
        Assert.Equal(watched || !titlesHidden, names.Contains("killer", StringComparison.Ordinal));
        Assert.Equal("The killer", source.StreamData.ItemName);
    }

    // The tag cache reads a new file as soon as Jellyfin has it, which can be before Jellyfin knows its series.
    [Fact]
    public void AnEntryWithoutItsSeriesIsGuardedThroughTheFolderItsItemLiesIn()
    {
        var (guarded, other) = (Guid.NewGuid(), Guid.NewGuid());
        var library = new Mock<ILibraryManager>();
        foreach (var id in new[] { guarded, other }) library.Setup(l => l.GetItemById(id)).Returns(new Series { Id = id });
        var state = new UserSpoilerBlur(); state.Series[guarded.ToString("N")] = new();
        using var core = new CoreFixture();
        using var resolver = new SpoilerUserResolver(core.Manager, library.Object, core.Logger, null!);
        var stripper = SeriesProgressFake.Stripper(library.Object, Mock.Of<IUserDataManager>(), resolver);
        foreach (var (type, make) in new (string, Func<MediaBrowser.Controller.Entities.BaseItem>)[] { ("Episode", () => new Episode()), ("Season", () => new Season()) })
        {
            foreach (var (series, kind) in new[] { (guarded, type), (other, null) })
            {
                var item = make(); (item.Id, item.ParentId) = (Guid.NewGuid(), series);
                library.Setup(l => l.GetItemById(item.Id)).Returns(item);
                Assert.Equal(kind, stripper.GetGuardedKind(state, item.Id.ToString("N"), new TagCacheEntry { Type = type }));
            }
        }

        Assert.Null(stripper.GetGuardedKind(state, Guid.NewGuid().ToString("N"), new TagCacheEntry { Type = "Episode" }));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void TitleOnlyPolicyDeepClonesAndSanitizesStreamTitlesPathsWithoutDroppingQuality(bool hasStreams)
    {
        var user = new User("test", "default", "default") { Id = Guid.NewGuid() };
        var series = new Series { Id = Guid.NewGuid() };
        var state = new UserSpoilerBlur(); state.Series[series.Id.ToString("N")] = new();
        var policy = SpoilerTagDataStripper.CreatePolicy(new PluginConfiguration { SpoilerBlurEnabled = true, SpoilerStripTags = false,
            SpoilerStripRatings = false, SpoilerReplaceTitle = true, SpoilerStripOverview = false }, state)!;
        var stripper = SeriesProgressFake.Stripper(Mock.Of<ILibraryManager>(), Mock.Of<IUserDataManager>(), null!);
        var source = Entry(series.Id); source.Type = "Series"; source.Source = "WEB"; source.Edition = "Custom episode reveal";
        source.QualitySummary = new TagQualitySummary
        {
            EpisodeCount = 2, NextPremiere = 999,
            Categories = new() { ["resolution"] = new() { Best = "4K", Latest = "4K", Values = ["4K"], AllAgree = true } },
            LatestExtras = ["WEB", "edition:Custom episode reveal", "IMAX", "3D"],
            LegacyAudio = new() { Best = "DTS-X 7.1", Latest = "DTS-X 7.1", Values = ["DTS-X 7.1"], AllAgree = true },
            LegacyAudioByLanguage = new() { ["en"] = new() { Best = "DTS-X 7.1", Latest = "DTS-X 7.1", Values = ["DTS-X 7.1"], AllAgree = true } },
            LegacyAudioRegionFallback = new() { ["en-gb"] = new() { Best = "DTS 5.1", Latest = "DTS 5.1", Values = ["DTS 5.1"], AllAgree = true } },
        };
        if (!hasStreams) source.StreamData = null;
        var result = stripper.StripEntry(policy, user, series, source, out var stripped);
        Assert.True(stripped);
        Assert.NotSame(source.QualitySummary, result.QualitySummary);
        Assert.Equal(new[] { "IMAX", "3D" }, result.QualitySummary!.LatestExtras);
        Assert.Equal(new[] { "WEB", "edition:Custom episode reveal", "IMAX", "3D" }, source.QualitySummary.LatestExtras);
        Assert.Same(source.QualitySummary.Categories, result.QualitySummary.Categories); // no source category to remove
        // Settings saved before layouts read their sound from the version-0 facts: no title facts, kept.
        Assert.Same(source.QualitySummary.LegacyAudio, result.QualitySummary.LegacyAudio);
        Assert.Same(source.QualitySummary.LegacyAudioByLanguage, result.QualitySummary.LegacyAudioByLanguage);
        Assert.Same(source.QualitySummary.LegacyAudioRegionFallback, result.QualitySummary.LegacyAudioRegionFallback);
        Assert.Equal(source.QualitySummary.NextPremiere, result.QualitySummary.NextPremiere);
        Assert.Equal(source.QualitySummary.EpisodeCount, result.QualitySummary.EpisodeCount);
        Assert.Equal(source.SubtitleLanguages, result.SubtitleLanguages);
        var labels = Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.SeriesQualityAggregation.Resolve(result, "latest", null);
        Assert.Contains("4K", labels); Assert.Contains("IMAX", labels);
        Assert.DoesNotContain("WEB", labels); Assert.DoesNotContain("edition:Custom episode reveal", labels);
        Assert.Null(result.Source); Assert.Null(result.Edition);
        Assert.Equal("WEB", source.Source); Assert.Equal("Custom episode reveal", source.Edition);
        if (!hasStreams) { Assert.Null(result.StreamData); return; }
        Assert.NotSame(source.StreamData, result.StreamData);
        Assert.Null(result.StreamData!.ItemName); Assert.Null(result.StreamData.ItemPath);
        var stream = Assert.Single(result.StreamData.Streams!); Assert.Null(stream.DisplayTitle); Assert.Equal("hevc", stream.Codec); Assert.Equal(2160, stream.Height);
        var sourceInfo = Assert.Single(result.StreamData.Sources!); Assert.Null(sourceInfo.Name); Assert.Null(sourceInfo.Path);
        Assert.Equal("Final reveal", source.StreamData!.Streams![0].DisplayTitle);
        Assert.Equal("secret.mkv", source.StreamData.Sources![0].Path);
        Assert.Equal(source.Genres, result.Genres); Assert.Equal(source.CommunityRating, result.CommunityRating);
        Assert.Same(source.Logos, result.Logos);
        // A summarised source is a naming fact: it goes with the titles, the technical categories stay.
        source.QualitySummary = new TagQualitySummary { EpisodeCount = 2, Categories = new() {
            ["resolution"] = new() { Best = "4K", Latest = "4K", Values = ["4K"], AllAgree = true },
            ["source"] = new() { Best = "REMUX", Latest = "WEB", Values = ["WEB", "REMUX"] } } };
        var withSource = stripper.StripEntry(policy, user, series, source, out _);
        Assert.Equal(["resolution"], withSource.QualitySummary!.Categories.Keys);
    }

    [Fact]
    public void TitleOnlyStripKeepsTheTrackRolesAndTheVersionRevisionSoTheMainAudioIsUnchanged()
    {
        // Two versions: the first lists an English commentary before the Japanese 5.1 main track. The titles
        // that say "commentary" are stripped, yet the main audio (and so the chips) must stay the same.
        var user = new User("test", "default", "default") { Id = Guid.NewGuid() };
        var series = new Series { Id = Guid.NewGuid() };
        var state = new UserSpoilerBlur(); state.Series[series.Id.ToString("N")] = new();
        var policy = SpoilerTagDataStripper.CreatePolicy(new PluginConfiguration { SpoilerBlurEnabled = true, SpoilerStripTags = false,
            SpoilerStripRatings = false, SpoilerReplaceTitle = true, SpoilerStripOverview = false }, state)!;
        var stripper = SeriesProgressFake.Stripper(Mock.Of<ILibraryManager>(), Mock.Of<IUserDataManager>(), null!);
        var source = Entry(series.Id); source.Type = "Series";
        source.StreamData = new TagStreamData
        {
            Streams =
            [
                new() { Type = "Video", SourceId = "a", Codec = "hevc", Height = 2160, Width = 3840, VideoRangeType = "SDR" },
                new() { Type = "Audio", SourceId = "a", Codec = "ac3", Channels = 2, Language = "eng", Title = "Director's commentary on the finale", DisplayTitle = "Commentary - English - Dolby Digital - Stereo" },
                new() { Type = "Audio", SourceId = "a", Codec = "truehd", Channels = 8, ChannelLayout = "7.1", Language = "jpn", Title = "Main", DisplayTitle = "Japanese - TrueHD 7.1" },
                new() { Type = "Audio", SourceId = "a", Codec = "aac", Channels = 2, Language = "eng", Title = "AD", DisplayTitle = "AD - English - AAC - Stereo" },
            ],
            Sources = [new() { Id = "a", Path = "finale.mkv", Name = "Finale reveal", Revision = "0123456789ab" }],
        };
        var result = stripper.StripEntry(policy, user, series, source, out var stripped);
        Assert.True(stripped);
        Assert.All(result.StreamData!.Streams!, stream => { Assert.Null(stream.Title); Assert.Null(stream.DisplayTitle); });
        Assert.Equal(new string?[] { null, "secondary", null, "secondary" }, result.StreamData.Streams!.Select(stream => stream.Role));
        Assert.Equal("0123456789ab", Assert.Single(result.StreamData.Sources!).Revision);
        Assert.Null(source.StreamData.Streams![1].Role); // the shared entry is untouched
        foreach (var preferred in new string?[] { null, "en", "ja" })
        {
            Assert.Equal(QualityTagRules.Detect(source.StreamData, preferred), QualityTagRules.Detect(result.StreamData, preferred));
        }
        Assert.Contains("TRUEHD 7.1", QualityTagRules.Detect(result.StreamData, "en"), StringComparer.OrdinalIgnoreCase);
    }

    [Fact]
    public void FailedPlayedLookupFailsClosedAndPreservesOtherUsersSource()
    {
        using var fixture = new JE.Tests.CoreFixture();
        var library = new Mock<ILibraryManager>(); var userData = new Mock<IUserDataManager>();
        var user = new User("test", "default", "default") { Id = Guid.NewGuid() };
        var episode = new Episode { Id = Guid.NewGuid(), SeriesId = Guid.NewGuid() };
        userData.Setup(x => x.GetUserData(user, episode)).Throws(new IOException("fixture failure"));
        var resolver = new SpoilerUserResolver(fixture.Manager, library.Object, fixture.Logger, null!);
        var stripper = SeriesProgressFake.Stripper(library.Object, userData.Object, resolver);
        var state = new UserSpoilerBlur(); state.Series[episode.SeriesId.ToString("N")] = new();
        var policy = SpoilerTagDataStripper.CreatePolicy(new PluginConfiguration { SpoilerBlurEnabled = true, SpoilerStripTags = true }, state)!;
        var source = Entry(episode.SeriesId);
        Assert.Empty(stripper.StripEntry(policy, user, episode, source, out var stripped).Genres!);
        Assert.True(stripped); Assert.NotEmpty(source.Genres!);
    }

    [Theory]
    [InlineData(0)] [InlineData(1)]
    public void SpecialsAndFirstSeasonRetainTagsButRemoveFallbackRatings(int number)
    {
        var library = new Mock<ILibraryManager>();
        var season = new Season { Id = Guid.NewGuid(), SeriesId = Guid.NewGuid(), IndexNumber = number };
        library.Setup(x => x.GetItemById<BaseItem>(season.Id)).Returns(season);
        var state = new UserSpoilerBlur(); state.Series[season.SeriesId.ToString("N")] = new();
        var policy = SpoilerTagDataStripper.CreatePolicy(new PluginConfiguration { SpoilerBlurEnabled = true, SpoilerStripTags = true, SpoilerStripRatings = true }, state)!;
        using var resolver = new SpoilerUserResolver(null!, library.Object, null!, null!);
        var stripper = SeriesProgressFake.Stripper(library.Object, Mock.Of<IUserDataManager>(), resolver);
        var source = Entry(season.SeriesId); source.Type = "Season";
        var user = new User("test", "default", "default");
        var result = stripper.StripEntry(policy, user, season, source, out var stripped);
        Assert.True(stripped); Assert.Equal(source.Genres, result.Genres); Assert.Same(source.Logos, result.Logos);
        // The facts the tags are drawn from stay; the names of the unwatched episode they were read from do not.
        Assert.Equal(source.StreamData!.Streams!.Select(s => (s.Codec, s.Height)), result.StreamData!.Streams!.Select(s => (s.Codec, s.Height)));
        Assert.Equal((null, null, null, null), (result.StreamData.ItemName, result.StreamData.ItemPath, result.StreamData.Sources![0].Name, result.StreamData.Sources[0].Path));
        Assert.Null(result.CommunityRating); Assert.Null(result.CriticRating); Assert.Null(result.Ratings); Assert.Equal(8f, source.CommunityRating);
        Assert.Equal(SpoilerTagDataStub.None, stripper.GetTagDataStub(policy, user, season));
    }

    [Theory]
    [InlineData(true, false)] [InlineData(false, true)] [InlineData(true, true)]
    public void NativeAndSharedStripDropsLogosExactlyWhenTagsAreHidden(bool stripTags, bool optOut)
    {
        // The poster path (StripEntry) and the shared cache use the same field strip.
        var user = new User("test", "default", "default") { Id = Guid.NewGuid() };
        var episode = new Episode { Id = Guid.NewGuid(), SeriesId = Guid.NewGuid() };
        var userData = new Mock<IUserDataManager>();
        userData.Setup(x => x.GetUserData(user, episode)).Returns(new UserItemData { Key = "test", Played = false });
        var state = new UserSpoilerBlur(); state.Series[episode.SeriesId.ToString("N")] = new();
        if (optOut) state.Prefs = new SpoilerBlurUserPrefs { HideTags = false };
        var policy = SpoilerTagDataStripper.CreatePolicy(new PluginConfiguration { SpoilerBlurEnabled = true, SpoilerStripTags = stripTags, SpoilerStripRatings = true }, state)!;
        var source = Entry(episode.SeriesId);
        using var core = new CoreFixture();
        using var resolver = new SpoilerUserResolver(core.Manager, Mock.Of<ILibraryManager>(), core.Logger, null!);
        var result = SeriesProgressFake.Stripper(Mock.Of<ILibraryManager>(), userData.Object, resolver).StripEntry(policy, user, episode, source, out var stripped);
        Assert.True(stripped);
        if (stripTags && !optOut) Assert.Null(result.Logos); else Assert.Same(source.Logos, result.Logos);
        Assert.Null(result.CommunityRating);
        Assert.Equal("Northwind", Assert.Single(source.Logos!).Name);
    }

    private static TagCacheEntry Entry(Guid seriesId) => new() { Type = "Episode", SeriesId = seriesId.ToString("N"), Genres = ["Mystery"], Logos = [new TagLogo { Kind = "network", Name = "Northwind", Logo = "/nw.png" }],
        Leaving = new TagLeaving { Collections = "collection" }, QualitySummary = new TagQualitySummary { EpisodeCount = 2 }, QualityEpisodeIds = ["contributor"], CustomTags = ["tag:5e5e5e5e5e5e5e5e"],
        CommunityRating = 8, CriticRating = 90, Ratings = new() { Imdb = 8.1 }, AudioLanguages = ["en"], SubtitleLanguages = ["fr"], StreamData = new TagStreamData { ItemName = "The killer", ItemPath = "secret.mkv",
        Streams = [new TagMediaStream { Codec = "hevc", Height = 2160, DisplayTitle = "Final reveal" }], Sources = [new TagMediaSource { Name = "The killer", Path = "secret.mkv" }] } };
}
