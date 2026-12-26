using System.Reflection;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using MediaBrowser.Controller.Entities;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Routing;
using Endpoint = JE.Tests.Features.MediaTags.PerfRound2TagCacheResponseTests.Endpoint;
using Movie = JE.Tests.Features.MediaTags.TagCacheSubtitleLanguagesTests.Movie;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// GET tag-cache/{userId}?ids= right after an item was saved: the change still waits in the update queue (three seconds
/// here, the server has just started), and the page somebody goes back to must show the new tags.
/// </summary>
[Collection("Plugin singleton")]
public sealed class TagEntriesAfterAnEditTests : IDisposable
{
    private const BindingFlags Hidden = BindingFlags.Instance | BindingFlags.NonPublic;
    private readonly Endpoint _endpoint = new();
    private readonly Movie _film;
    private int _built;
    private Action _whileBuilding = () => { };

    public TagEntriesAfterAnEditTests()
    {
        _film = new Movie { Id = _endpoint.First, Name = "Film", Genres = ["Edited"] };
        _endpoint.Library.Setup(library => library.GetItemById<BaseItem>(_endpoint.First)).Returns(() =>
        {
            Interlocked.Increment(ref _built);
            _whileBuilding();
            return _film;
        });
        // Nothing here waits for real time: a test that needs the bound sets it.
        _endpoint.Cache.FreshReadWait = Timeout.InfiniteTimeSpan;
    }

    public void Dispose() => _endpoint.Dispose();

    private object? Field(string name) => typeof(TagCacheService).GetField(name, Hidden)!.GetValue(_endpoint.Cache);
    private SemaphoreSlim RebuildLock => (SemaphoreSlim)Field("_rebuildLock")!;
    private void Flush() => typeof(TagCacheService).GetMethod("FlushPending", Hidden)!.Invoke(_endpoint.Cache, null);

    /// <summary>What Alice's page is told about some items: the film's genre, and which entries it must ask for again soon.</summary>
    private async Task<(string? Genre, string[] Confirm)> Ask(params Guid[] ids)
    {
        _endpoint.SignIn(_endpoint.Alice);
        var http = _endpoint.Controller.HttpContext;
        using var stream = new MemoryStream();
        http.Response.Body = stream;
        var result = await ApiAssetTests.SiblingOf<JeMediaTagsController>(_endpoint.Controller).GetTagCache(_endpoint.Alice.Id, ids: string.Join(',', ids.Select(id => id.ToString("N"))));
        await result.ExecuteResultAsync(new ActionContext(http, new RouteData(), new ActionDescriptor()));
        using var answer = JsonDocument.Parse(stream.ToArray());
        Assert.True(answer.RootElement.GetProperty("ready").GetBoolean());
        return (answer.RootElement.GetProperty("items").TryGetProperty(_endpoint.First.ToString("N"), out var film) ? film.GetProperty("Genres")[0].GetString() : null,
            answer.RootElement.GetProperty("confirm").EnumerateArray().Select(id => id.GetString()!).ToArray());
    }

    [Fact]
    public async Task AnEditedItemIsAnsweredWithItsNewTagsAtOnce()
    {
        _endpoint.Cache.EnqueueUpdate(_endpoint.First);
        var (genre, confirm) = await Ask(_endpoint.First, _endpoint.Second);
        Assert.Equal("Edited", genre);
        Assert.Empty(confirm);
        Assert.Equal(1, _built);

        // Applied: the next page has nothing to wait for.
        Assert.Equal("Edited", (await Ask(_endpoint.First)).Genre);
        Assert.Equal(1, _built);
    }

    [Fact]
    public async Task ReadersOfOtherItemsApplyNothing()
    {
        await Ask(_endpoint.First, _endpoint.Second);
        Assert.Null(Field("_flushTimer"));

        _endpoint.Cache.EnqueueUpdate(_endpoint.First);
        await Ask(_endpoint.Second);
        Assert.Equal(0, _built);
        Assert.False(((TagCachePendingChanges)Field("_pending")!).IsEmpty);
    }

