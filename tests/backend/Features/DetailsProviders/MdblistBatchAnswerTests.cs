using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Mdblist;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.DetailsProviders;

/// <summary>
/// "A few of my movies never get the Rotten Tomatoes tag, on the poster or the details page (Aliens, Black Hawk Down,
/// The Bourne Ultimatum, Deadpool); Dune: Part Two has every rating on its details page but none on its poster."
/// Rating tags, the fetch task and the tag cache read MDBList through its batch endpoint, the details page through
/// the single-title one. A batch answer is matched back by each element's ids.tmdb; MDBList's batch can leave a
/// requested title out, or return it with an empty ratings array (the documented batch example), while the
/// single-title answer for the same id has every score.
/// </summary>
[Collection("Plugin singleton")]
public sealed class MdblistBatchAnswerTests : IDisposable
{
    // The quarter of a second towards MDBList's next batch.
    private readonly PassedDelays _pacing = new(250);
    public void Dispose() => _pacing.Dispose();

    // Production-shaped MDBList media items (GET /tmdb/movie/{id} and each element of POST /tmdb/movie/).
    private static object Item(string title, int year, long tmdb, string imdb, int tomatoes, bool scored = true) => new
    {
        title, year, type = "movie", score = 84, score_average = 84,
        ids = new { imdb, trakt = tmdb + 1000, tmdb, tvdb = (int?)null, mal = (int?)null },
        ratings = !scored ? Array.Empty<object>() : new object[]
        {
            new { source = "imdb", value = 8.1, score = 81, votes = 700000, url = 90605 },
            new { source = "tomatoes", value = tomatoes, score = tomatoes, votes = 90, url = "/m/" + imdb, fresh = 1 },
            new { source = "popcorn", value = 90, score = 90, votes = 250000, url = (string?)null },
            new { source = "tmdb", value = 78, score = 78, votes = 9000, url = (string?)null },
        },
    };

    private static readonly Dictionary<long, object> Single = new()
    {
        [679] = Item("Aliens", 1986, 679, "tt0090605", 97),
        [855] = Item("Black Hawk Down", 2001, 855, "tt0265086", 77),
        [2503] = Item("The Bourne Ultimatum", 2007, 2503, "tt0440963", 92),
        [293660] = Item("Deadpool", 2016, 293660, "tt1431045", 85),
        [693134] = Item("Dune: Part Two", 2024, 693134, "tt15239678", 92),
    };

    private static IntegrationTransport Mdblist(List<string> calls, Func<long[], IEnumerable<object>> batch) => new(async (request, _) =>
    {
        var path = request.RequestUri!.AbsolutePath;
        if (path == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000,\"rate_limit_reset\":0}");
        lock (calls) calls.Add($"{request.Method} {path}");
        if (request.Method == HttpMethod.Post)
        {
            using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
            var ids = body.RootElement.GetProperty("ids").EnumerateArray().Select(v => v.GetInt64()).ToArray();
            return IntegrationTransport.Response(JsonSerializer.Serialize(batch(ids)));
        }
        var id = long.Parse(path.Split('/').Last());
        return IntegrationTransport.Response(Single.TryGetValue(id, out var item) ? JsonSerializer.Serialize(item) : "{\"response\":false,\"error\":\"Movie not found\"}");
    });

