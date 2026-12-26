using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Data;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Configuration;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.Seerr;

/// <summary>
/// The Seerr parental gate reads a title's certification the way Jellyfin 12.4's TMDB
/// providers fill an item's rating: the server's metadata country first, then the US one
/// (TmdbMovieProvider), and for a series the first listed after that (TmdbSeriesProvider).
/// A title with none is unrated, allowed unless the user blocks unrated items of its kind.
/// </summary>
[Collection("Plugin singleton")]
public class SeerrParentalCertificationTests
{
    // Enough of Jellyfin's rating tables for these titles, looked up in Jellyfin's order:
    // a plain number, the given country's table, the US table, then every other table.
    private static readonly Dictionary<string, Dictionary<string, int>> Tables = new(StringComparer.OrdinalIgnoreCase)
    {
        ["US"] = new(StringComparer.OrdinalIgnoreCase) { ["G"] = 0, ["PG"] = 10, ["PG-13"] = 13, ["R"] = 17, ["NC-17"] = 18, ["TV-PG"] = 10, ["TV-14"] = 14, ["TV-MA"] = 17 },
        ["DE"] = new(StringComparer.OrdinalIgnoreCase) { ["FSK-0"] = 0, ["FSK-6"] = 6, ["FSK-12"] = 12, ["FSK-16"] = 16, ["FSK-18"] = 18 },
        ["GB"] = new(StringComparer.OrdinalIgnoreCase) { ["U"] = 0, ["12A"] = 12, ["15"] = 15, ["18"] = 18 },
        ["NZ"] = new(StringComparer.OrdinalIgnoreCase) { ["G"] = 0, ["PG"] = 13, ["M"] = 16, ["R18"] = 18 },
    };

    // Ratings scored with a sub-score, as some of Jellyfin's rating tables give one.
    private static readonly Dictionary<string, ParentalRatingScore> SubScored = new(StringComparer.OrdinalIgnoreCase)
    {
        ["TEST-10-1"] = new ParentalRatingScore(10, 1),
        ["TEST-12-0"] = new ParentalRatingScore(12, 0),
        ["TEST-12-1"] = new ParentalRatingScore(12, 1),
        ["TEST-13-0"] = new ParentalRatingScore(13, 0),
    };

    private static ParentalRatingScore? Score(string rating, string? country)
    {
        if (SubScored.TryGetValue(rating, out var scored)) return scored;
        if (int.TryParse(rating, out var n)) return new ParentalRatingScore(n, null);
        foreach (var table in new[] { country ?? "", "US" }.Select(c => Tables.GetValueOrDefault(c)).Concat(Tables.Values))
        {
            if (table != null && table.TryGetValue(rating, out var s)) return new ParentalRatingScore(s, null);
        }
        return null;
    }

    private sealed class Lab : IDisposable
    {
        public ApiPluginFixture Plugin { get; } = new();
        public User Kid { get; } = new("kid", "default", "default") { Id = Guid.NewGuid(), MaxParentalRatingScore = 12 };
        public Mock<IUserManager> Users { get; } = new();
        public Mock<ILibraryManager> Library { get; } = new();
        // TMDB ids of what is in the child's own library.
        public HashSet<string> Owned { get; } = new(StringComparer.Ordinal);
        public Dictionary<string, string> Details { get; } = new(StringComparer.Ordinal);
        public List<HttpMethod> Methods { get; } = new();
        public JeSeerrController Controller { get; }
        private readonly object[] _services;
        // The request list, for the same signed-in user.
        public JeDownloadsController Downloads { get; }

