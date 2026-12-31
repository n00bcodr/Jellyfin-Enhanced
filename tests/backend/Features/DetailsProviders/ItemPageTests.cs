using System.Text.Json;
using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.DetailsProviders;

/// <summary>
/// item-page/{itemId} answers for an item's page what the parts' own routes would answer this caller, as far as it is known
/// here: it never asks an outside service, and is no way around what those routes keep from the caller.
/// </summary>
[Collection("Plugin singleton")]
public class ItemPageTests
{
    private const string TmdbKey = "tmdb-secret";

    /// <summary>A film in the library; Jellyfin asks its recordings service otherwise.</summary>
    private sealed class LibraryFilm : Movie
    {
        public override SourceType SourceType => SourceType.Library;
    }

    private sealed class Lab : IDisposable
    {
        public ApiPluginFixture Plugin { get; } = new();
        public User Viewer { get; } = new("viewer", "default", "default") { Id = Guid.NewGuid() };
        public User Friend { get; } = new("friend", "default", "default") { Id = Guid.NewGuid() };
        public Movie Film { get; } = new LibraryFilm { Id = Guid.NewGuid(), Name = "Film", RunTimeTicks = 100, Size = 2048 };
        public Movie Hidden { get; } = new() { Id = Guid.NewGuid(), Name = "Hidden film" };
        public Series Show { get; } = new() { Id = Guid.NewGuid(), Name = "Show" };
        public Season Season { get; }
        public Episode Episode { get; }
        /// <summary>TMDB marks this person as from adult films.</summary>
        public Person Adult { get; } = new() { Id = Guid.NewGuid(), Name = "Somebody", ProviderIds = new() { ["Tmdb"] = "71" } };
        public Person Actor { get; } = new() { Id = Guid.NewGuid(), Name = "Somebody else", ProviderIds = new() { ["Tmdb"] = "72" } };
        /// <summary>The people's records asked for, at TMDB or Seerr.</summary>
        public System.Collections.Concurrent.ConcurrentQueue<Uri> PeopleAsked { get; } = new();
        /// <summary>Which of the two does not answer about people.</summary>
        public Func<Uri, bool> Silent { get; set; } = _ => false;
        public TmdbResponseCache Tmdb { get; }
        /// <summary>What Jellyfin does not open for the viewer.</summary>
        public HashSet<Guid> Closed { get; }
        /// <summary>What the viewer has watched.</summary>
        public HashSet<Guid> Watched { get; } = [];
        /// <summary>The viewer marks something watched, or unwatched again.</summary>
        public Action<BaseItem, bool> Mark { get; }
        /// <summary>The seasons and episodes in the folder of a series.</summary>
        public Dictionary<Guid, BaseItem[]> Folders { get; } = [];
        /// <summary>How far the viewer is in a series.</summary>
        public SeriesProgressFake Progress { get; }
        /// <summary>Whether Jellyfin fails when it is asked what was watched.</summary>
        public bool MarksUnreadable { get; set; }
        public JeDetailsProvidersController Controller { get; }
        /// <summary>Requests to an outside service.</summary>
        public int Outside => transport.Calls;
        /// <summary>Which titles have which numbers, as Jellyfin's database says.</summary>
        public Calendar.IntegrationCalendarTests.CalendarDatabase Database { get; } = new();
        /// <summary>Questions to the library for a title by its id elsewhere.</summary>
        public int LibraryQuestions { get; private set; }
        private readonly AllReviewsStore written = new();
        private readonly IntegrationTransport transport;
        private readonly object[] services;

