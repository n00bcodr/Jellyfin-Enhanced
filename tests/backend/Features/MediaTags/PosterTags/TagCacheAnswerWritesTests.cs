using System.Text.Json;
using Jellyfin.Data;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using MediaBrowser.Controller.Entities;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Routing;
using Moq;

namespace JE.Tests.Features.MediaTags.PosterTags;

/// <summary>What the answers with a whole library's tags leave behind in the server.</summary>
[Collection("Plugin singleton")]
public class TagCacheAnswerWritesTests
{
    /// <summary>A client's connection: what is written and not yet waited for is held by the server.</summary>
    private sealed class Connection : MemoryStream
    {
        public int Largest { get; private set; }

        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            Largest = Math.Max(Largest, buffer.Length);
            return base.WriteAsync(buffer, cancellationToken);
        }
    }

    // From this size on .NET keeps an array apart from its ordinary heap.
    private const int KeptApart = 85_000;

    private static Dictionary<string, TagCacheEntry> Library(int titles) => Enumerable.Range(0, titles).ToDictionary(
        i => i.ToString("x32"),
        i => new TagCacheEntry { Type = i % 3 == 0 ? "Episode" : "Movie", SeriesId = "s", Genres = ["Drama", "Ünïcode <&>", new string('x', 60)], LastUpdated = i });

    [Fact]
    public async Task AWholeListIsHandedToTheServerInPiecesAndArrivesUnchanged()
    {
        // Some MB of entries, as a library of some thousand titles has.
        var entries = Library(20_000);
        var items = TagCachePieces.Of(entries, JsonSerializerOptions.Default);
        Assert.Equal(JsonSerializer.SerializeToUtf8Bytes(entries), items.ToArray());
        Assert.All(items.Pieces(), piece => Assert.True(piece.Length < KeptApart));

        var body = TagCacheResponseBody.Compose(JsonSerializerOptions.Default, 1, 2, 3, "filter", entries.Count, items, null);
        var connection = new Connection();
        var context = new DefaultHttpContext();
        context.Features.Set<IHttpResponseBodyFeature>(new StreamResponseBodyFeature(connection));
        await body.ToActionResult().ExecuteResultAsync(new ActionContext(context, new RouteData(), new ActionDescriptor()));

        Assert.InRange(connection.Largest, 1, 64 * 1024);
        Assert.Equal(body.Length, context.Response.ContentLength);
        Assert.Equal(body.ToArray(), connection.ToArray());
    }

    [Fact]
    public void TheListOfAUserWithASpoilerGuardIsWrittenInPiecesToo()
    {
        var entries = Library(20_000);
        string[] guarded = [.. entries.Where(e => e.Value.Type == "Episode").Select(e => e.Key).Order(StringComparer.Ordinal)];
        var all = TagCacheResponseBody.SerializeDeltaItems(JsonSerializerOptions.Default, entries, guarded, null, null, out var state, out var count);
        Assert.Equal(JsonSerializer.SerializeToUtf8Bytes(entries), all.ToArray());
        Assert.Equal(entries.Count, count);

        // A client that holds the guarded entries as they are gets the others.
        var rest = TagCacheResponseBody.SerializeDeltaItems(JsonSerializerOptions.Default, entries, guarded, state, entries.Count, out _, out count);
        var others = entries.Where(e => e.Value.Type != "Episode").ToDictionary();
        Assert.Equal(JsonSerializer.SerializeToUtf8Bytes(others), rest.ToArray());
        Assert.Equal(others.Count, count);
        Assert.All(all.Pieces().Concat(rest.Pieces()), piece => Assert.True(piece.Length < KeptApart));
    }

    [Fact]
    public async Task TheSharedListIsDroppedSomeMinutesAfterTheLastRequestForIt()
    {
        using var endpoint = new PerfRound2TagCacheResponseTests.Endpoint();
        bool Kept() => endpoint.Cache.TryGetSerializedItems(endpoint.Alice, out _, out _, out _, out _, out _, out _);

        await endpoint.Read(endpoint.Alice);
        endpoint.IdleClock.Advance(TagCacheService.SerializedItemsKept - TimeSpan.FromSeconds(1));
        Assert.True(Kept());
        // That was a request for it: the time starts again.
        endpoint.IdleClock.Advance(TagCacheService.SerializedItemsKept - TimeSpan.FromSeconds(1));
        Assert.True(Kept());
        endpoint.IdleClock.Advance(TagCacheService.SerializedItemsKept);
        Assert.False(Kept());
        // And it is made again for the next who asks.
        Assert.Contains("First secret", (await endpoint.Read(endpoint.Alice)).Body);
        Assert.True(Kept());
    }

    [Fact]
    public async Task OnlyTwoWholeListsAreMadeAtATimeAndTheOthersWait()
    {
        using var endpoint = new PerfRound2TagCacheResponseTests.Endpoint();
        using var release = new ManualResetEventSlim();
        using var inside = new CountdownEvent(2);
        // Every list starts with what the user may see; hold it there.
        endpoint.Library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(() =>
        {
            inside.Signal();
            release.Wait(Until.Hang);
            return [endpoint.First];
        });
        JeMediaTagsController Caller(Jellyfin.Database.Implementations.Entities.User user)
        {
            endpoint.SignIn(user);
            return ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller);
        }

        var (alice, bob, third) = (Caller(endpoint.Alice), Caller(endpoint.Bob), Caller(endpoint.Alice));
        var first = Task.Run(() => alice.GetTagCache(endpoint.Alice.Id, since: 1));
        var second = Task.Run(() => bob.GetTagCache(endpoint.Bob.Id, since: 1));
        Assert.True(inside.Wait(Until.Hang));

        // Returns at once, waiting; it has not begun to read (the countdown would throw below zero).
        var waiting = third.GetTagCache(endpoint.Alice.Id, since: 1);
        Assert.False(waiting.IsCompleted);
        inside.Reset(100);
        release.Set();
        foreach (var answer in new[] { first, second, waiting }) await (await answer.WaitAsync(Until.Hang)).ExecuteResultAsync(new ActionContext(new DefaultHttpContext(), new RouteData(), new ActionDescriptor()));
    }
}
