using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;

namespace JE.Tests.Features.DetailsProviders;

public class IntegrationAnilistReviewsTests
{
    private static string Media(string body = "Great. ~!Hidden twist!~ Done. img(https://x/y.png)") => JsonSerializer.Serialize(new
    {
        data = new
        {
            Media = new
            {
                siteUrl = "https://anilist.co/anime/1",
                                reviews = new { nodes = new[] { new { summary = "Sum", score = 85, rating = 3, ratingAmount = 4, createdAt = 1540043261, siteUrl = "https://anilist.co/review/1", user = new { name = "Ann" }, body } } },
            },
        },
    });

    [Fact]
    public async Task IdLookupReturnsCleanedReviewsAndIsCached()
    {
        using var env = new IntegrationEnvironment();
        using var transport = new IntegrationTransport((request, _) =>
        {
            Assert.Contains("Media(id:$v", request.Content!.ReadAsStringAsync().Result);
            return Task.FromResult(IntegrationTransport.Response(Media()));
        });
        var service = new AnilistReviewsService(transport);
        var result = await service.GetReviewsAsync(269, default);
        var review = Assert.Single(result.Reviews);
        Assert.Equal("Ann", review.Author);
        Assert.Equal(85, review.Score);
        Assert.Equal("Great. [spoiler hidden] Done.", review.Content);
        Assert.Same(result, await service.GetReviewsAsync(269, default));
        Assert.Equal(1, transport.Calls);
    }

    [Fact]
    public async Task CacheIsCappedAndDropsTheEntryThatExpiresFirst()
    {
        using var env = new IntegrationEnvironment();
        using var transport = new IntegrationTransport((request, _) => Task.FromResult(
            request.Content!.ReadAsStringAsync().Result.Contains("\"v\":1}") ? IntegrationTransport.Response("{}", 404) : IntegrationTransport.Response(Media())));
        var service = new AnilistReviewsService(transport);
        // id 1 is a miss (2 h), so it expires before every found entry (12 h) and goes first.
        for (var id = 1; id <= AnilistReviewsService.MaxCacheEntries + 1; id++)
        {
            await service.GetReviewsAsync(id, default);
        }

        Assert.Equal(AnilistReviewsService.MaxCacheEntries + 1, transport.Calls);
        await service.GetReviewsAsync(AnilistReviewsService.MaxCacheEntries + 1, default);
        await service.GetReviewsAsync(2, default);
        Assert.Equal(AnilistReviewsService.MaxCacheEntries + 1, transport.Calls);
        await service.GetReviewsAsync(1, default);
        Assert.Equal(AnilistReviewsService.MaxCacheEntries + 2, transport.Calls);
    }

    [Fact]
    public async Task NotFoundIsAnEmptyResultAndServerErrorsThrow()
    {
        using var env = new IntegrationEnvironment();
        using var missing = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("{}", 404)));
        Assert.Empty((await new AnilistReviewsService(missing).GetReviewsAsync(1, default)).Reviews);
        using var down = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("{}", 503)));
        await Assert.ThrowsAsync<HttpRequestException>(() => new AnilistReviewsService(down).GetReviewsAsync(1, default));
    }

    // AniList can also answer 200 and only name an error: that is no answer about the title, and nothing to keep.
    [Theory]
    [InlineData("{\"errors\":[{\"message\":\"Internal Server Error\",\"status\":500}],\"data\":null}")]
    [InlineData("{\"errors\":[{\"message\":\"Too Many Requests.\",\"status\":429}],\"data\":{\"Media\":null}}")]
    public async Task AnAnswerThatOnlyNamesAnErrorIsNotKeptAsNoReviews(string error)
    {
        using var env = new IntegrationEnvironment();
        var answer = error;
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(answer)));
        var service = new AnilistReviewsService(transport);
        await Assert.ThrowsAsync<HttpRequestException>(() => service.GetReviewsAsync(5, default));
        answer = Media();
        Assert.Single((await service.GetReviewsAsync(5, default)).Reviews);
    }

    // Every opened page of an anime asked again, twice, for as long as AniList refused, which keeps the server refused.
    [Theory]
    [InlineData(30, 30)]
    [InlineData(null, 60)]
    [InlineData(0, 60)]
    [InlineData(86_400, 3_600)]
    public async Task AfterARefusalAniListIsAskedNothingForAsLongAsItSays(int? retryAfter, int pause)
    {
        using var env = new IntegrationEnvironment();
        var refuses = false;
        using var transport = new IntegrationTransport((_, _) =>
        {
            if (!refuses) return Task.FromResult(IntegrationTransport.Response(Media()));
            var refusal = IntegrationTransport.Response("{}", 429);
            if (retryAfter is { } seconds) refusal.Headers.RetryAfter = new(TimeSpan.FromSeconds(seconds));
            return Task.FromResult(refusal);
        });
        var clock = new VirtualClock(DateTimeOffset.UtcNow);
        var service = new AnilistReviewsService(transport) { Clock = clock };
        await service.GetReviewsAsync(1, default);
        refuses = true;
        await Assert.ThrowsAsync<HttpRequestException>(() => service.GetReviewsAsync(5, default));
        refuses = false;
        clock.Advance(TimeSpan.FromSeconds(pause - 1));
        foreach (var id in new[] { 5, 6 }) await Assert.ThrowsAsync<HttpRequestException>(() => service.GetReviewsAsync(id, default));
        Assert.Single((await service.GetReviewsAsync(1, default)).Reviews); // what is known still shows
        Assert.Equal(2, transport.Calls);
        clock.Advance(TimeSpan.FromSeconds(1));
        Assert.Single((await service.GetReviewsAsync(5, default)).Reviews);
    }

    // Upstream 79b9f611: one AniList request is shared by everyone asking for the same id at once.
    [Fact]
    public async Task ConcurrentLookupsOfOneIdShareOneRequest()
    {
        using var env = new IntegrationEnvironment();
        var release = new TaskCompletionSource();
        using var transport = new IntegrationTransport(async (_, _) =>
        {
            await release.Task;
            return IntegrationTransport.Response(Media());
        });
        var service = new AnilistReviewsService(transport);
        var first = service.GetReviewsAsync(7, default);
        var second = service.GetReviewsAsync(7, default);
        release.SetResult();
        Assert.Same(await first, await second);
        Assert.Equal(1, transport.Calls);
    }

    [Fact]
    public async Task OneCallerCancellingDoesNotFailTheSharedLookup()
    {
        using var env = new IntegrationEnvironment();
        var release = new TaskCompletionSource();
        using var transport = new IntegrationTransport(async (_, _) =>
        {
            await release.Task;
            return IntegrationTransport.Response(Media());
        });
        var service = new AnilistReviewsService(transport);
        using var leaving = new CancellationTokenSource();
        var cancelled = service.GetReviewsAsync(8, leaving.Token);
        var staying = service.GetReviewsAsync(8, default);
        leaving.Cancel();
        // (Bounded: a caller held by the shared lookup would otherwise wait for the release below, which comes after.)
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => cancelled.WaitAsync(Until.Hang));
        release.SetResult();
        Assert.Single((await staying).Reviews);
        Assert.Equal(1, transport.Calls);
    }
}
