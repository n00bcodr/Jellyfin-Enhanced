using System.Text.Json;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Media;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Moq;
using JE.Tests.Features.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags.Resolution;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// SubtitleLanguages in the server tag cache (schema v14): one entry per
/// language for a movie or episode, and for a Series/Season the union over
/// its episodes, the same from the full build's memo as from an on-demand build.
/// </summary>
[Collection("Plugin singleton")]
public class TagCacheSubtitleLanguagesTests
{
    // Jellyfin derives an item's kind from its class name, so the doubles keep it.
    internal sealed class Episode : MediaBrowser.Controller.Entities.TV.Episode
    {
        public List<MediaSourceInfo> Sources { get; init; } = [];
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => Sources;
    }

    /// <summary>A movie with fixed media sources (also used by the tag-data response tests).</summary>
    internal sealed class Movie : MediaBrowser.Controller.Entities.Movies.Movie
    {
        public List<MediaSourceInfo> Sources { get; init; } = [];
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => Sources;
    }

    private static MediaStream Sub(string? language, bool forced = false, bool hearingImpaired = false, bool external = false) =>
        new() { Type = MediaStreamType.Subtitle, Language = language, IsForced = forced, IsHearingImpaired = hearingImpaired, IsExternal = external };

    private static Mock<ILibraryManager> Library(BaseItem[] all, Guid seriesId)
    {
        var library = new Mock<ILibraryManager>();
        IEnumerable<BaseItem> Select(InternalItemsQuery q)
        {
            IEnumerable<BaseItem> selected = all;
            if (q.ItemIds?.Length > 0) selected = selected.Where(i => q.ItemIds.Contains(i.Id));
            else if (q.IncludeItemTypes?.Length > 0) selected = selected.Where(i => q.IncludeItemTypes.Contains(i.GetBaseItemKind()));
            if (q.ParentId != Guid.Empty) selected = selected.OfType<Episode>().Where(e => q.ParentId == seriesId || e.SeasonId == q.ParentId);
            return selected.Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue);
        }
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).Select(i => i.Id).ToArray());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).ToArray());
        library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        return library;
    }

    [Fact]
    public void ForcedAndSdhTracksCountOnceAndContainersTakeTheEpisodeUnion()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var series = new Series { Id = Guid.NewGuid(), Name = "Series" };
        var season = new Season { Id = Guid.NewGuid(), ParentId = series.Id, SeriesId = series.Id, IndexNumber = 1, Name = "Season" };
        Episode Make(int n, params MediaStream[] subtitles) => new()
        {
            Id = Guid.NewGuid(), Name = "Episode " + n, IndexNumber = n, ParentIndexNumber = 1, PremiereDate = new DateTime(2025, 1, n),
            SeriesId = series.Id, ParentId = season.Id, SeasonId = season.Id, Genres = ["Drama"],
            Sources = [new() { MediaStreams = [new() { Type = MediaStreamType.Audio, Language = "jpn" }, new() { Type = MediaStreamType.Video, Height = 1080 }, .. subtitles] }],
        };
        var episodes = new[]
        {
            Make(1, Sub("eng", forced: true), Sub("eng", hearingImpaired: true), Sub("ENG"), Sub("und"), Sub(null)),
            Make(2, Sub("fre", external: true), Sub("eng")),
            // No audio/video streams: not a tag source, so its subtitles add nothing.
            new Episode
            {
                Id = Guid.NewGuid(), Name = "Stub", IndexNumber = 3, ParentIndexNumber = 1, SeriesId = series.Id, ParentId = season.Id, SeasonId = season.Id,
                Sources = [new() { MediaStreams = [Sub("ger")] }],
            },
        };
        var all = new BaseItem[] { series, season }.Concat(episodes).ToArray();
        var library = Library(all, series.Id);
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        cache.BuildFullCache(null, CancellationToken.None);

        Assert.True(cache.TryGetEntry(episodes[0].Id, out var first));
        Assert.Equal(new[] { "eng" }, first.SubtitleLanguages);
        Assert.Equal(new[] { "jpn" }, first.AudioLanguages);
        // Accessibility metadata is retained without duplicating language chips.
        Assert.Contains(first.StreamData!.Streams!, s => s.Type == "Subtitle" && s.IsHearingImpaired == true);
        Assert.Equal(new[] { "eng" }, first.SdhSubtitleLanguages);
        Assert.True(cache.TryGetEntry(episodes[1].Id, out var second));
        Assert.Equal(new[] { "fre", "eng" }, second.SubtitleLanguages);

        foreach (var container in new BaseItem[] { series, season })
        {
            Assert.True(cache.TryGetEntry(container.Id, out var built));
            Assert.Equal(new[] { "eng", "fre" }, built.SubtitleLanguages);
            // The full build's memo and an on-demand build (which reads every episode itself) agree.
            Assert.Equal(built.SubtitleLanguages, cache.BuildEntryOnDemand(container)!.SubtitleLanguages);
            Assert.Equal(new[] { "eng" }, built.SdhSubtitleLanguages);
            Assert.Equal(built.SdhSubtitleLanguages, cache.BuildEntryOnDemand(container)!.SdhSubtitleLanguages);
        }
    }

    /// <summary>
    /// Without an entry in the server's cache (switched off, idle, an excluded library) the browser draws from tag-data.
    /// It said what the first episode has: a dub that starts later was missing, none was marked as incomplete, and SDH
    /// was there only if the first episode has it.
    /// </summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void TagDataSaysOfAShowWhatItsEntryDoes(bool seriesHasGenres)
    {
        using var f = new ApiPluginFixture();
        var series = new Series { Id = Guid.NewGuid(), Name = "Series", Genres = seriesHasGenres ? ["Mystery"] : [] };
        var season = new Season { Id = Guid.NewGuid(), ParentId = series.Id, SeriesId = series.Id, IndexNumber = 1, Name = "Season" };
        Episode Make(int n, string[] audio, params MediaStream[] subtitles) => new()
        {
            Id = Guid.NewGuid(), Name = "Episode " + n, IndexNumber = n, ParentIndexNumber = 1, PremiereDate = new DateTime(2025, 1, n),
            SeriesId = series.Id, ParentId = season.Id, SeasonId = season.Id, Genres = ["Drama"],
            Sources = [new() { MediaStreams = [.. audio.Select(language => new MediaStream { Type = MediaStreamType.Audio, Language = language }), new() { Type = MediaStreamType.Video, Height = 1080 }, .. subtitles] }],
        };
        var all = new BaseItem[] { series, season, Make(1, ["jpn"], Sub("eng")), Make(2, ["jpn", "eng"], Sub("eng", hearingImpaired: true), Sub("fre")) };
        var library = Library(all, series.Id);
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<Jellyfin.Database.Implementations.Entities.User>())).Returns((Guid id, Jellyfin.Database.Implementations.Entities.User _) => all.SingleOrDefault(i => i.Id == id));
        var viewer = new Jellyfin.Database.Implementations.Entities.User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(viewer.Id)).Returns(viewer);
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        var controller = ApiAssetTests.Controller(f.Core, users.Object, library.Object, cache);
        controller.HttpContext.User = PrivacyPolicyTests.Principal(viewer.Id, false);
        JsonElement Answer(params BaseItem[] items) => JsonSerializer.SerializeToElement(Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(controller)
            .GetTagData(viewer.Id, [.. items.Select(item => item.Id.ToString())]).GetAwaiter().GetResult()).Value).GetProperty("Items");
        static string[] Words(JsonElement item, string name) => [.. item.GetProperty(name).EnumerateArray().Select(word => word.GetString()!)];

        var answered = Answer(series, season).EnumerateArray().ToArray();
        foreach (var (container, answer) in new BaseItem[] { series, season }.Zip(answered))
        {
            var entry = cache.BuildEntryOnDemand(container)!;
            Assert.Equal(["jpn", "eng"], entry.AudioLanguages);
            Assert.Equal(["eng"], entry.PartialAudioLanguages);
            Assert.Equal(entry.AudioLanguages, Words(answer, nameof(TagCacheEntry.AudioLanguages)));
            Assert.Equal(entry.PartialAudioLanguages, Words(answer, nameof(TagCacheEntry.PartialAudioLanguages)));
            Assert.Equal(entry.SubtitleLanguages, Words(answer, nameof(TagCacheEntry.SubtitleLanguages)));
            Assert.Equal(["eng"], entry.SdhSubtitleLanguages);
            Assert.Equal(entry.SdhSubtitleLanguages, Words(answer, nameof(TagCacheEntry.SdhSubtitleLanguages)));
            // A season without genres of its own shows its series', and its first episode's only where the series has none.
            Assert.Equal([seriesHasGenres ? "Mystery" : "Drama"], entry.Genres);
        }
    }

    /// <summary>
    /// The same for a show under Spoiler Guard: what the browser draws without an entry is the entry as the guard leaves it. With
    /// Hide tags off the show and its unwatched season had no languages at all; with it on a season that shows had its first
    /// episode's genres, as the browser took the hidden ones of the show for none.
    /// </summary>
    [Theory]
    [InlineData(true, false)]
    [InlineData(true, true)]
    [InlineData(false, false)]
    [InlineData(false, true)]
    public void TagDataSaysOfAGuardedShowWhatItsGuardedEntryDoes(bool hideTags, bool begun)
    {
        using var f = new ApiPluginFixture();
        var series = new Series { Id = Guid.NewGuid(), Name = "Series", Genres = ["Mystery"] };
        Season Part(int n) => new() { Id = Guid.NewGuid(), ParentId = series.Id, SeriesId = series.Id, IndexNumber = n, Name = "Season " + n };
        Season first = Part(1), second = Part(2);
        Episode Make(Season season, int n, params string[] audio) => new()
        {
            Id = Guid.Parse($"{season.IndexNumber}{n}".PadLeft(32, '0')), Name = "Episode " + n, IndexNumber = n, ParentIndexNumber = season.IndexNumber, PremiereDate = new DateTime(2025, 1, n),
            SeriesId = series.Id, ParentId = season.Id, SeasonId = season.Id, Genres = ["Drama"],
            Sources = [new() { Id = $"{season.IndexNumber}{n}".PadLeft(32, '0'), Path = $"/tv/Series.S0{season.IndexNumber}E0{n}.1080p.BluRay.mkv", MediaStreams = [.. audio.Select(language => new MediaStream { Type = MediaStreamType.Audio, Language = language }), new() { Type = MediaStreamType.Video, Height = 1080 }, Sub("eng", hearingImpaired: true)] }],
        };
        var all = new BaseItem[] { series, first, second, Make(first, 1, "jpn"), Make(first, 2, "jpn", "eng"), Make(second, 1, "jpn"), Make(second, 2, "jpn", "fre") };
        var library = Library(all, series.Id);
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<Jellyfin.Database.Implementations.Entities.User>())).Returns((Guid id, Jellyfin.Database.Implementations.Entities.User _) => all.SingleOrDefault(i => i.Id == id));
        var viewer = new Jellyfin.Database.Implementations.Entities.User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(viewer.Id)).Returns(viewer);
        var marks = new Mock<IUserDataManager>();
        marks.Setup(m => m.GetUserData(viewer, It.IsAny<BaseItem>())).Returns((Jellyfin.Database.Implementations.Entities.User _, BaseItem of) => new UserItemData { Key = "fixture", Played = begun && of == all[3] });
        var state = new UserSpoilerBlur();
        state.Series[series.Id.ToString("N")] = new();
        f.Core.Manager.SaveUserConfiguration(viewer.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        (f.Plugin.Configuration.SpoilerBlurEnabled, f.Plugin.Configuration.SpoilerStripTags, f.Plugin.Configuration.SpoilerReplaceTitle) = (true, hideTags, true);
        var guard = new SpoilerUserResolver(f.Core.Manager, library.Object, f.Core.Logger, null!);
        var stripper = SeriesProgressFake.Stripper(library.Object, marks.Object, guard);
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        var controller = ApiAssetTests.Controller(f.Core, users.Object, library.Object, cache, marks.Object, f.Core.Manager, guard, stripper);
        controller.HttpContext.User = PrivacyPolicyTests.Principal(viewer.Id, false);
        var shows = new BaseItem[] { series, first, second };
        var answers = JsonSerializer.SerializeToElement(Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(controller)
            .GetTagData(viewer.Id, [.. shows.Select(item => item.Id.ToString())]).GetAwaiter().GetResult()).Value).GetProperty("Items").EnumerateArray().ToArray();

        var policy = SpoilerTagDataStripper.CreatePolicy(f.Plugin.Configuration, state)!;
        foreach (var (show, answer) in shows.Zip(answers))
        {
            var entry = stripper.StripEntry(policy, viewer, show, cache.BuildEntryOnDemand(show)!, out _);
            string Said(string name, object? value) => $"{show.Name} {name}: {JsonSerializer.Serialize(value)}";
            string Drawn(string name) => $"{show.Name} {name}: {(answer.TryGetProperty(name, out var value) ? value.GetRawText() : "null")}";
            Assert.Equal(Said(nameof(entry.Genres), entry.Genres), Drawn(nameof(entry.Genres)));
            Assert.Equal(Said(nameof(entry.AudioLanguages), entry.AudioLanguages), Drawn(nameof(entry.AudioLanguages)));
            Assert.Equal(Said(nameof(entry.PartialAudioLanguages), entry.PartialAudioLanguages), Drawn(nameof(entry.PartialAudioLanguages)));
            Assert.Equal(Said(nameof(entry.SubtitleLanguages), entry.SubtitleLanguages), Drawn(nameof(entry.SubtitleLanguages)));
            Assert.Equal(Said(nameof(entry.SdhSubtitleLanguages), entry.SdhSubtitleLanguages), Drawn(nameof(entry.SdhSubtitleLanguages)));
            Assert.Equal(Said(nameof(entry.QualitySummary), entry.QualitySummary), Drawn(nameof(entry.QualitySummary)));
            // The rest is drawn from the first episode. Asked for by its id it would have the rule of an unwatched episode: it comes along.
            var episode = answer.GetProperty("FirstEpisode");
            Assert.Equal(entry.StreamData != null, episode.ValueKind != JsonValueKind.Null);
            if (entry.StreamData is { } data)
            {
                string Brings(string name) => $"{show.Name} {name}: {episode.GetProperty(name).GetRawText()}";
                Assert.Equal(Said("MediaStreams", data.Streams), Brings("MediaStreams"));
                Assert.Equal(Said("MediaSources", data.Sources), Brings("MediaSources"));
                Assert.Equal(Said("DistinctQualities", data.DistinctQualities), Brings("DistinctQualities"));
                Assert.Equal(Said("Source", entry.Source), Brings("Source"));
                Assert.Equal(Said("Edition", entry.Edition), Brings("Edition"));
                Assert.Equal(data.RunTimeTicks, episode.GetProperty("RunTimeTicks").ValueKind == JsonValueKind.Null ? (long?)null : episode.GetProperty("RunTimeTicks").GetInt64());
                Assert.Equal((data.ItemName, data.ItemPath), (episode.GetProperty("Name").GetString(), episode.GetProperty("Path").GetString()));
                Assert.False(episode.GetProperty("NeedsStreamFetch").GetBoolean());
            }
            // Season 1 always shows; the show and an unwatched season have tags only where Hide tags is off, and never a name of a file.
            Assert.Equal(show == first || !hideTags, entry.AudioLanguages != null);
            Assert.Equal(show == first, entry.QualitySummary?.Categories.ContainsKey(QualityTagRules.Source) == true);
        }
    }

    /// <summary>
    /// For a guarded season that shows (Season 1, or a later season started through another episode), tag-data sends
    /// only the stripped poster-tag facts of its first episode — never its title, file/track names, pictures, ratings,
    /// dates, reviews/provider ids, people, overview or watched state — while the episode asked for by its own id stays
    /// cut, Hide tags still hides everything on the show and unwatched seasons, and a caller without access gets nothing.
    /// </summary>
    [Fact]
    public void GuardedSeasonFirstEpisodeCarriesOnlyStrippedPosterTagsAndEpisodeStaysCut()
    {
        using var f = new ApiPluginFixture();
        var series = new Series { Id = Guid.NewGuid(), Name = "Series", Genres = [], OfficialRating = "TV-14", CommunityRating = 8.4f, CriticRating = 90f, ProviderIds = new() { ["Tmdb"] = "1399" } };
        Season Part(int n) => new() { Id = Guid.NewGuid(), ParentId = series.Id, SeriesId = series.Id, IndexNumber = n, Name = "Season " + n, Genres = [], Tags = ["SeasonSecret"] };
        Season first = Part(1), started = Part(2), unwatched = Part(3);
        const long runtime = 27_000_000_000L;
        Episode Make(Season season, int n, string secret) => new()
        {
            Id = Guid.Parse($"{season.IndexNumber}{n}".PadLeft(32, '0')),
            Name = secret,
            Overview = "The butler did it in the kitchen.",
            IndexNumber = n,
            ParentIndexNumber = season.IndexNumber,
            PremiereDate = new DateTime(2025, season.IndexNumber!.Value, n),
            DateCreated = new DateTime(2025, season.IndexNumber.Value, n + 1),
            ProductionYear = 2025,
            SeriesId = series.Id,
            ParentId = season.Id,
            SeasonId = season.Id,
            Genres = ["Drama"],
            Tags = ["PlotTwist"],
            CommunityRating = 9.4f,
            CriticRating = 96f,
            OfficialRating = "TV-MA",
            ProviderIds = new() { ["Tmdb"] = $"99{season.IndexNumber}{n}" },
            ImageInfos = [new ItemImageInfo { Type = ImageType.Primary, Path = $"/images/spoiler-s{season.IndexNumber}e{n}.jpg" }],
            Path = $"/tv/Series/Season {season.IndexNumber}/Series.S0{season.IndexNumber}E0{n}.{secret.Replace(' ', '.')}.1080p.BluRay.Extended.mkv",
            RunTimeTicks = runtime,
            Sources =
            [
                new()
                {
                    Id = $"{season.IndexNumber}{n}".PadLeft(32, '0'),
                    Name = $"{secret} version",
                    Path = $"/tv/Series/Season {season.IndexNumber}/Series.S0{season.IndexNumber}E0{n}.{secret.Replace(' ', '.')}.1080p.BluRay.Extended.mkv",
                    RunTimeTicks = runtime,
                    Bitrate = 5_000_000,
                    MediaStreams =
                    [
                        new() { Type = MediaStreamType.Video, Codec = "hevc", Height = 1080, Width = 1920, Title = secret },
                        new() { Type = MediaStreamType.Audio, Language = "jpn", Codec = "ac3", Channels = 6, Title = secret },
                        new() { Type = MediaStreamType.Subtitle, Language = "eng", IsHearingImpaired = true, Title = secret },
                    ],
                },
            ],
        };

        Episode s1e1 = Make(first, 1, "The killer revealed"), s2e1 = Make(started, 1, "The traitor returns"), s2e2 = Make(started, 2, "Aftermath"), s3e1 = Make(unwatched, 1, "Final betrayal");
        var all = new BaseItem[] { series, first, started, unwatched, s1e1, s2e1, s2e2, s3e1 };
        var viewer = new Jellyfin.Database.Implementations.Entities.User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var outsider = new Jellyfin.Database.Implementations.Entities.User("outsider", "default", "default") { Id = Guid.NewGuid() };
        var seasonOnly = new Jellyfin.Database.Implementations.Entities.User("seasonOnly", "default", "default") { Id = Guid.NewGuid() };

        var library = new Mock<ILibraryManager>();
        IEnumerable<BaseItem> Select(InternalItemsQuery q)
        {
            if (q.User?.Id == outsider.Id || q.User?.Id == seasonOnly.Id) return [];
            IEnumerable<BaseItem> selected = all;
            if (q.ItemIds?.Length > 0) selected = selected.Where(i => q.ItemIds.Contains(i.Id));
            else if (q.IncludeItemTypes?.Length > 0) selected = selected.Where(i => q.IncludeItemTypes.Contains(i.GetBaseItemKind()));
            if (q.ParentId != Guid.Empty) selected = selected.OfType<Episode>().Where(e => q.ParentId == series.Id || e.SeasonId == q.ParentId);
            return selected.Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue);
        }

        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).Select(i => i.Id).ToArray());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).ToArray());
        library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<Jellyfin.Database.Implementations.Entities.User>()))
            .Returns((Guid id, Jellyfin.Database.Implementations.Entities.User u) =>
                u.Id == outsider.Id ? null
                : u.Id == seasonOnly.Id ? (id == first.Id ? first : null)
                : all.SingleOrDefault(i => i.Id == id));

        var users = new Mock<IUserManager>();
        foreach (var account in new[] { viewer, outsider, seasonOnly }) users.Setup(u => u.GetUserById(account.Id)).Returns(account);
        var marks = new Mock<IUserDataManager>();
        marks.Setup(m => m.GetUserData(viewer, It.IsAny<BaseItem>())).Returns((Jellyfin.Database.Implementations.Entities.User _, BaseItem of) =>
            new UserItemData { Key = "fixture", Played = of == s2e2, PlayCount = of == s2e2 ? 1 : 0, PlaybackPositionTicks = of == s1e1 ? 12_345 : 0 });
        var state = new UserSpoilerBlur();
        state.Series[series.Id.ToString("N")] = new();
        foreach (var account in new[] { viewer, outsider, seasonOnly }) f.Core.Manager.SaveUserConfiguration(account.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        (f.Plugin.Configuration.SpoilerBlurEnabled, f.Plugin.Configuration.SpoilerStripTags, f.Plugin.Configuration.SpoilerStripRatings,
            f.Plugin.Configuration.SpoilerReplaceTitle, f.Plugin.Configuration.SpoilerStripOverview) = (true, true, true, true, true);

        var guard = new SpoilerUserResolver(f.Core.Manager, library.Object, f.Core.Logger, null!);
        var stripper = SeriesProgressFake.Stripper(library.Object, marks.Object, guard);
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        var controller = ApiAssetTests.Controller(f.Core, users.Object, library.Object, cache, marks.Object, f.Core.Manager, guard, stripper);
        JsonElement[] Ask(Jellyfin.Database.Implementations.Entities.User account, params BaseItem[] items)
        {
            controller.HttpContext.User = PrivacyPolicyTests.Principal(account.Id, false);
            return JsonSerializer.SerializeToElement(Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(controller)
                .GetTagData(account.Id, [.. items.Select(item => item.Id.ToString())]).GetAwaiter().GetResult()).Value).GetProperty("Items").EnumerateArray().ToArray();
        }

        // 1. Season 1 (always shown) and Season 2 (started through ep 2, ep 1 still unwatched) bring only stripped poster tags for their first episode.
        var allowedFirstEpisodeFields = new[]
        {
            "DistinctQualities", "Edition", "Genres", "Id", "MediaSources", "MediaStreams", "Name", "NeedsStreamFetch", "Path", "RunTimeTicks", "Source", "Type",
        };
        foreach (var (season, ep, secret) in new[] { (first, s1e1, "killer"), (started, s2e1, "traitor") })
        {
            var answer = Assert.Single(Ask(viewer, season));
            var firstEp = answer.GetProperty("FirstEpisode");
            Assert.Equal(JsonValueKind.Object, firstEp.ValueKind);
            Assert.Equal(allowedFirstEpisodeFields, firstEp.EnumerateObject().Select(p => p.Name).Order(StringComparer.Ordinal).ToArray());
            Assert.Equal(ep.Id, firstEp.GetProperty("Id").GetGuid());
            Assert.Equal("Episode", firstEp.GetProperty("Type").GetString());
            Assert.False(firstEp.GetProperty("NeedsStreamFetch").GetBoolean());
            Assert.Equal(["Drama"], firstEp.GetProperty("Genres").EnumerateArray().Select(g => g.GetString()!).ToArray());
            Assert.Equal("BluRay", firstEp.GetProperty("Source").GetString());
            Assert.Equal("Extended", firstEp.GetProperty("Edition").GetString());
            Assert.Equal(runtime, firstEp.GetProperty("RunTimeTicks").GetInt64());
            Assert.Equal(JsonValueKind.Null, firstEp.GetProperty("Name").ValueKind);
            Assert.Equal(JsonValueKind.Null, firstEp.GetProperty("Path").ValueKind);
            var source = Assert.Single(firstEp.GetProperty("MediaSources").EnumerateArray());
            Assert.Equal(JsonValueKind.Null, source.GetProperty("Path").ValueKind);
            Assert.Equal(JsonValueKind.Null, source.GetProperty("Name").ValueKind);
            Assert.Equal("BluRay", source.GetProperty("Source").GetString());
            Assert.Equal("Extended", source.GetProperty("Edition").GetString());
            var streams = firstEp.GetProperty("MediaStreams").EnumerateArray().ToArray();
            Assert.Equal(3, streams.Length);
            Assert.All(streams, stream => Assert.Equal(JsonValueKind.Null, stream.GetProperty("Title").ValueKind));
            Assert.Equal("hevc", streams[0].GetProperty("Codec").GetString());
            Assert.Equal(1080, streams[0].GetProperty("Height").GetInt32());
            Assert.Equal("jpn", streams[1].GetProperty("Language").GetString());
            Assert.Equal("eng", streams[2].GetProperty("Language").GetString());
            Assert.True(streams[2].GetProperty("IsHearingImpaired").GetBoolean());
            Assert.NotEmpty(firstEp.GetProperty("DistinctQualities").EnumerateArray().ToArray());

            Assert.Contains(secret, ep.Sources[0].MediaStreams[0].DisplayTitle, StringComparison.OrdinalIgnoreCase);
            var raw = firstEp.GetRawText();
            foreach (var forbidden in new[] { secret, "butler", "PlotTwist", "TV-MA", "spoiler-s", "/tv/Series", "9911", "9921", "1399", "12345" })
            {
                Assert.DoesNotContain(forbidden, raw, StringComparison.OrdinalIgnoreCase);
            }
        }

        // 2. Asked for by its own id, each unwatched first episode stays cut.
        foreach (var (ep, label) in new[] { (s1e1, "Season 1, Episode 1"), (s2e1, "Season 2, Episode 1") })
        {
            var answer = Assert.Single(Ask(viewer, ep));
            Assert.Equal(label, answer.GetProperty("Name").GetString());
            Assert.Empty(answer.GetProperty("Genres").EnumerateArray());
            Assert.Empty(answer.GetProperty("Tags").EnumerateArray());
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("Path").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("MediaStreams").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("MediaSources").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("SubtitleLanguages").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("SdhSubtitleLanguages").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("CommunityRating").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("CriticRating").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("Ratings").ValueKind);
            Assert.Equal("TV-14", answer.GetProperty("OfficialRating").GetString());
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("Logos").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("CustomTags").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("Leaving").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("ProviderIds").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("FirstEpisode").ValueKind);
            Assert.False(answer.TryGetProperty("Source", out _));
            Assert.False(answer.TryGetProperty("Edition", out _));
        }

        // 3. Hide tags still hides all tags on the show itself and on an unwatched later season.
        foreach (var hidden in new BaseItem[] { series, unwatched })
        {
            var answer = Assert.Single(Ask(viewer, hidden));
            Assert.Empty(answer.GetProperty("Genres").EnumerateArray());
            Assert.Empty(answer.GetProperty("Tags").EnumerateArray());
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("FirstEpisode").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("AudioLanguages").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("PartialAudioLanguages").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("SubtitleLanguages").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("SdhSubtitleLanguages").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("QualitySummary").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("MediaStreams").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("MediaSources").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("Logos").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("CustomTags").ValueKind);
            Assert.Equal(JsonValueKind.Null, answer.GetProperty("Leaving").ValueKind);
        }

        // 4. A caller without access to the season gets nothing; one who sees only the season gets no episode facts.
        Assert.Empty(Ask(outsider, series, first, started, s1e1));
        Assert.Equal(JsonValueKind.Null, Assert.Single(Ask(seasonOnly, first)).GetProperty("FirstEpisode").ValueKind);

        // 5. Fail-closed: if StripEntry strips StreamData (e.g. season vanishes from the un-scoped lookup), FirstEpisode stays null.
        library.Setup(l => l.GetItemById<BaseItem>(first.Id)).Returns((BaseItem?)null);
        Assert.Equal(JsonValueKind.Null, Assert.Single(Ask(viewer, first)).GetProperty("FirstEpisode").ValueKind);
    }

    [Fact]
    public void ForcedOnlySubtitlesAndCommentaryOrDescriptionAudioAreNotLanguageOptions()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var series = new Series { Id = Guid.NewGuid(), Name = "Series" };
        var season = new Season { Id = Guid.NewGuid(), ParentId = series.Id, SeriesId = series.Id, IndexNumber = 1, Name = "Season" };
        MediaStream Audio(string language, string? title = null) => new() { Type = MediaStreamType.Audio, Language = language, Title = title };
        Episode Make(int n, params MediaStream[] streams) => new()
        {
            Id = Guid.NewGuid(), Name = "Episode " + n, IndexNumber = n, ParentIndexNumber = 1, PremiereDate = new DateTime(2025, 1, n),
            SeriesId = series.Id, ParentId = season.Id, SeasonId = season.Id,
            Sources = [new() { MediaStreams = [new() { Type = MediaStreamType.Video, Height = 1080 }, .. streams] }],
        };
        var episodes = new[]
        {
            // Japanese film: an English commentary is not an English dub; English forced signs are not English subtitles.
            Make(1, Audio("jpn"), Audio("eng", "Commentary by the director"), Sub("eng", forced: true), Sub("fre")),
            // Audio description (AD) is not a dub either; a full English track next to forced English still counts.
            Make(2, Audio("jpn"), Audio("deu", "Deutsch AD"), Audio("spa", "Audio Description"), Sub("eng", forced: true), Sub("eng")),
            // An "Ad" in a title is not the AD abbreviation.
            Make(3, Audio("jpn"), Audio("ita", "Ad-free mix")),
        };
        var all = new BaseItem[] { series, season }.Concat(episodes).ToArray();
        var library = Library(all, series.Id);
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        cache.BuildFullCache(null, CancellationToken.None);

        Assert.True(cache.TryGetEntry(episodes[0].Id, out var first));
        Assert.Equal(new[] { "jpn" }, first.AudioLanguages);
        Assert.Equal(new[] { "fre" }, first.SubtitleLanguages);
        Assert.True(cache.TryGetEntry(episodes[1].Id, out var second));
        Assert.Equal(new[] { "jpn" }, second.AudioLanguages);
        Assert.Equal(new[] { "eng" }, second.SubtitleLanguages);
        Assert.True(cache.TryGetEntry(episodes[2].Id, out var third));
        Assert.Equal(new[] { "jpn", "ita" }, third.AudioLanguages);
        foreach (var container in new BaseItem[] { series, season })
        {
            Assert.True(cache.TryGetEntry(container.Id, out var built));
            Assert.Equal(new[] { "ita", "jpn" }, built.AudioLanguages!.Order(StringComparer.Ordinal));
            Assert.Equal(new[] { "eng", "fre" }, built.SubtitleLanguages!.Order(StringComparer.Ordinal));
            Assert.Equal(built.AudioLanguages, cache.BuildEntryOnDemand(container)!.AudioLanguages);
        }
    }

    [Theory]
    [InlineData("nb", "no")]
    [InlineData("nob", "no")]
    [InlineData("nn", "no")]
    [InlineData("nno", "no")]
    [InlineData("yue", "hk")]
    [InlineData("gsw", "ch")]
    [InlineData("ga", "ie")]
    [InlineData("gle", "ie")]
    public void NorwegianCantoneseSwissGermanAndIrishHaveFlags(string code, string flag)
        => Assert.Equal(flag, Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags.Resolution.LanguageFlagRules.ResolveFlag(code, string.Empty));

    [Theory]
    [InlineData("Commentary by director", null, true)]
    [InlineData(null, "English - Director's Commentary - AC3 - Stereo", true)]
    [InlineData("English (AD)", null, true)]
    [InlineData("Descriptive Audio", null, true)]
    [InlineData("Audio Description", null, true)]
    [InlineData("Described Video", null, true)]
    [InlineData("Ad-free", null, false)]
    [InlineData("Headphones mix", null, false)]
    [InlineData(null, "English - Dolby Digital - 5.1 - Default", false)]
    public void SecondaryAudioRolesComeFromTheTrackTitle(string? title, string? displayTitle, bool secondary)
        => Assert.Equal(secondary, TrackRoles.IsSecondaryAudio(title, displayTitle));

    /// <summary>The shared title table (tests/fixtures/track-roles.json, also run against mediaLanguage.isSecondaryAudio).</summary>
    [Fact]
    public void SecondaryAudioRolesMatchTheSharedTitleTable()
    {
        using var stream = typeof(TagCacheSubtitleLanguagesTests).Assembly.GetManifestResourceStream("TrackRoles.json")!;
        using var document = JsonDocument.Parse(stream);
        foreach (var row in document.RootElement.GetProperty("cases").EnumerateArray())
        {
            var title = row.GetProperty("title").GetString();
            var displayTitle = row.GetProperty("displayTitle").GetString();
            Assert.True(row.GetProperty("secondary").GetBoolean() == TrackRoles.IsSecondaryAudio(title, displayTitle), title ?? displayTitle);
        }
    }

    [Fact]
    public void SubtitleLanguagesTakePartInContentEqualityAndClones()
    {
        var a = new TagCacheEntry { Type = "Movie", SubtitleLanguages = ["eng"] };
        var b = a.Clone();
        Assert.Equal(a.SubtitleLanguages, b.SubtitleLanguages);
        Assert.True(TagCacheEntry.ContentEquals(a, b));
        b.SubtitleLanguages = ["eng", "fre"];
        Assert.False(TagCacheEntry.ContentEquals(a, b));
    }

    [Fact]
    public void OlderSnapshotsAreDiscardedAndTheCurrentSchemaIsKept()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        Directory.CreateDirectory(f.Core.ConfigRoot);
        var items = new Dictionary<string, TagCacheEntry> { [Guid.NewGuid().ToString("N")] = new() { Type = "Movie", SubtitleLanguages = ["eng"], LastUpdated = 100 } };
        var path = Path.Combine(f.Core.ConfigRoot, "tag-cache.json");
        var library = new Mock<ILibraryManager>();
        TagCacheService Create() => new(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));

        // A v16 cache has no Custom tag matches (and a v15 one no subtitle languages): it must rebuild.
        File.WriteAllText(path, JsonSerializer.Serialize(new { SchemaVersion = 16, Version = 7, LastModified = 200, Items = items }));
        using (var old = Create())
        {
            old.LoadFromDisk();
            Assert.Equal(0, old.Count);
        }

        File.WriteAllText(path, JsonSerializer.Serialize(new { SchemaVersion = TagCacheService.CurrentCacheSchemaVersion, Version = 7, LastModified = 200, Items = items }));
        using var current = Create();
        current.LoadFromDisk();
        Assert.Equal(1, current.Count);
        Assert.True(current.TryGetEntry(Guid.Parse(items.Keys.Single()), out var loaded));
        Assert.Equal(new[] { "eng" }, loaded.SubtitleLanguages);
    }

    [Fact]
    public void NormalizeStreamLanguageDropsUntaggedTracks()
    {
        Assert.Equal("pt-br", TagCacheService.NormalizeStreamLanguage("pt-BR"));
        Assert.Null(TagCacheService.NormalizeStreamLanguage("und"));
        Assert.Null(TagCacheService.NormalizeStreamLanguage("ROOT"));
        Assert.Null(TagCacheService.NormalizeStreamLanguage(""));
        Assert.Null(TagCacheService.NormalizeStreamLanguage(null));
    }
}
