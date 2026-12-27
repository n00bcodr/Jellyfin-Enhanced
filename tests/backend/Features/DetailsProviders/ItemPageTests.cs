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
        public JeDetailsProvidersController Controller { get; }
        /// <summary>Requests to an outside service.</summary>
        public int Outside => transport.Calls;
        /// <summary>Questions to the library for a title by its id elsewhere.</summary>
        public int LibraryQuestions { get; private set; }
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
            Episode = new Episode { Id = Guid.NewGuid(), Name = "Episode 3", SeriesId = Show.Id, ParentIndexNumber = 2, IndexNumber = 3 };
            // Awards are on record for the film, the series and the two people, for no other title.
            Directory.CreateDirectory(Plugin.Core.ConfigRoot);
            File.WriteAllText(Path.Combine(Plugin.Core.ConfigRoot, "awards.json"), JsonSerializer.Serialize(new AwardsCacheDiskFormat
            {
                SchemaVersion = 1,
                Items = new[] { "movie-603", "tv-1433", "person-71", "person-72" }.ToDictionary(key => key, _ => new AwardsCacheEntry { Found = true, Confirmed = true, Wins = 3, FetchedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }),
            }));

            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(Viewer.Id)).Returns(Viewer);
            users.Setup(u => u.GetUserById(Friend.Id)).Returns(Friend);
            users.Setup(u => u.GetUserById(Guid.Empty)).Throws(new ArgumentException("Guid can't be empty"));
            var library = new Mock<ILibraryManager>();
            foreach (var item in new BaseItem[] { Film, Show, Season, Episode, Adult, Actor })
            {
                library.Setup(l => l.GetItemById(item.Id)).Returns(item);
                library.Setup(l => l.GetItemById<BaseItem>(item.Id, Viewer)).Returns(item);
            }

            library.Setup(l => l.GetItemById(Hidden.Id)).Returns(Hidden);
            Film.ProviderIds["AniList"] = "21";
            library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) =>
            {
                LibraryQuestions++;
                return new BaseItem[] { Film, Show }.Where(item => query.User == Viewer && query.HasAnyProviderId.Any(id => item.ProviderIds.GetValueOrDefault(id.Key) == id.Value)).ToArray();
            });
            library.Setup(l => l.GetItemIdsWithAlternateVersions(It.IsAny<IReadOnlyList<Guid>>())).Returns(new HashSet<Guid>());
            var userData = new Mock<IUserDataManager>();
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
            var progress = SeriesProgressFake.Service(library.Object, users.Object, userData.Object, Plugin.Core.Logger);
            services =
            [
                Plugin.Core.Manager, users.Object, library.Object, userData.Object, Tmdb, resolver, new ItemStatsService(library.Object, userData.Object, new Calendar.IntegrationCalendarTests.CalendarDatabase()),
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
            var store = new AllReviewsStore();
            foreach (var (author, content) in new[] { (Viewer, "My own words"), (Friend, "Secret of a friend") })
            foreach (var key in keys)
            {
                var id = author.Id.ToString("N");
                store.Reviews[$"{id}:{mediaType}:{key}"] = new UserReview { UserId = id, MediaType = mediaType, TmdbId = key, Content = content, Rating = 4, CreatedAt = "2026", UpdatedAt = "2026" };
            }

            File.WriteAllText(Path.Combine(Plugin.Core.ConfigRoot, "reviews.json"), Newtonsoft.Json.JsonConvert.SerializeObject(store));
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
        Assert.Equal(Json(lab.Controller.GetItemReviews("movie", "603")), page["/reviews/movie/603"].GetRawText());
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
            answers.AddRange(keys.Select(key => Json(lab.Controller.GetItemReviews(mediaType, key))));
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