    private static JeDetailsProvidersController DetailsPage(ApiPluginFixture plugin, IntegrationTransport transport, MdblistService service)
    {
        var controller = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), plugin.Core, transport, service);
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
            new Claim("Jellyfin-UserId", Guid.NewGuid().ToString()), new Claim(ClaimTypes.Role, "User")], "test"));
        return controller;
    }

    private static double? DetailsPageTomatoes(OkObjectResult answer)
    {
        var json = JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Serialize(answer.Value));
        return json.GetProperty("Ratings").EnumerateArray().Where(r => r.GetProperty("Source").GetString() == "tomatoes")
            .Select(r => (double?)r.GetProperty("Score").GetDouble()).FirstOrDefault();
    }

    [Fact]
    public async Task ATitleTheBatchAnswerLeavesOutOrReturnsWithoutScoresGetsItsScoresOnPosterAndDetailsPage()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistRatingsEnabled = true;
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var calls = new List<string>();
        // The batch answer has Aliens and Deadpool, leaves Black Hawk Down out and returns The Bourne Ultimatum with
        // "ratings": [] (as MDBList's own batch example does), in an order of its own.
        using var transport = Mdblist(calls, ids => ids.Where(id => id != 855).Reverse()
            .Select(id => id == 2503 ? Item("The Bourne Ultimatum", 2007, 2503, "tt0440963", 92, scored: false) : Single[id]));
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);

        // The poster path: one batch for the page's titles.
        await service.WarmTagRatingsAsync([("movie", "679"), ("movie", "855"), ("movie", "2503"), ("movie", "293660")], default);

        foreach (var (id, tomatoes) in new[] { ("679", 97d), ("855", 77d), ("2503", 92d), ("293660", 85d) })
        {
            Assert.True(service.GetCachedEntry("movie", id) is { Found: true, Confirmed: true }, $"movie {id} has MDBList's answer");
            Assert.Equal(tomatoes, TagSourceRatings.FromMdblist(service.GetCachedEntry("movie", id))?.RtCritic);
        }

        // The details page reads the same answer, without asking MDBList again.
        var callsAfterWarm = calls.Count;
        var details = DetailsPage(plugin, transport, service);
        foreach (var (id, tomatoes) in new[] { ("855", 77d), ("2503", 92d) })
            Assert.Equal(tomatoes, DetailsPageTomatoes(Assert.IsType<OkObjectResult>(await details.GetMdblistRatings("movie", id, default))));
        Assert.Equal(callsAfterWarm, calls.Count);
        Assert.Equal(["POST /tmdb/movie/", "GET /tmdb/movie/855", "GET /tmdb/movie/2503"], calls);
    }

    // A provider id is free text in Jellyfin: one that is no TMDB id must not take the other titles of its batch along.
    [Fact]
    public async Task AnIdThatIsNoTmdbIdDropsOnlyItself()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistRatingsEnabled = true;
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var calls = new List<string>();
        var asked = new List<long>();
        using var transport = Mdblist(calls, ids => { asked.AddRange(ids); return ids.Select(id => Single[id]); });
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        string[] unusable = ["99999999999999999999", "9223372036854775807", "٦٧٩", "0", "-5", "tt0090605", "0679", " 679", ""];

        await service.WarmTagRatingsAsync([.. unusable.Select(id => ("movie", id)), ("movie", "679")], default);
        Assert.Equal([679], asked);
        Assert.Equal(97, TagSourceRatings.FromMdblist(service.GetCachedEntry("movie", "679"))?.RtCritic);
        Assert.All(unusable, id => Assert.Null(service.GetCachedEntry("movie", id)));

        // The fetch task's way in, too.
        var batch = await service.GetMediaBatchWithinReserveAsync("movie", ["855", .. unusable], 0, default);
        Assert.Equal(["855"], batch.Results!.Keys);
        Assert.Equal([679, 855], asked);
        // Nothing left to ask for costs nothing.
        batch = await service.GetMediaBatchWithinReserveAsync("movie", unusable, 0, default);
        Assert.Empty(batch.Results!);
        Assert.Equal(["POST /tmdb/movie/", "POST /tmdb/movie/"], calls);

        var details = DetailsPage(plugin, transport, service);
        foreach (var id in unusable) Assert.IsType<BadRequestObjectResult>(await details.GetMdblistRatings("movie", id, default));
        Assert.Equal(2, calls.Count);
    }

    // A details page asks how many lookups are left before its own. A page of posters that needs many single lookups lets it
    // in between two of them.
    [Fact]
    public async Task SomebodyElseIsServedBetweenTwoLookupsOfABatch()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var single = new[] { new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously), new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously) };
        var reached = single.Select(_ => new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously)).ToArray();
        var lookups = 0;
        using var transport = new IntegrationTransport(async (request, token) =>
        {
            if (request.RequestUri!.AbsolutePath == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000,\"rate_limit_reset\":0}");
            if (request.Method == HttpMethod.Post) return IntegrationTransport.Response("[]");
            var number = Interlocked.Increment(ref lookups) - 1;
            reached[number].SetResult();
            await single[number].Task.WaitAsync(token);
            return IntegrationTransport.Response(JsonSerializer.Serialize(Single[long.Parse(request.RequestUri.AbsolutePath.Split('/').Last())]));
        });
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        var posters = service.WarmTagRatingsAsync([("movie", "679"), ("movie", "855")], default);
        try
        {
            await reached[0].Task.WaitAsync(Until.Hang);
            var left = service.GetAccountStatusAsync(default, forceRefresh: true);
            single[0].SetResult();
            Assert.NotNull(await left.WaitAsync(Until.Hang));
            Assert.False(posters.IsCompleted);
        }
        finally { foreach (var lookup in single) lookup.TrySetResult(); }
        await posters.WaitAsync(Until.Hang);
        Assert.Equal(97, TagSourceRatings.FromMdblist(service.GetCachedEntry("movie", "679"))?.RtCritic);
        Assert.Equal(77, TagSourceRatings.FromMdblist(service.GetCachedEntry("movie", "855"))?.RtCritic);
    }

    // Posters wait two seconds for new scores. Those the batch brought do not wait for the titles it left out.
    [Fact]
    public async Task TheScoresOfABatchAreThereBeforeTheLookupsOfTheTitlesItLeftOut()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var (reached, lookup) = (new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously), new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously));
        using var transport = new IntegrationTransport(async (request, token) =>
        {
            if (request.RequestUri!.AbsolutePath == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000,\"rate_limit_reset\":0}");
            if (request.Method == HttpMethod.Post) return IntegrationTransport.Response(JsonSerializer.Serialize(new[] { Single[293660] }));
            reached.SetResult();
            await lookup.Task.WaitAsync(token);
            return IntegrationTransport.Response(JsonSerializer.Serialize(Single[679]));
        });
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        var posters = service.WarmTagRatingsAsync([("movie", "679"), ("movie", "293660")], default);
        try
        {
            await reached.Task.WaitAsync(Until.Hang);
            Assert.Equal(85, TagSourceRatings.FromMdblist(service.GetCachedEntry("movie", "293660"))?.RtCritic);
            Assert.Null(service.GetCachedEntry("movie", "679"));
        }
        finally { lookup.TrySetResult(); }
        await posters.WaitAsync(Until.Hang);
        Assert.Equal(97, TagSourceRatings.FromMdblist(service.GetCachedEntry("movie", "679"))?.RtCritic);
    }

    // A page has films and series, and somebody opens the next one. Of the films that are looked up one by one none holds up the
    // series, and the next page waits for the one that is on its way only. A page that asks for the same film again neither
    // asks for it twice nor goes on without it.
    [Fact]
    public async Task ALookupOfOneFilmHoldsUpNeitherTheSeriesOfThePageNorTheNextPage()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var (reached, lookup) = (new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously), new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously));
        var calls = new List<string>();
        using var transport = new IntegrationTransport(async (request, token) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000,\"rate_limit_reset\":0}");
            lock (calls) calls.Add($"{request.Method} {path}");
            if (request.Method == HttpMethod.Post)
            {
                using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token));
                var ids = body.RootElement.GetProperty("ids").EnumerateArray().Select(v => v.GetInt64());
                return IntegrationTransport.Response(JsonSerializer.Serialize(ids.Where(id => id is not (679 or 293660)).Select(id => Single[id])));
            }

            reached.TrySetResult();
            await lookup.Task.WaitAsync(token);
            return IntegrationTransport.Response(JsonSerializer.Serialize(Single[long.Parse(path.Split('/').Last())]));
        });
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        double? Tomatoes(string type, string id) => TagSourceRatings.FromMdblist(service.GetCachedEntry(type, id))?.RtCritic;
        var page = service.WarmTagRatingsAsync([("movie", "679"), ("movie", "293660"), ("tv", "855")], default);
        Task? again = null;
        try
        {
            await reached.Task.WaitAsync(Until.Hang);
            Assert.Equal(77, Tomatoes("tv", "855"));

            again = service.WarmTagRatingsAsync([("movie", "679"), ("movie", "2503")], default);
            Assert.False(page.IsCompleted || again.IsCompleted);
        }
        finally { lookup.TrySetResult(); }
        await Task.WhenAll(page, again).WaitAsync(Until.Hang);

        Assert.Equal(97, Tomatoes("movie", "679"));
        Assert.Equal(92, Tomatoes("movie", "2503"));
        Assert.Equal(["POST /tmdb/movie/", "POST /tmdb/show/", "GET /tmdb/movie/679", "POST /tmdb/movie/", "GET /tmdb/movie/293660"], calls);
    }

    // A film whose lookup fails ends the lookups of its own batch. The series of the page are another one.
    [Fact]
    public async Task AFailedLookupOfAFilmLeavesTheSeriesTheirs()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var calls = new List<string>();
        using var transport = new IntegrationTransport((request, _) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path == "/user") return Task.FromResult(IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000,\"rate_limit_reset\":0}"));
            calls.Add($"{request.Method} {path}");
            return Task.FromResult(request.Method == HttpMethod.Post ? IntegrationTransport.Response("[]")
                : path == "/tmdb/movie/679" ? IntegrationTransport.Response("{}", 500) : IntegrationTransport.Response(JsonSerializer.Serialize(Single[855])));
        });
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);

        Assert.True(await service.WarmTagRatingsAsync([("movie", "679"), ("movie", "2503"), ("tv", "855")], default), "MDBList itself did answer");
        Assert.Equal(["POST /tmdb/movie/", "POST /tmdb/show/", "GET /tmdb/movie/679", "GET /tmdb/show/855"], calls);
        Assert.Equal(77, TagSourceRatings.FromMdblist(service.GetCachedEntry("tv", "855"))?.RtCritic);
    }

    // Two pages at once, and the second one begins with another film of the first. Which of the two meets the film whose lookup
    // fails makes no difference to the series they share.
    [Fact]
    public async Task AFailedLookupLeavesTheSeriesTheirsWhenTwoPagesAskAtOnce()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var (reached, lookup) = (new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously), new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously));
        var calls = new List<string>();
        using var transport = new IntegrationTransport(async (request, token) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000,\"rate_limit_reset\":0}");
            lock (calls) calls.Add($"{request.Method} {path}");
            if (request.Method == HttpMethod.Post) return IntegrationTransport.Response("[]");
            if (path == "/tmdb/movie/2503") return IntegrationTransport.Response("{}", 500);
            reached.TrySetResult();
            await lookup.Task.WaitAsync(token);
            return IntegrationTransport.Response(JsonSerializer.Serialize(Single[long.Parse(path.Split('/').Last())]));
        });
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        var page = service.WarmTagRatingsAsync([("movie", "679"), ("movie", "2503"), ("tv", "855")], default);
        Task? second = null;
        try
        {
            await reached.Task.WaitAsync(Until.Hang);
            second = service.WarmTagRatingsAsync([("movie", "2503"), ("tv", "855")], default);
        }
        finally { lookup.TrySetResult(); }
        await Task.WhenAll(page, second).WaitAsync(Until.Hang);

        Assert.Equal(77, TagSourceRatings.FromMdblist(service.GetCachedEntry("tv", "855"))?.RtCritic);
        Assert.Equal(["POST /tmdb/movie/", "POST /tmdb/show/", "GET /tmdb/movie/679", "GET /tmdb/movie/2503", "GET /tmdb/show/855"], calls);
    }

    // The first of two pages is cancelled, as the nightly refresh can be. What it did not get to is looked up for the second.
    [Fact]
    public async Task ACancelledPageLeavesItsLookupsToTheNextThatAskedForThem()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var reached = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var stop = new CancellationTokenSource();
        using var transport = new IntegrationTransport(async (request, token) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000,\"rate_limit_reset\":0}");
            if (request.Method == HttpMethod.Post) return IntegrationTransport.Response("[]");
            if (path == "/tmdb/movie/679")
            {
                reached.SetResult();
                await Task.Delay(Timeout.Infinite, token);
            }

            return IntegrationTransport.Response(JsonSerializer.Serialize(Single[long.Parse(path.Split('/').Last())]));
        });
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        var page = service.WarmTagRatingsAsync([("movie", "679"), ("movie", "2503")], stop.Token);
        await reached.Task.WaitAsync(Until.Hang);
        var second = service.WarmTagRatingsAsync([("movie", "2503")], default);
        await stop.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => page.WaitAsync(Until.Hang));
        await second.WaitAsync(Until.Hang);
        Assert.Equal(92, TagSourceRatings.FromMdblist(service.GetCachedEntry("movie", "2503"))?.RtCritic);
    }

    // The scheduled task shows itself as failed when a lookup of a title the batch left out failed. It sends all batches first.
    [Theory]
    [InlineData(500)]
    [InlineData(200)]
    public async Task TheTaskSaysWhenALookupFailed(int status)
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var calls = new List<string>();
        using var transport = new IntegrationTransport((request, _) =>
        {
            if (request.RequestUri!.AbsolutePath == "/user") return Task.FromResult(IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000,\"rate_limit_reset\":0}"));
            calls.Add($"{request.Method} {request.RequestUri.AbsolutePath}");
            return Task.FromResult(request.Method == HttpMethod.Post ? IntegrationTransport.Response(JsonSerializer.Serialize(new[] { Single[855] }))
                : IntegrationTransport.Response(status == 200 ? JsonSerializer.Serialize(Single[679]) : "{}", status));
        });
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        var library = new Mock<ILibraryManager>();
        library.Holds(new BaseItem[] { new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "679" } }, new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "855" } }, new Series { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "855" } } });
        plugin.Plugin.Configuration.MdblistRatingsEnabled = plugin.Plugin.Configuration.MdblistRatingsFetchEnabled = true;
        var task = new Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks.MdblistRatingsFetchTask(library.Object, service, plugin.Core.Logger).ExecuteAsync(new Progress<double>(), default);
        if (status == 200) await task;
        else await Assert.ThrowsAsync<InvalidOperationException>(() => task);
        Assert.Equal(["POST /tmdb/movie/", "POST /tmdb/show/", "GET /tmdb/movie/679"], calls);
        Assert.True(service.GetCachedEntry("movie", "855") is { Found: true });
    }

    // Whoever sees the task fail starts it again. It must not end well then because it asks for nothing: the failed title is
    // not due for an hour. It is asked for again, also when it had scores that were kept, or when a page's lookup failed before.
    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public async Task TheTaskAsksAgainForATitleThatFailedAMomentAgo(bool hadScores, bool failedForAPage)
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var (status, lookups) = (500, 0);
        using var transport = new IntegrationTransport((request, _) =>
        {
            if (request.RequestUri!.AbsolutePath == "/user") return Task.FromResult(IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000,\"rate_limit_reset\":0}"));
            if (request.Method == HttpMethod.Post) return Task.FromResult(IntegrationTransport.Response("[]"));
            lookups++;
            return Task.FromResult(IntegrationTransport.Response(status == 200 ? JsonSerializer.Serialize(Single[679]) : "{}", status));
        });
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        if (hadScores)
        {
            service.MergeMediaBatchIntoCache("movie", ["679"], new Dictionary<string, MdblistCacheEntry> {
                ["679"] = new() { Found = true, Confirmed = true, FetchedAtUnixMs = DateTimeOffset.UtcNow.AddDays(-8).ToUnixTimeMilliseconds(), Ratings = [new() { Source = "tomatoes", Score = 50 }] } });
        }

        var library = new Mock<ILibraryManager>();
        library.Holds(new BaseItem[] { new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "679" } } });
        plugin.Plugin.Configuration.MdblistRatingsEnabled = plugin.Plugin.Configuration.MdblistRatingsFetchEnabled = true;
        Task Run() => new Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks.MdblistRatingsFetchTask(library.Object, service, plugin.Core.Logger).ExecuteAsync(new Progress<double>(), default);
        if (failedForAPage) await service.WarmTagRatingsAsync([("movie", "679")], default);
        else await Assert.ThrowsAsync<InvalidOperationException>(Run);
        // A page keeps to the hour.
        await service.WarmTagRatingsAsync([("movie", "679")], default);
        Assert.Equal(1, lookups);

        await Assert.ThrowsAsync<InvalidOperationException>(Run);
        Assert.Equal(2, lookups);
        status = 200;
        await Run();
        Assert.Equal(97, TagSourceRatings.FromMdblist(service.GetCachedEntry("movie", "679"))?.RtCritic);
        // Nothing is left to ask for.
        await Run();
        Assert.Equal(3, lookups);
    }

    // MDBList with a batch that leaves every title out; what a single lookup gets is up to the test.
    private static IntegrationTransport LeavesAllOut(Func<string, HttpResponseMessage> lookup) => new((request, _) => Task.FromResult(
        request.RequestUri!.AbsolutePath == "/user" ? IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000,\"rate_limit_reset\":0}")
        : request.Method == HttpMethod.Post ? IntegrationTransport.Response("[]")
        : lookup(request.RequestUri.AbsolutePath.Split('/').Last())));

    private static HttpResponseMessage Scores(string id) => IntegrationTransport.Response(JsonSerializer.Serialize(Single[long.Parse(id)]));

    private static Task FetchTask(ApiPluginFixture plugin, MdblistService service, Mock<ILibraryManager> library)
    {
        plugin.Plugin.Configuration.MdblistRatingsEnabled = plugin.Plugin.Configuration.MdblistRatingsFetchEnabled = true;
        return new Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks.MdblistRatingsFetchTask(library.Object, service, plugin.Core.Logger).ExecuteAsync(new Progress<double>(), default);
    }

    private static BaseItem Title<T>(string tmdbId)
        where T : BaseItem, new() => new T { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = tmdbId } };

    private static Mock<ILibraryManager> Library(params string[] films) => Library(films.Select(Title<Movie>).ToArray());

    private static Mock<ILibraryManager> Library(BaseItem[] items)
    {
        var library = new Mock<ILibraryManager>();
        library.Holds(items);
        return library;
    }

    // The server's own copy of the scores, from which the posters are made; built before MDBList has answered for the film.
    private static TagCacheService Posters(ApiPluginFixture plugin, MdblistService service, BaseItem film)
    {
        plugin.Plugin.Configuration.MdblistRatingsEnabled = plugin.Plugin.Configuration.TagCacheServerMode = true;
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
            q.IncludeItemTypes.Contains(Jellyfin.Data.Enums.BaseItemKind.Movie) ? new[] { film.Id } : Array.Empty<Guid>());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns(new[] { film });
        var posters = new TagCacheService(library.Object, plugin.Core.Paths.Object, Mock.Of<ILocalizationManager>(), plugin.Core.Logger,
            new MatroskaLanguageCache(plugin.Core.Paths.Object, plugin.Core.Logger), service);
        posters.BuildFullCache(null, default);
        Assert.True(posters.TryGetEntry(film.Id, out var before));
        Assert.Null(before.Ratings);
        return posters;
    }

    // Two titles MDBList fails for every time: each run gets past one of them, and then the others have their scores.
    [Fact]
    public async Task TitlesThatAlwaysFailDoNotKeepTheOthersFromTheirScoresForEver()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var asked = new List<string>();
        using var transport = LeavesAllOut(id =>
        {
            asked.Add(id);
            return id is "1" or "2" ? IntegrationTransport.Response("{}", 500) : Scores(id);
        });
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        var library = Library("1", "2", "679", "855");
        for (var run = 0; run < 3; run++) await Assert.ThrowsAsync<InvalidOperationException>(() => FetchTask(plugin, service, library));
        Assert.Equal(["1", "2", "679", "855", "1"], asked);
        Assert.All(new[] { "679", "855" }, id => Assert.True(service.GetCachedEntry("movie", id) is { Found: true, Confirmed: true }));
    }

    // Reading a large library takes seconds, and pages go on asking meanwhile.
    [Fact]
    public async Task ATitleThatFailsForAPageWhileTheTaskReadsTheLibraryIsAskedForToo()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var lookups = 0;
        using var transport = LeavesAllOut(id => lookups++ == 0 ? IntegrationTransport.Response("{}", 500) : Scores(id));
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        var library = Library("679");
        var ids = library.Object.GetItemIds(new InternalItemsQuery());
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(() =>
        {
            service.WarmTagRatingsAsync([("movie", "679")], default).WaitAsync(Until.Hang).GetAwaiter().GetResult();
            return ids;
        });
        await FetchTask(plugin, service, library);
        Assert.Equal(2, lookups);
        Assert.Equal(97, TagSourceRatings.FromMdblist(service.GetCachedEntry("movie", "679"))?.RtCritic);
    }

    // What is left of the new key's quota is not known yet. That is neither the reserve nor an answer.
    [Theory]
    [InlineData(true, 200)]
    [InlineData(false, 200)]
    [InlineData(true, 500)]
    [InlineData(false, 500)]
    public async Task AKeySavedDuringTheLookupsDoesNotEndThemAsIfAllWereAnswered(bool newKeyWorks, int lookupUnderWay)
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "former-key";
        MdblistService? asked = null;
        var askedAboutNewKey = 0;
        using var transport = new IntegrationTransport((request, _) =>
        {
            if (request.RequestUri!.AbsolutePath == "/user")
            {
                var former = request.RequestUri.Query.Contains("former-key");
                if (!former) askedAboutNewKey++;
                return Task.FromResult(IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000,\"rate_limit_reset\":0}", newKeyWorks || former ? 200 : 401));
            }

            if (request.Method == HttpMethod.Post) return Task.FromResult(IntegrationTransport.Response("[]"));
            var id = request.RequestUri.AbsolutePath.Split('/').Last();
            if (id == "679")
            {
                plugin.Plugin.Configuration.MdblistApiKey = "new-key";
                asked!.TryUseUserLookup("somebody opens a details page");
                if (lookupUnderWay != 200) return Task.FromResult(IntegrationTransport.Response("{}", lookupUnderWay));
            }

            return Task.FromResult(Scores(id));
        });
        using var service = asked = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        // Films and series are two batches, and a lookup that fails ends those of its own batch only.
        var task = FetchTask(plugin, service, Library([Title<Movie>("679"), Title<Movie>("855"), Title<Series>("2503")]));
        var allAnswered = newKeyWorks && lookupUnderWay == 200;
        if (allAnswered) await task;
        else await Assert.ThrowsAsync<InvalidOperationException>(() => task);
        Assert.Equal(allAnswered, service.GetCachedEntry("movie", "855") is { Found: true });
        Assert.Equal(newKeyWorks, service.GetCachedEntry("tv", "2503") is { Found: true });
        Assert.Equal(1, askedAboutNewKey);
    }

    // The details page asks for one title, a page of posters for the same one in a batch, whose answer comes first and publishes nothing.
    [Theory]
    [InlineData(500)]
    [InlineData(200)]
    public async Task ADetailsPageKeepsTheScoresABatchBroughtMeanwhileAndPutsThemOnThePoster(int pageStatus)
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var (reached, answers) = (new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously), new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously));
        using var transport = new IntegrationTransport(async (request, token) =>
        {
            if (request.RequestUri!.AbsolutePath == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000,\"rate_limit_reset\":0}");
            if (request.Method == HttpMethod.Post) return IntegrationTransport.Response(JsonSerializer.Serialize(new[] { Single[679] }));
            reached.TrySetResult();
            await answers.Task.WaitAsync(token);
            return pageStatus == 200 ? Scores("679") : IntegrationTransport.Response("{}", pageStatus);
        });
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        var aliens = Title<Movie>("679");
        using var posters = Posters(plugin, service, aliens);
        var details = service.GetRatingsAsync("movie", "679", default);
        await reached.Task.WaitAsync(Until.Hang);
        await service.WarmTagRatingsAsync([("movie", "679")], default).WaitAsync(Until.Hang);
        answers.SetResult();
        Assert.Equal(97, TagSourceRatings.FromMdblist(await details.WaitAsync(Until.Hang))?.RtCritic);
        Assert.True(service.GetCachedEntry("movie", "679") is { Found: true, Confirmed: true, RetryAfterUnixMs: null });
        Assert.True(posters.TryGetEntry(aliens.Id, out var poster));
        Assert.Equal(97, poster.Ratings?.RtCritic);
    }

    // A saved key starts a fetch in the background, and the administrator starts the task beside it: both have the same titles.
    [Fact]
    public async Task ALookupThatFailedForSomebodyElseIsNoAnswerEither()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var lookups = 0;
        using var transport = new IntegrationTransport((request, _) =>
        {
            if (request.RequestUri!.AbsolutePath == "/user") return Task.FromResult(IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000,\"rate_limit_reset\":0}"));
            lookups++;
            return Task.FromResult(IntegrationTransport.Response("{}", 500));
        });
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        await service.GetAccountStatusAsync(default);
        Task<(int Unanswered, bool Failed, bool QuotaUnknown)> LookUp() => service.LookUpWithinReserveAsync([("movie", "679")], title => service.NeedsFetch(title.MediaType, title.Id), 0, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), default);

        Assert.Equal((1, true, false), await LookUp());
        Assert.Equal((1, true, false), await LookUp());
        Assert.Equal(1, lookups);
    }

    // MDBList answers 404 for a title it does not know. That is its answer about this title, and says nothing of the next.
    [Fact]
    public async Task ATitleMdblistDoesNotKnowKeepsNoOtherFromItsScores()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var calls = new List<string>();
        using var transport = new IntegrationTransport((request, _) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path == "/user") return Task.FromResult(IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000,\"rate_limit_reset\":0}"));
            calls.Add($"{request.Method} {path}");
            if (request.Method == HttpMethod.Post) return Task.FromResult(IntegrationTransport.Response("[]"));
            return Task.FromResult(Single.TryGetValue(long.Parse(path.Split('/').Last()), out var item)
                ? IntegrationTransport.Response(JsonSerializer.Serialize(item)) : IntegrationTransport.Response("{\"error\":\"Movie not found\"}", 404));
        });
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);

        await service.WarmTagRatingsAsync([("movie", "1"), ("movie", "679")], default);

        Assert.Equal(["POST /tmdb/movie/", "GET /tmdb/movie/1", "GET /tmdb/movie/679"], calls);
        Assert.Equal(97, TagSourceRatings.FromMdblist(service.GetCachedEntry("movie", "679"))?.RtCritic);
        Assert.True(service.GetCachedEntry("movie", "1") is { Found: false, Confirmed: true });
    }

    // A 404 page of something in between is not MDBList's.
    [Fact]
    public async Task A404ThatIsNotMdblistsConfirmsNothing()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        using var transport = new IntegrationTransport((request, _) => Task.FromResult(request.RequestUri!.AbsolutePath == "/user"
            ? IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000}") : IntegrationTransport.Response("<html>404</html>", 404, "text/html")));
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        Assert.False((await service.GetRatingsAsync("movie", "679", default)).Confirmed);
    }

    [Fact]
    public async Task AnAnswerThatIsNotAListConfirmsNoTitleAndKeepsTheLastGoodScores()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var calls = new List<string>();
        using var transport = new IntegrationTransport((request, _) =>
        {
            if (request.RequestUri!.AbsolutePath == "/user") return Task.FromResult(IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000}"));
            lock (calls) calls.Add($"{request.Method} {request.RequestUri.AbsolutePath}");
            return Task.FromResult(IntegrationTransport.Response("{\"response\":false,\"error\":\"API Limit Reached!\"}"));
        });
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        var eightDaysAgo = DateTimeOffset.UtcNow.AddDays(-8).ToUnixTimeMilliseconds();
        service.MergeMediaBatchIntoCache("movie", ["679"], new Dictionary<string, MdblistCacheEntry>
        {
            ["679"] = new() { Found = true, Confirmed = true, FetchedAtUnixMs = eightDaysAgo, Ratings = [new() { Source = "tomatoes", Score = 97 }] },
        });

        await service.WarmTagRatingsAsync([("movie", "679"), ("movie", "855")], default);

        Assert.Equal(["POST /tmdb/movie/"], calls);
        Assert.Equal(97, TagSourceRatings.FromMdblist(service.GetCachedEntry("movie", "679"))?.RtCritic);
        Assert.False(service.GetCachedEntry("movie", "855")!.Confirmed);
    }

    [Fact]
    public async Task ScoresTheDetailsPageLooksUpReachTheTitlesPosterInTheServerTagCache()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var calls = new List<string>();
        using var transport = Mdblist(calls, ids => ids.Select(id => Single[id]));
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        var dune = Title<Movie>("693134");
        using var cache = Posters(plugin, service, dune);

        var answer = Assert.IsType<OkObjectResult>(await DetailsPage(plugin, transport, service).GetMdblistRatings("movie", "693134", default));
        Assert.Equal(92, DetailsPageTomatoes(answer));

        Assert.True(cache.TryGetEntry(dune.Id, out var after));
        Assert.Equal(92, after.Ratings?.RtCritic);
        Assert.Equal(["GET /tmdb/movie/693134"], calls);
    }

    private sealed class Movie : MediaBrowser.Controller.Entities.Movies.Movie
    {
        public override List<MediaBrowser.Model.Dto.MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => [];
    }
}
