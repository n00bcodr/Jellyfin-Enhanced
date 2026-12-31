using System.Text.Json;
using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Routing;
using Moq;
using Xunit;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Endpoint = JE.Tests.Features.MediaTags.PerfRound2TagCacheResponseTests.Endpoint;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// GET tag-cache/{userId}?ids=: the tag entries of the posters a page shows. Which of them the viewer gets, what they are
/// stripped of, and that answering never lists the library.
/// </summary>
[Collection("Plugin singleton")]
public class TagEntriesByIdTests
{
    private static string N(Guid id) => id.ToString("N");

    /// <summary>One answer: its status, the entries by id, and the whole of it.</summary>
    private sealed record Answer(int Status, Dictionary<string, string> Items, JsonElement Root, string Body)
    {
        public bool Ready => Root.GetProperty("ready").GetBoolean();
        public string StripRevision => Root.GetProperty("stripRevision").GetString()!;
        public string[] Confirm => Root.GetProperty("confirm").EnumerateArray().Select(id => id.GetString()!).Order().ToArray();
        public string? Text(string name) => Root.TryGetProperty(name, out var value) ? value.ToString() : null;
    }

    private static async Task<Answer> Ask(Endpoint endpoint, User caller, IEnumerable<string> ids, Guid? route = null, string? knownReviews = null)
    {
        endpoint.SignIn(caller);
        var http = endpoint.Controller.HttpContext;
        using var stream = new MemoryStream();
        http.Response.Body = stream;
        var result = await ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller).GetTagCache(route ?? caller.Id, ids: string.Join(',', ids), knownReviews: knownReviews);
        await result.ExecuteResultAsync(new ActionContext(http, new RouteData(), new ActionDescriptor()));
        var body = System.Text.Encoding.UTF8.GetString(stream.ToArray());
        if (http.Response.StatusCode != 200) return new(http.Response.StatusCode, [], default, body);
        Assert.Equal("private, no-store", http.Response.Headers.CacheControl.ToString());
        using var json = JsonDocument.Parse(body);
        var root = json.RootElement.Clone();
        return new(200, root.GetProperty("items").EnumerateObject().ToDictionary(item => item.Name, item => item.Value.GetRawText()), root, body);
    }

    private static Task<Answer> Ask(Endpoint endpoint, User caller, params Guid[] ids) => Ask(endpoint, caller, ids.Select(N));

    private static readonly Guid UsersLibrary = Guid.NewGuid();
    private static void LimitToLibraries(Endpoint endpoint) => endpoint.Library
        .Setup(x => x.GetUserRootFolder())
        .Returns(new PlacedLibrary.Root(_ => [new CollectionFolder { Id = Guid.NewGuid(), PhysicalFolderIds = [UsersLibrary] }]));

    private static List<InternalItemsQuery> IdQueries(Endpoint endpoint) => endpoint.Library.Invocations
        .Where(call => call.Method.Name == nameof(MediaBrowser.Controller.Library.ILibraryManager.GetItemIds))
        .Select(call => (InternalItemsQuery)call.Arguments[0]).ToList();

    [Fact]
    public async Task AViewerGetsTheAskedEntriesTheyMaySeeAsTheWholeListHasThem()
    {
        using var endpoint = new Endpoint();
        var list = await endpoint.Read(endpoint.Alice, lean: true);
        using var whole = JsonDocument.Parse(list.Body);

        // Asked for in either form of an id, next to one that is not hers, one nobody has, and nonsense.
        var answer = await Ask(endpoint, endpoint.Alice, [endpoint.First.ToString("D"), N(endpoint.Second), N(Guid.NewGuid()), "nonsense", ""]);
        Assert.True(answer.Ready);
        Assert.Equal([N(endpoint.First)], answer.Items.Keys);
        Assert.Equal(whole.RootElement.GetProperty("items").GetProperty(N(endpoint.First)).GetRawText(), answer.Items[N(endpoint.First)]);
        Assert.DoesNotContain("Second secret", answer.Body);
        Assert.DoesNotContain(N(endpoint.Second), answer.Body);

        Assert.Equal([N(endpoint.Second)], (await Ask(endpoint, endpoint.Bob, endpoint.First, endpoint.Second)).Items.Keys);
        // Someone else's posters are refused as the list is.
        Assert.IsType<ForbidResult>(await ForAnother(endpoint));
    }

    private static Task<IActionResult> ForAnother(Endpoint endpoint)
    {
        endpoint.SignIn(endpoint.Bob);
        return ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller).GetTagCache(endpoint.Alice.Id, ids: N(endpoint.First));
    }

    [Fact]
    public async Task AccessIsAskedAboutTheItemsOnThePageAndOnceTheWholeSetIsHeldNotAtAll()
    {
        var newest = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new() { [N(e.SeriesId)] = new() { Type = "Series", LatestEpisodeAdded = 500, LatestEpisodeId = N(newest), LastUpdated = 100 } });
        LimitToLibraries(endpoint);
        endpoint.AliceAccess = [endpoint.First, endpoint.SeriesId];

        var answer = await Ask(endpoint, endpoint.Alice, endpoint.First, endpoint.Second, endpoint.SeriesId, Guid.NewGuid());
        var (query, rest) = (IdQueries(endpoint)[0], IdQueries(endpoint)[1..]);
        // The items the index has, and the episode the series' newest date came from.
        Assert.Equal(new[] { endpoint.First, endpoint.Second, endpoint.SeriesId, newest }.Order(), query.ItemIds.Order());
        Assert.Same(endpoint.Alice, query.User);
        Assert.Equal([UsersLibrary], query.TopParentIds);
        // Then why she does not see the others. Asking for her views would make Jellyfin read every collection.
        Assert.All(rest, about => Assert.Equal(new[] { endpoint.Second, newest }.Order(), about.ItemIds.Order()));
        endpoint.Library.Verify(x => x.ConfigureUserAccess(It.IsAny<InternalItemsQuery>(), It.IsAny<User>()), Times.Never);
        Assert.Equal(new[] { N(endpoint.First), N(endpoint.SeriesId) }.Order(), answer.Items.Keys.Order());
        // She may see the series, not that episode.
        Assert.DoesNotContain("LatestEpisodeAdded", answer.Items[N(endpoint.SeriesId)]);

        // A reader of the whole list left her complete set behind.
        await endpoint.Read(endpoint.Alice);
        endpoint.Library.Invocations.Clear();
        Assert.Equal(answer.Items, (await Ask(endpoint, endpoint.Alice, endpoint.First, endpoint.Second, endpoint.SeriesId)).Items);
        Assert.Empty(IdQueries(endpoint));

        // Until her access changes.
        endpoint.AliceAccess = [endpoint.SeriesId];
        endpoint.Cache.InvalidateUserAccess();
        Assert.Equal([N(endpoint.SeriesId)], (await Ask(endpoint, endpoint.Alice, endpoint.First, endpoint.SeriesId)).Items.Keys);
    }

    private static Dictionary<string, TagCacheEntry> AShow(Endpoint endpoint, Guid season, Guid[] episodes) => episodes
        .Select(id => (N(id), new TagCacheEntry { Type = "Episode", SeriesId = N(endpoint.SeriesId), AudioLanguages = ["eng"], LastUpdated = 100 }))
        .Append((N(season), new() { Type = "Season", SeriesId = N(endpoint.SeriesId), AudioLanguages = ["eng"], QualityEpisodeIds = [.. episodes.Select(N)], LastUpdated = 100 }))
        .Append((N(endpoint.SeriesId), new() { Type = "Series", AudioLanguages = ["eng"], LatestEpisodeAdded = 500, LatestEpisodeId = N(episodes[0]), QualityEpisodeIds = [.. episodes.Select(N)], LastUpdated = 100 }))
        .ToDictionary(item => item.Item1, item => item.Item2);

    /// <summary>
    /// A hundred series name the ids of all their episodes, and each was looked up for every screen. Nothing can hide a title
    /// from somebody who sees every library and has no limit, so nothing is asked, however often the server writes.
    /// </summary>
    [Fact]
    public async Task ForSomebodyWithoutLimitsAScreenOfSeriesAsksNothing()
    {
        var (season, episodes) = (Guid.NewGuid(), Enumerable.Range(0, 40).Select(_ => Guid.NewGuid()).ToArray());
        using var endpoint = new Endpoint(e => AShow(e, season, episodes));
        endpoint.Alice.MaxParentalRatingScore = null;
        endpoint.Alice.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, true);
        endpoint.Alice.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllChannels, true);

        var answer = await Ask(endpoint, endpoint.Alice, endpoint.First, endpoint.Second, endpoint.SeriesId, season, episodes[0]);
        Assert.Equal(new[] { endpoint.First, endpoint.Second, endpoint.SeriesId, season, episodes[0] }.Select(N).Order(), answer.Items.Keys.Order());
        Assert.Contains("LatestEpisodeAdded", answer.Items[N(endpoint.SeriesId)]);
        Assert.Empty(IdQueries(endpoint));

        // A channel's films are items like all others, so whoever may not see every channel is asked about.
        endpoint.Alice.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllChannels, false);
        Assert.Equal([N(endpoint.First)], (await Ask(endpoint, endpoint.Alice, endpoint.First, endpoint.Second, endpoint.SeriesId)).Items.Keys);
        endpoint.Alice.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllChannels, true);
        // The age limit she is given counts with the next screen.
        endpoint.Alice.MaxParentalRatingScore = 10;
        Assert.Equal([N(endpoint.First)], (await Ask(endpoint, endpoint.Alice, endpoint.First, endpoint.Second, endpoint.SeriesId)).Items.Keys);
        // So does a library that is blocked for her, which counts before the permission for all of them.
        endpoint.Alice.MaxParentalRatingScore = null;
        endpoint.Alice.SetPreference(Jellyfin.Database.Implementations.Enums.PreferenceKind.BlockedMediaFolders, [N(Guid.NewGuid())]);
        Assert.Equal([N(endpoint.First)], (await Ask(endpoint, endpoint.Alice, endpoint.First, endpoint.Second, endpoint.SeriesId)).Items.Keys);
    }

    [Fact]
    public async Task ForSomebodyWithSomeLibrariesASeriesStandsForItsSeasonsAndEpisodes()
    {
        var (season, episodes) = (Guid.NewGuid(), Enumerable.Range(0, 40).Select(_ => Guid.NewGuid()).ToArray());
        using var endpoint = new Endpoint(e => AShow(e, season, episodes));
        LimitToLibraries(endpoint);
        endpoint.Alice.MaxParentalRatingScore = null;
        endpoint.AliceAccess = [endpoint.First, endpoint.SeriesId];

        var answer = await Ask(endpoint, endpoint.Alice, endpoint.First, endpoint.Second, endpoint.SeriesId, season, episodes[0]);
        Assert.Equal(new[] { endpoint.First, endpoint.Second, endpoint.SeriesId }.Order(), IdQueries(endpoint)[0].ItemIds.Order());
        Assert.Equal(new[] { endpoint.First, endpoint.SeriesId, season, episodes[0] }.Select(N).Order(), answer.Items.Keys.Order());
        Assert.Contains("LatestEpisodeAdded", answer.Items[N(endpoint.SeriesId)]);

        // The library of the show is taken from her.
        endpoint.AliceAccess = [endpoint.First];
        Assert.Equal([N(endpoint.First)], (await Ask(endpoint, endpoint.Alice, endpoint.First, endpoint.SeriesId, season, episodes[0])).Items.Keys);
    }

    /// <summary>Whether somebody sees a collection depends on what is in it, also without any limit of their own.</summary>
    [Fact]
    public async Task ACollectionIsAlwaysAskedAbout()
    {
        var (seen, empty) = (Guid.NewGuid(), Guid.NewGuid());
        using var endpoint = new Endpoint(_ => new() { [N(seen)] = new() { Type = "BoxSet", LastUpdated = 100 }, [N(empty)] = new() { Type = "BoxSet", LastUpdated = 100 } });
        LimitToLibraries(endpoint);
        endpoint.Alice.MaxParentalRatingScore = null;
        endpoint.Alice.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, true);
        endpoint.Alice.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllChannels, true);
        endpoint.AliceAccess = [seen];
        Assert.Equal(new[] { N(endpoint.First), N(seen) }.Order(), (await Ask(endpoint, endpoint.Alice, endpoint.First, seen, empty)).Items.Keys.Order());
        Assert.Equal(new[] { seen, empty }.Order(), IdQueries(endpoint)[0].ItemIds.Order());
    }

    [Fact]
    public async Task ItemsTheIndexDoesNotHaveCostNoQuery()
    {
        using var endpoint = new Endpoint();
        var answer = await Ask(endpoint, endpoint.Alice, Guid.NewGuid(), Guid.NewGuid());
        Assert.True(answer.Ready);
        Assert.Empty(answer.Items);
        Assert.Empty(IdQueries(endpoint));
    }

    [Fact]
    public async Task ARequestNamesAtMostAHundredItems()
    {
        using var endpoint = new Endpoint();
        var ids = Enumerable.Range(0, JeMediaTagsController.MaxTagEntries).Select(_ => N(Guid.NewGuid())).ToList();
        Assert.Equal(200, (await Ask(endpoint, endpoint.Alice, ids)).Status);
        Assert.Equal(400, (await Ask(endpoint, endpoint.Alice, ids.Append(N(endpoint.First)))).Status);
        Assert.Empty(IdQueries(endpoint));
    }

    [Fact]
    public async Task GuardedEntriesComeStrippedAndAreNamedAsOnesToConfirm()
    {
        var watched = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new() { [N(watched)] = new() { Type = "Episode", SeriesId = N(e.SeriesId), Genres = ["Watched genre"], LastUpdated = 100 } });
        endpoint.AliceAccess = [endpoint.First, endpoint.Episode, watched];
        var open = await Ask(endpoint, endpoint.Alice, endpoint.First, endpoint.Episode, watched);
        Assert.Equal("none", open.StripRevision);
        Assert.Empty(open.Confirm);
        Assert.Contains("Episode secret", open.Body);

        endpoint.GuardSeries();
        endpoint.AlicePlayed.Add(watched);
        var guarded = await Ask(endpoint, endpoint.Alice, endpoint.First, endpoint.Episode, watched);
        Assert.NotEqual("none", guarded.StripRevision);
        Assert.DoesNotContain("Episode secret", guarded.Body);
        Assert.Contains("Watched genre", guarded.Body);
        // Marking an episode watched or not changes its strip without a new revision; a film outside the guard cannot change.
        Assert.Equal(new[] { N(endpoint.Episode), N(watched) }.Order(), guarded.Confirm);

        endpoint.AlicePlayed.Clear();
        var again = await Ask(endpoint, endpoint.Alice, watched);
        Assert.Equal(guarded.StripRevision, again.StripRevision);
        Assert.DoesNotContain("Watched genre", again.Body);
        // The next viewer's own guard decides, not hers.
        Assert.Equal("none", (await Ask(endpoint, endpoint.Bob, endpoint.Second)).StripRevision);
    }

    [Fact]
    public async Task WithACollectionGuardedEveryFilmIsToBeConfirmed()
    {
        // A film can enter the collection at any time, which moves neither the guard's revision nor its entry.
        using var endpoint = new Endpoint();
        endpoint.AliceAccess = [endpoint.First, endpoint.Episode];
        endpoint.GuardSeries();
        var state = new UserSpoilerBlur();
        state.Collections[N(Guid.NewGuid())] = new();
        endpoint.Fixture.Core.Manager.SaveUserConfiguration(N(endpoint.Alice.Id), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        Assert.Equal([N(endpoint.First)], (await Ask(endpoint, endpoint.Alice, endpoint.First, endpoint.Episode)).Confirm);
    }

    [Fact]
    public async Task WhileTheIndexIsNotLoadedTheAnswerSaysSoAtOnceAndWakesIt()
    {
        using var endpoint = new Endpoint(idle: true);
        using var held = new ManualResetEventSlim();
        using var loaded = new ManualResetEventSlim();
        endpoint.Library.Setup(x => x.GetItemIds(It.Is<InternalItemsQuery>(q => q.User == null && q.IsPlayed != true)))
            .Returns((InternalItemsQuery q) => { loaded.Set(); Assert.True(held.Wait(Until.Hang)); return q.MinDateLastSaved != null ? [] : [endpoint.First, endpoint.Second, endpoint.Episode]; });

        // The list waits for the index; the posters on screen do not.
        var early = await Ask(endpoint, endpoint.Alice, endpoint.First);
        Assert.False(early.Ready);
        Assert.Empty(early.Items);
        // The saved index is back in memory, but not yet what changed while it was idle.
        Assert.True(loaded.Wait(Until.Hang));
        Assert.False((await Ask(endpoint, endpoint.Alice, endpoint.First)).Ready);
        held.Set();
        await endpoint.Cache.EnsureLiveForReadAsync(CancellationToken.None);
        var late = await Ask(endpoint, endpoint.Alice, endpoint.First);
        Assert.True(late.Ready);
        Assert.Equal([N(endpoint.First)], late.Items.Keys);
    }

    // The film with reviews is one Alice has, unless a test closes it to her.
    private static Endpoint Reviewed(out Guid film)
    {
        var endpoint = new Endpoint();
        film = endpoint.Store<Movie>("603");
        endpoint.AliceAccess = [endpoint.First, film];
        return endpoint;
    }

    [Fact]
    public async Task ReviewAveragesAreSentAgainOnlyWhenTheyChanged()
    {
        using var endpoint = Reviewed(out _);
        var config = endpoint.Fixture.Plugin.Configuration;
        Assert.Null((await Ask(endpoint, endpoint.Alice, endpoint.First)).Text("reviewRevision"));

        (config.ShowUserReviews, config.ShowUserRatingOnPosters) = (true, true);
        Review(endpoint, 4);
        var first = await AskOnceTheTitlesAreRead(endpoint, endpoint.Alice);
        Assert.Contains("movie:603", first.Text("reviewRatings"));
        var known = first.Text("reviewRevision");
        var second = await Ask(endpoint, endpoint.Alice, [N(endpoint.First)], knownReviews: known);
        Assert.Equal(known, second.Text("reviewRevision"));
        Assert.Null(second.Text("reviewRatings"));

        Review(endpoint, 2);
        var third = await Ask(endpoint, endpoint.Alice, [N(endpoint.First)], knownReviews: known);
        Assert.NotEqual(known, third.Text("reviewRevision"));
        Assert.Contains("movie:603", third.Text("reviewRatings"));
    }

    // The first answer leaves the averages out and has the library read beside it.
    private static async Task<Answer> AskOnceTheTitlesAreRead(Endpoint endpoint, User caller)
    {
        var answer = await Ask(endpoint, caller, endpoint.First);
        if (answer.Text("reviewRevision") is { Length: > 0 }) return answer;
        await endpoint.Cache.ReviewedItemsRead;
        return await Ask(endpoint, caller, endpoint.First);
    }

    // An average names its title: somebody without the film's library, or below its age rating, is not told of it.
    [Fact]
    public async Task ReviewAveragesNameOnlyTitlesTheViewerHas()
    {
        using var endpoint = Reviewed(out var film);
        var config = endpoint.Fixture.Plugin.Configuration;
        (config.ShowUserReviews, config.ShowUserRatingOnPosters) = (true, true);
        LimitToLibraries(endpoint);
        Review(endpoint, 4);
        Review(endpoint, 5, "603:s1:e2", "tv");
        Assert.Equal(["movie:603"], await Averages());
        Assert.Contains("movie:603", (await endpoint.Read(endpoint.Alice)).Body);

        // Asked again for the same titles and access, nobody asks the library again.
        endpoint.Library.Invocations.Clear();
        var opened = endpoint.Database.Opened;
        Assert.Equal(["movie:603"], await Averages());
        Assert.Empty(IdQueries(endpoint));

        // Bob has another film only. Which items the titles are is the same for him, so the database is not read again.
        Assert.Empty(await Averages(endpoint.Bob));
        Assert.Equal(opened, endpoint.Database.Opened);
        Assert.DoesNotContain("movie:603", (await endpoint.Read(endpoint.Bob)).Body);
        // Who moderates the reviews gets them all.
        Assert.Contains("tv:603:s1:e2", (await endpoint.Read(endpoint.Bob, admin: true)).Body);

        // From the moment it is closed to her.
        endpoint.AliceAccess = [endpoint.First];
        endpoint.Cache.InvalidateUserAccess();
        Assert.DoesNotContain("movie:603", (await Ask(endpoint, endpoint.Alice, endpoint.First)).Body);
        Assert.Empty(await Averages());
        endpoint.AliceAccess = [endpoint.First, film];
        endpoint.Cache.InvalidateUserAccess();
        Assert.Equal(["movie:603"], await Averages());

        async Task<string[]> Averages(User? caller = null)
        {
            var answer = await AskOnceTheTitlesAreRead(endpoint, caller ?? endpoint.Alice);
            return [.. answer.Root.GetProperty("reviewRatings").EnumerateObject().Select(average => average.Name)];
        }
    }

    // Jellyfin hides an episode with a stricter rating or a blocked tag of its own from a child, and leaves its series open.
    [Fact]
    public async Task ReviewAveragesNameNoEpisodeHiddenFromTheViewer()
    {
        using var endpoint = new Endpoint();
        var config = endpoint.Fixture.Plugin.Configuration;
        (config.ShowUserReviews, config.ShowUserRatingOnPosters) = (true, true);
        var series = endpoint.Store<MediaBrowser.Controller.Entities.TV.Series>("1399");
        endpoint.AliceAccess = [endpoint.First, series];
        LimitToLibraries(endpoint);
        var episodes = new[] { 1, 2 }.Select(number => new MediaBrowser.Controller.Entities.TV.Episode { Id = Guid.NewGuid(), SeriesId = series, ParentIndexNumber = 1, IndexNumber = number }).ToArray();
        using (var db = endpoint.Database.CreateDbContext())
        {
            db.BaseItems.AddRange(episodes.Select(episode => new BaseItemEntity { Id = episode.Id, Type = typeof(MediaBrowser.Controller.Entities.TV.Episode).FullName!, SeriesId = series, ParentIndexNumber = 1, IndexNumber = episode.IndexNumber }));
            db.SaveChanges();
        }

        endpoint.Library.Setup(l => l.GetItemById<BaseItem>(episodes[0].Id, endpoint.Alice)).Returns(episodes[0]);
        foreach (var key in new[] { "1399", "1399:s1:e1", "1399:s1:e2", "1399:s1:e3" }) Review(endpoint, 2, key, "tv", endpoint.Bob); // no third one is here
        Assert.Equal(["tv:1399 2 of 1", "tv:1399:s1:e1 2 of 1", "tv:1399:s1:e3 2 of 1"], await Averages());

        // Her own rating stays, and at its place, as that of an episode that is not here does: otherwise she would know that this one is.
        foreach (var key in new[] { "1399:s1:e4", "1399:s1:e2", "1399:s1:e5" }) Review(endpoint, 4, key, "tv");
        Assert.Equal(["tv:1399 2 of 1", "tv:1399:s1:e1 2 of 1", "tv:1399:s1:e3 2 of 1", "tv:1399:s1:e4 4 of 1", "tv:1399:s1:e2 4 of 1", "tv:1399:s1:e5 4 of 1"], await Averages());

        async Task<string[]> Averages() => [.. (await AskOnceTheTitlesAreRead(endpoint, endpoint.Alice)).Root.GetProperty("reviewRatings").EnumerateObject()
            .Select(average => $"{average.Name} {average.Value.GetProperty("average")} of {average.Value.GetProperty("count")}")];
    }

    // The tag cache can lack a title: its library is left out or only just back, or its file could not be read. The chip stays.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ReviewAveragesOfTitlesTheTagCacheLacksStay(bool libraryLeftOut)
    {
        using var endpoint = Reviewed(out _);
        var config = endpoint.Fixture.Plugin.Configuration;
        (config.ShowUserReviews, config.ShowUserRatingOnPosters) = (true, true);
        if (libraryLeftOut) (config.TagCacheExcludeLibraries, config.TagCacheExcludedLibraryIds) = (true, N(Guid.NewGuid()));
        // Closed to her, and a series that only shares its number with the film she has.
        endpoint.Store<Movie>("604");
        Review(endpoint, 4);
        Review(endpoint, 4, "604");
        Review(endpoint, 4, "603", "tv");
        var averages = (await AskOnceTheTitlesAreRead(endpoint, endpoint.Alice)).Root.GetProperty("reviewRatings").EnumerateObject().Select(average => average.Name);
        Assert.Equal(["movie:603"], averages);
        Assert.DoesNotContain("movie:60", (await Ask(endpoint, endpoint.Bob, endpoint.First)).Text("reviewRatings"));
        // No items are loaded for it.
        Assert.DoesNotContain(endpoint.Library.Invocations, call => call.Method.Name == nameof(ILibraryManager.GetItemList));
    }

    // Whose reviews one may read differs from person to person, so the titles do too. One read of the library serves them all.
    [Fact]
    public async Task TheLibraryIsReadOnceForPeopleWhoReadDifferentReviews()
    {
        using var endpoint = Reviewed(out var film);
        endpoint.AliceAccess = [film, endpoint.Store<Movie>("604")];
        await Both();
        endpoint.Cache.InvalidateUserAccess();
        var opened = endpoint.Database.Opened;
        await Both();
        Assert.Equal(opened + 1, endpoint.Database.Opened);

        async Task Both()
        {
            // She has the other film too, but nobody told her that somebody wrote about it.
            Assert.Equal(["movie:603"], await Visible(endpoint.Alice, "movie:603"));
            Assert.Empty(await Visible(endpoint.Bob, "movie:604"));
        }

        async Task<IReadOnlySet<string>> Visible(User user, string title)
        {
            if (endpoint.Cache.VisibleReviewedTitles(user, [title])?.Visible is { } known) return known;
            await endpoint.Cache.ReviewedItemsRead;
            return endpoint.Cache.VisibleReviewedTitles(user, [title])!.Value.Visible;
        }
    }

    // What is kept for each account goes with the account.
    [Fact]
    public async Task WhatADeletedAccountWasFoundToHaveIsForgotten()
    {
        using var endpoint = Reviewed(out _);
        IReadOnlySet<string>? Visible() => endpoint.Cache.VisibleReviewedTitles(endpoint.Alice, ["movie:603"])?.Visible;
        Visible();
        await endpoint.Cache.ReviewedItemsRead;
        Assert.Equal(["movie:603"], Visible()!);
        endpoint.Library.Invocations.Clear();
        Visible();
        Assert.Empty(IdQueries(endpoint));

        endpoint.Cache.OnUserDeleted(endpoint.Alice.Id);
        Visible();
        Assert.NotEmpty(IdQueries(endpoint));
    }

    // The library's numbers have no index: on a large one they take a while, and the posters on screen are not kept waiting.
    [Fact]
    public async Task PostersDoNotWaitUntilTheReviewedTitlesAreRead()
    {
        using var endpoint = Reviewed(out _);
        var config = endpoint.Fixture.Plugin.Configuration;
        (config.ShowUserReviews, config.ShowUserRatingOnPosters) = (true, true);
        Review(endpoint, 4);
        using var held = new ManualResetEventSlim();
        endpoint.Database.Held = held;
        var opened = endpoint.Database.Opened;
        for (var i = 0; i < 2; i++)
        {
            var early = await Task.Run(() => Ask(endpoint, endpoint.Alice, endpoint.First));
            Assert.False(endpoint.Cache.ReviewedItemsRead.IsCompleted);
            Assert.Equal([N(endpoint.First)], early.Items.Keys);
            Assert.Null(early.Text("reviewRatings"));
        }

        held.Set();
        await endpoint.Cache.ReviewedItemsRead;
        Assert.Equal(opened + 1, endpoint.Database.Opened);
        Assert.Contains("movie:603", (await Ask(endpoint, endpoint.Alice, endpoint.First)).Text("reviewRatings"));

        // After a minute they are read again. The averages stay meanwhile, for titles that are still open to her.
        endpoint.Cache.AccessSetTtl = TimeSpan.Zero;
        held.Reset();
        Assert.Contains("movie:603", (await Task.Run(() => Ask(endpoint, endpoint.Alice, endpoint.First))).Text("reviewRatings"));
        endpoint.AliceAccess = [endpoint.First];
        Assert.DoesNotContain("movie:603", (await Task.Run(() => Ask(endpoint, endpoint.Alice, endpoint.First))).Text("reviewRatings"));
        Assert.False(endpoint.Cache.ReviewedItemsRead.IsCompleted);
        held.Set();
        await endpoint.Cache.ReviewedItemsRead;
    }

    // A list that lacks a title says that it has no review. For one that just came into the library the page is to ask instead.
    [Fact]
    public async Task ATitleThatJustCameIntoTheLibraryIsNotTakenForOneWithoutReviews()
    {
        using var endpoint = Reviewed(out var film);
        var config = endpoint.Fixture.Plugin.Configuration;
        (config.ShowUserReviews, config.ShowUserRatingOnPosters) = (true, true);
        foreach (var title in new[] { "603", "604", "605", "606" }) Review(endpoint, 4, title);
        Assert.DoesNotContain("movie:604", (await AskOnceTheTitlesAreRead(endpoint, endpoint.Alice)).Text("reviewRatings"));
        endpoint.Cache.FreshReadWait = Timeout.InfiniteTimeSpan;

        // Its page has the change taken in first.
        var added = Add("604");
        endpoint.Cache.EnqueueUpdate(added);
        Assert.Null((await Ask(endpoint, endpoint.Alice, added)).Text("reviewRatings"));
        await endpoint.Cache.ReviewedItemsRead;
        Assert.Contains("movie:604", (await Ask(endpoint, endpoint.Alice, added)).Text("reviewRatings"));

        // One that Jellyfin did not report is found by the read after a minute.
        Add("605");
        endpoint.Cache.AccessSetTtl = TimeSpan.Zero;
        Assert.DoesNotContain("movie:605", (await Ask(endpoint, endpoint.Alice, endpoint.First)).Text("reviewRatings"));
        await endpoint.Cache.ReviewedItemsRead;
        endpoint.Cache.AccessSetTtl = TimeSpan.FromMinutes(1);
        Assert.Contains("movie:605", (await Ask(endpoint, endpoint.Alice, endpoint.First)).Text("reviewRatings"));

        // In a large scan no page waits for the change.
        var scanned = Add("606");
        endpoint.Cache.EnqueueUpdate(scanned);
        for (var i = 0; i < Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.TagCacheService.FreshReadMaxChanges; i++) endpoint.Cache.EnqueueUpdate(Guid.NewGuid());
        Assert.Null((await Ask(endpoint, endpoint.Alice, scanned)).Text("reviewRatings"));

        Guid Add(string tmdb)
        {
            var id = endpoint.Store<Movie>(tmdb);
            endpoint.AliceAccess = [.. endpoint.AliceAccess, id];
            return id;
        }
    }

    [Fact]
    public async Task PostersKeepTheirTagsWhenTheReviewedTitlesCannotBeRead()
    {
        using var endpoint = Reviewed(out _);
        var config = endpoint.Fixture.Plugin.Configuration;
        (config.ShowUserReviews, config.ShowUserRatingOnPosters) = (true, true);
        Review(endpoint, 4);
        endpoint.Database.Locked = true;
        var answer = await Ask(endpoint, endpoint.Alice, endpoint.First);
        Assert.Equal([N(endpoint.First)], answer.Items.Keys);
        // No list: the page asks for the posters it shows, as it did before there was one.
        Assert.Null(answer.Text("reviewRatings"));
        await endpoint.Cache.ReviewedItemsRead;
        endpoint.Database.Locked = false;
        Assert.Contains("movie:603", (await AskOnceTheTitlesAreRead(endpoint, endpoint.Alice)).Text("reviewRatings"));
    }

    // Put on record by hand: the route asks Jellyfin's library whether Alice's limit leaves her the title, and there is none here.
    private static void Review(Endpoint endpoint, int rating, string tmdbKey = "603", string mediaType = "movie", User? by = null)
        => endpoint.Fixture.Core.Manager.UpsertReview((by ?? endpoint.Alice).Id.ToString("N"), mediaType, tmdbKey, "Fine", rating, DateTime.UtcNow.ToString("o"));
}
