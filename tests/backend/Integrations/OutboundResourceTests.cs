using System.Collections;
using System.Reflection;
using System.Text;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using MediaBrowser.Controller.Library;
using Moq;

namespace JE.Tests;

/// <summary>What a request to another server leaves behind: its answer is released, and remembered answers do not pile up.</summary>
[Collection("Plugin singleton")]
public class OutboundResourceTests
{
    private sealed class Tracked(string body, Action disposed) : StringContent(body, Encoding.UTF8, "application/json")
    {
        protected override void Dispose(bool disposing) { base.Dispose(disposing); disposed(); }
    }

    [Theory]
    [InlineData("the TMDB key check")][InlineData("a Radarr lookup")][InlineData("the collection of a movie to request")]
    public async Task AnAnswerIsReleasedOnceItIsRead(string call)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TMDB_API_KEY = "fixture-key";
        var released = 0;
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(new HttpResponseMessage { Content = new Tracked("{}", () => released++) }));
        if (call == "the TMDB key check")
        {
            var controller = (JeSeerrController)ApiAssetTests.Controller(typeof(JeSeerrController), f.Core, transport);
            controller.HttpContext.User = Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), admin: true);
            await controller.ValidateTmdb("key");
        }
        else if (call == "a Radarr lookup")
        {
            await new ArrInstanceClient(transport, f.Core.Logger).FetchMovieInfoFromInstance(new ArrInstance { Name = "Radarr", Url = "http://127.0.0.1:7878", ApiKey = "key" }, 1, default);
        }
        else
        {
            var service = new AutoMovieRequestService(transport, f.Core.Logger, Mock.Of<IUserManager>(), null!);
            await (Task)typeof(AutoMovieRequestService).GetMethod("GetTmdbCollectionIdAsync", BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(service, ["1"])!;
        }

        Assert.Equal(1, transport.Calls);
        Assert.Equal(1, released);
    }

    [Fact]
    public async Task OrphanAnswersOfTitlesNobodyAsksForAnyMoreAreDropped()
    {
        using var f = new CoreFixture();
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("[]")));
        var answers = (BoundedMap<string, (bool Missing, DateTime Expires)>)typeof(ArrOrphanLookup).GetField("Answers", BindingFlags.Static | BindingFlags.NonPublic)!.GetValue(null)!;
        for (var i = 0; i < 5000; i++) answers[$"movie:{i}@{nameof(OrphanAnswersOfTitlesNobodyAsksForAnyMoreAreDropped)}"] = (true, DateTime.UtcNow.AddMinutes(-1));
        var lookup = new ArrOrphanLookup(new ArrInstanceClient(transport, f.Logger));
        Assert.True(await lookup.IsMissingAsync(false, 1, ArrOrphanLookup.Scope.Of([new ArrInstance { Name = "Radarr", Url = "http://127.0.0.1:7878", ApiKey = f.Root }]), false, default));
        Assert.InRange(answers.Count, 1, 2000);
        answers.RemoveWhere((key, _) => key.EndsWith(nameof(OrphanAnswersOfTitlesNobodyAsksForAnyMoreAreDropped), StringComparison.Ordinal));
    }

    [Fact]
    public void PollLogEntriesNobodyPolledForAWhileAreDropped()
    {
        using var f = new CoreFixture();
        var kept = (IDictionary)typeof(JeSeerrController).GetField("_pollLogDedup", BindingFlags.Static | BindingFlags.NonPublic)!.GetValue(null)!;
        var stale = Enumerable.Range(0, 1000).Select(i => $"{f.Root}:/api/v1/issue?skip={i}").ToArray();
        foreach (var key in stale) kept[key] = ("", 0, DateTime.UtcNow.AddHours(-1));
        var controller = ApiAssetTests.Controller(typeof(JeSeerrController), f);
        typeof(JeSeerrController).GetMethod("LogPollingRequest", BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(controller, ["user", "uri", f.Root]);
        Assert.DoesNotContain(stale, kept.Contains);
        Assert.True(kept.Contains(f.Root));
    }
}
