using System.Net;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;

namespace JE.Tests.Features.DetailsProviders;

/// <summary>
/// MDBList's own answer about the quota (upstream 3d72710d): a 429 pauses every lookup for its Retry-After, and the
/// X-RateLimit-* headers of any answer replace the locally counted quota.
/// </summary>
[Collection("Plugin singleton")]
public class MdblistRateLimitTests
{
    private const string Ratings = "{\"ratings\":[{\"source\":\"imdb\",\"value\":7.1,\"score\":71}]}";

    private const string Account = "{\"rate_limit\":1000,\"rate_limit_remaining\":900,\"rate_limit_reset\":4102444800}";

    private static (ApiPluginFixture Plugin, IntegrationTransport Transport, MdblistService Service, List<string> Lookups) Lab(Func<string, HttpResponseMessage> title, Func<string>? account = null)
    {
        var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "admin-key";
        var lookups = new List<string>();
        var transport = new IntegrationTransport((request, _) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path == "/user") return Task.FromResult(IntegrationTransport.Response(account?.Invoke() ?? Account));
            lock (lookups) lookups.Add(path);
            return Task.FromResult(title(path));
        });
        return (plugin, transport, new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger), lookups);
    }

    [Fact]
    public async Task A429PausesLookupsForItsRetryAfter()
    {
        var (plugin, transport, service, lookups) = Lab(path =>
        {
            if (path != "/tmdb/movie/1") return IntegrationTransport.Response(Ratings);
            var limited = IntegrationTransport.Response("{}", 429);
            limited.Headers.RetryAfter = new System.Net.Http.Headers.RetryConditionHeaderValue(TimeSpan.FromMinutes(10));
            return limited;
        });
        using (plugin)
        using (transport)
        using (service)
        {
            var first = await service.GetRatingsAsync("movie", "1", default);
            Assert.False(first.Found);
            Assert.False(first.Confirmed);

            // Within Retry-After no lookup reaches MDBList, for any title; the miss is retried later, not trusted.
            var second = await service.GetRatingsAsync("movie", "2", default);
            Assert.False(second.Found);
            Assert.False(second.Confirmed);
            Assert.Equal(new[] { "/tmdb/movie/1" }, lookups);
        }
    }

    // An account answer that does not say how much is left is no answer: it must not read as "nothing left today".
    [Theory]
    [InlineData("{}")][InlineData("{\"rate_limit\":null,\"rate_limit_remaining\":null}")][InlineData("{\"error\":\"busy\"}")]
    public async Task AnAccountAnswerWithoutTheQuotaDoesNotStopTheLookups(string account)
    {
        var (plugin, transport, service, _) = Lab(_ => IntegrationTransport.Response(Ratings), () => account);
        using (plugin)
        using (transport)
        using (service)
        {
            Assert.Null(await service.GetAccountStatusAsync(default));
            Assert.True((await service.GetRatingsAsync("movie", "1", default)).Found);
        }
    }

    // A 200 without a list of ratings (an error body, a proxy's JSON) says nothing about the title.
    [Theory]
    [InlineData("{}")][InlineData("{\"error\":\"busy\"}")][InlineData("[]")][InlineData("null")]
    public async Task AnAnswerWithoutRatingsIsAskedForAgainSoon(string body)
    {
        var (plugin, transport, service, _) = Lab(_ => IntegrationTransport.Response(body));
        using (plugin)
        using (transport)
        using (service)
        {
            var entry = await service.GetRatingsAsync("movie", "1", default);
            Assert.False(entry.Found);
            Assert.False(entry.Confirmed);
        }
    }

    // What was learned with one key says nothing about another: not that a title failed, not that the quota is used up, and
    // not that its account was told to wait for hours. An administrator who corrects the key sees scores at once.
    [Theory]
    [InlineData("refused")][InlineData("used up")][InlineData("told to wait")]
    public async Task ANewKeyIsAskedWithAtOnce(string first)
    {
        using var plugin = new ApiPluginFixture();
        var config = plugin.Plugin.Configuration;
        config.MdblistApiKey = "first-key";
        var lookups = new List<string>();
        using var transport = new IntegrationTransport((request, _) =>
        {
            var isFirst = request.RequestUri!.Query.Contains("apikey=first-key", StringComparison.Ordinal);
            if (request.RequestUri.AbsolutePath == "/user")
            {
                return Task.FromResult(IntegrationTransport.Response(isFirst && first == "used up" ? Account.Replace("900", "0", StringComparison.Ordinal) : Account));
            }

            lookups.Add(request.RequestUri.Query);
            var answer = IntegrationTransport.Response(isFirst ? "{}" : Ratings, !isFirst ? 200 : first == "refused" ? 401 : 429);
            if (isFirst && first == "told to wait") answer.Headers.RetryAfter = new System.Net.Http.Headers.RetryConditionHeaderValue(TimeSpan.FromHours(5));
            return Task.FromResult(answer);
        });
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        var failure = await service.GetRatingsAsync("movie", "1", default);
        Assert.False(failure.Found);
        Assert.False(service.NeedsFetch("movie", "1"));
        Assert.False((await service.GetRatingsAsync("movie", "1", default)).Found);
        Assert.Equal(first == "used up" ? 0 : 1, lookups.Count); // the same key is not asked with again yet

        // Nobody saves another key within the same millisecond.
        await Until.True(() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() > failure.FetchedAtUnixMs, "the clock to go on");
        config.MdblistApiKey = "second-key";
        Assert.True(service.NeedsFetch("movie", "1"));
        Assert.True((await service.GetRatingsAsync("movie", "1", default)).Found);
        Assert.Equal(900 - 1, service.RemainingQuota());
    }

    // The answer to the first key comes in when the second has been saved and a page has asked with it.
    [Fact]
    public async Task AFailureThatEndsAfterTheSaveIsStillTheFormerKeys()
    {
        using var plugin = new ApiPluginFixture();
        var config = plugin.Plugin.Configuration;
        config.MdblistApiKey = "first-key";
        var sent = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var answer = new TaskCompletionSource<HttpResponseMessage>(TaskCreationOptions.RunContinuationsAsynchronously);
        using var transport = new IntegrationTransport((request, _) =>
        {
            if (request.RequestUri!.AbsolutePath == "/user") return Task.FromResult(IntegrationTransport.Response(Account));
            if (request.RequestUri.Query.Contains("apikey=second-key", StringComparison.Ordinal)) return Task.FromResult(IntegrationTransport.Response(Ratings));
            sent.TrySetResult();
            return answer.Task;
        });
        using var service = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        var warming = service.WarmTagRatingsAsync([("movie", "1")], default);
        await sent.Task.WaitAsync(Until.Hang);
        await TheClockGoesOn();
        config.MdblistApiKey = "second-key";
        var page = service.GetRatingsAsync("movie", "2", default);
        answer.SetResult(IntegrationTransport.Response("{}", 401));
        Assert.False(await warming);
        Assert.True((await page).Found);
        Assert.True(service.NeedsFetch("movie", "1"));
        Assert.Equal(900 - 1, service.RemainingQuota()); // only what the second key was asked
    }

    // Jellyfin starts again, and the key is corrected before anything was looked up.
    [Fact]
    public async Task AKeyCorrectedRightAfterARestartIsAskedWithAtOnce()
    {
        var (plugin, transport, service, _) = Lab(_ => IntegrationTransport.Response("{}", 401));
        using (plugin)
        using (transport)
        {
            using (service) Assert.False((await service.GetRatingsAsync("movie", "1", default)).Found);
            await TheClockGoesOn();
            using var restarted = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
            Assert.NotNull(restarted.GetCachedEntry("movie", "1"));
            plugin.Plugin.Configuration.MdblistApiKey = "second-key";
            Assert.True(restarted.NeedsFetch("movie", "1"));
        }
    }

    private static async Task TheClockGoesOn()
    {
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        await Until.True(() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() > now, "the clock to go on");
    }

    // Scores on record stay while they are asked for with the new key, and when that fails too.
    [Fact]
    public async Task ANewKeyTakesNoScoresAway()
    {
        var status = 200;
        var (plugin, transport, service, lookups) = Lab(_ => IntegrationTransport.Response(status == 200 ? Ratings : "{}", status));
        using (plugin)
        using (transport)
        using (service)
        {
            Assert.True((await service.GetRatingsAsync("movie", "1", default)).Found);
            plugin.Plugin.Configuration.MdblistApiKey = "second-key";
            Assert.True((await service.GetRatingsAsync("movie", "1", default)).Found);
            Assert.Single(lookups); // what was found is still true with another key
        }
    }

    [Fact]
    public async Task RateLimitHeadersReplaceTheCountedQuota()
    {
        var (plugin, transport, service, lookups) = Lab(_ =>
        {
            var ok = IntegrationTransport.Response(Ratings);
            ok.Headers.Add("X-RateLimit-Limit", "1000");
            ok.Headers.Add("X-RateLimit-Remaining", "3");
            ok.Headers.Add("X-RateLimit-Reset", "4102444800");
            return ok;
        });
        using (plugin)
        using (transport)
        using (service)
        {
            Assert.True((await service.GetRatingsAsync("movie", "1", default)).Found);
            // /user said 900 left; MDBList's answer says 3, which is under the safety margin: the next title waits.
            Assert.Equal(3, service.RemainingQuota());
            Assert.False((await service.GetRatingsAsync("movie", "2", default)).Found);
            Assert.Equal(new[] { "/tmdb/movie/1" }, lookups);
        }
    }
}
