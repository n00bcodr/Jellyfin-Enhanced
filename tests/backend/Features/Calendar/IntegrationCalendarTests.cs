using Jellyfin.Data;
using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Locking;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Calendar;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace JE.Tests.Features.Calendar;

[Collection("Plugin singleton")]
public class IntegrationCalendarTests
{
    internal sealed class CalendarDatabase : IDbContextFactory<JellyfinDbContext>
    {
        private readonly DbContextOptions<JellyfinDbContext> options = new DbContextOptionsBuilder<JellyfinDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        public int Opened { get; private set; }
        public bool Locked { get; set; }
        public ManualResetEventSlim? Held { get; set; }
        public JellyfinDbContext CreateDbContext()
        {
            Opened++;
            Held?.Wait(Until.Hang);
            if (Locked) throw new InvalidOperationException("database is locked");
            return new JellyfinDbContext(options, NullLogger<JellyfinDbContext>.Instance, SqliteDatabase.SharedProvider, SqliteDatabase.SharedLocking);
        }
        /// <summary>How often the titles of numbers were looked up; what is about users asks for its database in the other way.</summary>
        public int Lookups { get; private set; }
        public Task<JellyfinDbContext> CreateDbContextAsync(CancellationToken ct = default) { Lookups++; return Task.FromResult(CreateDbContext()); }
    }
    // Without a parental filter of its own, a test gets one that finds no limit on its users.
    private static JeCalendarController Calendar(CoreFixture core, params object[] given)
    {
        object[] services = [.. given, Mock.Of<MediaBrowser.Controller.Library.ILibraryManager>()];
        return (JeCalendarController)ApiAssetTests.Controller(typeof(JeCalendarController), core, services.OfType<Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental.SeerrParentalFilter>().Any() ? services
            : [.. services, new Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental.SeerrParentalFilter(Mock.Of<IHttpClientFactory>(), services.OfType<IUserManager>().FirstOrDefault() ?? Mock.Of<IUserManager>(),
                Mock.Of<MediaBrowser.Model.Globalization.ILocalizationManager>(), Mock.Of<MediaBrowser.Controller.Configuration.IServerConfigurationManager>(), core.Logger)]);
    }
    private static (List<ArrItem> Events, JsonElement Errors) Unpack(IActionResult result)
    {
        var root = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value);
        return (JsonSerializer.Deserialize<List<ArrItem>>(root.GetProperty("events"))!, root.GetProperty("errors"));
    }
    private static void Configure(ApiPluginFixture f)
    {
        f.Plugin.Configuration.ShokoUrl = "http://127.0.0.1/shoko";
        f.Plugin.Configuration.ShokoApiKey = "shoko-secret";
        f.Plugin.Configuration.CalendarFilterByLibraryAccess = false;
        f.Plugin.Configuration.CalendarPageEnabled = true;
    }
    private static string Episode(string type, int number, int id) => JsonSerializer.Serialize(new { Type = type, AirDate = "2026-10-10T12:00:00Z", SeriesTitle = "Same anime", Title = "Episode " + number, Number = number, IDs = new { ShokoSeries = 7, ShokoEpisode = id } });

    // A Shoko 5 server answers 404 for the Shoko 6 AiringSchedule route.
    private static IntegrationTransport Shoko5Transport(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> respond)
        => new((request, ct) => request.RequestUri!.AbsolutePath.EndsWith("/api/v3/AiringSchedule/Calendar", StringComparison.Ordinal)
            ? Task.FromResult(IntegrationTransport.Response("{}", 404))
            : respond(request, ct));

    private static object Airing(string type, int number, int id, string time, bool allDay = false, string? movedTo = null, int videos = 0) => new
    {
        Lead = new
        {
            Airing = new { Type = type, Number = number, EpisodeTitle = "Title " + number, Series = new { Title = "Same anime" }, VideoCount = videos, IDs = new { ShokoSeries = 7, ShokoEpisode = id } },
            Time = time, IsAllDay = allDay, MovedTo = movedTo
        }
    };

    [Fact]
    public async Task Shoko6CalendarDaysAreMappedFromTheAiringScheduleRoute()
    {
        using var f = new ApiPluginFixture(); Configure(f);
        var body = JsonSerializer.Serialize(new[] { new { Date = "2026-10-10", Episodes = new[]
        {
            Airing("Episode", 1, 41, "2026-10-10T00:00:00+00:00", allDay: true),
            Airing("Episode", 2, 42, "2026-10-10T15:30:00+00:00", videos: 1),
            Airing("Episode", 3, 43, "2026-10-10T16:00:00+00:00", movedTo: "2026-10-17T16:00:00+00:00"),
            Airing("Special", 1, 44, "2026-10-10T17:00:00+00:00")
        } } });
        var queries = new List<string>();
        using var transport = new IntegrationTransport((request, _) =>
        {
            Assert.Equal("shoko-secret", Assert.Single(request.Headers.GetValues("apikey")));
            queries.Add(request.RequestUri!.AbsolutePath + request.RequestUri.Query);
            return Task.FromResult(IntegrationTransport.Response(body));
        });
        var controller = Calendar(f.Core, transport, new CalendarDatabase());
        controller.Request.QueryString = new QueryString("?start=2026-10-01&end=2026-11-01");
        var result = Unpack(await controller.GetCalendarEvents());
        Assert.Equal(0, result.Errors.GetArrayLength());
        var query = Assert.Single(queries);
        Assert.Contains("/api/v3/AiringSchedule/Calendar?from=2026-10-01T00:00:00Z&to=2026-11-02T00:00:00Z", query);
        Assert.Contains("inCollection=Only", query);
        Assert.Contains("includeRestricted=False", query);
        var events = result.Events.OrderBy(e => e.EpisodeNumber).ToList();
        Assert.Equal(new int?[] { 41, 42 }, events.Select(e => e.ShokoEpisodeId));
        Assert.Equal("Same anime", events[0].Title);
        Assert.Equal("Episode 1 - Title 1", events[0].Subtitle);
        // A whole day is no moment: midnight in London is the evening before in New York.
        Assert.Equal("2026-10-10", events[0].ReleaseDate);
        Assert.StartsWith("2026-10-10T15:30:00", events[1].ReleaseDate);
        Assert.False(events[0].HasFile);
        Assert.True(events[1].HasFile);
    }

    [Fact]
    public async Task AnAirTimeAtMidnightInLondonStaysAMoment()
    {
        using var f = new ApiPluginFixture(); Configure(f);
        var body = JsonSerializer.Serialize(new[] { new { Date = "2026-10-10", Episodes = new[] { Airing("Episode", 1, 41, "2026-10-10T00:00:00+00:00") } } });
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(body)));
        var controller = Calendar(f.Core, transport, new CalendarDatabase());
        controller.Request.QueryString = new QueryString("?start=2026-10-01&end=2026-11-01");
        Assert.StartsWith("2026-10-10T00:00:00", Assert.Single(Unpack(await controller.GetCalendarEvents()).Events).ReleaseDate);
    }

    // Shoko 5 knows days only, whichever way it writes them.
    [Theory]
    [InlineData("2026-10-10")]
    [InlineData("2026-10-10T00:00:00")]
    public async Task Shoko5CalendarEntriesAreDays(string airDate)
    {
        using var f = new ApiPluginFixture(); Configure(f);
        using var transport = Shoko5Transport((_, _) => Task.FromResult(IntegrationTransport.Response("[" + Episode("Episode", 1, 42).Replace("2026-10-10T12:00:00Z", airDate, StringComparison.Ordinal) + "]")));
        var controller = Calendar(f.Core, transport, new CalendarDatabase());
        controller.Request.QueryString = new QueryString("?start=2026-10-01&end=2026-11-01");
        Assert.Equal("2026-10-10", Assert.Single(Unpack(await controller.GetCalendarEvents()).Events).ReleaseDate);
    }

    [Theory]
    [InlineData("Episode")][InlineData("Special")][InlineData("Credits")][InlineData("Trailer")][InlineData("Parody")][InlineData("Other")]
    public async Task EachEpisodeTypeToggleIncludesOnlyItsTypeAndExcludesRestrictedUpstreamEntries(string type)
    {
        using var f = new ApiPluginFixture(); Configure(f);
        var c = f.Plugin.Configuration;
        c.ShokoShowEpisodes = type == "Episode"; c.ShokoShowSpecials = type == "Special";
        c.ShokoShowCredits = type == "Credits"; c.ShokoShowTrailers = type == "Trailer";
        c.ShokoShowParodies = type == "Parody"; c.ShokoShowOther = type == "Other";
        using var transport = Shoko5Transport((request, _) =>
        {
            Assert.Equal("shoko-secret", Assert.Single(request.Headers.GetValues("apikey")));
            Assert.False(request.Headers.Contains("X-Api-Key"));
            Assert.Contains("includeMissing=false&includeRestricted=false", request.RequestUri!.Query);
            Assert.Contains("startDate=2026-10-01&endDate=2026-11-01", request.RequestUri.Query);
            return Task.FromResult(IntegrationTransport.Response("[" + string.Join(",", new[] { "Episode", "Special", "Credits", "Trailer", "Parody", "Other" }.Select((t, i) => Episode(t, i, i + 1))) + "]"));
        });
        var controller = Calendar(f.Core, transport, new CalendarDatabase());
        controller.Request.QueryString = new QueryString("?start=2026-10-01&end=2026-11-01");
        var result = Unpack(await controller.GetCalendarEvents());
        Assert.Equal(type, Assert.Single(result.Events).Subtitle!.Split(' ')[0]);
        Assert.Equal(0, result.Errors.GetArrayLength());
        Assert.Null(result.Events[0].ItemId);
        Assert.Null(result.Events[0].PosterUrl);
    }

    [Theory]
    [InlineData(401, "{}", "authentication failed")]
    [InlineData(500, "{}", "HTTP 500")]
    [InlineData(200, "{", "invalid response")]
    // Something in between answered for Shoko: that is not a calendar without episodes.
    [InlineData(200, "", "invalid response")]
    [InlineData(200, "null", "invalid response")]
    [InlineData(200, "{}", "invalid response")]
    [InlineData(200, "{\"message\":\"busy\"}", "invalid response")]
    public async Task BrokenShokoPreservesOtherProviderEvents(int status, string body, string error)
    {
        using var f = new ApiPluginFixture(); Configure(f);
        f.Plugin.Configuration.SonarrUrl = "http://127.0.0.1/sonarr";
        f.Plugin.Configuration.SonarrApiKey = "arr-secret";
        using var transport = Shoko5Transport((request, _) => Task.FromResult(request.RequestUri!.AbsolutePath.Contains("/shoko/") ? IntegrationTransport.Response(body, status) : IntegrationTransport.Response("[{\"airDateUtc\":\"2026-10-10\",\"title\":\"Episode\",\"series\":{\"title\":\"Unaffected series\"}}]")));
        var controller = Calendar(f.Core, transport);
        controller.ControllerContext.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, "Administrator")], "test"));
        var result = Unpack(await controller.GetCalendarEvents());
        Assert.Equal("Sonarr", Assert.Single(result.Events).Source);
        Assert.Equal("Shoko", result.Errors[0].GetProperty("source").GetString());
        Assert.Contains(error, result.Errors[0].GetProperty("reason").GetString());

        // Anyone else keeps the other sources' releases too, and reads neither Shoko's name nor its answer.
        controller.ControllerContext.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity("test"));
        result = Unpack(await controller.GetCalendarEvents());
        Assert.Equal("Sonarr", Assert.Single(result.Events).Source);
        Assert.Equal("sources_unavailable", Assert.Single(result.Errors.EnumerateArray()).GetProperty("code").GetString());
        Assert.DoesNotContain("Shoko", result.Errors.GetRawText());
        Assert.DoesNotContain(error, result.Errors.GetRawText());
    }

    [Fact]
    public async Task ShokofinMappingResolvesSeriesAndEpisodeAndRetainsSonarrDuplicate()
    {
        using var f = new ApiPluginFixture(); Configure(f);
        f.Plugin.Configuration.SonarrUrl = "http://127.0.0.1/sonarr";
        f.Plugin.Configuration.SonarrApiKey = "arr-secret";
        var database = new CalendarDatabase();
        var seriesId = Guid.NewGuid(); var episodeId = Guid.NewGuid();
        using (var db = database.CreateDbContext())
        {
            db.BaseItemProviders.AddRange(new BaseItemProvider { Item = null!, ItemId = seriesId, ProviderId = "Shoko Series", ProviderValue = "7" }, new BaseItemProvider { Item = null!, ItemId = episodeId, ProviderId = "Shoko Episode", ProviderValue = "42" });
            db.SaveChanges();
        }
        using var transport = Shoko5Transport((request, _) => Task.FromResult(IntegrationTransport.Response(request.RequestUri!.AbsolutePath.Contains("/shoko/") ? "[" + Episode("Episode", 1, 42) + "]" : "[{\"airDateUtc\":\"2026-10-10T12:00:00Z\",\"title\":\"Episode 1\",\"episodeNumber\":1,\"series\":{\"title\":\"Same anime\"}}]")));
        var controller = Calendar(f.Core, transport, database);
        var result = Unpack(await controller.GetCalendarEvents());
        Assert.Equal(2, result.Events.Count);
        var shoko = Assert.Single(result.Events, e => e.Source == "Shoko");
        Assert.Equal(seriesId, shoko.ItemId);
        Assert.Equal(episodeId, shoko.ItemEpisodeId);
        Assert.Single(result.Events, e => e.Source == "Sonarr");
    }

    [Theory]
    [InlineData(true)][InlineData(false)]
    public async Task LibraryAccessFilterHidesMappedAnimeFromRestrictedUser(bool allowed)
    {
        using var f = new ApiPluginFixture(); Configure(f);
        f.Plugin.Configuration.CalendarFilterByLibraryAccess = true;
        var database = new CalendarDatabase();
        var seriesId = Guid.NewGuid();
        using (var db = database.CreateDbContext())
        {
            db.BaseItemProviders.Add(new BaseItemProvider { Item = null!, ItemId = seriesId, ProviderId = "Shoko Series", ProviderValue = "7" });
            db.SaveChanges();
        }
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(user.Id)).Returns(user);
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemById<BaseItem>(seriesId, user)).Returns(allowed ? new MediaBrowser.Controller.Entities.TV.Series { Id = seriesId } : null);
        using var transport = Shoko5Transport((_, _) => Task.FromResult(IntegrationTransport.Response("[" + Episode("Episode", 1, 42) + "]")));
        var controller = Calendar(f.Core, transport, database, users.Object, library.Object);
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", user.Id.ToString())], "test"));
        var result = Unpack(await controller.GetCalendarEvents());
        Assert.Equal(allowed ? 1 : 0, result.Events.Count);
    }

    [Fact]
    public async Task ThreeSourcesMergeAndMalformedDatesAreSkipped()
    {
        using var f = new ApiPluginFixture(); Configure(f);
        f.Plugin.Configuration.SonarrUrl = "http://127.0.0.1/sonarr";
        f.Plugin.Configuration.SonarrApiKey = "arr-secret";
        f.Plugin.Configuration.RadarrUrl = "http://127.0.0.1/radarr";
        f.Plugin.Configuration.RadarrApiKey = "arr-secret";
        using var transport = Shoko5Transport((request, _) => Task.FromResult(IntegrationTransport.Response(
            request.RequestUri!.AbsolutePath.Contains("/shoko/") ? "[" + Episode("Episode", 1, 42) + ",{\"Type\":\"Episode\",\"AirDate\":\"invalid\"}]" :
            request.RequestUri.AbsolutePath.Contains("/radarr/") ? "[{\"id\":1,\"title\":\"Movie\",\"digitalRelease\":\"2026-10-10\"}]" :
            "[{\"airDateUtc\":\"2026-10-10\",\"series\":{\"title\":\"TV\"}}]")));
        var controller = Calendar(f.Core, transport, new CalendarDatabase());
        controller.Request.QueryString = new QueryString("?start=2026-10-01&end=2026-11-01");
        var result = Unpack(await controller.GetCalendarEvents());
        Assert.Equal(new[] { "Radarr", "Shoko", "Sonarr" }, result.Events.Select(e => e.Source).OrderBy(x => x));
        Assert.Equal(0, result.Errors.GetArrayLength());
        // Sonarr, Radarr, the Shoko 6 probe and the Shoko 5 fallback.
        Assert.Equal(4, transport.Calls);
    }

    [Fact]
    public async Task RangeIsParsedAndSentAsGregorianDatesUnderNonGregorianCulture()
    {
        using var f = new ApiPluginFixture(); Configure(f);
        f.Plugin.Configuration.SonarrUrl = "http://127.0.0.1/sonarr";
        f.Plugin.Configuration.SonarrApiKey = "arr-secret";
        f.Plugin.Configuration.RadarrUrl = "http://127.0.0.1/radarr";
        f.Plugin.Configuration.RadarrApiKey = "arr-secret";
        var queries = new List<string>();
        using var transport = Shoko5Transport((request, _) =>
        {
            lock (queries) queries.Add(request.RequestUri!.AbsolutePath + request.RequestUri.Query);
            return Task.FromResult(IntegrationTransport.Response(
                request.RequestUri!.AbsolutePath.Contains("/shoko/") ? "[" + Episode("Episode", 1, 42) + "]" :
                request.RequestUri.AbsolutePath.Contains("/radarr/") ? "[{\"id\":1,\"title\":\"Movie\",\"digitalRelease\":\"2026-10-10\"}]" :
                "[{\"airDateUtc\":\"2026-10-10\",\"series\":{\"title\":\"TV\"}}]"));
        });
        var old = CultureInfo.CurrentCulture;
        try
        {
            // th-TH uses the Buddhist calendar: culture-sensitive parsing reads 2026 as a Buddhist year.
            CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo("th-TH");
            var controller = Calendar(f.Core, transport, new CalendarDatabase());
            controller.Request.QueryString = new QueryString("?start=2026-10-01&end=2026-11-01");
            var result = Unpack(await controller.GetCalendarEvents());
            Assert.Equal(new[] { "Radarr", "Shoko", "Sonarr" }, result.Events.Select(e => e.Source).OrderBy(x => x));
            Assert.Equal(0, result.Errors.GetArrayLength());
        }
        finally { CultureInfo.CurrentCulture = old; }
        Assert.Contains(queries, q => q.Contains("/shoko/") && q.Contains("startDate=2026-10-01&endDate=2026-11-01"));
        Assert.Contains(queries, q => q.Contains("/sonarr/") && q.Contains("start=2026-10-01T00"));
    }

    [Theory]
    [InlineData(true)][InlineData(false)]
    public async Task PartialConfigurationReturnsErrorWithoutSendingRequest(bool urlOnly)
    {
        using var f = new ApiPluginFixture(); Configure(f);
        if (urlOnly) f.Plugin.Configuration.ShokoApiKey = ""; else f.Plugin.Configuration.ShokoUrl = "";
        using var transport = new IntegrationTransport((_, _) => throw new InvalidOperationException("Must not fetch partial configuration"));
        var result = Unpack(await Calendar(f.Core, transport).GetCalendarEvents());
        Assert.Empty(result.Events);
        Assert.Equal(1, result.Errors.GetArrayLength());
        Assert.Equal(0, transport.Calls);
    }

    // Two upcoming movies, neither in the library yet, from one Radarr root folder; Seerr answers the
    // caller's own requests (TMDB 2 only) and each title's certification (1 is R, 2 is PG).
    private sealed class UpcomingMovies : IDisposable
    {
        public ApiPluginFixture F { get; } = new();
        public User Caller { get; } = new("viewer", "default", "default") { Id = Guid.NewGuid() };
        public bool SeerrFails { get; set; }
        public bool RadarrFails { get; set; }
        public int RadarrReads;
        /// <summary>Radarr's answer to a request instead of the usual one.</summary>
        public Func<HttpRequestMessage, Task<HttpResponseMessage>>? Radarr { get; set; }
        /// <summary>One more film, with the id 0 an arr sends for a title it cannot number.</summary>
        public bool AddUnnumbered { get; set; }
        public IntegrationTransport Transport { get; }
        public UpcomingMovies()
        {
            Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr.SeerrCaches.ClearAllSeerrCachesOnConfigChange();
            var c = F.Plugin.Configuration;
            c.CalendarPageEnabled = true;
            c.CalendarFilterByLibraryAccess = false;
            c.RadarrUrl = "http://127.0.0.1/radarr";
            c.RadarrApiKey = "arr-secret";
            c.JellyseerrEnabled = true;
            c.JellyseerrAutoImportUsers = false;
            c.JellyseerrUrls = "http://127.0.0.1/seerr";
            c.JellyseerrApiKey = "seerr-secret";
            Transport = new IntegrationTransport((request, _) =>
            {
                var path = request.RequestUri!.AbsolutePath;
                if (path.StartsWith("/radarr/")) Interlocked.Increment(ref RadarrReads);
                if (path.StartsWith("/radarr/") && Radarr != null) return Radarr(request);
                if (path.StartsWith("/radarr/") && RadarrFails) return Task.FromResult(IntegrationTransport.Response("{}", 500));
                if (path.StartsWith("/radarr/"))
                    return Task.FromResult(IntegrationTransport.Response("[{\"id\":1,\"title\":\"Rated R\",\"tmdbId\":1,\"digitalRelease\":\"2026-10-10\",\"path\":\"/movies/Rated R\"},"
                        + "{\"id\":2,\"title\":\"Rated PG\",\"tmdbId\":2,\"digitalRelease\":\"2026-10-11\",\"path\":\"/movies/Rated PG\"}"
                        + (AddUnnumbered ? ",{\"id\":3,\"title\":\"Unnumbered\",\"tmdbId\":0,\"digitalRelease\":\"2026-10-12\",\"path\":\"/movies/Unnumbered\"}]" : "]")));
                if (SeerrFails) return Task.FromResult(IntegrationTransport.Response("{}", 500));
                if (path == "/seerr/api/v1/user")
                    return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { new { id = 27, jellyfinUserId = Caller.Id.ToString("N"), permissions = 32 } } })));
                if (path == "/seerr/api/v1/request")
                {
                    Assert.Contains("requestedBy=27", request.RequestUri.Query);
                    return Task.FromResult(IntegrationTransport.Response("{\"pageInfo\":{\"pages\":1,\"results\":1},\"results\":[{\"type\":\"movie\",\"media\":{\"tmdbId\":2,\"mediaType\":\"movie\"},\"requestedBy\":{\"id\":27}}]}"));
                }
                var cert = path.EndsWith("/movie/1") ? "R" : "PG";
                return Task.FromResult(IntegrationTransport.Response("{\"adult\":false,\"releases\":{\"results\":[{\"iso_3166_1\":\"US\",\"release_dates\":[{\"type\":3,\"certification\":\"" + cert + "\"}]}]}}"));
            });
        }
        public async Task<IActionResult> Get(bool admin = false, string query = "")
        {
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(Caller.Id)).Returns(Caller);
            var localization = new Mock<MediaBrowser.Model.Globalization.ILocalizationManager>();
            localization.Setup(l => l.GetRatingScore("R", It.IsAny<string>())).Returns(new MediaBrowser.Model.Entities.ParentalRatingScore(17, null));
            localization.Setup(l => l.GetRatingScore("PG", It.IsAny<string>())).Returns(new MediaBrowser.Model.Entities.ParentalRatingScore(10, null));
            var serverConfig = new Mock<MediaBrowser.Controller.Configuration.IServerConfigurationManager>();
            serverConfig.Setup(s => s.Configuration).Returns(new MediaBrowser.Model.Configuration.ServerConfiguration { MetadataCountryCode = "US" });
            var parental = new Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental.SeerrParentalFilter(Transport, users.Object, localization.Object, serverConfig.Object, F.Core.Logger);
            var controller = Calendar(F.Core, Transport, new CalendarDatabase(), users.Object, new Mock<ILibraryManager>().Object, parental);
            controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", Caller.Id.ToString()), new Claim(ClaimTypes.Role, admin ? "Administrator" : "User")], "test"));
            controller.Request.QueryString = new QueryString("?start=2026-10-01&end=2026-11-01" + query);
            return await controller.GetCalendarEvents();
        }
        public static List<int?> TmdbIds(IActionResult result) => Unpack(result).Events.Select(e => e.TmdbId).Order().ToList();
        public void Dispose() { Transport.Dispose(); Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr.SeerrCaches.ClearAllSeerrCachesOnConfigChange(); F.Dispose(); }
    }

    // A month is read from Radarr once for everybody and kept for a minute; what each caller may see of it, and what is
    // worked out for them, stays their own.
    [Fact]
    public async Task AMonthIsReadOnceForEverybodyAndFilteredForEach()
    {
        using var m = new UpcomingMovies();
        m.Caller.MaxParentalRatingScore = 13;
        Assert.Equal(new int?[] { 2 }, UpcomingMovies.TmdbIds(await m.Get()));
        Assert.Equal(new int?[] { 1, 2 }, UpcomingMovies.TmdbIds(await m.Get(admin: true)));
        Assert.Equal(new int?[] { 2 }, UpcomingMovies.TmdbIds(await m.Get()));
        Assert.Equal(1, m.RadarrReads);
    }

    // The key is saved while Radarr still answers the old one: whoever asks after the save waits for no old answer, and the
    // old one that arrives late is kept for nobody.
    [Fact]
    public async Task AMonthAskedForWithTheOldKeyIsNotShownAfterTheSave()
    {
        using var m = new UpcomingMovies();
        var late = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        m.Radarr = async request =>
        {
            var old = request.Headers.GetValues("X-Api-Key").Single() == "arr-secret";
            if (old) await late.Task;
            return IntegrationTransport.Response("[{\"id\":1,\"title\":\"A film\",\"tmdbId\":" + (old ? 8 : 9) + ",\"digitalRelease\":\"2026-10-10\",\"path\":\"/movies/A film\"}]");
        };
        var before = m.Get(admin: true);
        await Until.True(() => m.RadarrReads == 1, "Radarr is asked with the old key");
        Assert.True(m.F.Plugin.UpdateConfiguration(stored => { stored.RadarrApiKey = "new-secret"; return stored; }));

        Assert.Equal(new int?[] { 9 }, UpcomingMovies.TmdbIds(await m.Get(admin: true)));
        late.SetResult();
        await before;
        Assert.Equal(new int?[] { 9 }, UpcomingMovies.TmdbIds(await m.Get(admin: true)));
        Assert.Equal(2, m.RadarrReads);

        // A save of anything else reads nothing again.
        m.F.Plugin.UpdateConfiguration(stored => { stored.ToastDuration++; return stored; });
        Assert.Equal(new int?[] { 9 }, UpcomingMovies.TmdbIds(await m.Get(admin: true)));
        Assert.Equal(2, m.RadarrReads);
    }

    [Fact]
    public async Task WhatIsWorkedOutForOneCallerDoesNotReachTheNext()
    {
        using var m = new UpcomingMovies();
        foreach (var item in Unpack(await m.Get(admin: true)).Events) { item.ItemId = Guid.NewGuid(); item.Overview = "theirs"; }
        Assert.All(Unpack(await m.Get(admin: true)).Events, item => Assert.Equal((null, null), (item.ItemId, item.Overview)));
        Assert.Equal(1, m.RadarrReads);
    }

    // A page that opens shows the last releases until the current ones are there; each caller still sees only theirs.
    [Fact]
    public async Task APageThatOpensGetsTheLastReleasesMarkedAsOlder()
    {
        static bool Older(IActionResult result) => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value).GetProperty("older").GetBoolean();
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr.SharedReads.Clock = clock;
        try
        {
            using var m = new UpcomingMovies();
            await m.Get(admin: true);
            clock.Advance(TimeSpan.FromHours(35)); // the next evening
            m.Caller.MaxParentalRatingScore = 13;
            var shown = await m.Get(query: "&last=true");
            Assert.True(Older(shown));
            Assert.Equal(new int?[] { 2 }, UpcomingMovies.TmdbIds(shown));
            Assert.False(Older(await m.Get(admin: true)));
            Assert.Equal(2, m.RadarrReads);
            Assert.False(Older(await m.Get(query: "&last=true")));

            // What a Radarr that failed left out is not shown again later.
            m.RadarrFails = true;
            await m.Get(admin: true, "&anew=true");
            m.RadarrFails = false;
            clock.Advance(TimeSpan.FromMinutes(1));
            shown = await m.Get(admin: true, "&last=true");
            Assert.Equal((false, 2), (Older(shown), UpcomingMovies.TmdbIds(shown).Count));
        }
        finally { Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr.SharedReads.Clock = TimeProvider.System; }
    }

    // Sonarr answers an add before it has read the new series in: what the calendar hears in that time is not kept a minute.
    [Fact]
    public async Task RightAfterAnAdditionTheReleasesAreAskedForAgainSoon()
    {
        static bool Settling(IActionResult result) => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value).GetProperty("settling").GetBoolean();
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch.AddDays(1));
        Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr.SharedReads.Clock = clock;
        try
        {
            using var m = new UpcomingMovies();
            Assert.False(Settling(await m.Get(admin: true)));
            Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr.SeerrCaches.InvalidateArrReleases();
            var early = await m.Get(admin: true);
            Assert.Equal((true, 2, 2), (Settling(early), UpcomingMovies.TmdbIds(early).Count, m.RadarrReads));
            m.AddUnnumbered = true;
            clock.Advance(TimeSpan.FromSeconds(5));
            Assert.Equal(3, Unpack(await m.Get(admin: true)).Events.Count);

            // What was heard in the first minute is not given in the third.
            clock.Advance(TimeSpan.FromSeconds(54));
            await m.Get(admin: true);
            m.AddUnnumbered = false;
            clock.Advance(TimeSpan.FromSeconds(61));
            var later = await m.Get(admin: true);
            Assert.Equal((false, 2), (Settling(later), Unpack(later).Events.Count));
        }
        finally
        {
            Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr.SharedReads.Clock = TimeProvider.System;
            Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr.ArrReads.Clear();
        }
    }

    // "Try again" on the page, and a Radarr that failed: both are asked again.
    [Fact]
    public async Task AskedAnewAndAfterAFailureRadarrIsReadAgain()
    {
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr.SharedReads.Clock = clock;
        try
        {
            using var m = new UpcomingMovies();
            await m.Get(admin: true);
            m.RadarrFails = true;
            var failed = Unpack(await m.Get(admin: true, "&anew=true"));
            Assert.Equal((0, 1), (failed.Events.Count(), failed.Errors.GetArrayLength()));
            Assert.Equal(2, m.RadarrReads);
            m.RadarrFails = false;
            clock.Advance(TimeSpan.FromSeconds(5));
            Assert.Equal(new int?[] { 1, 2 }, UpcomingMovies.TmdbIds(await m.Get(admin: true)));
            Assert.Equal(3, m.RadarrReads);
        }
        finally { Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr.SharedReads.Clock = TimeProvider.System; }
    }

    [Theory]
    [InlineData(false)][InlineData(true)]
    public async Task CalendarPageOffAnswersOnlyAdministrators(bool admin)
    {
        using var m = new UpcomingMovies();
        m.F.Plugin.Configuration.CalendarPageEnabled = false;
        var result = await m.Get(admin);
        if (admin) Assert.Equal(new int?[] { 1, 2 }, UpcomingMovies.TmdbIds(result));
        else Assert.IsType<NotFoundResult>(result);
    }

    [Theory]
    [InlineData(false, false, false)][InlineData(true, false, true)][InlineData(false, true, true)]
    public async Task UpcomingTitleFromAnUnknownRootFolderIsShownOnlyToCallersWhoSeeEveryLibrary(bool allFolders, bool admin, bool shown)
    {
        using var m = new UpcomingMovies();
        m.F.Plugin.Configuration.CalendarFilterByLibraryAccess = true;
        m.Caller.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, allFolders);
        m.Caller.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.IsAdministrator, admin);
        Assert.Equal(shown ? new int?[] { 1, 2 } : Array.Empty<int?>(), UpcomingMovies.TmdbIds(await m.Get(admin)));
    }

    // As in Jellyfin, a list of blocked libraries counts before access to all of them: whose folder it is, nobody can say here.
    [Theory]
    [InlineData(false, false)][InlineData(true, true)]
    public async Task UpcomingTitleFromAnUnknownRootFolderIsHiddenFromSomebodyWithABlockedLibraryAndAccessToAllFolders(bool admin, bool shown)
    {
        using var m = new UpcomingMovies();
        m.F.Plugin.Configuration.CalendarFilterByLibraryAccess = true;
        m.Caller.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, true);
        m.Caller.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.IsAdministrator, admin);
        m.Caller.SetPreference(Jellyfin.Database.Implementations.Enums.PreferenceKind.BlockedMediaFolders, [Guid.NewGuid()]);
        Assert.Equal(shown ? new int?[] { 1, 2 } : Array.Empty<int?>(), UpcomingMovies.TmdbIds(await m.Get(admin)));
    }

    [Theory]
    [InlineData(false, false)][InlineData(true, false)][InlineData(false, true)]
    public async Task ParentalLimitHidesUpcomingTitlesAboveItAndTitlesThatCannotBeChecked(bool seerrFails, bool admin)
    {
        using var m = new UpcomingMovies { SeerrFails = seerrFails };
        m.Caller.MaxParentalRatingScore = 10;
        m.Caller.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.IsAdministrator, admin);
        var expected = admin ? new int?[] { 1, 2 } : seerrFails ? Array.Empty<int?>() : new int?[] { 2 };
        Assert.Equal(expected, UpcomingMovies.TmdbIds(await m.Get(admin)));
    }

    // Id 0 is no id: Seerr must not be asked about "title 0", and the answer says why something is missing.
    [Theory]
    [InlineData(10, false)][InlineData(10, true)][InlineData(null, false)]
    public async Task ATitleWithTheIdZeroIsHiddenFromALimitedCallerAndTheCalendarSaysSo(int? limit, bool admin)
    {
        using var m = new UpcomingMovies { AddUnnumbered = true };
        m.Caller.MaxParentalRatingScore = limit;
        var result = await m.Get(admin);
        var limited = limit != null && !admin;
        Assert.Equal(limited ? new int?[] { 2 } : [0, 1, 2], UpcomingMovies.TmdbIds(result));
        Assert.Equal(limited ? ["titles_unchecked"] : [], Unpack(result).Errors.EnumerateArray().Select(e => e.GetProperty("code").GetString()));
    }

    [Theory]
    [InlineData(false, false)][InlineData(true, false)][InlineData(false, true)]
    public async Task ForceOnlyRequestedLeavesNonAdministratorsOnlyTheirOwnRequests(bool seerrFails, bool admin)
    {
        using var m = new UpcomingMovies { SeerrFails = seerrFails };
        m.F.Plugin.Configuration.CalendarForceOnlyRequested = true;
        var result = await m.Get(admin);
        var expected = admin ? new int?[] { 1, 2 } : seerrFails ? Array.Empty<int?>() : new int?[] { 2 };
        Assert.Equal(expected, UpcomingMovies.TmdbIds(result));
        // A failed lookup is reported, not shown as "nothing requested".
        Assert.Equal(seerrFails && !admin ? 1 : 0, Unpack(result).Errors.GetArrayLength());
    }
}
