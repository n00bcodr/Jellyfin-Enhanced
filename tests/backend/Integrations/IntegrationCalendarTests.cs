using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Locking;
using Jellyfin.Plugin.JellyfinEnhanced.Model.Arr;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace JE.Tests;

[Collection("Plugin singleton")]
public class IntegrationCalendarTests
{
    internal sealed class CalendarDatabase : IDbContextFactory<JellyfinDbContext>
    {
        private readonly DbContextOptions<JellyfinDbContext> options = new DbContextOptionsBuilder<JellyfinDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        public JellyfinDbContext CreateDbContext()
        {
            var locking = new Mock<IEntityFrameworkCoreLockingBehavior>();
            locking.Setup(l => l.OnSaveChanges(It.IsAny<JellyfinDbContext>(), It.IsAny<Action>())).Callback<JellyfinDbContext, Action>((_, save) => save());
            return new JellyfinDbContext(options, NullLogger<JellyfinDbContext>.Instance, Mock.Of<IJellyfinDatabaseProvider>(), locking.Object);
        }
        public Task<JellyfinDbContext> CreateDbContextAsync(CancellationToken ct = default) => Task.FromResult(CreateDbContext());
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
        var controller = ApiAssetTests.Controller(f.Core, transport, new CalendarDatabase());
        controller.Request.QueryString = new QueryString("?start=2026-10-01&end=2026-11-01");
        var result = Unpack(await controller.GetCalendarEvents());
        Assert.Equal(0, result.Errors.GetArrayLength());
        var query = Assert.Single(queries);
        Assert.Contains("/api/v3/AiringSchedule/Calendar?from=2026-10-01T00:00:00Z&to=2026-11-02T00:00:00Z", query);
        Assert.Contains("includeRestricted=False", query);
        var events = result.Events.OrderBy(e => e.EpisodeNumber).ToList();
        Assert.Equal(new int?[] { 41, 42 }, events.Select(e => e.ShokoEpisodeId));
        Assert.Equal("Same anime", events[0].Title);
        Assert.Equal("Episode 1 - Title 1", events[0].Subtitle);
        Assert.StartsWith("2026-10-10T00:00:00", events[0].ReleaseDate);
        Assert.StartsWith("2026-10-10T15:30:00", events[1].ReleaseDate);
        Assert.False(events[0].HasFile);
        Assert.True(events[1].HasFile);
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
        var controller = ApiAssetTests.Controller(f.Core, transport, new CalendarDatabase());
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
    public async Task BrokenShokoPreservesOtherProviderEvents(int status, string body, string error)
    {
        using var f = new ApiPluginFixture(); Configure(f);
        f.Plugin.Configuration.SonarrUrl = "http://127.0.0.1/sonarr";
        f.Plugin.Configuration.SonarrApiKey = "arr-secret";
        using var transport = Shoko5Transport((request, _) => Task.FromResult(request.RequestUri!.AbsolutePath.Contains("/shoko/") ? IntegrationTransport.Response(body, status) : IntegrationTransport.Response("[{\"airDateUtc\":\"2026-10-10\",\"title\":\"Episode\",\"series\":{\"title\":\"Unaffected series\"}}]")));
        var controller = ApiAssetTests.Controller(f.Core, transport);
        var result = Unpack(await controller.GetCalendarEvents());
        Assert.Equal("Sonarr", Assert.Single(result.Events).Source);
        Assert.Equal("Shoko", result.Errors[0].GetProperty("source").GetString());
        Assert.Contains(error, result.Errors[0].GetProperty("reason").GetString());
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
        var controller = ApiAssetTests.Controller(f.Core, transport, database);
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
        var controller = ApiAssetTests.Controller(f.Core, transport, database, users.Object, library.Object);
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
        var controller = ApiAssetTests.Controller(f.Core, transport, new CalendarDatabase());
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
            var controller = ApiAssetTests.Controller(f.Core, transport, new CalendarDatabase());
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
        var result = Unpack(await ApiAssetTests.Controller(f.Core, transport).GetCalendarEvents());
        Assert.Empty(result.Events);
        Assert.Equal(1, result.Errors.GetArrayLength());
        Assert.Equal(0, transport.Calls);
    }
}