        public Lab()
        {
            var config = Plugin.Plugin.Configuration;
            (config.TMDB_API_KEY, config.ShowAwards, config.ShowReviews, config.ShowUserReviews, config.ShowReleaseDates, config.ElsewhereEnabled) = (TmdbKey, true, true, true, true, true);
            config.MdblistRatingsEnabled = true;
            Film.ProviderIds["Tmdb"] = "603";
            Hidden.ProviderIds["Tmdb"] = "604";
            Show.ProviderIds["Tmdb"] = "1433";
            Season = new Season { Id = Guid.NewGuid(), Name = "Season 2", SeriesId = Show.Id, IndexNumber = 2 };
            Episode = new Episode { Id = Guid.NewGuid(), Name = "Episode 3", SeriesId = Show.Id, SeasonId = Season.Id, ParentIndexNumber = 2, IndexNumber = 3 };
            Folders[Show.Id] = [Season, Episode];
            // Awards are on record for the film, the series and the two people, for no other title.
            Directory.CreateDirectory(Plugin.Core.ConfigRoot);
            File.WriteAllText(Path.Combine(Plugin.Core.ConfigRoot, "awards.json"), JsonSerializer.Serialize(new AwardsCacheDiskFormat
            {
                SchemaVersion = 1,
                Items = new[] { "movie-603", "tv-1433", "person-71", "person-72" }.ToDictionary(key => key, _ => new AwardsCacheEntry { Found = true, Confirmed = true, Wins = 3, FetchedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }),
            }));

            using (var db = Database.CreateDbContext())
            {
                foreach (var item in new BaseItem[] { Film, Hidden, Show })
                {
                    db.BaseItems.Add(new BaseItemEntity { Id = item.Id, Type = (item is Movie ? typeof(Movie) : item.GetType()).FullName! });
                    db.BaseItemProviders.Add(new BaseItemProvider { Item = null!, ItemId = item.Id, ProviderId = "Tmdb", ProviderValue = item.ProviderIds["Tmdb"] });
                }

                db.BaseItems.Add(new BaseItemEntity { Id = Season.Id, Type = typeof(Season).FullName!, SeriesId = Show.Id, IndexNumber = 2 });
                db.BaseItems.Add(new BaseItemEntity { Id = Episode.Id, Type = typeof(Episode).FullName!, SeriesId = Show.Id, ParentIndexNumber = 2, IndexNumber = 3 });
                db.SaveChanges();
            }

            // Nothing is closed to the viewer until a test says so.
            Viewer.SetPermission(PermissionKind.EnableAllFolders, true);
            Viewer.SetPermission(PermissionKind.EnableAllChannels, true);
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(Viewer.Id)).Returns(Viewer);
            users.Setup(u => u.GetUserById(Friend.Id)).Returns(Friend);
            users.Setup(u => u.GetUserById(Guid.Empty)).Throws(new ArgumentException("Guid can't be empty"));
            Closed = [Hidden.Id];
            var library = new Mock<ILibraryManager>();
            foreach (var item in new BaseItem[] { Film, Show, Season, Episode, Adult, Actor })
            {
                library.Setup(l => l.GetItemById(item.Id)).Returns(item);
                library.Setup(l => l.GetItemById<BaseItem>(item.Id, Viewer)).Returns(() => Closed.Contains(item.Id) ? null : item);
            }