        public Lab(bool blockUnrated, string country = "DE")
        {
            SeerrCaches.ClearAllSeerrCachesOnConfigChange();
            var config = Plugin.Plugin.Configuration;
            config.JellyseerrEnabled = true;
            config.JellyseerrAutoImportUsers = false;
            config.JellyseerrUrls = "http://seerr.invalid";
            config.JellyseerrApiKey = "test-secret";
            config.SpoilerAutoEnableOnSeerrRequest = false;
            if (blockUnrated) Kid.SetPreference(PreferenceKind.BlockUnratedItems, new[] { UnratedItem.Movie, UnratedItem.Series });
            var transport = new IntegrationTransport((request, _) =>
            {
                var path = request.RequestUri!.AbsolutePath;
                lock (Methods) Methods.Add(request.Method);
                if (path == "/api/v1/user") return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] {
                    new { id = 27, jellyfinUserId = Kid.Id.ToString("N"), permissions = (int)JellyseerrPermission.REQUEST } } })));
                if (request.Method == HttpMethod.Post) return Task.FromResult(IntegrationTransport.Response("{\"id\":99}", 201));
                return Task.FromResult(Details.TryGetValue(path, out var body) ? IntegrationTransport.Response(body) : IntegrationTransport.Response("{}", 404));
            });
            var users = Users;
            users.Setup(u => u.GetUserById(Kid.Id)).Returns(Kid);
            var localization = new Mock<ILocalizationManager>();
            localization.Setup(l => l.GetRatingScore(It.IsAny<string>(), It.IsAny<string?>())).Returns((string r, string? c) => Score(r, c));
            var server = new Mock<IServerConfigurationManager>();
            server.Setup(s => s.Configuration).Returns(new ServerConfiguration { MetadataCountryCode = country });
            var filter = new SeerrParentalFilter(transport, users.Object, localization.Object, server.Object, Plugin.Core.Logger);
            Library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) =>
                query.User == Kid && query.HasAnyProviderId.Any(id => Owned.Contains(id.Value)) ? [new Movie { Id = Guid.NewGuid() }] : []);
            _services = [transport, users.Object, filter, Plugin.Core.Manager, Library.Object, new TmdbResponseCache(transport, TimeProvider.System)];
            Controller = (JeSeerrController)ApiAssetTests.Controller(typeof(JeSeerrController), Plugin.Core, _services);
            Downloads = (JeDownloadsController)ApiAssetTests.Controller(typeof(JeDownloadsController), Plugin.Core, _services);
            Controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
                new Claim("Jellyfin-UserId", Kid.Id.ToString()), new Claim(ClaimTypes.Role, "User")], "test"));
            Downloads.ControllerContext = Controller.ControllerContext;
        }

        // The next request of the same signed-in user: ASP.NET creates a controller per request.
        public JeSeerrController NextRequest()
        {
            var controller = (JeSeerrController)ApiAssetTests.Controller(typeof(JeSeerrController), Plugin.Core, _services);
            controller.HttpContext.User = Controller.HttpContext.User;
            return controller;
        }

        public void Dispose()
        {
            foreach (var service in _services.OfType<TmdbResponseCache>()) service.Dispose();
            SeerrCaches.ClearAllSeerrCachesOnConfigChange();
            Plugin.Dispose();
        }
    }

    private static string Movie(int id, params (string Iso, string Cert)[] releases) => JsonSerializer.Serialize(new
    {
        id,
        title = "Film " + id,
        adult = false,
        releases = new { results = releases.Select(r => new { iso_3166_1 = r.Iso, release_dates = new[] { new { certification = r.Cert, type = 3 } } }) },
    });

    private static string Series(int id, params (string Iso, string? Rating)[] ratings) => JsonSerializer.Serialize(new
    {
        id,
        name = "Show " + id,
        contentRatings = new { results = ratings.Select(r => new { iso_3166_1 = r.Iso, rating = r.Rating }) },
    });

    private static bool Refused(IActionResult result) => result is ObjectResult { StatusCode: 403 } or StatusCodeResult { StatusCode: 403 };

    [Fact]
    public async Task ExcludingAllowedTagsKeepsBlockedTagsRatingsAndUnratedRules()
    {
        using var lab = new Lab(blockUnrated: true, country: "US");
        lab.Plugin.Plugin.Configuration.JellyseerrAllowedTagExclusionPatterns = "^requester$\n^horror$";
        lab.Kid.Preferences.Add(new Preference(PreferenceKind.AllowedTags, "requester"));
        lab.Kid.Preferences.Add(new Preference(PreferenceKind.BlockedTags, "horror"));
        string Detail(int id, string rating, string genre) => JsonSerializer.Serialize(new
        {
            id, adult = false, keywords = Array.Empty<object>(), genres = new[] { new { name = genre } },
            releases = new { results = new[] { new { iso_3166_1 = "US", release_dates = new[] { new { certification = rating, type = 3 } } } } }
        });
        lab.Details["/api/v1/movie/501"] = Detail(501, "PG", "Comedy");
        lab.Details["/api/v1/movie/502"] = Detail(502, "PG", "Horror");
        lab.Details["/api/v1/movie/503"] = Detail(503, "R", "Comedy");
        lab.Details["/api/v1/movie/504"] = Detail(504, "", "Comedy");

        Assert.IsType<ContentResult>(await lab.Controller.GetMovie(501));
        foreach (var id in new[] { 502, 503, 504 })
        {
            Assert.True(Refused(await lab.Controller.GetMovie(id)));
            var request = JsonSerializer.SerializeToElement(new { mediaType = "movie", mediaId = id });
            Assert.True(Refused(await lab.Controller.JellyseerrRequest(request)));
        }
        Assert.DoesNotContain(HttpMethod.Post, lab.Methods);
    }

    [Fact]
    public async Task ATitleRatedOnlyInTheUsIsScoredByItsUsRatingLikeJellyfin()
    {
        using var lab = new Lab(blockUnrated: false);
        lab.Details["/api/v1/movie/501"] = Movie(501, ("US", "R"), ("FR", ""));
        lab.Details["/api/v1/movie/502"] = Movie(502, ("US", "PG"));
        lab.Details["/api/v1/movie/503"] = Movie(503, ("DE", "12"), ("US", "R"));
        lab.Details["/api/v1/tv/601"] = Series(601, ("US", "TV-MA"));

        // R (US 17) is above the child's FSK 12 limit: Jellyfin stores "R" for this film and hides it.
        Assert.True(Refused(await lab.Controller.GetMovie(501)));
        Assert.True(Refused(await lab.Controller.GetTvShow(601)));
        // ... and refuses the request whichever surface it came from.
        Assert.True(Refused(await lab.Controller.JellyseerrRequest(JsonSerializer.Deserialize<JsonElement>("{\"mediaType\":\"movie\",\"mediaId\":501}"))));
        Assert.DoesNotContain(HttpMethod.Post, lab.Methods);
        // Within the limit through the US rating, and the local rating still wins over the US one.
        Assert.False(Refused(await lab.Controller.GetMovie(502)));
        Assert.False(Refused(await lab.Controller.GetMovie(503)));
    }

    // Seerr's Sonarr lookup answers with candidates that describe the show, so it is refused like the show's
    // detail and seasons. The service lists carry no titles and stay readable.
    [Fact]
    public async Task ASonarrLookupIsRefusedForAShowAboveTheLimit()
    {
        const string candidates = "[{\"title\":\"Show 601\",\"tvdbId\":9,\"overview\":\"adult plot\"}]";
        using var lab = new Lab(blockUnrated: false, country: "US");
        lab.Details["/api/v1/tv/601"] = Series(601, ("US", "TV-MA"));
        lab.Details["/api/v1/tv/602"] = Series(602, ("US", "TV-PG"));
        lab.Details["/api/v1/service/sonarr/lookup/601"] = candidates;
        lab.Details["/api/v1/service/sonarr/lookup/602"] = candidates;
        lab.Details["/api/v1/service/sonarr"] = "[{\"id\":0,\"name\":\"Sonarr\"}]";
        lab.Details["/api/v1/service/sonarr/0"] = "{\"server\":{\"id\":0}}";

        Assert.True(Refused(await lab.Controller.GetSonarrLookup(601)));
        Assert.Equal(candidates, Assert.IsType<ContentResult>(await lab.Controller.GetSonarrLookup(602)).Content);
        Assert.IsType<ContentResult>(await lab.Controller.GetSonarrInstances());
        Assert.IsType<ContentResult>(await lab.Controller.GetServiceDetails("sonarr", 0));

        lab.Kid.MaxParentalRatingScore = null;
        Assert.Equal(candidates, Assert.IsType<ContentResult>(await lab.NextRequest().GetSonarrLookup(601)).Content);
    }

    // The watchlist takes a title by id, like a request: one above the limit is refused before Seerr sees it.
    [Fact]
    public async Task ATitleAboveTheLimitCannotBePutOnTheSeerrWatchlist()
    {
        using var lab = new Lab(blockUnrated: false, country: "US");
        lab.Plugin.Plugin.Configuration.AddRequestedMediaToWatchlist = true;
        lab.Details["/api/v1/movie/501"] = Movie(501, ("US", "R"));
        lab.Details["/api/v1/movie/502"] = Movie(502, ("US", "PG"));
        static JsonElement Item(int id) => JsonSerializer.SerializeToElement(new { tmdbId = id, mediaType = "movie" });

        var refused = Assert.IsType<ObjectResult>(await lab.Controller.AddJellyseerrWatchlist(Item(501)));
        Assert.Equal(403, refused.StatusCode);
        Assert.Contains("parental_block", JsonSerializer.Serialize(refused.Value));
        Assert.DoesNotContain(HttpMethod.Post, lab.Methods);

        Assert.IsType<ContentResult>(await lab.Controller.AddJellyseerrWatchlist(Item(502)));
        Assert.Contains(HttpMethod.Post, lab.Methods);
    }

    // Beside three rows, "8 results" says that five are kept from the child. The pages stay: the lists go by them.
    [Theory]
    [InlineData("search", 8, true)]
    [InlineData("search", 1, false)]
    [InlineData("requests", 8, true)]
    [InlineData("requests page", 8, true)]
    public async Task AListDoesNotTellHowManyTitlesAreKeptFromAChild(string list, int total, bool withheld)
    {
        using var lab = new Lab(blockUnrated: false, country: "US");
        lab.Details["/api/v1/movie/501"] = Movie(501, ("US", "R"));
        lab.Details["/api/v1/movie/502"] = Movie(502, ("US", "PG"));
        // One total is of nothing but what the child sees.
        int[] ids = total == 1 ? [502] : [501, 502];
        lab.Details["/api/v1/search"] = JsonSerializer.Serialize(new { page = 1, totalPages = 3, totalResults = total, results = ids.Select(id => new { id, mediaType = "movie", title = "Film " + id }) });
        lab.Details["/api/v1/request"] = JsonSerializer.Serialize(new { pageInfo = new { page = 1, pages = 3, pageSize = 3, results = total }, results = ids.Select(id => new { id = id + 1000, type = "movie", status = 2, requestedBy = new { id = 27 }, media = new { tmdbId = id, mediaType = "movie", status = 3 } }) });

        async Task<JsonElement> Answer() => list switch
        {
            "search" => JsonSerializer.Deserialize<JsonElement>(Assert.IsType<ContentResult>(await lab.NextRequest().JellyseerrSearch("film")).Content!),
            "requests" => JsonSerializer.Deserialize<JsonElement>(Assert.IsType<ContentResult>(await lab.NextRequest().GetJellyseerrRequests()).Content!),
            _ => JsonSerializer.SerializeToElement(Assert.IsAssignableFrom<ObjectResult>(await lab.Downloads.GetRequests(take: 3)).Value),
        };
        static int? Total(JsonElement answer) => (answer.TryGetProperty("totalResults", out var total) || (answer.TryGetProperty("pageInfo", out var info) && info.TryGetProperty("results", out total))) && total.ValueKind == JsonValueKind.Number ? total.GetInt32() : null;
        static int Pages(JsonElement answer) => (answer.TryGetProperty("totalPages", out var pages) ? pages : answer.GetProperty("pageInfo").GetProperty("pages")).GetInt32();

        var limited = await Answer();
        Assert.Single(limited.GetProperty(list == "requests page" ? "requests" : "results").EnumerateArray());
        Assert.Equal(withheld ? null : total, Total(limited));
        Assert.Equal(3, Pages(limited));

        lab.Kid.MaxParentalRatingScore = null;
        var all = await Answer();
        Assert.Equal(total, Total(all));
        Assert.Equal(3, Pages(all));
    }

    private static string WithProviders(string json)
    {
        var title = System.Text.Json.Nodes.JsonNode.Parse(json)!.AsObject();
        title["watchProviders"] = System.Text.Json.Nodes.JsonNode.Parse("[{\"iso_3166_1\":\"US\",\"flatrate\":[{\"id\":8,\"name\":\"Netflix\",\"logoPath\":\"/n.png\"}]}]");
        return title.ToJsonString();
    }

    // Without a TMDB key a watch-providers batch reads each title's Seerr detail as the caller. That
    // used to read the caller from the database for the batch, then again per title for the parental
    // gate, the admin check and the parental filter. Each title is still gated; the caller is read once.
    [Fact]
    public async Task ASeerrWatchProvidersBatchGatesEveryTitleWithOneCallerRead()
    {
        using var lab = new Lab(blockUnrated: false, country: "US");
        lab.Details["/api/v1/movie/501"] = WithProviders(Movie(501, ("US", "R")));
        lab.Details["/api/v1/movie/502"] = WithProviders(Movie(502, ("US", "PG")));
        lab.Details["/api/v1/tv/601"] = WithProviders(Series(601, ("US", "TV-PG")));
        lab.Details["/api/v1/tv/602"] = WithProviders(Series(602, ("US", "TV-MA")));
        var result = Assert.IsType<ContentResult>(await lab.Controller.GetWatchProvidersBatch("movie:501,movie:502,tv:601,tv:602", "US"));
        using var body = JsonDocument.Parse(result.Content!);
        var results = body.RootElement.GetProperty("results");
        // Above the child's limit of 12: refused (null), as before.
        Assert.Equal(JsonValueKind.Null, results.GetProperty("movie:501").ValueKind);
        Assert.Equal(JsonValueKind.Null, results.GetProperty("tv:602").ValueKind);
        foreach (var allowed in new[] { "movie:502", "tv:601" })
        {
            Assert.Equal("Netflix", Assert.Single(results.GetProperty(allowed).EnumerateArray()).GetProperty("provider_name").GetString());
        }
        lab.Users.Verify(u => u.GetUserById(lab.Kid.Id), Times.Once);
    }

    // The page of somebody TMDB marks as from adult films is refused to a child, so a search does not name them either.
    [Fact]
    public async Task ASearchNamesNobodyWhosePageIsRefused()
    {
        using var lab = new Lab(blockUnrated: false, country: "US");
        lab.Details["/api/v1/search"] = JsonSerializer.Serialize(new { page = 1, totalPages = 1, totalResults = 2, results = new[] { (31, false), (32, true) }.Select(p => new { id = p.Item1, mediaType = "person", name = "Person " + p.Item1, adult = p.Item2, knownFor = Array.Empty<object>() }) });
        async Task<int[]> Found() => [.. JsonSerializer.Deserialize<JsonElement>(Assert.IsType<ContentResult>(await lab.NextRequest().JellyseerrSearch("person")).Content!).GetProperty("results").EnumerateArray().Select(p => p.GetProperty("id").GetInt32())];
        var asChild = await Found();
        Assert.Equal([31], asChild);
        lab.Kid.MaxParentalRatingScore = null;
        var withoutLimit = await Found();
        Assert.Equal([31, 32], withoutLimit);
    }

    // Reviews and where a title streams tell a child about it as much as its own page does, which is refused. A film in
    // the child's library is open to it whatever its rating elsewhere.
    [Theory]
    [InlineData("reviews")]
    [InlineData("watch/providers")]
    public async Task WhatOthersSayAboutATitleAboveTheLimitIsRefusedUnlessTheChildHasIt(string part)
    {
        using var lab = new Lab(blockUnrated: false, country: "US");
        lab.Plugin.Plugin.Configuration.TMDB_API_KEY = "tmdb-secret";
        lab.Details["/api/v1/movie/501"] = Movie(501, ("US", "R"));
        lab.Details["/api/v1/movie/502"] = Movie(502, ("US", "PG"));
        lab.Details["/api/v1/movie/503"] = Movie(503, ("US", "R"));
        lab.Owned.Add("503");

        Assert.True(Refused(await lab.NextRequest().ProxyTmdbRequest("movie/501/" + part)));
        Assert.False(Refused(await lab.NextRequest().ProxyTmdbRequest("movie/502/" + part)));
        Assert.False(Refused(await lab.NextRequest().ProxyTmdbRequest("movie/503/" + part)));

        lab.Library.Invocations.Clear();
        lab.Kid.MaxParentalRatingScore = null;
        Assert.False(Refused(await lab.NextRequest().ProxyTmdbRequest("movie/501/" + part)));
        lab.Library.Verify(l => l.GetItemList(It.IsAny<InternalItemsQuery>()), Times.Never);
    }

    [Fact]
    public async Task APersonOfAdultFilmsHasNoPageForAChild()
    {
        using var lab = new Lab(blockUnrated: false, country: "US");
        lab.Details["/api/v1/person/71"] = "{\"id\":71,\"name\":\"Somebody\",\"adult\":true,\"biography\":\"\"}";
        lab.Details["/api/v1/person/72"] = "{\"id\":72,\"name\":\"Somebody else\",\"adult\":false,\"biography\":\"\"}";
        Assert.True(Refused(await lab.NextRequest().GetJellyseerrPerson(71)));
        Assert.False(Refused(await lab.NextRequest().GetJellyseerrPerson(72)));
        lab.Kid.MaxParentalRatingScore = null;
        Assert.False(Refused(await lab.NextRequest().GetJellyseerrPerson(71)));
    }

    [Fact]
    public async Task AUsFallbackRatingIsScoredInTheServersCountryLikeJellyfin()
    {
        // Jellyfin stores the US "PG" unprefixed and scores it in the New Zealand table first (13).
        using var lab = new Lab(blockUnrated: false, country: "NZ");
        lab.Details["/api/v1/movie/506"] = Movie(506, ("US", "PG"));
        lab.Details["/api/v1/movie/509"] = Movie(509, ("US", "G"));

        Assert.True(Refused(await lab.Controller.GetMovie(506)));
        Assert.False(Refused(await lab.Controller.GetMovie(509)));
    }

    [Fact]
    public async Task ASeriesWithNeitherTheLocalNorTheUsRatingTakesTheFirstListedLikeJellyfin()
    {
        using var lab = new Lab(blockUnrated: false);
        lab.Details["/api/v1/tv/602"] = Series(602, ("GB", "18"), ("FR", "10"));
        lab.Details["/api/v1/tv/603"] = Series(603, ("GB", "U"), ("FR", "18"));

        Assert.True(Refused(await lab.Controller.GetTvShow(602)));
        Assert.False(Refused(await lab.Controller.GetTvShow(603)));
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, true)]
    public async Task ASeriesWhoseLocalEntryHasAnEmptyRatingStaysUnratedLikeJellyfin(bool blockUnrated, bool refused)
    {
        // Jellyfin takes the country's entry whatever its rating text: an empty one is stored as "DE-",
        // which no rating table knows, so the series is unrated there and the US rating is never read.
        using var lab = new Lab(blockUnrated);
        lab.Details["/api/v1/tv/605"] = Series(605, ("DE", ""), ("US", "TV-MA"));
        lab.Details["/api/v1/tv/606"] = Series(606, ("US", ""), ("GB", "18"));

        Assert.Equal(refused, Refused(await lab.Controller.GetTvShow(605)));
        Assert.Equal(refused, Refused(await lab.Controller.GetTvShow(606)));
    }

    [Fact]
    public async Task ASeriesWhoseLocalEntryHasNoRatingMovesOnLikeJellyfin12()
    {
        using var lab = new Lab(blockUnrated: false);
        lab.Details["/api/v1/tv/607"] = Series(607, ("DE", null), ("US", "TV-MA"));
        // No country entry, and the US entry, which is also the first listed, has no rating: the series is
        // unrated (Jellyfin 12 skips both picks), and the GB "18" after it is never read.
        lab.Details["/api/v1/tv/608"] = Series(608, ("US", null), ("GB", "18"));
        Assert.False(Refused(await lab.Controller.GetTvShow(608)));

        // Jellyfin 12 moves past an entry without a rating to the US one (TV-MA, 17).
        Assert.True(Refused(await lab.Controller.GetTvShow(607)));
    }

    [Fact]
    public async Task ASubScoreLimitAppliesOnlyAtItsOwnScoreLikeJellyfin()
    {
        // Jellyfin compares (score, sub-score) in order, in BaseItem.IsParentalAllowed and in the library query:
        // under a (12, 0) limit the library shows a title scored (10, 1) or (12, 0) and hides one scored
        // (12, 1) or (13, 0).
        using var lab = new Lab(blockUnrated: false);
        lab.Kid.MaxParentalRatingSubScore = 0;
        lab.Details["/api/v1/movie/507"] = Movie(507, ("DE", "TEST-10-1"));
        lab.Details["/api/v1/movie/510"] = Movie(510, ("DE", "TEST-12-0"));
        lab.Details["/api/v1/movie/508"] = Movie(508, ("DE", "TEST-12-1"));
        lab.Details["/api/v1/movie/511"] = Movie(511, ("DE", "TEST-13-0"));

        Assert.False(Refused(await lab.Controller.GetMovie(507)));
        Assert.False(Refused(await lab.Controller.GetMovie(510)));
        Assert.True(Refused(await lab.Controller.GetMovie(508)));
        Assert.True(Refused(await lab.Controller.GetMovie(511)));
        Assert.True(Refused(await lab.Controller.JellyseerrRequest(JsonSerializer.Deserialize<JsonElement>("{\"mediaType\":\"movie\",\"mediaId\":508}"))));
        Assert.False(Refused(await lab.Controller.JellyseerrRequest(JsonSerializer.Deserialize<JsonElement>("{\"mediaType\":\"movie\",\"mediaId\":507}"))));
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, true)]
    public async Task ATitleWithNoUsableRatingFollowsTheUsersBlockUnratedSetting(bool blockUnrated, bool refused)
    {
        using var lab = new Lab(blockUnrated);
        lab.Details["/api/v1/movie/504"] = Movie(504, ("FR", "12"), ("US", ""));
        lab.Details["/api/v1/movie/505"] = Movie(505);
        lab.Details["/api/v1/tv/604"] = Series(604);

        Assert.Equal(refused, Refused(await lab.Controller.GetMovie(504)));
        Assert.Equal(refused, Refused(await lab.Controller.GetMovie(505)));
        Assert.Equal(refused, Refused(await lab.Controller.GetTvShow(604)));
    }

    // #1182: the updates badge must not count (and so reveal) a request the Requests page hides.
    [Fact]
    public async Task TheRequestUpdatesCountLeavesOutWhatTheRatingLimitHides()
    {
        using var lab = new Lab(blockUnrated: false);
        lab.Plugin.Plugin.Configuration.DownloadsPageEnabled = true;
        lab.Plugin.Plugin.Configuration.DownloadsStatusBadgeEnabled = true;
        lab.Details["/api/v1/movie/1"] = Movie(1, ("DE", "FSK-6"));
        lab.Details["/api/v1/movie/2"] = Movie(2, ("DE", "FSK-18"));
        string Requests(int status, int media) => JsonSerializer.Serialize(new
        {
            results = new[] { 1, 2 }.Select(id => new
            {
                id,
                status,
                type = "movie",
                updatedAt = "2026-12-01T10:00:00.000Z",
                modifiedBy = new { id = 1 },
                requestedBy = new { id = 27 },
                media = new { tmdbId = id, mediaType = "movie", status = media },
            }),
        });
        async Task<int> Count() => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await lab.Downloads.GetRequestStatusChanges()).Value).GetProperty("count").GetInt32();
        lab.Details["/api/v1/request"] = Requests(1, 2);
        Assert.Equal(0, await Count());
        lab.Details["/api/v1/request"] = Requests(5, 5);
        Assert.Equal(1, await Count());
        // Seen, then listed again because the limit was lifted: nothing changed, so nothing counts.
        await lab.Downloads.MarkRequestStatusChangesSeen();
        lab.Kid.MaxParentalRatingScore = null;
        Assert.Equal(0, await Count());
    }

    // The calendar's Requests filter asks for its own requests as bare keys (fields=keys); the parental
    // gate still removes the rows above the user's limit before any key is answered.
    [Fact]
    public async Task TheCalendarsKeysOnlyRequestListLeavesOutTheSameTitlesAsTheFullList()
    {
        using var lab = new Lab(blockUnrated: false);
        lab.Details["/api/v1/movie/501"] = Movie(501, ("US", "R"));
        lab.Details["/api/v1/movie/502"] = Movie(502, ("US", "PG"));
        lab.Details["/api/v1/request"] = "{\"pageInfo\":{\"results\":2},\"results\":["
            + "{\"id\":1,\"type\":\"movie\",\"status\":1,\"media\":{\"tmdbId\":501,\"mediaType\":\"movie\",\"status\":2},\"requestedBy\":{\"id\":27}},"
            + "{\"id\":2,\"type\":\"movie\",\"status\":1,\"media\":{\"tmdbId\":502,\"mediaType\":\"movie\",\"status\":2},\"requestedBy\":{\"id\":27}}]}";

        static List<int> TmdbIds(IActionResult result) => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value)
            .GetProperty("requests").EnumerateArray().Select(r => r.GetProperty("tmdbId").GetInt32()).ToList();
        var keys = TmdbIds(await lab.Downloads.GetRequests(userOnly: true, fields: "keys"));
        var full = TmdbIds(await lab.Downloads.GetRequests(userOnly: true));
        Assert.Equal(new[] { 502 }, keys);
        Assert.Equal(full, keys);
    }

    // Users are read once per request and Seerr's answers are kept across requests, but the gate always judges the
    // caller's current policy: a limit an administrator lowers refuses a title on the very next request even when its
    // body is cached, and lifting it again shows the title, without either asking Seerr afresh.
    [Fact]
    public async Task AParentalLimitChangeAppliesToTheNextRequestEvenForACachedTitle()
    {
        using var lab = new Lab(blockUnrated: false);
        lab.Details["/api/v1/movie/501"] = Movie(501, ("US", "R"));
        User WithLimit(int? limit) => new("kid", "default", "default") { Id = lab.Kid.Id, MaxParentalRatingScore = limit };

        lab.Users.Setup(u => u.GetUserById(lab.Kid.Id)).Returns(WithLimit(null));
        Assert.False(Refused(await lab.NextRequest().GetMovie(501)));
        lab.Users.Setup(u => u.GetUserById(lab.Kid.Id)).Returns(WithLimit(12));
        Assert.True(Refused(await lab.NextRequest().GetMovie(501)));
        lab.Users.Setup(u => u.GetUserById(lab.Kid.Id)).Returns(WithLimit(null));
        Assert.False(Refused(await lab.NextRequest().GetMovie(501)));
        // The user list once, the title once for its viewer and once for the gate's own certificate read.
        Assert.InRange(lab.Methods.Count, 2, 3);
    }
}
