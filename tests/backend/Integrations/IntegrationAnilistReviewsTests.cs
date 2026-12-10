using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Services;

namespace JE.Tests;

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
        var service = new AnilistReviewsService(transport, env.Logger);
        var result = await service.GetReviewsAsync(269, default);
        var review = Assert.Single(result.Reviews);
        Assert.Equal("Ann", review.Author);
        Assert.Equal(85, review.Score);
        Assert.Equal("Great. [spoiler hidden] Done.", review.Content);
        Assert.Same(result, await service.GetReviewsAsync(269, default));
        Assert.Equal(1, transport.Calls);
    }

    [Fact]
    public async Task NotFoundIsAnEmptyResultAndServerErrorsThrow()
    {
        using var env = new IntegrationEnvironment();
        using var missing = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("{}", 404)));
        Assert.Empty((await new AnilistReviewsService(missing, env.Logger).GetReviewsAsync(1, default)).Reviews);
        using var down = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("{}", 503)));
        await Assert.ThrowsAsync<HttpRequestException>(() => new AnilistReviewsService(down, env.Logger).GetReviewsAsync(1, default));
    }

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
        var service = new AnilistReviewsService(transport, env.Logger);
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
        var service = new AnilistReviewsService(transport, env.Logger);
        using var leaving = new CancellationTokenSource();
        var cancelled = service.GetReviewsAsync(8, leaving.Token);
        var staying = service.GetReviewsAsync(8, default);
        leaving.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => cancelled);
        release.SetResult();
        Assert.Single((await staying).Reviews);
        Assert.Equal(1, transport.Calls);
    }

    [Fact]
    public async Task CacheStaysWithinItsCap()
    {
        using var env = new IntegrationEnvironment();
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("{}", 404)));
        var service = new AnilistReviewsService(transport, env.Logger);
        for (var id = 1; id <= AnilistReviewsService.MaxCacheEntries + 25; id++)
        {
            await service.GetReviewsAsync(id, default);
            Assert.True(service.CachedCount <= AnilistReviewsService.MaxCacheEntries);
        }
    }
}
