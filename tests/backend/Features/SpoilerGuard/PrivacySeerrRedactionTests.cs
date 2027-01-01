using System.Security.Claims;
using System.Text.Json.Nodes;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Http;
using Moq;
using Series = MediaBrowser.Controller.Entities.TV.Series;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;

namespace JE.Tests.Features.SpoilerGuard;

[Collection("Plugin singleton")]
public class PrivacySeerrRedactionTests
{
    private const string MovieJson = """
        {"id":299534,"mediaType":"movie","title":"Endgame","overview":"Secret plot","tagline":"Secret tagline",
         "voteAverage":8.2,"voteCount":26000,"releaseDate":"2019-04-24","runtime":181,
         "posterPath":"/poster.jpg","backdropPath":"/backdrop.jpg",
         "genres":[{"id":12,"name":"Adventure"}],
         "keywords":[{"id":1,"name":"secret keyword"}],
         "credits":{"cast":[{"id":1,"name":"Actor","character":"Secret role"}],"crew":[{"job":"Director","name":"Director"}]},
         "relatedVideos":[{"site":"YouTube","key":"abc","type":"Trailer"}],
         "releases":{"results":[{"iso_3166_1":"US","release_dates":[{"certification":"PG-13","release_date":"2019-04-26T00:00:00.000Z","type":3}]}]},
         "collection":{"id":86311,"name":"Saga"},
         "externalIds":{"imdbId":"tt4154796"},
         "mediaInfo":{"tmdbId":299534,"status":5}}
        """;

    private const string TvJson = """
        {"id":1433,"mediaType":"tv","name":"Show","overview":"Secret plot","tagline":"Secret tagline",
         "voteAverage":7.5,"voteCount":900,"firstAirDate":"2005-02-06","lastAirDate":"2026-01-01",
         "posterPath":"/poster.jpg","backdropPath":"/backdrop.jpg",
         "lastEpisodeToAir":{"name":"Secret finale","overview":"Secret","airDate":"2026-01-01","stillPath":"/s.jpg"},
         "nextEpisodeToAir":{"name":"Secret next","airDate":"2026-02-01"},
         "keywords":[{"id":2,"name":"secret keyword"}],
         "credits":{"cast":[{"id":1,"name":"Actor","character":"Secret role"}],"crew":[]},
         "relatedVideos":[{"site":"YouTube","key":"abc","type":"Trailer"}],
         "externalIds":{"tvdbId":71663},
         "seasons":[
           {"seasonNumber":0,"name":"Specials","overview":"Specials plot","airDate":"2005-01-01","posterPath":"/s0.jpg","episodeCount":3},
           {"seasonNumber":1,"name":"Season 1","overview":"First plot","airDate":"2005-02-06","posterPath":"/s1.jpg","episodeCount":7},
           {"id":3002,"seasonNumber":2,"name":"The Secret Season","overview":"Secret season plot","airDate":"2006-02-06","posterPath":"/s2.jpg","episodeCount":16}],
         "mediaInfo":{"tmdbId":1433,"tvdbId":71663,"status":5}}
        """;

