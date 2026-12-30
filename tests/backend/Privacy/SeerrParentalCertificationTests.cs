using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Data;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Controllers;
using Jellyfin.Plugin.JellyfinEnhanced.Model.Jellyseerr;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Configuration;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests;

/// <summary>
/// The Seerr parental gate reads a title's certification the way Jellyfin's TMDB providers fill an
/// item's rating: the server's metadata country first, then the US one
/// (TmdbMovieProvider), and for a series the first listed after that (TmdbSeriesProvider). It is
/// scored in the server's country first, as Jellyfin scores the rating it stores. A title with none
/// is unrated, allowed unless the user blocks unrated items of its kind.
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
        public Dictionary<string, string> Details { get; } = new(StringComparer.Ordinal);
        public List<HttpMethod> Methods { get; } = new();
        public IntegrationTransport Transport { get; }
        public JellyfinEnhancedController Controller { get; }

        public Lab(bool blockUnrated, string country = "DE")
        {
            JellyfinEnhancedController.ClearAllSeerrCachesOnConfigChange();
            var config = Plugin.Plugin.Configuration;
            config.JellyseerrEnabled = true;
            config.JellyseerrAutoImportUsers = false;
            config.JellyseerrUrls = "http://private-seerr.invalid";
            config.JellyseerrApiKey = "test-secret";
            config.SpoilerAutoEnableOnSeerrRequest = false;
            if (blockUnrated) Kid.SetPreference(PreferenceKind.BlockUnratedItems, new[] { UnratedItem.Movie, UnratedItem.Series });
            Transport = new IntegrationTransport((request, _) =>
            {
                var path = request.RequestUri!.AbsolutePath;
                lock (Methods) Methods.Add(request.Method);
                if (path == "/api/v1/user") return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] {
                    new { id = 27, jellyfinUserId = Kid.Id.ToString("N"), permissions = (int)JellyseerrPermission.REQUEST } } })));
                if (request.Method == HttpMethod.Post) return Task.FromResult(IntegrationTransport.Response("{\"id\":99}"));
                return Task.FromResult(Details.TryGetValue(path, out var body) ? IntegrationTransport.Response(body) : IntegrationTransport.Response("{}", 404));
            });
            var users = Users;
            users.Setup(u => u.GetUserById(Kid.Id)).Returns(Kid);
            var localization = new Mock<ILocalizationManager>();
            localization.Setup(l => l.GetRatingScore(It.IsAny<string>(), It.IsAny<string?>())).Returns((string r, string? c) => Score(r, c));
            var server = new Mock<IServerConfigurationManager>();
            server.Setup(s => s.Configuration).Returns(new ServerConfiguration { MetadataCountryCode = country });
            var filter = new SeerrParentalFilter(Transport, users.Object, localization.Object, server.Object, Plugin.Core.Logger);
            Controller = ApiAssetTests.Controller(Plugin.Core, Transport, users.Object, filter, Plugin.Core.Manager);
            Controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
                new Claim("Jellyfin-UserId", Kid.Id.ToString()), new Claim(ClaimTypes.Role, "User")], "test"));
        }

        public void Dispose() { Transport.Dispose(); JellyfinEnhancedController.ClearAllSeerrCachesOnConfigChange(); Plugin.Dispose(); }
    }

    private static string Movie(int id, params (string Iso, string Cert)[] releases) => JsonSerializer.Serialize(new
    {
        id,
        title = "Film " + id,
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
            id, keywords = Array.Empty<object>(), genres = new[] { new { name = genre } },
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

        // R (US 17) is above the child's limit of 12: Jellyfin stores "R" for this film and hides it.
        Assert.True(Refused(await lab.Controller.GetMovie(501)));
        Assert.True(Refused(await lab.Controller.GetTvShow(601)));
        // ... and refuses the request whichever surface it came from.
        Assert.True(Refused(await lab.Controller.JellyseerrRequest(JsonSerializer.Deserialize<JsonElement>("{\"mediaType\":\"movie\",\"mediaId\":501}"))));
        Assert.DoesNotContain(HttpMethod.Post, lab.Methods);
        // Within the limit through the US rating, and the local rating still wins over the US one.
        Assert.False(Refused(await lab.Controller.GetMovie(502)));
        Assert.False(Refused(await lab.Controller.GetMovie(503)));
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
    public async Task ASeriesWhoseLocalEntryHasNoRatingFollowsEachJellyfinVersion()
    {
        using var lab = new Lab(blockUnrated: false);
        lab.Details["/api/v1/tv/607"] = Series(607, ("DE", null), ("US", "TV-MA"));
        // No country entry, and the US entry, which is also the first listed, has no rating: the
        // series is unrated (both picks are skipped), and the GB "18" after it is never read.
        lab.Details["/api/v1/tv/608"] = Series(608, ("US", null), ("GB", "18"));
        Assert.False(Refused(await lab.Controller.GetTvShow(608)));

        // Jellyfin 12 moves past an entry without a rating to the US one (TV-MA, 17).
        Assert.True(Refused(await lab.Controller.GetTvShow(607)));
    }

    [Fact]
    public async Task ASubScoreLimitAppliesOnlyAtItsOwnScoreLikeJellyfin()
    {
        // Jellyfin compares (score, sub-score) in order, in BaseItem.IsParentalAllowed and in
        // the library query: under a (12, 0) limit the library shows a title scored (10, 1) or (12, 0)
        // and hides one scored (12, 1) or (13, 0).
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
        string Requests(int status, int media) => JsonSerializer.Serialize(new { results = new[] { 1, 2 }.Select(id => new
        {
            id, status, type = "movie", updatedAt = "2026-12-01T10:00:00.000Z", modifiedBy = new { id = 1 },
            media = new { tmdbId = id, mediaType = "movie", status = media },
        }) });
        async Task<int> Count() => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await lab.Controller.GetRequestStatusChanges()).Value).GetProperty("count").GetInt32();
        lab.Details["/api/v1/request"] = Requests(1, 2);
        Assert.Equal(0, await Count());
        lab.Details["/api/v1/request"] = Requests(5, 5);
        Assert.Equal(1, await Count());
        // Seen, then listed again because the limit was lifted: nothing changed, so nothing counts.
        await lab.Controller.MarkRequestStatusChangesSeen();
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
        var keys = TmdbIds(await lab.Controller.GetRequests(userOnly: true, fields: "keys"));
        var full = TmdbIds(await lab.Controller.GetRequests(userOnly: true));
        Assert.Equal(new[] { 502 }, keys);
        Assert.Equal(full, keys);
    }
}
