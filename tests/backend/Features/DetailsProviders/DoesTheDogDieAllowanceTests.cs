using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests.Features.DetailsProviders;

/// <summary>
/// The administrator's DoesTheDogDie key has a small monthly allowance. Lookups stop near its end and start again when
/// the number they stopped for no longer counts; no account can use it up alone; and a refresh that fails keeps the
/// warnings on record.
/// </summary>
[Collection("Plugin singleton")]
public class DoesTheDogDieAllowanceTests
{
    private static readonly DateTimeOffset MidDecember = new(2026, 12, 15, 12, 0, 0, TimeSpan.Zero);

    private sealed class Lab : IDisposable
    {
        public ApiPluginFixture Plugin { get; } = new();
        public VirtualClock Clock { get; }
        public List<string> Requests { get; } = new();
        /// <summary>What each key has left this month, as its response headers say.</summary>
        public Dictionary<string, int> Remaining { get; } = new() { ["first-key"] = 900, ["second-key"] = 900 };
        public int Status { get; set; } = 200;
        public TimeSpan? RetryAfter { get; set; }
        private readonly IntegrationTransport transport;
        private readonly DoesTheDogDieService service;
        private readonly JeDetailsProvidersController controller;

        public Lab(DateTimeOffset? now = null, DddCacheDiskFormat? stored = null)
        {
            Clock = new VirtualClock(now ?? MidDecember);
            Plugin.Plugin.Configuration.DoesTheDogDieEnabled = true;
            Plugin.Plugin.Configuration.DoesTheDogDieApiKey = "first-key";
            if (stored != null)
            {
                Directory.CreateDirectory(Plugin.Core.ConfigRoot);
                File.WriteAllText(CacheFile, JsonSerializer.Serialize(stored));
            }

            transport = new IntegrationTransport((request, _) =>
            {
                Requests.Add(request.RequestUri!.PathAndQuery);
                var key = request.Headers.GetValues("X-API-KEY").Single();
                var response = Status != 200 ? IntegrationTransport.Response("{}", Status)
                    : request.RequestUri.AbsolutePath.EndsWith("/items", StringComparison.Ordinal) ? IntegrationTransport.Response("[{\"id\":7,\"itemTypeId\":15,\"itemTypeName\":\"Movie\"}]")
                    : request.RequestUri.AbsolutePath.EndsWith("/items/7", StringComparison.Ordinal) ? IntegrationTransport.Response("{\"name\":\"Film\",\"topicItemStats\":[{\"topicId\":1,\"topicName\":\"a dog dies\",\"yesSum\":9,\"noSum\":1}]}")
                    : IntegrationTransport.Response("{}", 500);
                response.Headers.Add("x-ratelimit-remaining-month", Remaining[key].ToString());
                response.Headers.Add("x-ratelimit-limit-month", "1000");
                if (RetryAfter is { } wait) response.Headers.RetryAfter = new(wait);
                return Task.FromResult(response);
            });
            service = new DoesTheDogDieService(transport, Plugin.Core.Paths.Object, Plugin.Core.Logger) { Clock = Clock };
            controller = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), Plugin.Core, transport, service, Plugin.Core.Manager);
        }

        private string CacheFile => Path.Combine(Plugin.Core.ConfigRoot, "ddd-cache.json");

        public async Task<JsonElement> Ask(int tmdbId, Guid? user = null)
        {
            SignIn(user ?? Guid.NewGuid(), "User");
            return Body(await controller.GetDoesTheDogDie("movie", tmdbId.ToString(), default));
        }

        public async Task<JsonElement> Usage(bool refresh)
        {
            SignIn(Guid.NewGuid(), "Administrator");
            return Body(await controller.GetDoesTheDogDieUsage(refresh, default));
        }

        public async Task<int?> Topics(Guid user)
        {
            SignIn(user, "User");
            return Assert.IsAssignableFrom<ObjectResult>(await controller.GetDoesTheDogDieTopics(default)).StatusCode;
        }

        /// <summary>Stops the service and reads what it wrote.</summary>
        public Dictionary<string, DddCacheEntry> Saved()
        {
            service.Dispose();
            return JsonSerializer.Deserialize<DddCacheDiskFormat>(File.ReadAllText(CacheFile))!.Items;
        }

        private void SignIn(Guid user, string role) => controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
            new Claim("Jellyfin-UserId", user.ToString()), new Claim(ClaimTypes.Role, role)], "test"));

        private static JsonElement Body(IActionResult answer) =>
            JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(answer).Value));

        public void Dispose() { service.Dispose(); transport.Dispose(); Plugin.Dispose(); }
    }

    [Fact]
    public async Task A_failure_belongs_to_the_key_it_was_asked_with()
    {
        using var lab = new Lab { Status = 401 };
        Assert.False(Found(await lab.Ask(1)));
        lab.Clock.Advance(TimeSpan.FromMinutes(1));
        lab.Requests.Clear();
        Assert.False(Found(await lab.Ask(1)));
        Assert.Empty(lab.Requests); // the same key is not asked with again yet

        lab.Plugin.Plugin.Configuration.DoesTheDogDieApiKey = "second-key";
        lab.Status = 200;
        Assert.True(Found(await lab.Ask(1)));
    }

    // Jellyfin was restarted between the failure and the new key, and nobody opened a page of that kind in between.
    [Fact]
    public async Task A_failure_from_before_a_restart_belongs_to_the_former_key_too()
    {
        var failed = new DddCacheEntry { Confirmed = false, FetchedAtUnixMs = MidDecember.AddMinutes(-5).ToUnixTimeMilliseconds() };
        using var lab = new Lab(stored: new DddCacheDiskFormat { SchemaVersion = 1, Items = new() { ["movie-1"] = failed } });
        lab.Plugin.Plugin.Configuration.DoesTheDogDieApiKey = "second-key";
        Assert.True(Found(await lab.Ask(1)));
    }

    private static bool Found(JsonElement answer) => answer.GetProperty("Found").GetBoolean();

    private static async Task<Lab> OutOfRequests()
    {
        var lab = new Lab();
        lab.Remaining["first-key"] = 100;
        await lab.Ask(1);
        lab.Requests.Clear();
        Assert.False(Found(await lab.Ask(2)));
        Assert.Empty(lab.Requests);
        return lab;
    }

    [Fact]
    public async Task LookupsStoppedForTheMonthStartAgainInTheNextMonth()
    {
        using var lab = await OutOfRequests();
        lab.Clock.Advance(new DateTimeOffset(2027, 1, 1, 0, 0, 0, TimeSpan.Zero) - MidDecember);
        lab.Remaining["first-key"] = 1000;

        Assert.Equal(JsonValueKind.Null, (await lab.Usage(refresh: false)).GetProperty("RemainingMonth").ValueKind);
        Assert.True(Found(await lab.Ask(3)));
        Assert.Equal(1000, (await lab.Usage(refresh: false)).GetProperty("RemainingMonth").GetInt32());
    }

    [Fact]
    public async Task LookupsStoppedForOneKeyStartAgainWithAnother()
    {
        using var lab = await OutOfRequests();
        lab.Plugin.Plugin.Configuration.DoesTheDogDieApiKey = "second-key";

        Assert.Equal(JsonValueKind.Null, (await lab.Usage(refresh: false)).GetProperty("RemainingMonth").ValueKind);
        Assert.True(Found(await lab.Ask(3)));
        Assert.Equal(900, (await lab.Usage(refresh: false)).GetProperty("RemainingMonth").GetInt32());
    }

    [Fact]
    public async Task TheAdministratorsRefreshMeasuresTheAllowanceAlsoWhenLookupsAreStopped()
    {
        using var lab = await OutOfRequests();
        lab.Remaining["first-key"] = 5000;

        Assert.Equal(5000, (await lab.Usage(refresh: true)).GetProperty("RemainingMonth").GetInt32());
        Assert.Single(lab.Requests);
        Assert.True(Found(await lab.Ask(3)));
    }

    [Fact]
    public async Task APauseDoesTheDogDieAskedForAlsoHoldsBackTheAdministratorsRefresh()
    {
        using var lab = new Lab { Status = 429, RetryAfter = TimeSpan.FromMinutes(10) };
        await lab.Ask(1);
        lab.Status = 200;
        lab.RetryAfter = null;
        lab.Requests.Clear();

        await lab.Usage(refresh: true);
        Assert.Empty(lab.Requests);
        lab.Clock.Advance(TimeSpan.FromMinutes(10));
        await lab.Usage(refresh: true);
        Assert.Single(lab.Requests);
    }

    [Fact]
    public async Task OneAccountCannotUseUpTheMonthAndCachedTitlesStayFree()
    {
        using var lab = new Lab();
        var script = Guid.NewGuid();
        for (var day = 0; day < 30; day++)
        {
            for (var id = 1; id <= 60; id++) await lab.Ask(day * 100 + id, script);
            lab.Clock.Advance(TimeSpan.FromDays(1));
        }

        // 100 requests a week, of the free tier's 1,000 a month.
        Assert.InRange(lab.Requests.Count, 1, 500);
        lab.Requests.Clear();

        // Past its share: a title on record is answered, a new one is "not known yet", neither costs a request.
        var blocked = Guid.NewGuid();
        for (var id = 1; id <= 60; id++) await lab.Ask(10_000 + id, blocked);
        lab.Requests.Clear();
        var refused = await lab.Ask(20_000, blocked);
        Assert.False(Found(refused));
        Assert.False(refused.GetProperty("Confirmed").GetBoolean());
        Assert.True(Found(await lab.Ask(10_001, blocked)));
        Assert.Empty(lab.Requests);

        // The refusal is this account's: the title is looked up for the next one.
        Assert.True(Found(await lab.Ask(20_000)));
        Assert.Equal(2, lab.Requests.Count);

        // And it ends with another key, whose month nobody has used.
        lab.Plugin.Plugin.Configuration.DoesTheDogDieApiKey = "second-key";
        Assert.True(Found(await lab.Ask(20_001, blocked)));
    }

    [Fact]
    public async Task ATopicListThatCannotBeReadDoesNotLetOneAccountUseUpTheMonth()
    {
        using var lab = new Lab();
        var script = Guid.NewGuid();
        for (var i = 0; i < 500; i++) Assert.Equal(502, await lab.Topics(script));
        Assert.Equal(502, await lab.Topics(Guid.NewGuid()));
        Assert.Single(lab.Requests);
        lab.Clock.Advance(TimeSpan.FromMinutes(61));
        await lab.Topics(script);
        Assert.Equal(2, lab.Requests.Count);
    }

    [Fact]
    public async Task TitlesOpenedWhileLookupsAreStoppedDoNotUseUpTheAccountsShare()
    {
        using var lab = await OutOfRequests();
        lab.Clock.Advance(TimeSpan.FromDays(14));    // 29 December: the share's seven days reach into January
        var viewer = Guid.NewGuid();
        for (var id = 1; id <= 60; id++) Assert.False(Found(await lab.Ask(1000 + id, viewer)));
        Assert.Empty(lab.Requests);

        lab.Clock.Advance(TimeSpan.FromDays(3));
        lab.Remaining["first-key"] = 1000;
        Assert.True(Found(await lab.Ask(1001, viewer)));
    }

    private static DddCacheEntry Warnings(DateTimeOffset at) => new()
    {
        Found = true, Confirmed = true, ItemId = 7, Name = "Film", FetchedAtUnixMs = at.ToUnixTimeMilliseconds(),
        Topics = [new() { Id = 1, Name = "a dog dies", Yes = 9, No = 1 }],
    };

    [Theory]
    [InlineData(503)]
    [InlineData(429)]
    public async Task AFailedRefreshKeepsTheWarningsOfThisAndOtherTitlesAndIsTriedAgainAnHourLater(int status)
    {
        var stored = new DddCacheDiskFormat
        {
            SchemaVersion = 1,
            Items = new() { ["movie-1"] = Warnings(MidDecember.AddDays(-31)), ["movie-2"] = Warnings(MidDecember.AddDays(-40)) },
        };
        using var lab = new Lab(stored: stored) { Status = status };

        Assert.True(Found(await lab.Ask(1)));
        var asked = lab.Requests.Count;
        Assert.True(Found(await lab.Ask(1)));
        Assert.Equal(asked, lab.Requests.Count);

        lab.Status = 200;
        lab.Clock.Advance(TimeSpan.FromMinutes(61));
        Assert.True(Found(await lab.Ask(1)));
        Assert.Equal(asked + 1, lab.Requests.Count); // the saved item, without the search

        var saved = lab.Saved();
        Assert.Equal(lab.Clock.GetUtcNow().ToUnixTimeMilliseconds(), saved["movie-1"].FetchedAtUnixMs);
        Assert.Equal("a dog dies", Assert.Single(saved["movie-2"].Topics).Name);
    }
}