    private sealed class Fixture : IDisposable
    {
        public ApiPluginFixture Plugin { get; } = new();
        public Guid UserId { get; } = Guid.NewGuid();
        public User User { get; } = new("test", "default", "default");
        public Mock<ILibraryManager> Library { get; } = new();
        public Mock<IUserManager> Users { get; } = new();
        public Mock<IUserDataManager> Data { get; } = new();
        public UserSpoilerBlur State { get; set; } = new();
        public SpoilerSeerrRedactor Redactor { get; }
        public SpoilerNextUnwatchedService Next { get; }
        public SeriesProgressFake Progress { get; }
        public PluginConfiguration Config => Plugin.Plugin.Configuration;
        public Fixture()
        {
            Config.SpoilerBlurEnabled = true;
            User.Id = UserId;
            Users.Setup(u => u.GetUserById(UserId)).Returns(User);
            var identities = new RequestIdentityService(Mock.Of<ISessionManager>(), Users.Object,
                new SpoilerIdentityService(Users.Object, Plugin.Core.Logger, Plugin.Core.Paths.Object), Plugin.Core.Logger);
            var resolver = new SpoilerUserResolver(Plugin.Core.Manager, Library.Object, Plugin.Core.Logger, identities);
            Next = SeriesProgressFake.Service(Library.Object, Users.Object, Data.Object, Plugin.Core.Logger, out var progress);
            Progress = progress;
            Redactor = new SpoilerSeerrRedactor(resolver, Library.Object, Users.Object, Data.Object, Next);
            Save();
        }
        /// <summary>Saves through the production path, which drops the resolver's cached state.</summary>
        public void Save() => Plugin.Core.Manager.SaveUserConfiguration(UserId.ToString("N"), "spoilerblur.json", State);
        public Series GuardSeries(string? tmdb = "1433", string? tvdb = null)
        {
            var series = new Series { Id = Guid.NewGuid() };
            if (tmdb != null) series.ProviderIds["Tmdb"] = tmdb;
            if (tvdb != null) series.ProviderIds["Tvdb"] = tvdb;
            Library.Setup(l => l.GetItemById(series.Id)).Returns(series);
            State.Series[series.Id.ToString("N")] = new();
            Save();
            return series;
        }
        public Movie AddMovie(string tmdb = "299534", bool played = false)
        {
            var movie = new Movie { Id = Guid.NewGuid() };
            movie.ProviderIds["Tmdb"] = tmdb;
            Library.Setup(l => l.GetItemById(movie.Id)).Returns(movie);
            Data.Setup(d => d.GetUserData(User, movie)).Returns(new UserItemData { Key = "movie", Played = played });
            return movie;
        }
        public Movie GuardMovie(string tmdb = "299534", bool played = false)
        {
            var movie = AddMovie(tmdb, played);
            State.Movies[movie.Id.ToString("N")] = new();
            Save();
            return movie;
        }
        /// <summary>Makes <paramref name="version"/> another version of <paramref name="film"/>, as Jellyfin reports them.</summary>
        public void AddVersion(Movie film, Movie version)
        {
            version.PrimaryVersionId = film.Id;
            Library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns([film.Id, version.Id]);
            Library.Setup(l => l.GetItemIdsWithAlternateVersions(It.IsAny<IReadOnlyList<Guid>>())).Returns(new HashSet<Guid> { film.Id });
            Library.Setup(l => l.GetLinkedAlternateVersions(It.Is<Video>(v => v.Id == film.Id))).Returns([version]);
        }
        /// <summary>Adds a library episode, as the redactor's queries find it.</summary>
        public Episode AddEpisode(Series series, int season, int number, bool played = false, string? tvdb = null, string? tmdb = null, string? seasonTmdb = null, string? seasonTvdb = null)
        {
            var seasonItem = new Season { Id = Guid.NewGuid() };
            if (seasonTmdb != null) seasonItem.ProviderIds["Tmdb"] = seasonTmdb;
            if (seasonTvdb != null) seasonItem.ProviderIds["Tvdb"] = seasonTvdb;
            Library.Setup(l => l.GetItemById(seasonItem.Id)).Returns(seasonItem);
            var episode = new Episode { Id = Guid.NewGuid(), SeriesId = series.Id, SeasonId = seasonItem.Id, ParentIndexNumber = season, IndexNumber = number };
            if (tvdb != null) episode.ProviderIds["Tvdb"] = tvdb;
            if (tmdb != null) episode.ProviderIds["Tmdb"] = tmdb;
            if (!_episodes.TryGetValue(series.Id, out var lists))
            {
                lists = (new List<BaseItem>(), new List<BaseItem>());
                _episodes[series.Id] = lists;
                var all = lists.All;
                Library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.ParentId == series.Id && q.IsPlayed == null))).Returns(() => all.ToArray());
                Library.Setup(l => l.GetItemIds(It.Is<InternalItemsQuery>(q => q.IsPlayed == true))).Returns((InternalItemsQuery q) => _episodes.Values.SelectMany(lists => lists.Played).Select(e => e.Id).Intersect(q.ItemIds).ToList());
            }
            Library.Setup(l => l.GetItemById(episode.Id)).Returns(episode);
            lists.All.Add(episode);
            if (played) lists.Played.Add(episode);
            return episode;
        }
        private readonly Dictionary<Guid, (List<BaseItem> All, List<BaseItem> Played)> _episodes = new();
        public string Seerr(string json, string path, bool followUp = false, string? named = null) => Redactor.RedactSeerr(json, path, UserId.ToString("N"), Context(followUp, named));
        public static DefaultHttpContext Context(bool followUp, string? named = null)
        {
            var http = new DefaultHttpContext();
            if (followUp) http.Request.Headers[SpoilerSeerrRedactor.GuardedFollowUpHeader] = named ?? "1";
            return http;
        }
        public JsonObject SeerrObject(string json, string path) => Assert.IsType<JsonObject>(JsonNode.Parse(Seerr(json, path)));
        public JsonObject Tmdb(string json, string path)
        {
            Assert.True(Redactor.TryRedactTmdb(json, path, UserId.ToString("N"), new DefaultHttpContext(), out var body), path);
            return Assert.IsType<JsonObject>(JsonNode.Parse(body));
        }
        /// <summary>Makes an episode the series' next unwatched one, as advanced mode finds it.</summary>
        public void SetNext(Series series, Episode next)
            => Library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.IsPlayed == false && q.ParentId == series.Id))).Returns(new BaseItem[] { next });
        public void Dispose() { Next.Dispose(); SpoilerUserResolver.InvalidateUser(UserId.ToString("N")); Plugin.Dispose(); }
    }

    private const string MoviePath = "/api/v1/movie/299534";
    private const string TvPath = "/api/v1/tv/1433";

    [Fact]
    public void ProtectedMovieDetailsFollowEveryDefaultToggle()
    {
        using var f = new Fixture(); f.GuardMovie();
        var body = f.SeerrObject(MovieJson, MoviePath);
        Assert.Equal("Spoiler Guard activated", (string?)body["overview"]);
        Assert.Equal("Endgame", (string?)body["title"]);
        Assert.False(body.ContainsKey("tagline"));
        Assert.False(body.ContainsKey("voteAverage")); Assert.False(body.ContainsKey("voteCount"));
        Assert.False(body.ContainsKey("relatedVideos"));
        Assert.False(body.ContainsKey("releaseDate"));
        Assert.Equal("2019", (string?)body["jeYear"]);
        Assert.Null(body["credits"]!["cast"]![0]!["character"]);
        Assert.Equal("Actor", (string?)body["credits"]!["cast"]![0]!["name"]);
        Assert.True((bool?)body["jeSpoilerGuard"]);
        // What requests, the age badge and collections read has to survive.
        Assert.Equal("Adventure", (string?)body["genres"]![0]!["name"]);
        Assert.Equal("PG-13", (string?)body["releases"]!["results"]![0]!["release_dates"]![0]!["certification"]);
        Assert.Null(body["releases"]!["results"]![0]!["release_dates"]![0]!["release_date"]);
        Assert.Equal(86311, (int?)body["collection"]!["id"]);
        Assert.Equal(5, (int?)body["mediaInfo"]!["status"]);
    }

    // Request override rules read keywords, and missing and empty mean different things to them.
    [Fact]
    public void KeywordsLeaveTheRenderedListButStayAvailableToRequestRules()
    {
        using var f = new Fixture(); f.GuardMovie();
        var body = f.SeerrObject(MovieJson, MoviePath);
        Assert.False(body.ContainsKey("keywords"));
        Assert.Equal("secret keyword", (string?)body["jeRuleKeywords"]![0]!["name"]);
    }

    [Theory]
    [InlineData("overview", "Overview")]
    [InlineData("tagline", "Taglines")]
    [InlineData("voteAverage", "Ratings")]
    [InlineData("keywords", "Tags")]
    [InlineData("releaseDate", "Dates")]
    public void EachToggleOnlyReleasesItsOwnField(string field, string toggle)
    {
        // Admin off, then the same field through the user's own opt-out.
        foreach (var admin in new[] { true, false })
        {
            using var f = new Fixture(); f.GuardMovie();
            var prefs = new SpoilerBlurUserPrefs();
            switch (toggle)
            {
                case "Overview": if (admin) f.Config.SpoilerStripOverview = false; else prefs.HideEpisodeDescriptions = false; break;
                case "Taglines": if (admin) f.Config.SpoilerStripTaglines = false; else prefs.HideTaglines = false; break;
                case "Ratings": if (admin) f.Config.SpoilerStripRatings = false; else prefs.HideRatings = false; break;
                case "Tags": if (admin) f.Config.SpoilerStripTags = false; else prefs.HideTags = false; break;
                case "Dates": if (admin) f.Config.SpoilerStripPremiereDate = false; else prefs.HideAirDate = false; break;
            }
            f.State.Prefs = prefs; f.Save();
            var body = f.SeerrObject(MovieJson, MoviePath);
            var original = Assert.IsType<JsonObject>(JsonNode.Parse(MovieJson));
            Assert.Equal(original[field]!.ToJsonString(), body[field]?.ToJsonString());
            // A sibling stays protected, or this would pass with everything released.
            var sibling = toggle == "Taglines" ? "voteAverage" : "tagline";
            Assert.False(body.ContainsKey(sibling), sibling);
        }
    }

    [Fact]
    public void TrailersAndRolesFollowTheTitleBearingCondition()
    {
        using var f = new Fixture(); f.GuardMovie();
        f.Config.SpoilerReplaceTitle = false; f.Config.SpoilerStripOverview = false;
        var released = f.SeerrObject(MovieJson, MoviePath);
        Assert.True(released.ContainsKey("relatedVideos"));
        Assert.Equal("Secret role", (string?)released["credits"]!["cast"]![0]!["character"]);
        f.Config.SpoilerReplaceTitle = true;
        var stripped = f.SeerrObject(MovieJson, MoviePath);
        Assert.False(stripped.ContainsKey("relatedVideos"));
        Assert.Null(stripped["credits"]!["cast"]![0]!["character"]);
    }

    [Fact]
    public void CastAllModeDropsTheWholeList()
    {
        using var f = new Fixture(); f.GuardMovie();
        Assert.Single(f.SeerrObject(MovieJson, MoviePath)["credits"]!["cast"]!.AsArray());
        f.Config.SpoilerStripCastMode = "All";
        var credits = f.SeerrObject(MovieJson, MoviePath)["credits"]!.AsObject();
        Assert.False(credits.ContainsKey("cast")); Assert.False(credits.ContainsKey("crew"));
    }

    [Fact]
    public void MovieArtFollowsTheImageSettings()
    {
        using var f = new Fixture(); f.GuardMovie();
        var defaults = f.SeerrObject(MovieJson, MoviePath);
        Assert.True(defaults.ContainsKey("posterPath"));
        f.Config.SpoilerKeepMoviePosters = false; f.Config.SpoilerBlurArtwork = true;
        var protectedArt = f.SeerrObject(MovieJson, MoviePath);
        Assert.False(protectedArt.ContainsKey("posterPath")); Assert.False(protectedArt.ContainsKey("backdropPath"));
    }

    [Fact]
    public void SeriesDetailsKeepTheFirstSeasonsAndStripLaterOnes()
    {
        using var f = new Fixture(); f.GuardSeries();
        f.Config.SpoilerKeepMoviePosters = false; f.Config.SpoilerBlurArtwork = true;
        var body = f.SeerrObject(TvJson, TvPath);
        Assert.Equal("Spoiler Guard activated", (string?)body["overview"]);
        Assert.Equal("Show", (string?)body["name"]);
        Assert.False(body.ContainsKey("lastEpisodeToAir")); Assert.False(body.ContainsKey("nextEpisodeToAir"));
        Assert.False(body.ContainsKey("firstAirDate")); Assert.False(body.ContainsKey("lastAirDate"));
        Assert.Equal("2005", (string?)body["jeYear"]);
        // Series art isn't touched by those two settings.
        Assert.True(body.ContainsKey("posterPath")); Assert.True(body.ContainsKey("backdropPath"));
        var seasons = body["seasons"]!.AsArray();
        Assert.Equal("Specials plot", (string?)seasons[0]!["overview"]);
        Assert.Equal("First plot", (string?)seasons[1]!["overview"]);
        Assert.Equal("/s1.jpg", (string?)seasons[1]!["posterPath"]);
        Assert.Equal("Season 2", (string?)seasons[2]!["name"]);
        Assert.Null(seasons[2]!["overview"]); Assert.Null(seasons[2]!["airDate"]); Assert.Null(seasons[2]!["posterPath"]);
        Assert.Equal(16, (int?)seasons[2]!["episodeCount"]);
    }

    [Fact]
    public void KeepSeasonPostersLeavesOnlyThePosterOfAnUnstartedSeason()
    {
        using var f = new Fixture(); f.GuardSeries(); f.Config.SpoilerKeepSeasonPosters = true;
        var season = f.SeerrObject(TvJson, TvPath)["seasons"]![2]!;
        Assert.Equal("/s2.jpg", (string?)season["posterPath"]);
        Assert.Equal("Season 2", (string?)season["name"]); Assert.Null(season["overview"]);
    }

    [Fact]
    public void ASeasonTheUserHasStartedStaysVisible()
    {
        using var f = new Fixture(); var series = f.GuardSeries();
        f.AddEpisode(series, 2, 1, played: true, seasonTmdb: "3002");
        var season = f.SeerrObject(TvJson, TvPath)["seasons"]![2]!;
        Assert.Equal("The Secret Season", (string?)season["name"]);
        Assert.Equal("Secret season plot", (string?)season["overview"]);
        Assert.Equal("/s2.jpg", (string?)season["posterPath"]);
    }

    // Another source can number seasons differently, so only the season's own id counts.
    [Fact]
    public void ASeasonWithTheSameNumberButAnotherIdStaysStripped()
    {
        using var f = new Fixture(); var series = f.GuardSeries();
        f.AddEpisode(series, 2, 1, played: true, seasonTmdb: "9999");
        var season = f.SeerrObject(TvJson, TvPath)["seasons"]![2]!;
        Assert.Equal("Season 2", (string?)season["name"]);
        Assert.Null(season["overview"]);
    }

    [Fact]
    public void ASeasonTheLibraryHasNoIdForStaysStrippedOnceStarted()
    {
        using var f = new Fixture(); var series = f.GuardSeries();
        f.AddEpisode(series, 2, 1, played: true);
        Assert.Null(f.SeerrObject(TvJson, TvPath)["seasons"]![2]!["overview"]);
    }

    // Seerr's season response carries the season's own TVDB id, which is what a library
    // without season TMDB ids holds. The list on the details has no such id to go on.
    private const string SeasonWithTvdbId = "{\"id\":3002,\"seasonNumber\":2,\"name\":\"The Secret Season\",\"overview\":\"Season plot\",\"posterPath\":\"/s2.jpg\",\"externalIds\":{\"tvdbId\":7002},\"episodes\":[]}";

    [Fact]
    public void AStartedSeasonTheLibraryKnowsByTvdbIdComesBackOnItsOwnResponse()
    {
        using var f = new Fixture(); var series = f.GuardSeries();
        f.AddEpisode(series, 2, 1, played: true, seasonTvdb: "7002");
        var season = f.SeerrObject(SeasonWithTvdbId, "/api/v1/tv/1433/season/2");
        Assert.Equal("The Secret Season", (string?)season["name"]);
        Assert.Equal("Season plot", (string?)season["overview"]);
        Assert.Equal("/s2.jpg", (string?)season["posterPath"]);
        Assert.Equal("Season 2", (string?)f.SeerrObject(TvJson, TvPath)["seasons"]![2]!["name"]);
    }

    [Fact]
    public void ASeasonWithTheSameNumberButAnotherTvdbIdStaysStripped()
    {
        using var f = new Fixture(); var series = f.GuardSeries();
        f.AddEpisode(series, 2, 1, played: true, seasonTvdb: "7999");
        var season = f.SeerrObject(SeasonWithTvdbId, "/api/v1/tv/1433/season/2");
        Assert.Equal("Season 2", (string?)season["name"]);
        Assert.Null(season["overview"]);
    }

    // The two id spaces overlap, so a TVDB id can't speak for a TMDB one or the reverse.
    [Fact]
    public void AnIdOnlyCountsAgainstItsOwnProvider()
    {
        using var f = new Fixture(); var series = f.GuardSeries();
        f.AddEpisode(series, 2, 1, played: true, seasonTvdb: "3002", seasonTmdb: "7002");
        var season = f.SeerrObject(SeasonWithTvdbId, "/api/v1/tv/1433/season/2");
        Assert.Null(season["overview"]);
    }

    [Fact]
    public void AnUnstartedSeasonKnownByTvdbIdStaysStripped()
    {
        using var f = new Fixture(); var series = f.GuardSeries();
        f.AddEpisode(series, 2, 1, played: false, seasonTvdb: "7002");
        Assert.Null(f.SeerrObject(SeasonWithTvdbId, "/api/v1/tv/1433/season/2")["overview"]);
    }

    // Shapes from Seerr's TVDB mode, with ids that collide to show none of them are believed.
    [Fact]
    public void ASeasonResponseFromSeerrsTvdbModeCanNotProveItsSeasonStarted()
    {
        using var f = new Fixture(); var series = f.GuardSeries();
        f.AddEpisode(series, 2, 1, played: true, seasonTvdb: "7002", seasonTmdb: "3002");
        const string Body = "{\"id\":3002,\"seasonNumber\":3,\"name\":\"\",\"overview\":\"\",\"airDate\":\"2006-02-06\",\"externalIds\":{\"tvdbId\":7002},\"episodes\":[]}";
        var season = f.SeerrObject(Body, "/api/v1/tv/1433/season/3");
        Assert.Null(season["airDate"]);
        Assert.Equal("2006", (string?)season["jeYear"]);
    }

    [Fact]
    public void ASeasonListFromSeerrsTvdbModeCanNotProveASeasonStarted()
    {
        using var f = new Fixture(); var series = f.GuardSeries();
        f.AddEpisode(series, 2, 1, played: true, seasonTmdb: "71663");
        const string Body = "{\"id\":1433,\"name\":\"Show\",\"seasons\":[{\"id\":71663,\"seasonNumber\":3,\"name\":\"3\",\"overview\":\"\",\"posterPath\":\"\",\"airDate\":\"\",\"episodeCount\":8}]}";
        Assert.Equal("Season 3", (string?)f.SeerrObject(Body, TvPath)["seasons"]![0]!["name"]);
    }

    [Fact]
    public void AnEpisodeFromSeerrsTvdbModeCanNotMatchALibraryTmdbId()
    {
        using var f = new Fixture(); var series = f.GuardSeries();
        f.AddEpisode(series, 2, 1, played: true, tmdb: "111");
        const string Body = "{\"id\":9,\"seasonNumber\":2,\"name\":\"\",\"overview\":\"\",\"episodes\":[{\"id\":111,\"seasonNumber\":2,\"episodeNumber\":1,\"name\":\"Secret\",\"overview\":\"Secret\"}]}";
        var episode = f.SeerrObject(Body, "/api/v1/tv/1433/season/2")["episodes"]![0]!;
        Assert.Equal("Episode 1", (string?)episode["name"]);
        Assert.Null(episode["overview"]);
    }

    // More Info lists these names under Created By, so they go with the rest of the people.
    [Theory]
    [InlineData("All", true)]
    [InlineData("GuestStars", false)]
    public void EntireCastModeAlsoDropsASeriesCreators(string mode, bool dropped)
    {
        using var f = new Fixture(); f.GuardSeries();
        f.Config.SpoilerStripCast = true;
        f.Config.SpoilerStripCastMode = mode;
        var seerr = f.SeerrObject("{\"id\":1433,\"name\":\"Show\",\"createdBy\":[{\"name\":\"Creator\"}]}", TvPath);
        var tmdb = f.Tmdb("{\"id\":1433,\"name\":\"Show\",\"created_by\":[{\"name\":\"Creator\"}]}", "tv/1433");
        Assert.Equal(dropped, seerr["createdBy"] == null);
        Assert.Equal(dropped, tmdb["created_by"] == null);
    }

    [Fact]
    public void AFailedProgressLookupLeavesLaterSeasonsStripped()
    {
        using var f = new Fixture(); var series = f.GuardSeries();
        f.Library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.ParentId == series.Id))).Throws(new InvalidOperationException("offline"));
        Assert.Null(f.SeerrObject(TvJson, TvPath)["seasons"]![2]!["overview"]);
    }

    // Season cards and the picker show a year, which ProductionYear keeps on a stripped season.
    [Fact]
    public void AStrippedSeasonKeepsItsYearAndLosesItsDate()
    {
        using var f = new Fixture(); f.GuardSeries();
        f.Config.SpoilerStripPremiereDate = true;
        var later = f.SeerrObject(TvJson, TvPath)["seasons"]![2]!;
        Assert.Null(later["airDate"]);
        Assert.Equal("2006", (string?)later["jeYear"]);

        const string Tmdb = "{\"id\":1433,\"seasons\":[{\"season_number\":2,\"air_date\":\"2006-02-06\"}]}";
        var raw = f.Tmdb(Tmdb, "tv/1433")["seasons"]![0]!;
        Assert.Null(raw["air_date"]);
        Assert.Equal("2006", (string?)raw["jeYear"]);
    }

    [Fact]
    public void AStrippedEpisodeKeepsItsYearForASeasonWithNoDateOfItsOwn()
    {
        using var f = new Fixture(); f.GuardSeries();
        f.Config.SpoilerStripPremiereDate = true;
        const string Body = "{\"seasonNumber\":2,\"episodes\":[{\"id\":1,\"seasonNumber\":2,\"episodeNumber\":1,\"airDate\":\"2006-02-06\"},{\"id\":2,\"seasonNumber\":2,\"episodeNumber\":2,\"airDate\":\"\"}]}";
        var episodes = f.SeerrObject(Body, "/api/v1/tv/1433/season/2")["episodes"]!;
        Assert.Null(episodes[0]!["airDate"]);
        Assert.Equal("2006", (string?)episodes[0]!["jeYear"]);
        Assert.Null(episodes[1]!["jeYear"]);
    }

    [Fact]
    public void ADateThatStaysVisibleAddsNoYear()
    {
        using var f = new Fixture(); f.GuardSeries();
        f.Config.SpoilerStripPremiereDate = false;
        var later = f.SeerrObject(TvJson, TvPath)["seasons"]![2]!;
        Assert.Equal("2006-02-06", (string?)later["airDate"]);
        Assert.Null(later["jeYear"]);
    }

    [Fact]
    public void PlayedEpisodesKeepTheirTextInASeasonResponse()
    {
        using var f = new Fixture(); var series = f.GuardSeries();
        f.AddEpisode(series, 2, 1, played: true, tmdb: "501");
        const string Season = "{\"seasonNumber\":2,\"episodes\":[{\"id\":501,\"episodeNumber\":1,\"name\":\"Seen title\",\"overview\":\"Seen plot\"},{\"id\":502,\"episodeNumber\":2,\"name\":\"Secret title\",\"overview\":\"Secret plot\"}]}";
        var episodes = f.SeerrObject(Season, "/api/v1/tv/1433/season/2")["episodes"]!.AsArray();
        Assert.Equal("Seen title", (string?)episodes[0]!["name"]); Assert.Equal("Seen plot", (string?)episodes[0]!["overview"]);
        Assert.Equal("Episode 2", (string?)episodes[1]!["name"]); Assert.Null(episodes[1]!["overview"]);
        // The single-episode TMDB route, which the episode page's date chip uses.
        Assert.False(f.Redactor.TryRedactTmdb("{\"id\":501,\"name\":\"Seen title\"}", "tv/1433/season/2/episode/1", f.UserId.ToString("N"), new DefaultHttpContext(), out _));
    }

    // The library and the outside source can order episodes differently, so a played episode
    // with the same numbers may be a different one.
    [Fact]
    public void SharingAPlayedEpisodesNumbersEarnsNothing()
    {
        using var f = new Fixture(); var series = f.GuardSeries();
        f.AddEpisode(series, 2, 1, played: true, tmdb: "501");
        const string Season = "{\"seasonNumber\":2,\"episodes\":[{\"id\":777,\"episodeNumber\":1,\"name\":\"Secret title\"}]}";
        Assert.Equal("Episode 1", (string?)f.SeerrObject(Season, "/api/v1/tv/1433/season/2")["episodes"]![0]!["name"]);
    }

    [Fact]
    public void ALastEpisodeTheUserHasPlayedKeepsItsText()
    {
        using var f = new Fixture(); var series = f.GuardSeries();
        f.AddEpisode(series, 3, 9, played: true, tmdb: "901");
        var json = TvJson.Replace("\"lastEpisodeToAir\":{", "\"lastEpisodeToAir\":{\"id\":901,");
        var last = f.SeerrObject(json, TvPath)["lastEpisodeToAir"]!;
        Assert.Equal("Secret finale", (string?)last["name"]);
        Assert.Equal("Secret", (string?)last["overview"]);
    }

    // These are episodes, so the series' own description policy doesn't decide for them.
    [Fact]
    public void EpisodeTextIsHiddenEvenWithSeriesDescriptionsAndTitlesAllowed()
    {
        using var f = new Fixture(); f.GuardSeries();
        f.Config.SpoilerReplaceTitle = false; f.Config.SpoilerStripSeriesOverview = false;
        f.State.Prefs = new SpoilerBlurUserPrefs { HideAirDate = false }; f.Save();
        var last = f.SeerrObject(TvJson, TvPath)["lastEpisodeToAir"]!;
        Assert.Null(last["overview"]);
        Assert.Equal("2026-01-01", (string?)last["airDate"]);
    }

    // The date chip reads these objects, so a date opt-out has to keep them.
    [Fact]
    public void ADateOptOutKeepsAirDatesAndStillHidesTheEpisodeText()
    {
        using var f = new Fixture(); f.GuardSeries();
        f.State.Prefs = new SpoilerBlurUserPrefs { HideAirDate = false }; f.Save();
        var seerr = f.SeerrObject(TvJson, TvPath)["lastEpisodeToAir"]!;
        Assert.Equal("2026-01-01", (string?)seerr["airDate"]);
        Assert.Null(seerr["overview"]); Assert.Null(seerr["stillPath"]);
        Assert.NotEqual("Secret finale", (string?)seerr["name"]);
        const string Tmdb = "{\"id\":1433,\"last_episode_to_air\":{\"episode_number\":9,\"name\":\"Secret\",\"overview\":\"Secret\",\"air_date\":\"2026-01-01\"}}";
        var tmdb = f.Tmdb(Tmdb, "tv/1433")["last_episode_to_air"]!;
        Assert.Equal("2026-01-01", (string?)tmdb["air_date"]);
        Assert.Equal("Episode 9", (string?)tmdb["name"]); Assert.Null(tmdb["overview"]);
    }

    [Fact]
    public void WithDatesAndTextBothAllowedTheEpisodeObjectsAreLeftAlone()
    {
        using var f = new Fixture(); f.GuardSeries();
        f.Config.SpoilerReplaceTitle = false; f.Config.SpoilerStripOverview = false; f.Config.SpoilerStripSeriesOverview = false;
        f.State.Prefs = new SpoilerBlurUserPrefs { HideAirDate = false }; f.Save();
        Assert.Equal("Secret finale", (string?)f.SeerrObject(TvJson, TvPath)["lastEpisodeToAir"]!["name"]);
    }

    [Fact]
    public void SeriesDescriptionsHaveTheirOwnPolicy()
    {
        using var f = new Fixture(); f.GuardSeries();
        f.Config.SpoilerStripSeriesOverview = false;
        var body = f.SeerrObject(TvJson, TvPath);
        Assert.Equal("Secret plot", (string?)body["overview"]);
        Assert.Null(body["seasons"]![2]!["overview"]);
    }

    [Fact]
    public void AMovieInAnOptedInCollectionIsProtected()
    {
        using var f = new Fixture();
        var movie = f.AddMovie();
        var boxSet = new BoxSet { Id = Guid.NewGuid(), LinkedChildren = [new LinkedChild { ItemId = movie.Id }] };
        f.Library.Setup(l => l.GetItemById(boxSet.Id)).Returns(boxSet);
        // Linked children are resolved in a batch through GetItemList.
        f.Library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.ItemIds.Contains(movie.Id)))).Returns(new BaseItem[] { movie });
        BaseItem.LibraryManager = f.Library.Object;
        f.State.Collections[boxSet.Id.ToString("N")] = new(); f.Save();
        Assert.Equal("Spoiler Guard activated", (string?)f.SeerrObject(MovieJson, MoviePath)["overview"]);
    }

    [Fact]
    public void AMovieInTheFolderOfAnOptedInCollectionIsProtected()
    {
        using var f = new Fixture();
        var movie = f.AddMovie();
        var boxSet = new BoxSet { Id = Guid.NewGuid(), Children = [movie] };
        f.Library.Setup(l => l.GetItemById(boxSet.Id)).Returns(boxSet);
        f.Library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.ItemIds.Contains(movie.Id)))).Returns(new BaseItem[] { movie });
        f.State.Collections[boxSet.Id.ToString("N")] = new(); f.Save();
        Assert.Equal("Spoiler Guard activated", (string?)f.SeerrObject(MovieJson, MoviePath)["overview"]);
    }

    [Fact]
    public void AMovieGuardedOnlyThroughACollectionSaysSo()
    {
        using var f = new Fixture();
        var movie = f.AddMovie();
        var boxSet = new BoxSet { Id = Guid.NewGuid(), LinkedChildren = [new LinkedChild { ItemId = movie.Id }] };
        f.Library.Setup(l => l.GetItemById(boxSet.Id)).Returns(boxSet);
        f.Library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.ItemIds.Contains(movie.Id)))).Returns(new BaseItem[] { movie });
        BaseItem.LibraryManager = f.Library.Object;
        f.State.Collections[boxSet.Id.ToString("N")] = new(); f.Save();
        Assert.True((bool?)f.SeerrObject(MovieJson, MoviePath)["jeSpoilerGuardInherited"]);
        // On the list as well, so it can be switched off from the title.
        f.State.Movies[movie.Id.ToString("N")] = new(); f.Save();
        Assert.False(f.SeerrObject(MovieJson, MoviePath).ContainsKey("jeSpoilerGuardInherited"));
    }

    [Fact]
    public void APlayedMovieHasNothingLeftToSpoil()
    {
        using var f = new Fixture(); f.GuardMovie(played: true);
        Assert.Same(MovieJson, f.Seerr(MovieJson, MoviePath));
    }

    [Fact]
    public void AnUnknownPlayStateKeepsTheProtection()
    {
        using var f = new Fixture(); var movie = f.GuardMovie();
        f.Data.Setup(d => d.GetUserData(f.User, movie)).Throws(new InvalidOperationException("offline"));
        Assert.Equal("Spoiler Guard activated", (string?)f.SeerrObject(MovieJson, MoviePath)["overview"]);
    }

    [Theory]
    [InlineData("movie:299534", "movie")]
    [InlineData("tv:1433", "tv")]
    public void APendingTitleIsProtectedBeforeItArrives(string key, string kind)
    {
        using var f = new Fixture();
        f.State.PendingTmdb[key] = new(); f.Save();
        var (json, path) = kind == "tv" ? (TvJson, TvPath) : (MovieJson, MoviePath);
        Assert.Equal("Spoiler Guard activated", (string?)f.SeerrObject(json, path)["overview"]);
    }

    [Fact]
    public void ASeriesWithoutATmdbIdIsMatchedByItsTvdbId()
    {
        using var f = new Fixture(); f.GuardSeries(tmdb: null, tvdb: "71663");
        Assert.Equal("Spoiler Guard activated", (string?)f.SeerrObject(TvJson, TvPath)["overview"]);
    }

    // Seerr does not count a show as in the library when Jellyfin knows only its IMDb number, so the details say nothing else about it.
    [Theory]
    [InlineData("tv")]
    [InlineData("movie")]
    public void ATitleTheLibraryKnowsOnlyByItsImdbIdIsMatchedByIt(string kind)
    {
        using var f = new Fixture();
        BaseItem guarded = kind == "tv" ? f.GuardSeries(tmdb: null) : f.GuardMovie();
        guarded.ProviderIds = new() { ["Imdb"] = "tt100" };
        var path = $"/api/v1/{kind}/90007";
        const string Details = "{\"id\":90007,\"overview\":\"Secret plot\",\"nextEpisodeToAir\":{\"name\":\"Secret\"},\"externalIds\":{\"imdbId\":\"tt100\"}}";
        var details = f.SeerrObject(Details, path);
        Assert.Equal(("Spoiler Guard activated", null, true), ((string?)details["overview"], (string?)details["nextEpisodeToAir"]?["name"], (bool?)details["jeSpoilerGuard"]));
        Assert.Equal("Secret plot", (string?)f.SeerrObject(Details.Replace("tt100", "tt101"), path)["overview"]);
    }

    // Ratings and season requests only carry the TMDB id, so the verdict on the details comes
    // with them. Nothing on the server remembers it, so it can't go stale, race or vanish.
    [Theory]
    [InlineData("/api/v1/tv/90001/ratings", "{\"criticsScore\":94}")]
    [InlineData("/api/v1/tv/90001/season/2", "{\"seasonNumber\":2,\"overview\":\"Secret\",\"episodes\":[]}")]
    public void AFollowUpCarriesTheVerdictOnItsDetails(string path, string body)
    {
        using var f = new Fixture(); f.GuardSeries(tmdb: null, tvdb: "90001");
        var details = "{\"id\":90001,\"name\":\"Show\",\"overview\":\"Secret plot\",\"externalIds\":{\"tvdbId\":90001}}";
        Assert.True((bool?)f.SeerrObject(details, "/api/v1/tv/90001")["jeSpoilerGuard"]);
        Assert.NotEqual(body, f.Seerr(body, path, followUp: true));
    }

    [Fact]
    public void ATmdbFollowUpCarriesTheVerdictToo()
    {
        using var f = new Fixture(); f.GuardSeries(tmdb: null, tvdb: "90002");
        Assert.True(f.Redactor.TryRedactTmdb("{\"overview\":\"Secret plot\"}", "tv/90002", f.UserId.ToString("N"), Fixture.Context(true), out var body));
        Assert.Equal("Spoiler Guard activated", (string?)JsonNode.Parse(body)!["overview"]);
    }

    // A series the library knows by its TVDB id alone: its follow-ups have no id in common
    // with it, so the details name the item that leads to what this caller has played.
    private const string StartedSeasonBody = "{\"id\":3002,\"seasonNumber\":2,\"name\":\"The Secret Season\",\"overview\":\"Season plot\",\"episodes\":[]}";

    private static string FollowUpBody(string named)
    {
        using var f = new Fixture();
        var series = f.GuardSeries(tmdb: null, tvdb: "90005");
        f.AddEpisode(series, 2, 1, played: true, seasonTmdb: "3002");
        var details = f.SeerrObject("{\"id\":90005,\"name\":\"Show\",\"externalIds\":{\"tvdbId\":90005}}", "/api/v1/tv/90005");
        Assert.Equal(series.Id.ToString("N"), (string?)details["jeSpoilerGuardItems"]![0]);
        return f.Seerr(StartedSeasonBody, "/api/v1/tv/90005/season/2", followUp: true, named: named.Replace("{series}", series.Id.ToString("N"), StringComparison.Ordinal));
    }

    [Fact]
    public void AFollowUpReachesProgressThroughTheItemItsDetailsNamed()
        => Assert.Equal("Season plot", (string?)JsonNode.Parse(FollowUpBody("{series}"))!["overview"]);

    [Theory]
    [InlineData("1")]
    [InlineData("not-a-guid")]
    public void AFollowUpNamingNothingStaysStripped(string named)
        => Assert.Null(JsonNode.Parse(FollowUpBody(named))!["overview"]);

    // This one has progress that would exempt the season, which only makes it count if it's a guard.
    [Fact]
    public void AFollowUpNamingAnItemThatIsNotAGuardIsIgnored()
    {
        using var f = new Fixture();
        f.GuardSeries(tmdb: null, tvdb: "90005");
        var unguarded = new Series { Id = Guid.NewGuid() };
        f.AddEpisode(unguarded, 2, 1, played: true, seasonTmdb: "3002");
        var body = f.Seerr(StartedSeasonBody, "/api/v1/tv/90005/season/2", followUp: true, named: unguarded.Id.ToString("N"));
        Assert.Null(JsonNode.Parse(body)!["overview"]);
    }

    [Fact]
    public void AnEpisodeInTheNamedSeriesStillNeedsItsOwnId()
    {
        using var f = new Fixture();
        var series = f.GuardSeries(tmdb: null, tvdb: "90006");
        f.AddEpisode(series, 2, 1, played: true);
        const string Body = "{\"seasonNumber\":2,\"episodes\":[{\"id\":555,\"seasonNumber\":2,\"episodeNumber\":1,\"name\":\"Secret\",\"overview\":\"Secret\"}]}";
        var season = Assert.IsType<JsonObject>(JsonNode.Parse(f.Seerr(Body, "/api/v1/tv/90006/season/2", followUp: true, named: series.Id.ToString("N"))));
        Assert.Equal("Episode 1", (string?)season["episodes"]![0]!["name"]);
    }

    [Fact]
    public void DetailsNameEveryGuardedCopyOfATitleAndNoneWhenHeldForAnotherReason()
    {
        using var f = new Fixture();
        var first = f.GuardMovie(); var second = f.GuardMovie();
        var named = f.SeerrObject(MovieJson, MoviePath)["jeSpoilerGuardItems"]!.AsArray().Select(id => (string?)id).ToList();
        Assert.Equal(new[] { first.Id.ToString("N"), second.Id.ToString("N") }.OrderBy(id => id), named.OrderBy(id => id));

        using var pending = new Fixture();
        pending.State.PendingTmdb["movie:299534"] = new();
        pending.Save();
        Assert.Null(pending.SeerrObject(MovieJson, MoviePath)["jeSpoilerGuardItems"]);
    }

    [Fact]
    public void TheFollowUpMarkerCanOnlyHideMore()
    {
        using var f = new Fixture(); f.GuardMovie();
        // A caller with nothing guarded has nothing it could apply.
        var other = Guid.NewGuid().ToString("N");
        Assert.Same(MovieJson, f.Redactor.RedactSeerr(MovieJson, MoviePath, other, Fixture.Context(true)));
        // It speaks for a bare follow-up only: details and lists decide from their own ids.
        const string List = "{\"results\":[{\"mediaType\":\"movie\",\"id\":7,\"overview\":\"Open plot\",\"mediaInfo\":{\"status\":5}}]}";
        Assert.Same(List, f.Seerr(List, "/api/v1/search?query=x", followUp: true));
    }

    // Only evidence decides: not knowing a title's other ids doesn't make it a guarded one.
    [Fact]
    public void AnUnrelatedTitleStaysOpenForAUserWithAGuardThatHasNoTmdbId()
    {
        using var f = new Fixture(); f.GuardSeries(tmdb: null, tvdb: "90003");
        const string Ratings = "{\"criticsScore\":94}";
        Assert.Same(Ratings, f.Seerr(Ratings, "/api/v1/tv/90004/ratings"));
        const string List = "{\"results\":[{\"mediaType\":\"tv\",\"id\":90004,\"overview\":\"Open plot\",\"voteAverage\":7.0}]}";
        Assert.Same(List, f.Seerr(List, "/api/v1/discover/tv?page=1"));
    }

    [Fact]
    public void AGuardedItemThatNoLongerExistsProtectsNothingElse()
    {
        using var f = new Fixture();
        f.State.Series[Guid.NewGuid().ToString("N")] = new(); f.Save();
        const string List = "{\"results\":[{\"mediaType\":\"tv\",\"id\":90005,\"overview\":\"Open plot\"}]}";
        Assert.Same(List, f.Seerr(List, "/api/v1/discover/tv?page=1"));
    }

    [Fact]
    public void ATitleIsMatchedByTheJellyfinIdSeerrReports()
    {
        using var f = new Fixture();
        var series = f.GuardSeries(tmdb: null);
        var json = TvJson.Replace("\"status\":5", $"\"status\":5,\"jellyfinMediaId\":\"{series.Id}\"").Replace("\"tvdbId\":71663", "\"tvdbId\":1");
        Assert.Equal("Spoiler Guard activated", (string?)f.SeerrObject(json, TvPath)["overview"]);
    }

    [Theory]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public void WithNothingToApplyTheBodyIsUntouched(bool enabled, bool guardOtherTitle)
    {
        using var f = new Fixture();
        f.Config.SpoilerBlurEnabled = enabled;
        if (guardOtherTitle) f.GuardMovie("1");
        Assert.Same(MovieJson, f.Seerr(MovieJson, MoviePath));
        Assert.Same(TvJson, f.Seerr(TvJson, TvPath));
    }

    [Fact]
    public void AnotherTitleOnTheListChangesNothingHere()
    {
        using var f = new Fixture(); f.GuardMovie("1");
        Assert.Same(MovieJson, f.Seerr(MovieJson, MoviePath));
    }

    [Fact]
    public void ASavedGuardAppliesToTheNextRequest()
    {
        using var f = new Fixture(); f.GuardMovie("1");
        Assert.Same(MovieJson, f.Seerr(MovieJson, MoviePath));
        f.GuardMovie();
        Assert.Equal("Spoiler Guard activated", (string?)f.SeerrObject(MovieJson, MoviePath)["overview"]);
    }

    // A failed lookup is unknown, not a "no", but it says nothing about the other kind of title.
    [Fact]
    public void AFailedLookupKeepsThatKindProtectedAndOnlyThatKind()
    {
        using var f = new Fixture();
        var id = Guid.NewGuid();
        f.Library.Setup(l => l.GetItemById(id)).Throws(new InvalidOperationException("offline"));
        f.State.Series[id.ToString("N")] = new(); f.Save();
        Assert.Equal("Spoiler Guard activated", (string?)f.SeerrObject(TvJson, TvPath)["overview"]);
        Assert.Same(MovieJson, f.Seerr(MovieJson, MoviePath));
    }

    [Fact]
    public void AProvenMatchHoldsWhileAnotherLookupFails()
    {
        using var f = new Fixture(); f.GuardSeries();
        var id = Guid.NewGuid();
        f.Library.Setup(l => l.GetItemById(id)).Throws(new InvalidOperationException("offline"));
        f.State.Series[id.ToString("N")] = new(); f.Save();
        Assert.Equal("Spoiler Guard activated", (string?)f.SeerrObject(TvJson, TvPath)["overview"]);
    }

    [Fact]
    public void AFailedLookupIsRetriedOnTheNextRequest()
    {
        using var f = new Fixture();
        var series = new Series { Id = Guid.NewGuid() }; series.ProviderIds["Tmdb"] = "1";
        var failing = true;
        f.Library.Setup(l => l.GetItemById(series.Id)).Returns(() => failing ? throw new InvalidOperationException("offline") : series);
        f.State.Series[series.Id.ToString("N")] = new(); f.Save();
        Assert.NotSame(TvJson, f.Seerr(TvJson, TvPath));
        failing = false;
        Assert.Same(TvJson, f.Seerr(TvJson, TvPath));
    }

    // Seerr can know a film by a version the guard is not stored under.
    [Theory]
    [InlineData("film", "version")]
    [InlineData("version", "film")]
    [InlineData("collection", "version")]
    public void AGuardOnAFilmCoversTheVersionSeerrKnows(string guardedBy, string knownAs)
    {
        using var f = new Fixture();
        // Only the version Seerr knows has the TMDB id, or none has it and Seerr names the version itself.
        foreach (var byTmdb in new[] { true, false })
        {
            var film = f.AddMovie(byTmdb && knownAs == "film" ? "299534" : "1");
            var version = f.AddMovie(byTmdb && knownAs == "version" ? "299534" : "1");
            f.AddVersion(film, version);
            f.State = new();
            if (guardedBy == "collection")
            {
                var box = new BoxSet { Id = Guid.NewGuid(), LinkedChildren = [new LinkedChild { ItemId = film.Id }] };
                f.Library.Setup(l => l.GetItemById(box.Id)).Returns(box);
                f.Library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.ItemIds.Contains(film.Id)))).Returns(new BaseItem[] { film });
                BaseItem.LibraryManager = f.Library.Object;
                f.State.Collections[box.Id.ToString("N")] = new();
            }
            else f.State.Movies[(guardedBy == "film" ? film : version).Id.ToString("N")] = new();
            f.Save();
            // The index of versions is read once; the events tell it of these.
            foreach (var movie in new[] { film, version }) f.Library.Raise(l => l.ItemUpdated += null, f.Library.Object, new ItemChangeEventArgs { Item = movie });
            var known = (knownAs == "film" ? film : version).Id.ToString("N");
            var json = byTmdb ? MovieJson : MovieJson.Replace("\"status\":5", $"\"status\":5,\"jellyfinMediaId4k\":\"{known}\"");
            var body = f.SeerrObject(json, MoviePath);
            Assert.Equal("Spoiler Guard activated", (string?)body["overview"]);
            Assert.Equal(guardedBy == "collection", body.ContainsKey("jeSpoilerGuardInherited"));
        }
    }

    [Fact]
    public void VersionsThatCannotBeReadLeaveEveryFilmHiddenForAUserWhoGuardsOne()
    {
        using var f = new Fixture(); f.GuardMovie("1");
        Assert.Same(MovieJson, f.Seerr(MovieJson, MoviePath));
        using var failing = new Fixture(); failing.GuardMovie("1");
        failing.Library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Throws(new InvalidOperationException("offline"));
        Assert.Equal("Spoiler Guard activated", (string?)failing.SeerrObject(MovieJson, MoviePath)["overview"]);
        Assert.Same(TvJson, failing.Seerr(TvJson, TvPath));
    }

    // A number no season has is not season 1 or the specials.
    [Theory]
    [InlineData("99999999999999999999")]
    [InlineData("\u0662")]
    public void ASeasonPathWhoseNumberCannotBeReadIsHidden(string number)
    {
        using var f = new Fixture(); f.GuardSeries();
        const string Body = "{\"id\":3002,\"name\":\"The Secret Season\",\"overview\":\"Secret plot\",\"episodes\":[{\"id\":1,\"name\":\"Secret title\",\"overview\":\"Secret\"}]}";
        foreach (var season in new[] { f.SeerrObject(Body, $"/api/v1/tv/1433/season/{number}"), f.Tmdb(Body, $"tv/1433/season/{number}") })
        {
            Assert.DoesNotContain("Secret", season.ToJsonString());
        }
    }

    [Theory]
    [InlineData("\"name\":\"The Secret Season\"")]
    [InlineData("\"seasonNumber\":null,\"season_number\":null,\"name\":\"The Secret Season\"")]
    [InlineData("\"seasonNumber\":\"one\",\"season_number\":\"one\",\"name\":\"The Secret Season\"")]
    [InlineData("\"seasonNumber\":99999999999,\"season_number\":99999999999,\"name\":\"The Secret Season\"")]
    public void AListedSeasonWithoutAReadableNumberIsHidden(string fields)
    {
        using var f = new Fixture(); f.GuardSeries();
        var json = $"{{\"id\":1433,\"name\":\"Show\",\"seasons\":[{{{fields},\"overview\":\"Secret plot\",\"airDate\":\"2006-02-06\",\"air_date\":\"2006-02-06\",\"posterPath\":\"/s.jpg\",\"poster_path\":\"/s.jpg\"}}]}}";
        foreach (var (body, date, poster) in new[] { (f.SeerrObject(json, TvPath), "airDate", "posterPath"), (f.Tmdb(json, "tv/1433"), "air_date", "poster_path") })
        {
            var season = body["seasons"]![0]!.AsObject();
            Assert.Equal("Spoiler Guard activated", (string?)season["name"]);
            Assert.False(season.ContainsKey("overview")); Assert.False(season.ContainsKey(date)); Assert.False(season.ContainsKey(poster));
        }
    }

    // A browser reads both of these. The answer is a failure then, never the body as it came.
    [Theory]
    [InlineData("twice")]
    [InlineData("deep")]
    public void ABodyThatCannotBeCheckedIsNeverHandedOut(string fault)
    {
        using var f = new Fixture(); f.GuardMovie();
        var json = fault == "twice"
            ? "{\"id\":299534,\"overview\":\"Secret plot\",\"overview\":\"Secret plot\"}"
            : "{\"id\":299534,\"overview\":\"Secret plot\",\"extra\":" + new string('[', 100) + new string(']', 100) + "}";
        Assert.ThrowsAny<InvalidDataException>(() => f.Seerr(json, MoviePath));
        Assert.ThrowsAny<InvalidDataException>(() => f.Redactor.TryRedactTmdb(json, "movie/299534", f.UserId.ToString("N"), new DefaultHttpContext(), out _));
        // Someone who guards nothing gets it as it is.
        f.State = new(); f.Save();
        Assert.Same(json, f.Seerr(json, MoviePath));
    }

    [Fact]
    public void ABodyThatIsNotJsonPassesThrough()
    {
        using var f = new Fixture(); f.GuardMovie();
        Assert.Equal("<html>gateway</html>", f.Seerr("<html>gateway</html>", MoviePath));
    }

    [Theory]
    [InlineData("/api/v1/search?query=x", null)]
    [InlineData("/api/v1/discover/trending?page=1", null)]
    [InlineData("/api/v1/discover/movies?page=1", "movie")]
    [InlineData("/api/v1/movie/1/similar?page=1", "movie")]
    [InlineData("/api/v1/movie/1/recommendations?page=1", "movie")]
    public void ListsRedactOnlyTheProtectedResult(string path, string? listKind)
    {
        using var f = new Fixture(); f.GuardMovie();
        var type = listKind == null ? "\"mediaType\":\"movie\"," : string.Empty;
        var json = "{\"page\":2,\"totalPages\":9,\"results\":["
            + "{" + type + "\"id\":299534,\"title\":\"Endgame\",\"overview\":\"Secret plot\",\"voteAverage\":8.2,\"releaseDate\":\"2019-04-24\"},"
            + "{" + type + "\"id\":7,\"title\":\"Other\",\"overview\":\"Other plot\",\"voteAverage\":6.0}]}";
        var body = f.SeerrObject(json, path);
        var results = body["results"]!.AsArray();
        Assert.Equal("Spoiler Guard activated", (string?)results[0]!["overview"]);
        Assert.Null(results[0]!["voteAverage"]);
        Assert.Equal("Endgame", (string?)results[0]!["title"]);
        Assert.Equal("2019-04-24", (string?)results[0]!["releaseDate"]);
        Assert.Equal("Other plot", (string?)results[1]!["overview"]);
        Assert.Equal(6.0, (double?)results[1]!["voteAverage"]);
        Assert.Equal(2, (int?)body["page"]); Assert.Equal(9, (int?)body["totalPages"]);
    }

    // Each guarded movie on a list is checked for a played state, which used to read the caller from
    // the database once per movie. One response now reads the caller once.
    [Fact]
    public void AListChecksEveryGuardedMovieWithOneCallerRead()
    {
        using var f = new Fixture(); f.GuardMovie("101"); f.GuardMovie("102", played: true); f.GuardMovie("103");
        var json = "{\"page\":1,\"totalPages\":1,\"results\":["
            + string.Join(",", new[] { 101, 102, 103 }.Select(id => "{\"id\":" + id + ",\"title\":\"Film " + id + "\",\"overview\":\"Plot " + id + "\"}"))
            + "]}";
        var results = f.SeerrObject(json, "/api/v1/discover/movies?page=1")["results"]!.AsArray();
        Assert.Equal("Spoiler Guard activated", (string?)results[0]!["overview"]);
        Assert.Equal("Plot 102", (string?)results[1]!["overview"]);
        Assert.Equal("Spoiler Guard activated", (string?)results[2]!["overview"]);
        f.Users.Verify(u => u.GetUserById(f.UserId), Times.Once);
    }

    [Fact]
    public void ListsMatchThroughMediaInfoAndKeepPeopleAndOtherKinds()
    {
        using var f = new Fixture(); var series = f.GuardSeries(tmdb: null);
        var json = "{\"results\":["
            + $"{{\"mediaType\":\"tv\",\"id\":1433,\"overview\":\"Secret plot\",\"mediaInfo\":{{\"jellyfinMediaId\":\"{series.Id:N}\"}}}},"
            + "{\"mediaType\":\"person\",\"id\":1433,\"name\":\"Person\"}]}";
        var results = f.SeerrObject(json, "/api/v1/search?query=x")["results"]!.AsArray();
        Assert.Equal("Spoiler Guard activated", (string?)results[0]!["overview"]);
        Assert.Equal("Person", (string?)results[1]!["name"]);
    }

    // Seerr says of every title what is being downloaded of it, by the release's name and with Sonarr's episode.
    [Theory]
    [InlineData("/api/v1/search?query=x", "{\"results\":[{\"mediaType\":\"tv\",\"id\":1433,\"mediaInfo\":$}]}")]
    [InlineData(TvPath, "{\"id\":1433,\"mediaInfo\":$}")]
    [InlineData("/api/v1/request?take=5", "{\"results\":[{\"id\":1,\"type\":\"tv\",\"media\":$}]}")]
    [InlineData("/api/v1/issue?take=5", "{\"results\":[{\"id\":1,\"media\":$}]}")]
    [InlineData("/api/v1/issue/1", "{\"id\":1,\"media\":$}")]
    public void ADownloadIsNotNamedUntilItsEpisodesAreWatched(string path, string answer)
    {
        using var f = new Fixture(); var series = f.GuardSeries(tvdb: "71663");
        f.AddEpisode(series, 2, 1, played: true, tvdb: "11");
        f.AddEpisode(series, 2, 2, tvdb: "12");
        static string Release(string name, int episode) => $"{{\"title\":\"{name}\",\"status\":\"downloading\",\"episode\":{{\"seasonNumber\":2,\"tvdbId\":{episode},\"title\":\"{name}\",\"overview\":\"{name}\"}}}}";
        var media = $"{{\"mediaType\":\"tv\",\"tmdbId\":1433,\"downloadStatus\":[{Release("Seen", 11)},{Release("Secret", 12)},{Release("Both", 11)},{Release("Both", 12)}],\"downloadStatus4k\":[{Release("New", 99)}]}}";
        var body = f.Seerr(answer.Replace("$", media), path);
        Assert.Contains("\"title\":\"Seen\"", body);
        Assert.DoesNotContain("Secret", body); Assert.DoesNotContain("Both", body); Assert.DoesNotContain("New", body);
        // What is left says how far each is, and which season's row it belongs to.
        Assert.Equal(5, body.Split("\"status\":\"downloading\"").Length - 1); Assert.Equal(5, body.Split("\"seasonNumber\":2").Length - 1);

        f.State.Prefs = new() { ReplaceEpisodeTitles = false }; f.Save();
        Assert.Contains("\"title\":\"Secret\"", f.Seerr(answer.Replace("$", media), path));
        var other = answer.Replace("$", media).Replace("1433", "7");
        Assert.Same(other, f.Seerr(other, path.Replace("1433", "7")));
    }

    // A search that finds a person lists the titles they are known for, each as a full result of its own.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void TheTitlesAPersonIsKnownForAreGuardedToo(bool tmdb)
    {
        using var f = new Fixture(); f.GuardMovie();
        var (type, known, votes) = tmdb ? ("media_type", "known_for", "vote_average") : ("mediaType", "knownFor", "voteAverage");
        var json = $"{{\"results\":[{{\"{type}\":\"person\",\"id\":5,\"name\":\"Person\",\"{known}\":["
            + $"{{\"{type}\":\"movie\",\"id\":299534,\"title\":\"Endgame\",\"overview\":\"Secret plot\",\"{votes}\":8.2}},"
            + $"{{\"{type}\":\"movie\",\"id\":7,\"overview\":\"Other plot\"}}]}}]}}";
        var person = (tmdb ? f.Tmdb(json, "search/person") : f.SeerrObject(json, "/api/v1/search?query=x"))["results"]![0]!;
        Assert.Equal("Person", (string?)person["name"]);
        var titles = person[known]!.AsArray();
        Assert.Equal("Endgame", (string?)titles[0]!["title"]);
        Assert.Equal("Spoiler Guard activated", (string?)titles[0]!["overview"]);
        Assert.Null(titles[0]![votes]);
        Assert.Equal("Other plot", (string?)titles[1]!["overview"]);
    }

    // Seerr's API lists a season's episodes in the series' own details as well.
    [Fact]
    public void EpisodesListedInTheSeriesDetailsAreHiddenAsInTheirSeason()
    {
        using var f = new Fixture(); f.GuardSeries();
        var body = f.SeerrObject("{\"id\":1433,\"seasons\":[{\"seasonNumber\":1,\"name\":\"First\",\"episodes\":[{\"id\":1,\"episodeNumber\":3,\"name\":\"Secret\",\"overview\":\"Secret plot\",\"stillPath\":\"/e.jpg\"}]}]}", "/api/v1/tv/1433");
        var season = body["seasons"]![0]!;
        Assert.Equal("First", (string?)season["name"]);
        var episode = season["episodes"]![0]!;
        Assert.Equal("Episode 3", (string?)episode["name"]);
        Assert.Null(episode["overview"]); Assert.Null(episode["stillPath"]);
    }

    [Fact]
    public void CollectionPartsAndPersonCreditsAreCovered()
    {
        using var f = new Fixture(); f.GuardMovie();
        const string Entry = "{\"mediaType\":\"movie\",\"id\":299534,\"overview\":\"Secret plot\"}";
        Assert.Equal("Spoiler Guard activated", (string?)f.SeerrObject("{\"parts\":[" + Entry + "]}", "/api/v1/collection/86311")["parts"]![0]!["overview"]);
        var credits = f.SeerrObject("{\"cast\":[" + Entry + "],\"crew\":[" + Entry + "]}", "/api/v1/person/5/combined_credits");
        Assert.Equal("Spoiler Guard activated", (string?)credits["cast"]![0]!["overview"]);
        Assert.Equal("Spoiler Guard activated", (string?)credits["crew"]![0]!["overview"]);
    }

    [Theory]
    [InlineData("/api/v1/movie/299534/ratingscombined", true)]
    [InlineData("/api/v1/tv/1433/ratings", false)]
    public void RatingsEndpointsAnswerEmptyUntilTheUserOptsOut(string path, bool movie)
    {
        using var f = new Fixture();
        if (movie) f.GuardMovie(); else f.GuardSeries();
        const string Ratings = "{\"rt\":{\"criticsScore\":94},\"imdb\":{\"criticsScore\":8.4}}";
        Assert.Empty(f.SeerrObject(Ratings, path));
        f.State.Prefs = new SpoilerBlurUserPrefs { HideRatings = false }; f.Save();
        Assert.Same(Ratings, f.Seerr(Ratings, path));
    }

    [Fact]
    public void SeerrSeasonDetailsHideEveryEpisode()
    {
        using var f = new Fixture(); f.GuardSeries();
        const string Season = """
            {"seasonNumber":2,"name":"The Secret Season","overview":"Secret","airDate":"2006-02-06","posterPath":"/s2.jpg",
             "episodes":[{"episodeNumber":3,"name":"Secret title","overview":"Secret plot","airDate":"2006-02-20","stillPath":"/e.jpg","voteAverage":9.9}]}
            """;
        var body = f.SeerrObject(Season, "/api/v1/tv/1433/season/2");
        Assert.Equal("Season 2", (string?)body["name"]);
        Assert.Null(body["overview"]);
        var episode = body["episodes"]![0]!;
        Assert.Equal("Episode 3", (string?)episode["name"]);
        Assert.Null(episode["overview"]); Assert.Null(episode["airDate"]); Assert.Null(episode["stillPath"]); Assert.Null(episode["voteAverage"]);
    }

    [Fact]
    public void SonarrLookupCandidatesLoseTheirDescriptions()
    {
        using var f = new Fixture(); f.GuardSeries();
        const string Lookup = "[{\"tvdbId\":1,\"title\":\"Show\",\"overview\":\"Secret plot\"}]";
        var candidate = JsonNode.Parse(f.Seerr(Lookup, "/api/v1/service/sonarr/lookup/1433"))![0]!;
        Assert.Equal("Show", (string?)candidate["title"]); Assert.Null(candidate["overview"]);
    }

    [Fact]
    public void TmdbTvDetailsUseTheSameRulesInTmdbsShape()
    {
        using var f = new Fixture(); f.GuardSeries();
        const string Show = """
            {"id":1433,"name":"Show","overview":"Secret plot","tagline":"Secret tagline","vote_average":7.5,
             "first_air_date":"2005-02-06","last_air_date":"2026-01-01",
             "last_episode_to_air":{"name":"Secret","air_date":"2026-01-01"},"next_episode_to_air":{"air_date":"2026-02-01"},
             "seasons":[{"season_number":2,"name":"The Secret Season","overview":"Secret","air_date":"2006-02-06","poster_path":"/s2.jpg"}]}
            """;
        var body = f.Tmdb(Show, "tv/1433");
        Assert.Equal("Spoiler Guard activated", (string?)body["overview"]);
        Assert.False(body.ContainsKey("tagline")); Assert.False(body.ContainsKey("vote_average"));
        Assert.False(body.ContainsKey("first_air_date"));
        // The release-date chip reads these two.
        Assert.False(body.ContainsKey("last_episode_to_air")); Assert.False(body.ContainsKey("next_episode_to_air"));
        var season = body["seasons"]![0]!;
        Assert.Equal("Season 2", (string?)season["name"]);
        Assert.Null(season["overview"]); Assert.Null(season["air_date"]); Assert.Null(season["poster_path"]);
    }

    [Fact]
    public void TmdbSeasonAndEpisodeBodiesLoseTheirDates()
    {
        using var f = new Fixture(); f.GuardSeries();
        const string Season = "{\"season_number\":2,\"episodes\":[{\"episode_number\":1,\"name\":\"Secret\",\"air_date\":\"2006-02-06\",\"still_path\":\"/e.jpg\",\"guest_stars\":[{\"name\":\"Secret\"}]}]}";
        var episode = f.Tmdb(Season, "tv/1433/season/2")["episodes"]![0]!.AsObject();
        Assert.Equal("Episode 1", (string?)episode["name"]);
        Assert.False(episode.ContainsKey("air_date")); Assert.False(episode.ContainsKey("still_path")); Assert.False(episode.ContainsKey("guest_stars"));
        var single = f.Tmdb("{\"episode_number\":4,\"name\":\"Secret\",\"air_date\":\"2006-02-06\"}", "tv/1433/season/2/episode/4");
        Assert.Equal("Episode 4", (string?)single["name"]); Assert.False(single.ContainsKey("air_date"));
    }

    [Fact]
    public void TmdbReleaseDatesEmptyOnlyWhileDatesAreHidden()
    {
        using var f = new Fixture(); f.GuardMovie();
        const string Dates = "{\"id\":299534,\"results\":[{\"iso_3166_1\":\"US\",\"release_dates\":[{\"release_date\":\"2019-04-26\"}]}]}";
        Assert.Empty(f.Tmdb(Dates, "movie/299534/release_dates")["results"]!.AsArray());
        f.State.Prefs = new SpoilerBlurUserPrefs { HideAirDate = false }; f.Save();
        Assert.False(f.Redactor.TryRedactTmdb(Dates, "movie/299534/release_dates", f.UserId.ToString("N"), new DefaultHttpContext(), out var body));
        Assert.Same(Dates, body);
    }

    // docs/spoiler-guard: the reviews of a film open once it was watched, as its description does; those of a series stay hidden.
    [Fact]
    public void TmdbReviewsOfAWatchedFilmAreSent()
    {
        using var f = new Fixture(); f.GuardMovie(played: true); f.AddEpisode(f.GuardSeries(), 1, 1, played: true);
        const string Reviews = "{\"id\":1,\"results\":[{\"content\":\"He dies\"}]}";
        Assert.False(f.Redactor.TryRedactTmdb(Reviews, "movie/299534/reviews", f.UserId.ToString("N"), new DefaultHttpContext(), out _));
        Assert.False(f.Redactor.TryRedactTmdb("{\"id\":1,\"reviews\":" + Reviews + "}", "movie/299534", f.UserId.ToString("N"), new DefaultHttpContext(), out _));
        Assert.Empty(f.Tmdb(Reviews, "tv/1433/reviews")["results"]!.AsArray());
    }

    [Theory]
    [InlineData("movie/299534")]
    [InlineData("tv/1433")]
    public void TmdbReviewsAreLeftOutOnlyWhileReviewsAreHidden(string title)
    {
        using var f = new Fixture(); f.GuardMovie(); f.GuardSeries();
        const string Reviews = "{\"id\":1,\"results\":[{\"content\":\"He dies\"}]}";
        const string Appended = "{\"id\":1,\"reviews\":" + Reviews + "}";
        Assert.Empty(f.Tmdb(Reviews, title + "/reviews")["results"]!.AsArray());
        Assert.DoesNotContain("He dies", f.Tmdb(Appended, title).ToJsonString());
        Assert.False(f.Redactor.TryRedactTmdb(Reviews, "movie/1/reviews", f.UserId.ToString("N"), new DefaultHttpContext(), out _));
        f.State.Prefs = new SpoilerBlurUserPrefs { HideReviews = false }; f.Save();
        Assert.False(f.Redactor.TryRedactTmdb(Reviews, title + "/reviews", f.UserId.ToString("N"), new DefaultHttpContext(), out var body));
        Assert.Same(Reviews, body);
        f.Redactor.TryRedactTmdb(Appended, title, f.UserId.ToString("N"), new DefaultHttpContext(), out body);
        Assert.Contains("He dies", body);
    }

    [Theory]
    [InlineData("movie/299534/watch/providers")]
    [InlineData("tv/1433/watch/providers")]
    [InlineData("genre/movie/list")]
    public void OtherTmdbPathsAreLeftAlone(string path)
    {
        using var f = new Fixture(); f.GuardMovie(); f.GuardSeries();
        Assert.False(f.Redactor.TryRedactTmdb("{\"results\":[]}", path, f.UserId.ToString("N"), new DefaultHttpContext(), out _));
    }

    [Fact]
    public void HidesRatingsFollowsProtectionAndTheToggle()
    {
        using var f = new Fixture(); f.GuardMovie();
        var user = f.UserId.ToString("N");
        Assert.True(f.Redactor.HidesRatings("movie", "299534", user, new DefaultHttpContext()));
        Assert.False(f.Redactor.HidesRatings("movie", "1", user, new DefaultHttpContext()));
        Assert.False(f.Redactor.HidesRatings("tv", "299534", user, new DefaultHttpContext()));
        f.State.Prefs = new SpoilerBlurUserPrefs { HideRatings = false }; f.Save();
        Assert.False(f.Redactor.HidesRatings("movie", "299534", user, new DefaultHttpContext()));
    }

    [Fact]
    public void RowsReportWhatToHideForATitle()
    {
        using var f = new Fixture(); f.GuardMovie(); f.Config.SpoilerKeepMoviePosters = false;
        var rows = f.Redactor.LoadRows(f.UserId.ToString("N"), new DefaultHttpContext())!;
        var policy = rows.ForTitle(false, "299534", null, null)!;
        Assert.True(policy.HideDates); Assert.True(policy.HidePoster); Assert.True(policy.HideOverview);
        Assert.Null(rows.ForTitle(false, "1", null, null));
    }

    [Fact]
    public void RowsHideAnEpisodeTitleUntilItsOwnIdIsPlayed()
    {
        using var f = new Fixture(); var series = f.GuardSeries(tvdb: "71663");
        var played = f.AddEpisode(series, 2, 1, played: true, tvdb: "11");
        var unplayed = f.AddEpisode(series, 2, 2, tvdb: "12");
        var rows = f.Redactor.LoadRows(f.UserId.ToString("N"), new DefaultHttpContext())!;
        Assert.False(rows.HidesEpisodeTitle(null, "71663", null, null, "11"));
        Assert.True(rows.HidesEpisodeTitle(null, "71663", null, null, "12"));
        Assert.False(rows.HidesEpisodeTitle(null, "71663", null, played.Id, null));
        Assert.True(rows.HidesEpisodeTitle(null, "71663", null, unplayed.Id, null));
        // Unknown to the library, or nothing to identify it by.
        Assert.True(rows.HidesEpisodeTitle("1433", null, null, null, "99"));
        Assert.True(rows.HidesEpisodeTitle("1433", null, null, null, null));
        Assert.False(rows.HidesEpisodeTitle("7", "7", null, null, "11"));
        Assert.True(rows.HidesEpisodeOverview(new() { TvdbId = 71663, EpisodeTvdbId = 12 }));
    }

    // Jellyfin's own queries for a series' episodes and for played items take most of a second each in a large library.
    [Fact]
    public void AGuardedShowTakesOneReadOfItsEpisodesAndOneOfTheirOutsideIds()
    {
        using var f = new Fixture(); var series = f.GuardSeries();
        var first = f.AddEpisode(series, 2, 1, played: true, tmdb: "501", seasonTmdb: "3002");
        for (var number = 2; number <= 20; number++) f.AddEpisode(series, 2, number, played: number < 15).SeasonId = first.SeasonId;
        // The same episode in another folder, not played there: the played one counts.
        f.AddEpisode(series, 2, 1, tmdb: "501").SeasonId = first.SeasonId;
        Assert.Equal("The Secret Season", (string?)f.SeerrObject(TvJson, "/api/v1/tv/1433")["seasons"]![2]!["name"]);
        Assert.Equal([series.Id], Assert.Single(f.Progress.EpisodeReads));
        // One for the guard list, one for the episodes and the season they started.
        Assert.Equal([1, 22], f.Progress.ProviderIdReads.Select(read => read.Length));
        var episode = Assert.IsType<JsonObject>(f.SeerrObject("""{"seasonNumber":2,"episodes":[{"id":501,"name":"Secret"},{"id":999,"name":"Secret"}]}""", "/api/v1/tv/1433/season/2")["episodes"]![0]);
        Assert.Equal("Secret", (string?)episode["name"]);
    }

    // With a whole library guarded that is thousands of titles, again every half minute.
    [Fact]
    public void TheOutsideIdsOfEveryGuardedTitleAreReadTogether()
    {
        using var f = new Fixture();
        foreach (var number in Enumerable.Range(1, 40)) f.GuardSeries(tmdb: "10" + number);
        foreach (var number in Enumerable.Range(1, 40)) f.GuardMovie(tmdb: "20" + number);
        var rows = f.Redactor.LoadRows(f.UserId.ToString("N"), new DefaultHttpContext())!;
        Assert.NotNull(rows.ForTitle(true, "1040", null, null));
        Assert.NotNull(rows.ForTitle(false, "2040", null, null));
        Assert.Null(rows.ForTitle(false, "1040", null, null));
        Assert.Equal(80, Assert.Single(f.Progress.ProviderIdReads).Length);
    }

    // Shoko numbers an episode within its type: a played regular episode 1 and an unwatched
    // special 1 share a number, so only the episode's own library item can prove it was played.
    [Fact]
    public void AShokoEpisodeIsOnlyExemptWhenItsOwnItemWasPlayed()
    {
        using var f = new Fixture(); var series = f.GuardSeries();
        series.ProviderIds["Shoko Series"] = "55"; f.State = new UserSpoilerBlur(); f.State.Series[series.Id.ToString("N")] = new(); f.Save();
        var regular = f.AddEpisode(series, 1, 1, played: true);
        var special = f.AddEpisode(series, 0, 1);
        var rows = f.Redactor.LoadRows(f.UserId.ToString("N"), new DefaultHttpContext())!;
        Assert.False(rows.HidesEpisodeTitle(null, null, "55", regular.Id, null));
        Assert.True(rows.HidesEpisodeTitle(null, null, "55", special.Id, null));
        Assert.True(rows.HidesEpisodeTitle(null, null, "55", null, null));
    }

    [Fact]
    public void AdvancedModeRevealsTheNextEpisodeByItsOwnIdAndNothingElse()
    {
        using var f = new Fixture(); var series = f.GuardSeries(tvdb: "71663");
        var next = f.AddEpisode(series, 2, 5, tvdb: "25");
        f.AddEpisode(series, 4, 5, tvdb: "45");
        f.SetNext(series, next);
        var user = f.UserId.ToString("N");
        f.Config.SpoilerAdvancedMode = true;
        var rows = f.Redactor.LoadRows(user, new DefaultHttpContext())!;
        Assert.False(rows.HidesEpisodeTitle(null, "71663", null, null, "25"));
        Assert.True(rows.HidesEpisodeTitle(null, "71663", null, null, "45"));
        // Same numbers as the next episode in another order: no id, no reveal.
        Assert.True(rows.HidesEpisodeTitle(null, "71663", null, null, "999"));
        // Off again, or switched off by the user, the next episode goes back to hidden.
        f.Config.SpoilerAdvancedMode = false;
        Assert.True(f.Redactor.LoadRows(user, new DefaultHttpContext())!.HidesEpisodeTitle(null, "71663", null, null, "25"));
        f.Config.SpoilerAdvancedMode = true;
        f.State.Prefs = new SpoilerBlurUserPrefs { UseAdvancedCategories = false }; f.Save();
        Assert.True(f.Redactor.LoadRows(user, new DefaultHttpContext())!.HidesEpisodeTitle(null, "71663", null, null, "25"));
    }

    [Fact]
    public void AdvancedModeRevealsTheNextEpisodeInASeasonResponse()
    {
        using var f = new Fixture(); var series = f.GuardSeries();
        var next = f.AddEpisode(series, 2, 2, tmdb: "602");
        f.SetNext(series, next); f.Config.SpoilerAdvancedMode = true;
        const string Season = "{\"seasonNumber\":2,\"episodes\":[{\"id\":602,\"episodeNumber\":2,\"name\":\"Next title\"},{\"id\":603,\"episodeNumber\":3,\"name\":\"Secret title\"}]}";
        var episodes = f.SeerrObject(Season, "/api/v1/tv/1433/season/2")["episodes"]!.AsArray();
        Assert.Equal("Next title", (string?)episodes[0]!["name"]);
        Assert.Equal("Episode 3", (string?)episodes[1]!["name"]);
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(false, true)]
    public void TheCastSettingDecidesWhoIsListedOnAnEpisode(bool adminOff, bool userOff)
    {
        using var f = new Fixture(); f.GuardSeries();
        const string Season = "{\"season_number\":2,\"episodes\":[{\"episode_number\":1,\"crew\":[{\"name\":\"Writer\"}],\"guest_stars\":[{\"name\":\"Actor\",\"character\":\"Secret role\"}]}]}";
        var strict = f.Tmdb(Season, "tv/1433/season/2")["episodes"]![0]!.AsObject();
        Assert.False(strict.ContainsKey("guest_stars"));
        Assert.True(strict.ContainsKey("crew"));
        if (adminOff) f.Config.SpoilerStripCast = false;
        if (userOff) { f.State.Prefs = new SpoilerBlurUserPrefs { HideCast = false }; f.Save(); }
        var open = f.Tmdb(Season, "tv/1433/season/2")["episodes"]![0]!.AsObject();
        Assert.Equal("Actor", (string?)open["guest_stars"]![0]!["name"]);
        // Title protection still clears the character they play.
        Assert.Null(open["guest_stars"]![0]!["character"]);
    }

    [Fact]
    public void EntireCastModeAlsoDropsAnEpisodesCrew()
    {
        using var f = new Fixture(); f.GuardSeries(); f.Config.SpoilerStripCastMode = "All";
        const string Season = "{\"season_number\":2,\"episodes\":[{\"episode_number\":1,\"crew\":[{\"name\":\"Writer\"}]}]}";
        Assert.False(f.Tmdb(Season, "tv/1433/season/2")["episodes"]![0]!.AsObject().ContainsKey("crew"));
    }

    [Fact]
    public void ListsKeepAHiddenScoreForSorting()
    {
        using var f = new Fixture(); f.GuardMovie();
        const string List = "{\"results\":[{\"mediaType\":\"movie\",\"id\":299534,\"voteAverage\":9.1}]}";
        var result = f.SeerrObject(List, "/api/v1/discover/movies?page=1")["results"]![0]!.AsObject();
        Assert.False(result.ContainsKey("voteAverage"));
        Assert.Equal(9.1, (double?)result["jeSortRating"]);
        f.State.Prefs = new SpoilerBlurUserPrefs { HideRatings = false }; f.Save();
        Assert.False(f.SeerrObject(List, "/api/v1/discover/movies?page=1")["results"]![0]!.AsObject().ContainsKey("jeSortRating"));
    }

    [Fact]
    public void ListsKeepAHiddenVoteCountForSorting()
    {
        using var f = new Fixture(); f.GuardMovie();
        const string List = "{\"results\":[{\"mediaType\":\"movie\",\"id\":299534,\"voteCount\":26000},{\"mediaType\":\"movie\",\"id\":7,\"voteCount\":12}]}";
        var results = f.SeerrObject(List, "/api/v1/discover/movies?page=1")["results"]!.AsArray();
        Assert.False(results[0]!.AsObject().ContainsKey("voteCount"));
        Assert.Equal(26000, (int?)results[0]!["jeSortVotes"]);
        // A title nobody guards keeps its own count and gets no copy.
        Assert.Equal(12, (int?)results[1]!["voteCount"]);
        Assert.False(results[1]!.AsObject().ContainsKey("jeSortVotes"));
        f.State.Prefs = new SpoilerBlurUserPrefs { HideRatings = false }; f.Save();
        var released = f.SeerrObject(List, "/api/v1/discover/movies?page=1")["results"]![0]!.AsObject();
        Assert.Equal(26000, (int?)released["voteCount"]);
        Assert.False(released.ContainsKey("jeSortVotes"));
    }

    [Fact]
    public void APersonsCreditsDropTheGuardedTitlesPart()
    {
        using var f = new Fixture(); f.GuardMovie();
        const string Credits = "{\"cast\":[{\"mediaType\":\"movie\",\"id\":299534,\"character\":\"Secret role\"},"
            + "{\"mediaType\":\"movie\",\"id\":7,\"character\":\"Other role\"}],"
            + "\"crew\":[{\"mediaType\":\"movie\",\"id\":299534,\"job\":\"Director\",\"department\":\"Directing\"}]}";
        const string Path = "/api/v1/person/5/combined_credits";
        var credits = f.SeerrObject(Credits, Path);
        // Denied: the guarded title's part is gone, as on its details.
        Assert.False(credits["cast"]![0]!.AsObject().ContainsKey("character"));
        // Another title keeps its part, and a crew row its job.
        Assert.Equal("Other role", (string?)credits["cast"]![1]!["character"]);
        Assert.Equal("Director", (string?)credits["crew"]![0]!["job"]);
        // With titles and descriptions both allowed, the part comes back, as on the details.
        f.Config.SpoilerReplaceTitle = false; f.Config.SpoilerStripOverview = false;
        Assert.Equal("Secret role", (string?)f.SeerrObject(Credits, Path)["cast"]![0]!["character"]);
    }

    [Fact]
    public void ARowMatchesEitherJellyfinCopyOfATitle()
    {
        using var f = new Fixture();
        var copy4k = f.AddMovie("90009");
        f.State.Movies[copy4k.Id.ToString("N")] = new(); f.Save();
        var rows = f.Redactor.LoadRows(f.UserId.ToString("N"), new DefaultHttpContext())!;
        Assert.NotNull(rows.ForTitle(false, "7", null, Guid.NewGuid().ToString(), copy4k.Id.ToString()));
    }

    // As on the library item, title replacement decides; hiding descriptions alone keeps the name.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void AGuestsCharacterGoesWithTitleReplacementNotDescriptions(bool replaceTitle)
    {
        using var f = new Fixture(); f.GuardSeries();
        f.Config.SpoilerReplaceTitle = replaceTitle; f.Config.SpoilerStripCast = false;
        const string Season = "{\"season_number\":2,\"episodes\":[{\"episode_number\":1,\"guest_stars\":[{\"name\":\"Actor\",\"character\":\"Secret role\"}]}]}";
        var guest = f.Tmdb(Season, "tv/1433/season/2")["episodes"]![0]!["guest_stars"]![0]!;
        Assert.Equal("Actor", (string?)guest["name"]);
        Assert.Equal(replaceTitle ? null : "Secret role", (string?)guest["character"]);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    [InlineData(false, false)]
    [InlineData(true, true)]
    public void EpisodeStillsFollowKeepEpisodeThumbnails(bool keep, bool? hide = null)
    {
        using var f = new Fixture(); f.GuardSeries();
        f.Config.SpoilerKeepEpisodeThumbnails = keep;
        f.State.Prefs = new SpoilerBlurUserPrefs { HideEpisodeThumbnails = hide };
        f.Save();
        const string Season = "{\"season_number\":2,\"episodes\":[{\"episode_number\":1,\"still_path\":\"/still.jpg\"}]}";
        var episode = f.Tmdb(Season, "tv/1433/season/2")["episodes"]![0]!;
        Assert.Equal(keep || hide == false ? "/still.jpg" : null, (string?)episode["still_path"]);
    }

    [Fact]
    public void RowsFollowTheTitleOptOut()
    {
        using var f = new Fixture(); var series = f.GuardSeries(tvdb: "71663");
        f.AddEpisode(series, 2, 2, tvdb: "12");
        f.State.Prefs = new SpoilerBlurUserPrefs { ReplaceEpisodeTitles = false }; f.Save();
        var rows = f.Redactor.LoadRows(f.UserId.ToString("N"), new DefaultHttpContext())!;
        Assert.False(rows.HidesEpisodeTitle(null, "71663", null, null, "12"));
        Assert.True(rows.HidesEpisodeOverview(new() { TvdbId = 71663, EpisodeTvdbId = 12 }));
    }

    [Fact]
    public void NoRowsAreLoadedWithNothingToApply()
    {
        using var f = new Fixture();
        Assert.Null(f.Redactor.LoadRows(f.UserId.ToString("N"), new DefaultHttpContext()));
    }

    [Fact]
    public void AFailedCollectionLookupIsNotAnAnswer()
    {
        using var f = new Fixture();
        var id = Guid.NewGuid();
        f.Library.Setup(l => l.GetItemById(id)).Throws(new InvalidOperationException("offline"));
        f.State.Collections[id.ToString("N")] = new(); f.Save();
        var identities = new RequestIdentityService(Mock.Of<ISessionManager>(), f.Users.Object,
            new SpoilerIdentityService(f.Users.Object, f.Plugin.Core.Logger, f.Plugin.Core.Paths.Object), f.Plugin.Core.Logger);
        var resolver = new SpoilerUserResolver(f.Plugin.Core.Manager, f.Library.Object, f.Plugin.Core.Logger, identities);
        Assert.False(resolver.TryGetMovieScope(f.State, Guid.NewGuid(), out _));
    }

    [Fact]
    public void ACallerWithoutAGuidNeverReachesTheState()
    {
        using var f = new Fixture(); f.GuardMovie();
        Assert.Same(MovieJson, f.Redactor.RedactSeerr(MovieJson, MoviePath, null, new DefaultHttpContext()));
        Assert.Same(MovieJson, f.Redactor.RedactSeerr(MovieJson, MoviePath, "not-a-guid", new DefaultHttpContext()));
    }

    // Each version of a guarded film has an entry; the film is watched in any of them.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void AFilmWatchedInOneVersionIsNotRedactedForTheOther(bool watched)
    {
        using var f = new Fixture();
        var film = f.GuardMovie(played: watched);
        var uhd = f.GuardMovie();
        uhd.PrimaryVersionId = film.Id;
        f.Library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns([film.Id, uhd.Id]);
        f.Library.Setup(l => l.GetItemIdsWithAlternateVersions(It.IsAny<IReadOnlyList<Guid>>())).Returns(new HashSet<Guid> { film.Id });
        f.Library.Setup(l => l.GetLocalAlternateVersionIds(film)).Returns([uhd.Id]);
        Assert.Equal(watched, (string?)f.SeerrObject(MovieJson, MoviePath)["overview"] != "Spoiler Guard activated");
    }
}