            library.Setup(l => l.GetItemById(Hidden.Id)).Returns(Hidden);
            PlacedLibrary.OneForAll(library);
            bool IsWatched(Guid id) => MarksUnreadable ? throw new InvalidOperationException("The marks cannot be read.") : Watched.Contains(id);
            library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) => [.. query.ItemIds.Where(id => !Closed.Contains(id) && (query.IsPlayed != true || IsWatched(id)))]);
            Film.ProviderIds["AniList"] = "21";
            library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) =>
            {
                if (Folders.TryGetValue(query.ParentId, out var inside)) return inside;
                LibraryQuestions++;
                return new BaseItem[] { Film, Show }.Where(item => query.User == Viewer && query.HasAnyProviderId.Any(id => item.ProviderIds.GetValueOrDefault(id.Key) == id.Value)).ToArray();
            });
            library.Setup(l => l.GetItemIdsWithAlternateVersions(It.IsAny<IReadOnlyList<Guid>>())).Returns(new HashSet<Guid>());
            var userData = new Mock<IUserDataManager>();
            userData.Setup(m => m.GetUserData(Viewer, It.IsAny<BaseItem>())).Returns((User _, BaseItem item) => new UserItemData { Key = item.Id.ToString("N"), Played = IsWatched(item.Id) });
            userData.Setup(m => m.GetUserDataBatch(It.IsAny<IReadOnlyList<BaseItem>>(), Viewer)).Returns(new Dictionary<Guid, UserItemData>());

            transport = new IntegrationTransport((request, _) =>
            {
                var address = request.RequestUri!;
                if (address.Host == "graphql.anilist.co")
                    return Task.FromResult(IntegrationTransport.Response("{\"data\":{\"Media\":{\"reviews\":{\"nodes\":[{\"body\":\"Secret of AniList\"}]}}}}"));
                if (!address.AbsolutePath.Contains("/person/", StringComparison.Ordinal))
                    return Task.FromResult(IntegrationTransport.Response("{\"id\":1,\"results\":[{\"content\":\"Secret " + address.AbsolutePath + "\"}]}"));
                PeopleAsked.Enqueue(address);
                return Task.FromResult(Silent(address) ? IntegrationTransport.Response("{}", 500)
                    : IntegrationTransport.Response("{\"id\":1,\"adult\":" + (address.AbsolutePath.EndsWith("/71", StringComparison.Ordinal) ? "true" : "false") + "}"));
            });
            Tmdb = new TmdbResponseCache(transport, TimeProvider.System);
            var identities = new RequestIdentityService(Mock.Of<MediaBrowser.Controller.Session.ISessionManager>(), users.Object,
                new SpoilerIdentityService(users.Object, Plugin.Core.Logger, Plugin.Core.Paths.Object), Plugin.Core.Logger);
            var resolver = new SpoilerUserResolver(Plugin.Core.Manager, library.Object, Plugin.Core.Logger, identities);
            var progress = SeriesProgressFake.Service(library.Object, users.Object, userData.Object, Plugin.Core.Logger, out var reader);
            Progress = reader;
            Mark = (item, watched) =>
            {
                if (watched) Watched.Add(item.Id); else Watched.Remove(item.Id);
                userData.Raise(m => m.UserDataSaved += null, new UserDataSaveEventArgs { UserId = Viewer.Id, Item = item });
            };
            services =
            [
                Plugin.Core.Manager, users.Object, library.Object, userData.Object, Tmdb, resolver, Database, new ItemStatsService(library.Object, userData.Object, Database),
                new SpoilerTagDataStripper(library.Object, userData.Object, resolver, progress),
                new SpoilerSeerrRedactor(resolver, library.Object, users.Object, userData.Object, progress),
                new SeerrParentalFilter(transport, users.Object, Mock.Of<MediaBrowser.Model.Globalization.ILocalizationManager>(), Mock.Of<MediaBrowser.Controller.Configuration.IServerConfigurationManager>(), Plugin.Core.Logger),
                new WikidataAwardsService(transport, Plugin.Core.Paths.Object, Plugin.Core.Logger),
                new MdblistService(transport, Plugin.Core.Paths.Object, Plugin.Core.Logger),
                new DoesTheDogDieService(transport, Plugin.Core.Paths.Object, Plugin.Core.Logger),
                new AnilistReviewsService(transport),
            ];
            Controller = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), Plugin.Core, services);
            Controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Viewer.Id, false);
        }

        /// <summary>Puts TMDB's answer for a path on record, as an earlier visit of anyone does.</summary>
        public async Task Know(string path, string query = "") => await Tmdb.GetAsync(path, query, TmdbKey, default);

        /// <summary>Puts a review of the viewer and one of the friend on record for each of these review keys.</summary>
        public void Review(string mediaType, params string[] keys)
        {
            foreach (var (author, content, rating) in new[] { (Viewer, "My own words", 4), (Friend, "Secret of a friend", 2) })
            foreach (var key in keys)
            {
                var id = author.Id.ToString("N");
                written.Reviews[$"{id}:{mediaType}:{key}"] = new UserReview { UserId = id, MediaType = mediaType, TmdbId = key, Content = content, Rating = rating, CreatedAt = "2026", UpdatedAt = "2026" };
            }

            File.WriteAllText(Path.Combine(Plugin.Core.ConfigRoot, "reviews.json"), Newtonsoft.Json.JsonConvert.SerializeObject(written));
        }

        /// <summary>The addresses the last page asked for named as not known here.</summary>
        public string[] Missing { get; private set; } = [];

        /// <summary>The TMDB id of the series that page named.</summary>
        public string? SeriesTmdb { get; private set; }

        public async Task<Dictionary<string, JsonElement>> Page(BaseItem item, bool stats = false)
        {
            var body = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await Controller.GetItemPage(item.Id, stats, audio: false, default)).Value);
            Missing = body.GetProperty("missing").Deserialize<string[]>()!;
            SeriesTmdb = body.GetProperty("seriesTmdb").GetString();
            return body.GetProperty("answers").Deserialize<Dictionary<string, JsonElement>>()!;
        }

        public void Dispose()
        {
            foreach (var service in services.OfType<IDisposable>()) service.Dispose();
            transport.Dispose();
            Plugin.Dispose();
        }
    }

    private static string Json(IActionResult answer) => JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(answer).Value);

    [Fact]
    public async Task OneAnswerHoldsWhatIsKnownAsThePartsOwnRoutesGiveItAndAsksNoOutsideService()
    {
        using var lab = new Lab();
        await lab.Know("movie/603/watch/providers");
        var before = lab.Outside;

        var page = await lab.Page(lab.Film, stats: true);

        Assert.Equal(before, lab.Outside);
        Assert.Equal("no-store", lab.Controller.Response.Headers.CacheControl);
        string viewer = lab.Viewer.Id.ToString("N"), film = lab.Film.Id.ToString("N");
        // MDBList, TMDB's reviews and its release dates have no answer on record: the page has to ask. DoesTheDogDie is off.
        Assert.Equal(["/tmdb/movie/603/reviews?language=en-US&page=1", "/tmdb/movie/603/release_dates", "/mdblist-ratings/movie/603"], lab.Missing);
        Assert.Equal(new[] { "/awards/movie/603", $"/item-stats/{viewer}/{film}?mediaSourceId={film}", "/reviews/movie/603", "/tmdb/movie/603/watch/providers" }, page.Keys.Order(StringComparer.Ordinal));
        Assert.Equal(Json(await lab.Controller.GetAwards("movie", "603", default)), page["/awards/movie/603"].GetRawText());
        Assert.Equal(Json(await lab.Controller.GetItemReviews("movie", "603")), page["/reviews/movie/603"].GetRawText());
        Assert.Equal(Json(lab.Controller.GetItemStatsByItemId(lab.Viewer.Id, lab.Film.Id, film)), page[$"/item-stats/{viewer}/{film}?mediaSourceId={film}"].GetRawText());
        Assert.Contains("/watch/providers", page["/tmdb/movie/603/watch/providers"].GetRawText());
    }

    [Fact]
    public async Task ASeasonHasItsSeriesAwardsAndItsOwnReviews()
    {
        using var lab = new Lab();
        await lab.Know("tv/1433/season/2");
        Assert.Equal(new[] { "/awards/tv/1433", "/reviews/tv/1433:s2", "/tmdb/tv/1433/season/2" }, (await lab.Page(lab.Season)).Keys.Order(StringComparer.Ordinal));
        Assert.Equal("1433", lab.SeriesTmdb);
        await lab.Page(lab.Show);
        Assert.Null(lab.SeriesTmdb);
    }

    [Fact]
    public async Task AnEpisodeAsksTmdbForItsDateOnlyWhenItHasNone()
    {
        using var lab = new Lab();
        const string Date = "/tmdb/tv/1433/season/2/episode/3";
        await lab.Page(lab.Episode);
        Assert.Contains(Date, lab.Missing);
        lab.Episode.PremiereDate = new DateTime(2024, 5, 1, 0, 0, 0, DateTimeKind.Utc);
        await lab.Page(lab.Episode);
        Assert.DoesNotContain(Date, lab.Missing);
        Assert.Equal("1433", lab.SeriesTmdb);
    }

    [Fact]
    public async Task AnItemTheCallerMayNotSeeReadsAsAMissingOne()
    {
        using var lab = new Lab();
        Assert.IsType<NotFoundResult>(await lab.Controller.GetItemPage(lab.Hidden.Id, true, true, default));
        Assert.IsType<NotFoundResult>(await lab.Controller.GetItemPage(Guid.NewGuid(), true, true, default));
        lab.Controller.HttpContext.User = new System.Security.Claims.ClaimsPrincipal();
        Assert.IsType<ForbidResult>(await lab.Controller.GetItemPage(lab.Film.Id, true, true, default));
    }

    // The page is what one person sees of an item, and an API key is no person.
    [Fact]
    public async Task AnApiKeyIsRefusedThePageOfAnItem()
    {
        using var lab = new Lab();
        lab.Controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.Empty, true);
        Assert.IsType<ForbidResult>(await lab.Controller.GetItemPage(lab.Film.Id, true, true, default));
    }

    [Fact]
    public async Task AGuardedFilmsTmdbAnswersAreRedactedAsTheTmdbRouteDoes()
    {
        using var lab = new Lab();
        await lab.Know("movie/603/release_dates");
        const string Dates = "/tmdb/movie/603/release_dates";
        Assert.Contains("Secret", (await lab.Page(lab.Film))[Dates].GetRawText());

        lab.Plugin.Plugin.Configuration.SpoilerBlurEnabled = true;
        var state = new UserSpoilerBlur();
        state.Movies[lab.Film.Id.ToString("N")] = new();
        lab.Plugin.Core.Manager.SaveUserConfiguration(lab.Viewer.Id.ToString("N"), "spoilerblur.json", state);
        lab.Controller.HttpContext.Items.Clear();
        Assert.DoesNotContain("Secret", (await lab.Page(lab.Film))[Dates].GetRawText());
    }

    // docs/spoiler-guard: the guard hides the reviews of a title, of its seasons and of its episodes. The page shows none of
    // them, so none is sent, whoever wrote it and whichever way it is asked for. One's own is no spoiler, and a save replaces it.
    [Theory]
    [InlineData("movie", "603", 21)]
    [InlineData("tv", "1433", 31)]
    public async Task AGuardedTitlesReviewsAreInNoAnswer(string mediaType, string tmdbId, int anilistId)
    {
        using var lab = new Lab();
        var config = lab.Plugin.Plugin.Configuration;
        (config.SpoilerBlurEnabled, config.ShowAnilistReviews, lab.Show.ProviderIds["AniList"]) = (true, true, "31");
        var isFilm = mediaType == "movie";
        BaseItem[] pages = isFilm ? [lab.Film] : [lab.Show, lab.Season, lab.Episode];
        string[] keys = isFilm ? [tmdbId] : [tmdbId, tmdbId + ":s2", tmdbId + ":s2:e3"];
        lab.Review(mediaType, keys);
        await lab.Know($"{mediaType}/{tmdbId}/reviews", "?language=en-US&page=1");

        async Task<int[]> Said(params string[] parts)
        {
            lab.Controller.HttpContext.Items.Clear();
            var answers = new List<string>();
            foreach (var page in pages) answers.AddRange((await lab.Page(page)).Values.Select(answer => answer.GetRawText()));
            foreach (var key in keys) answers.Add(Json(await lab.Controller.GetItemReviews(mediaType, key)));
            answers.Add(Json(await lab.Controller.GetAnilistReviews(anilistId, default)));
            return [.. parts.Select(part => answers.Count(answer => answer.Contains(part, StringComparison.Ordinal)))];
        }

        void Guard(BaseItem title, bool? hideReviews = null)
        {
            var state = new UserSpoilerBlur { Prefs = new SpoilerBlurUserPrefs { HideReviews = hideReviews } };
            if (title is Movie) state.Movies[title.Id.ToString("N")] = new();
            else state.Series[title.Id.ToString("N")] = new();
            lab.Plugin.Core.Manager.SaveUserConfiguration(lab.Viewer.Id.ToString("N"), "spoilerblur.json", state);
        }

        string[] texts = ["Secret of a friend", $"Secret /3/{mediaType}/{tmdbId}/reviews", "Secret of AniList", "My own words"];
        int each = keys.Length * 2;
        Guard(isFilm ? lab.Show : lab.Film);
        Assert.Equal([each, 1, 1, each], await Said(texts));

        Guard(pages[0]);
        Assert.Equal([0, 0, 0, each], await Said(texts));
        Assert.Equal("no-store", lab.Controller.Response.Headers.CacheControl);

        Guard(pages[0], hideReviews: false);
        Assert.Equal([each, 1, 1, each], await Said(texts));
    }

    // The reviews of a guarded film or episode open with its description: once this person has watched it. A season's do once an
    // episode of it was watched. A series is never through, so its own stay hidden, and so does what nobody can have watched.
    [Fact]
    public async Task AGuardedFilmsAndEpisodesReviewsOpenOnceTheyWereWatchedAndCloseWithTheMark()
    {
        using var lab = new Lab();
        var config = lab.Plugin.Plugin.Configuration;
        (config.SpoilerBlurEnabled, config.ShowAnilistReviews, lab.Show.ProviderIds["AniList"]) = (true, true, "31");
        lab.Review("movie", "603");
        lab.Review("tv", "1433", "1433:s2", "1433:s2:e3", "1433:s2:e4", "1433:s3"); // the last two are not in the library
        foreach (var title in new[] { "movie/603", "tv/1433" }) await lab.Know(title + "/reviews", "?language=en-US&page=1");
        var state = new UserSpoilerBlur();
        state.Movies[lab.Film.Id.ToString("N")] = new();
        state.Series[lab.Show.Id.ToString("N")] = new();
        lab.Plugin.Core.Manager.SaveUserConfiguration(lab.Viewer.Id.ToString("N"), "spoilerblur.json", state);

        // What is open: the household's by their key, TMDB's and AniList's by their title.
        async Task<string> Open()
        {
            lab.Controller.HttpContext.Items.Clear();
            var open = new List<string>();
            foreach (var key in new[] { "movie/603", "tv/1433", "tv/1433:s2", "tv/1433:s2:e3", "tv/1433:s2:e4", "tv/1433:s3" })
            {
                var said = Json(await lab.Controller.GetItemReviews(key.Split('/')[0], key.Split('/')[1]));
                Assert.Contains("My own words", said);
                if (said.Contains("Secret of a friend", StringComparison.Ordinal)) open.Add(key);
            }

            foreach (var (item, title) in new (BaseItem, string)[] { (lab.Film, "movie/603"), (lab.Show, "tv/1433"), (lab.Season, "tv/1433:s2"), (lab.Episode, "tv/1433:s2:e3") })
            {
                var page = await lab.Page(item);
                Assert.Equal(open.Contains(title), page["/reviews/" + title].GetRawText().Contains("Secret of a friend", StringComparison.Ordinal));
                if (page.TryGetValue($"/tmdb/{title}/reviews?language=en-US&page=1", out var tmdb) && tmdb.GetRawText().Contains("Secret", StringComparison.Ordinal)) open.Add("TMDB " + title);
            }

            foreach (var id in new[] { 21, 31 }) if (Json(await lab.Controller.GetAnilistReviews(id, default)).Contains("Secret", StringComparison.Ordinal)) open.Add("AniList " + id);
            return string.Join(", ", open);
        }

        Assert.Empty(await Open());
        lab.Mark(lab.Episode, true);
        Assert.Equal("tv/1433:s2, tv/1433:s2:e3", await Open());
        lab.Mark(lab.Film, true);
        Assert.Equal("movie/603, tv/1433:s2, tv/1433:s2:e3, TMDB movie/603, AniList 21", await Open());

        lab.MarksUnreadable = true;
        Assert.Empty(await Open());
        lab.MarksUnreadable = false;
        lab.Mark(lab.Film, false);
        lab.Mark(lab.Episode, false);
        Assert.Empty(await Open());
    }

    // Jellyfin shows a show in two folders (two disks) as one. The guard is on the folder that was pressed, and a season can lie in the other one only.
    [Fact]
    public async Task ReviewsOfAGuardedShowInTwoFoldersOpenInWhicheverItWasWatched()
    {
        using var lab = new Lab();
        lab.Plugin.Plugin.Configuration.SpoilerBlurEnabled = true;
        var (folder, season) = (Guid.NewGuid(), Guid.NewGuid());
        var episode = new Episode { Id = Guid.NewGuid(), Name = "Episode 1", SeriesId = folder, SeasonId = season, ParentIndexNumber = 4, IndexNumber = 1 };
        lab.Folders[folder] = [new Season { Id = season, Name = "Season 4", SeriesId = folder, IndexNumber = 4 }, episode];
        lab.Progress.Merged = [lab.Show.Id, folder];
        string[] keys = ["1433:s4", "1433:s4:e1", "1433:s4:e2", "1433:s2"];
        lab.Review("tv", keys);
        var state = new UserSpoilerBlur();
        state.Series[lab.Show.Id.ToString("N")] = new();
        lab.Plugin.Core.Manager.SaveUserConfiguration(lab.Viewer.Id.ToString("N"), "spoilerblur.json", state);

        async Task<string> Open()
        {
            lab.Controller.HttpContext.Items.Clear();
            var read = await ReadReviews(lab, "tv", keys);
            return string.Join(", ", keys.Where((_, index) => read[index] == Everything));
        }

        Assert.Empty(await Open());
        lab.Mark(episode, true);
        Assert.Equal("1433:s4, 1433:s4:e1", await Open());
        lab.Mark(episode, false);
        Assert.Empty(await Open());
    }

    [Fact]
    public async Task AUserWithParentalLimitsGetsTmdbAnswersFromTheRouteThatChecksThem()
    {
        using var lab = new Lab();
        await lab.Know("movie/603/watch/providers");
        lab.Viewer.SetPreference(PreferenceKind.BlockUnratedItems, ["Movie"]);
        Assert.DoesNotContain(await lab.Page(lab.Film), answer => answer.Key.StartsWith("/tmdb/", StringComparison.Ordinal));
        Assert.Contains("/tmdb/movie/603/watch/providers", lab.Missing);
    }

    // Scores, awards, content warnings and reviews tell what a title is about. What is in the child's own library stays theirs.
    [Theory]
    [InlineData("603", 21, false)]
    [InlineData("604", 22, true)]
    public async Task AChildIsToldNothingAboutATitleAboveItsLimit(string tmdbId, int anilistId, bool closed)
    {
        using var lab = new Lab();
        var config = lab.Plugin.Plugin.Configuration;
        (config.DoesTheDogDieEnabled, config.DoesTheDogDieApiKey, config.ShowAnilistReviews) = (true, "ddd-secret", true);
        async Task<bool[]> Refused() => new[]
        {
            await lab.Controller.GetAwards("movie", tmdbId, default),
            await lab.Controller.GetMdblistRatings("movie", tmdbId, default),
            await lab.Controller.GetDoesTheDogDie("movie", tmdbId, default),
            await lab.Controller.GetAnilistReviews(anilistId, default),
        }.Select(answer => answer is ObjectResult { StatusCode: 403 }).ToArray();

        Assert.DoesNotContain(true, await Refused());
        Assert.Equal(0, lab.LibraryQuestions);
        lab.Viewer.SetPreference(PreferenceKind.BlockUnratedItems, ["Movie"]);
        var refused = await Refused();
        Assert.Equal([closed, closed, closed, closed], refused);
    }

    // So do the reviews and stars of the people of this server, and no one writes about what is closed to them. What they wrote
    // before it was closed stays theirs to take back.
    [Theory]
    [InlineData("movie", "603", false)]
    [InlineData("movie", "604", true)]
    [InlineData("tv", "1433:s2:e3", false)]
    [InlineData("tv", "1434:s2:e3", true)]
    public async Task AChildNeitherReadsNorWritesReviewsOfATitleAboveItsLimit(string mediaType, string key, bool closed)
    {
        using var lab = new Lab();
        var (reviews, title) = (lab.Controller, $"{mediaType}:{key}");
        async Task<string> Read()
        {
            var answer = Assert.IsAssignableFrom<ObjectResult>(await reviews.GetItemReviews(mediaType, key));
            return $"{answer.StatusCode} {JsonSerializer.Serialize(answer.Value)}";
        }

        async Task<string> Stars() => Json(await reviews.GetReviewRatings(title + ",movie:900009"));
        async Task<int?> Write(string text) => Assert.IsAssignableFrom<ObjectResult>(await reviews.UpsertReview(mediaType, key, new() { Content = text, Rating = 4 })).StatusCode;
        string[] Stored() => lab.Plugin.Core.Manager.GetAllReviews().Reviews.Values.Select(review => review.Content).ToArray();

        Assert.Equal(200, await Write("From before"));
        var (read, stars, outside) = (await Read(), await Stars(), lab.Outside);
        Assert.Contains("From before", read);
        Assert.Contains($"\"{title}\":{{\"average\":4,", stars);
        Assert.Equal((0, 0, 0), (lab.LibraryQuestions, lab.Database.Lookups, outside)); // without a limit nothing is asked

        lab.Viewer.SetPreference(PreferenceKind.BlockUnratedItems, ["Movie", "Series"]);
        Assert.Equal(!closed, await Stars() == stars);
        Assert.Contains("\"movie:900009\":null", await Stars());
        Assert.Equal((0, 1), (lab.LibraryQuestions, lab.Database.Lookups)); // which titles are here is asked once for both times
        Assert.Equal(!closed, await Read() == read);
        Assert.Equal(closed ? 403 : 200, await Write("Changed"));
        Assert.Equal([closed ? "From before" : "Changed"], Stored());
        if (closed)
        {
            Assert.DoesNotContain("average", await Stars());
            Assert.StartsWith("403 ", await Read());
        }

        Assert.IsType<OkObjectResult>(reviews.DeleteReview(mediaType, key));
        Assert.Empty(Stored());
        Assert.Equal(closed ? 403 : 200, await Write("Again"));
    }

    // What the people of this server wrote about a title goes no further than its library, for somebody without any age limit too.
    // The answer does not say that the title is here: it is that of one nobody else has written about, so the average is then of
    // the viewer's own rating. Anybody can rate any number, and none at all in return would mean that the title is in the closed library.
    [Fact]
    public async Task ReviewsOfATitleInAClosedLibraryAreNotSent()
    {
        using var lab = new Lab();
        string[] keys = ["603", "604", "900009"]; // theirs to open, in the library closed to them, and in no library
        lab.Review("movie", keys);
        Assert.Equal([Everything, Everything, Everything], await ReadReviews(lab, "movie", keys));
        Assert.Equal((0, 0), (lab.LibraryQuestions, lab.Database.Lookups)); // nothing is asked for somebody who sees every library

        lab.Viewer.SetPermission(PermissionKind.EnableAllFolders, false);
        Assert.Equal([Everything, OwnOnly, Everything], await ReadReviews(lab, "movie", keys));
        Assert.Equal([Everything, Everything, Everything], await ReadReviews(lab, "movie", keys, admin: true)); // who moderates them
    }

    // Jellyfin hides an episode with a stricter rating or a blocked tag of its own, or such a season, while its series stays open.
    // An episode that is not in the library (its file is gone) goes by its season, and without one by its series.
    [Theory]
    [InlineData("1433:s2:e3", "1433:s2:e3")]
    [InlineData("1433:s2", "1433:s2", "1433:s2:e4")]
    public async Task ReviewsOfAHiddenEpisodeOrSeasonAreNotSentWhileItsSeriesIsOpen(string hidden, params string[] closed)
    {
        using var lab = new Lab();
        string[] keys = ["1433", "1433:s2", "1433:s2:e3", "1433:s2:e4", "1433:s3:e1"]; // the last two are not in the library
        lab.Review("tv", keys);
        lab.Closed.Add(hidden == keys[1] ? lab.Season.Id : lab.Episode.Id);
        Assert.All(await ReadReviews(lab, "tv", keys), read => Assert.Equal(Everything, read));

        lab.Viewer.MaxParentalRatingScore = 10;
        Assert.Equal(keys.Select(key => closed.Contains(key) ? OwnOnly : Everything), await ReadReviews(lab, "tv", keys));
        // An episode that lies in a closed library only, of a series that is in an open one too.
        lab.Viewer.MaxParentalRatingScore = null;
        lab.Viewer.SetPermission(PermissionKind.EnableAllFolders, false);
        Assert.Equal(keys.Select(key => closed.Contains(key) ? OwnOnly : Everything), await ReadReviews(lab, "tv", keys));
    }

    // A page of posters asks for the averages of many titles at once, and Jellyfin has no index that finds one by its number.
    [Fact]
    public async Task TheStarsOfManyTitlesAreOneQuestionToTheLibraryForAChild()
    {
        using var lab = new Lab();
        lab.Viewer.MaxParentalRatingScore = 10;
        string[] keys = ["603", "604", .. Enumerable.Range(910001, 98).Select(number => $"{number}")];
        async Task<string> Stars() => Json(await lab.Controller.GetReviewRatings(string.Join(',', keys.Select(key => "movie:" + key))));
        Assert.DoesNotContain("average", await Stars());
        Assert.Equal((0, 0), (lab.LibraryQuestions, lab.Database.Lookups)); // none has any

        lab.Review("movie", keys);
        var stars = await Stars();
        Assert.Contains("\"movie:603\":{\"average\":3,", stars);
        Assert.Contains("\"movie:604\":null", stars);
        Assert.Equal((0, 1), (lab.LibraryQuestions, lab.Database.Lookups));
    }

    private const string Everything = "own others 3 of 2";
    private const string OwnOnly = "own  4 of 1";

    /// <summary>What of each title's reviews is sent to the viewer: their own, those of others, the average and of how many ratings it is.</summary>
    private static async Task<string[]> ReadReviews(Lab lab, string mediaType, string[] keys, bool admin = false)
    {
        lab.Controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(lab.Viewer.Id, admin);
        var stars = JsonDocument.Parse(Json(await lab.Controller.GetReviewRatings(string.Join(',', keys.Select(key => $"{mediaType}:{key}"))))).RootElement.GetProperty("ratings");
        var read = new List<string>();
        foreach (var key in keys)
        {
            var texts = Json(await lab.Controller.GetItemReviews(mediaType, key));
            string If(bool sent, string what) => sent ? what : string.Empty;
            read.Add($"{If(texts.Contains("My own words", StringComparison.Ordinal), "own")} {If(texts.Contains("Secret of a friend", StringComparison.Ordinal), "others")} {(stars.GetProperty($"{mediaType}:{key}") is { ValueKind: JsonValueKind.Object } rated ? $"{rated.GetProperty("average")} of {rated.GetProperty("count")}" : string.Empty)}");
        }

        return [.. read];
    }

    // The awards of a person follow the limit as their page in JE does: TMDB marks people from adult films, Seerr passes the
    // mark on, and when neither says anything there is no page and there are no awards.
    [Theory]
    [InlineData("TMDB")]
    [InlineData("Seerr")]
    [InlineData("Seerr, as TMDB is silent")]
    [InlineData("nobody")]
    public async Task APersonOfAdultFilmsHasNoAwardsForAChild(string answers)
    {
        using var lab = new Lab();
        var config = lab.Plugin.Plugin.Configuration;
        if (answers == "Seerr") config.TMDB_API_KEY = string.Empty;
        if (answers != "TMDB") (config.JellyseerrEnabled, config.JellyseerrUrls, config.JellyseerrApiKey) = (true, "http://private-seerr.invalid", "test-secret");
        lab.Silent = address => answers == "nobody" || (answers != "TMDB" && address.Host == "api.themoviedb.org");
        async Task<bool> Refused(Person person) => await lab.Controller.GetAwards("person", person.ProviderIds["Tmdb"], default) switch
        {
            OkObjectResult => false,
            ObjectResult { StatusCode: 403 } => true,
            var other => throw new InvalidOperationException(other.ToString()),
        };

        // Without a limit nothing changes, and nobody is asked. Nor for a script with an API key.
        Assert.Equal((false, false), (await Refused(lab.Adult), await Refused(lab.Actor)));
        Assert.Contains("/awards/person/71", (await lab.Page(lab.Adult)).Keys);
        var viewer = lab.Controller.HttpContext.User;
        lab.Controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.Empty, true);
        Assert.False(await Refused(lab.Adult));
        lab.Controller.HttpContext.User = viewer;
        Assert.Empty(lab.PeopleAsked);

        lab.Viewer.MaxParentalRatingScore = 10;
        lab.Controller.HttpContext.Items.Clear();
        // Jellyfin opens the page of every person to everybody. Its one answer waits for nobody outside, so it leaves the
        // awards to the address that asks about the person.
        foreach (var person in new[] { lab.Adult, lab.Actor })
        {
            Assert.Empty(await lab.Page(person));
            Assert.Equal(["/awards/person/" + person.ProviderIds["Tmdb"]], lab.Missing);
        }

        Assert.Empty(lab.PeopleAsked);
        Assert.Equal((true, answers == "nobody"), (await Refused(lab.Adult), await Refused(lab.Actor)));
        Assert.NotEmpty(lab.PeopleAsked);
    }

    // A script with an API key is no user: it has no limit and is answered as before.
    [Fact]
    public async Task AnApiKeyIsAnsweredAsBefore()
    {
        using var lab = new Lab();
        var config = lab.Plugin.Plugin.Configuration;
        (config.DoesTheDogDieEnabled, config.DoesTheDogDieApiKey, config.ShowAnilistReviews) = (true, "ddd-secret", true);
        lab.Controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.Empty, true);
        Assert.IsType<OkObjectResult>(await lab.Controller.GetAwards("movie", "603", default));
        foreach (var answer in new[]
        {
            await lab.Controller.GetMdblistRatings("movie", "603", default),
            await lab.Controller.GetDoesTheDogDie("movie", "603", default),
            await lab.Controller.GetAnilistReviews(21, default),
        }) Assert.IsNotType<BadRequestObjectResult>(answer);
        Assert.Equal(0, lab.LibraryQuestions);
    }

    // The page of an item the child has just opened asks the library for nothing it did not ask before.
    [Fact]
    public async Task AnOpenedItemsPageNeedsNoOtherCheck()
    {
        using var lab = new Lab();
        lab.Viewer.SetPreference(PreferenceKind.BlockUnratedItems, ["Movie", "Series"]);
        Assert.Contains("/awards/movie/603", (await lab.Page(lab.Film)).Keys);
        Assert.Contains("/awards/tv/1433", (await lab.Page(lab.Episode)).Keys);
        Assert.Equal(0, lab.LibraryQuestions);
    }

    [Fact]
    public async Task OnlyWhatIsShownIsNamedAsMissingAndWithoutATmdbKeyTheServicesComeFromSeerr()
    {
        using var lab = new Lab();
        var config = lab.Plugin.Plugin.Configuration;
        (config.TMDB_API_KEY, config.JellyseerrEnabled, config.MdblistRatingsShowOnItemDetails) = (string.Empty, true, false);
        await lab.Page(lab.Show);
        Assert.Equal(["/jellyseerr/tv/1433"], lab.Missing);
        config.ElsewhereEnabled = false;
        await lab.Page(lab.Show);
        Assert.Empty(lab.Missing);
    }
}