    [Fact]
    public async Task ASeriesEditIsAppliedForTheSeasonsAndEpisodesThatRepeatItsFacts()
    {
        _endpoint.Cache.EnqueueUpdate(_endpoint.SeriesId);
        await Ask(_endpoint.Episode);
        _endpoint.Library.Verify(library => library.GetItemById<BaseItem>(_endpoint.SeriesId), Moq.Times.Once);
    }

    [Fact]
    public async Task NobodyWaitsForAScanAndTheOldEntryIsAskedForAgainSoon()
    {
        _endpoint.Cache.EnqueueUpdate(_endpoint.First);
        for (var i = 0; i < TagCacheService.FreshReadMaxChanges; i++) _endpoint.Cache.EnqueueUpdate(Guid.NewGuid());
        var (genre, confirm) = await Ask(_endpoint.First, _endpoint.Second);
        Assert.Equal("First secret", genre);
        Assert.Equal([_endpoint.First.ToString("N")], confirm);
        Assert.Equal(0, _built);
    }

    [Fact]
    public async Task NobodyWaitsForARebuild()
    {
        _endpoint.Cache.EnqueueUpdate(_endpoint.First);
        await RebuildLock.WaitAsync();
        var (genre, confirm) = await Ask(_endpoint.First);
        Assert.Equal("First secret", genre);
        Assert.Equal([_endpoint.First.ToString("N")], confirm);

        RebuildLock.Release();
        (genre, confirm) = await Ask(_endpoint.First);
        Assert.Equal("Edited", genre);
        Assert.Empty(confirm);
    }

    [Fact]
    public async Task ABatchThatIsBeingAppliedIsWaitedFor()
    {
        using var started = new ManualResetEventSlim();
        using var go = new ManualResetEventSlim();
        _whileBuilding = () => { started.Set(); go.Wait(); };
        _endpoint.Cache.EnqueueUpdate(_endpoint.First);
        var batch = Task.Run(Flush);
        started.Wait();

        // Neither waiting nor in the index: only the batch knows it.
        var answer = Ask(_endpoint.First);
        Assert.False(answer.IsCompleted);
        go.Set();
        Assert.Equal("Edited", (await answer).Genre);
        Assert.Equal(1, _built);
        await batch;
    }

    [Fact]
    public async Task ASlowBatchIsNotWaitedForToItsEnd()
    {
        using var go = new ManualResetEventSlim();
        _whileBuilding = go.Wait;
        _endpoint.Cache.FreshReadWait = TimeSpan.Zero;
        _endpoint.Cache.EnqueueUpdate(_endpoint.First);
        var (genre, confirm) = await Ask(_endpoint.First);
        Assert.Equal("First secret", genre);
        Assert.Equal([_endpoint.First.ToString("N")], confirm);

        go.Set();
        _endpoint.Cache.FreshReadWait = Timeout.InfiniteTimeSpan;
        Assert.Equal("Edited", (await Ask(_endpoint.First)).Genre);
    }

    [Fact]
    public async Task AnEditMadeWhileTheEarlierOneIsAppliedIsInTheAnswerToo()
    {
        _whileBuilding = () =>
        {
            if (_built > 1) { _film.Genres = ["Edited twice"]; return; }
            _endpoint.Cache.EnqueueUpdate(_endpoint.First);
        };
        _endpoint.Cache.EnqueueUpdate(_endpoint.First);
        Assert.Equal("Edited twice", (await Ask(_endpoint.First)).Genre);
        Assert.Equal(2, _built);
    }

    [Fact]
    public void ChangesDroppedWithTheReleasedCacheAreNotWaitedForLater()
    {
        _endpoint.Cache.EnqueueUpdate(_endpoint.First);
        _endpoint.Cache.OnServerModeDisabled();
        Assert.True(((TagCachePendingChanges)Field("_pending")!).AllApplied);
    }

    [Fact]
    public async Task AnItemThatCannotBeReadKeepsItsEntryAndHoldsNobodyUp()
    {
        _whileBuilding = () => throw new InvalidOperationException("database is locked");
        _endpoint.Cache.EnqueueUpdate(_endpoint.First);
        var (genre, _) = await Ask(_endpoint.First);
        Assert.Equal("First secret", genre);
    }
}
