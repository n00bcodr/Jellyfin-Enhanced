using System.Text.Json;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Moq;

namespace JE.Tests.Features.Seerr;

public class RequestRemovalPlannerTests
{
    private static RequestRemovalPlanner.Candidate Movie(int requestStatus = 2, int mediaStatus = 5)
        => new(1, false, requestStatus, mediaStatus, Array.Empty<int>(), new Dictionary<int, int>());

    private static RequestRemovalPlanner.Candidate Tv(int[] seasons, Dictionary<int, int> statuses, int requestStatus = 2)
        => new(2, true, requestStatus, 4, seasons, statuses);

    private static bool DecideMovie(RequestRemovalPlanner.Candidate c, params bool[] versionsPlayed)
        => RequestRemovalPlanner.Decide(c, versionsPlayed, null).Remove;

    private static bool DecideTv(RequestRemovalPlanner.Candidate c, Dictionary<int, bool[]> episodesPlayed)
        => RequestRemovalPlanner.Decide(c, null, episodesPlayed.ToDictionary(e => e.Key, e => (IReadOnlyCollection<bool>)e.Value)).Remove;

    [Theory]
    [InlineData(1, false)]
    [InlineData(2, true)]
    [InlineData(3, false)]
    [InlineData(4, false)]
    [InlineData(5, true)]
    public void OnlyApprovedOrCompletedRequestsAreRemoved(int requestStatus, bool removed)
        => Assert.Equal(removed, DecideMovie(Movie(requestStatus), true));

    [Fact]
    public void AMovieThatIsNotAvailableIsKept()
        => Assert.False(DecideMovie(Movie(mediaStatus: 3), true));

    [Fact]
    public void AnUnwatchedMovieIsKept()
        => Assert.False(DecideMovie(Movie(), false));

    [Fact]
    public void AWatchedMovieIsRemovedRightAway()
        => Assert.True(DecideMovie(Movie(), true));

    [Fact]
    public void AnyWatchedVersionOfAMovieCounts()
        => Assert.True(DecideMovie(Movie(), false, true));

    [Fact]
    public void ASeriesIsRemovedOnceEveryRequestedSeasonIsWatched()
    {
        var c = Tv([1, 2], new() { [1] = 5, [2] = 5 });
        Assert.True(DecideTv(c, new() { [1] = [true, true], [2] = [true, true] }));
    }

    [Fact]
    public void ASeriesWithOneUnwatchedEpisodeIsKept()
    {
        var c = Tv([1], new() { [1] = 5 });
        Assert.False(DecideTv(c, new() { [1] = [true, false] }));
    }

    [Fact]
    public void ASeriesWithARequestedSeasonNotAvailableIsKept()
    {
        var c = Tv([1, 2], new() { [1] = 5, [2] = 4 });
        Assert.False(DecideTv(c, new() { [1] = [true], [2] = [true] }));
    }

    [Fact]
    public void ASeriesWithARequestedSeasonMissingFromTheLibraryIsKept()
    {
        var c = Tv([1, 2], new() { [1] = 5, [2] = 5 });
        Assert.False(DecideTv(c, new() { [1] = [true] }));
    }

    [Fact]
    public void SeasonsTheRequestDidNotAskForAreIgnored()
    {
        var c = Tv([2], new() { [1] = 2, [2] = 5 });
        Assert.True(DecideTv(c, new() { [1] = [false], [2] = [true] }));
    }

    [Fact]
    public void ParsingReadsTheRequestQualityAndRequester()
    {
        using var doc = JsonDocument.Parse("""
            {"id":9,"status":2,"type":"tv","is4k":true,
             "media":{"tmdbId":1399,"status":5,"status4k":3,"seasons":[{"seasonNumber":1,"status":5,"status4k":3}]},
             "seasons":[{"seasonNumber":1}],
             "requestedBy":{"id":4,"jellyfinUserId":"aa-bb"}}
            """);
        var parsed = AutoRequestRemovalTask.Parse(doc.RootElement)!;
        Assert.Equal(9, parsed.Candidate.RequestId);
        Assert.True(parsed.Candidate.IsTv);
        Assert.Equal(3, parsed.Candidate.MediaStatus);
        Assert.Equal(3, parsed.Candidate.SeasonStatuses[1]);
        Assert.Equal(1399, parsed.TmdbId);
        Assert.Equal("aabb", parsed.RequesterJellyfinId);
    }
}

[Collection("Plugin singleton")]
public class AutoRequestRemovalTaskTests
{
    private sealed record Run(List<string> Deleted, List<string> Queries, List<string> DetailReads, bool SentApiUser, string Log, string? Failed);

    private sealed record Req(int Id, string Type, int TmdbId, Guid Requester, int Status = 2, int MediaStatus = 5, int[]? Seasons = null);

    // A row of Seerr's request list. Like the real one, it has no media.seasons.
    private static object Row(Req r) => new
    {
        id = r.Id,
        status = r.Status,
        type = r.Type,
        media = new { tmdbId = r.TmdbId, status = r.MediaStatus },
        seasons = (r.Seasons ?? []).Select(s => new { seasonNumber = s }),
        requestedBy = new { id = 1, jellyfinUserId = r.Requester.ToString() }
    };

    // GET /api/v1/request/{id}: the same request with media.seasons and each season's status.
    private static object Detail(Req r) => new
    {
        id = r.Id,
        status = r.Status,
        type = r.Type,
        media = new
        {
            tmdbId = r.TmdbId,
            status = r.MediaStatus,
            seasons = (r.Seasons ?? []).Select(s => new { seasonNumber = s, status = r.MediaStatus })
        },
        seasons = (r.Seasons ?? []).Select(s => new { seasonNumber = s }),
        requestedBy = new { id = 1, jellyfinUserId = r.Requester.ToString() }
    };

    private static void SetupUsers(Mock<IUserManager> users, params User[] list)
    {
        var parameter = System.Linq.Expressions.Expression.Parameter(typeof(IUserManager), "u");
        var method = typeof(IUserManager).GetMethod("GetUsers", Type.EmptyTypes);
        System.Linq.Expressions.Expression body = method != null
            ? System.Linq.Expressions.Expression.Call(parameter, method)
            : System.Linq.Expressions.Expression.Property(parameter, "Users");
        users.Setup(System.Linq.Expressions.Expression.Lambda<Func<IUserManager, IEnumerable<User>>>(body, parameter)).Returns(list);
    }

    /// <param name="watchedBy">Which user watched the movie (and every episode that is not in <paramref name="unwatched"/>), just now.</param>
    private static async Task<Run> Execute(
        Req[] requests,
        User requester,
        User watchedBy,
        bool enabled = true,
        bool failSecondPage = false,
        int deleteStatus = 204,
        string blocked = "",
        Episode[]? episodes = null,
        int detailStatus = 200,
        string? deleteAnswer = null,
        bool watchedUnknown = false,
        Episode[]? unwatched = null,
        string? list = null)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.JellyseerrEnabled = true;
        config.AutoRequestRemovalEnabled = enabled;
        config.JellyseerrUrls = "http://seerr.test";
        config.JellyseerrApiKey = "test-key";
        config.JellyseerrImportBlockedUsers = blocked;

        var movie = new Movie { Id = Guid.NewGuid(), Name = "Matrix", ProviderIds = new() { ["Tmdb"] = "603" } };
        var series = new Series { Id = Guid.NewGuid(), Name = "Thrones", ProviderIds = new() { ["Tmdb"] = "1399" } };
        episodes ??= [];

        var library = new Mock<ILibraryManager>();
        library.Holds([movie, series, .. episodes]);

        var users = new Mock<IUserManager>();
        SetupUsers(users, requester.Id == watchedBy.Id ? [requester] : [requester, watchedBy]);

        var dataManager = new Mock<IUserDataManager>();
        dataManager.Setup(m => m.GetUserData(It.IsAny<User>(), It.IsAny<BaseItem>()))
            .Returns((User u, BaseItem item) => watchedUnknown ? throw new IOException("database is locked") : u.Id == watchedBy.Id && unwatched?.Contains(item) != true
                ? new UserItemData { Key = "k", Played = true, LastPlayedDate = DateTime.UtcNow }
                : new UserItemData { Key = "k" });
        dataManager.AnswersBatches();

        var deleted = new List<string>();
        var queries = new List<string>();
        var detailReads = new List<string>();
        var sentApiUser = false;
        using var transport = new IntegrationTransport((request, ct) =>
        {
            if (request.Method == HttpMethod.Delete)
            {
                deleted.Add(request.RequestUri!.AbsolutePath);
                sentApiUser |= request.Headers.Contains("X-Api-User");
                var answer = new HttpResponseMessage((System.Net.HttpStatusCode)deleteStatus);
                if (deleteAnswer != null) answer.Content = new StringContent(deleteAnswer == "text/html" ? "<html>Sign in</html>" : "{\"message\":\"Login required\"}", System.Text.Encoding.UTF8, deleteAnswer);
                return Task.FromResult(answer);
            }

            if (request.RequestUri!.AbsolutePath != "/api/v1/request")
            {
                detailReads.Add(request.RequestUri.AbsolutePath);
                var id = int.Parse(request.RequestUri.AbsolutePath.Split('/')[^1]);
                if (detailStatus != 200) return Task.FromResult(new HttpResponseMessage((System.Net.HttpStatusCode)detailStatus));
                return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(Detail(requests.Single(r => r.Id == id)))));
            }

            var query = System.Web.HttpUtility.ParseQueryString(request.RequestUri!.Query);
            queries.Add(request.RequestUri.Query);
            var skip = int.Parse(query["skip"]!);
            var take = int.Parse(query["take"]!);
            if (failSecondPage && skip > 0) return Task.FromResult(new HttpResponseMessage(System.Net.HttpStatusCode.InternalServerError));
            if (list != null) return Task.FromResult(IntegrationTransport.Response(list));
            var page = requests.Skip(skip).Take(take).Select(Row).ToList();
            return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(new { results = page })));
        });

        var task = new AutoRequestRemovalTask(library.Object, users.Object, dataManager.Object, transport, f.Core.Logger);
        var failed = await Record.ExceptionAsync(() => task.ExecuteAsync(null!, default));
        return new Run(deleted, queries, detailReads, sentApiUser, File.ReadAllText(f.Core.Logger.CurrentLogFilePath), failed?.Message);
    }

    private static User NewUser(string name) => new(name, "default", "default") { Id = Guid.NewGuid() };

    [Fact]
    public async Task AMovieWatchedByItsRequesterIsRemovedWithTheApiKeyOnly()
    {
        var alice = NewUser("alice");
        KeptSeerrAnswers.Keep();
        var run = await Execute([new Req(11, "movie", 603, alice.Id)], alice, alice);
        Assert.Equal(["/api/v1/request/11"], run.Deleted);
        Assert.False(run.SentApiUser);
        // Nobody is shown the film as requested any more.
        Assert.Equal(KeptSeerrAnswers.OfTheFilm, KeptSeerrAnswers.Gone());
    }

    [Theory]
    [InlineData(502, true)] // it may be gone
    [InlineData(403, false)]
    public async Task ARemovalWithoutAClearAnswerForgetsTheTitleAndARefusedOneDoesNot(int status, bool forgets)
    {
        var alice = NewUser("alice");
        KeptSeerrAnswers.Keep();
        await Execute([new Req(11, "movie", 603, alice.Id)], alice, alice, deleteStatus: status);
        Assert.Equal(forgets ? KeptSeerrAnswers.OfTheFilm : [], KeptSeerrAnswers.Gone());
    }

    [Fact]
    public async Task AnotherUserWatchingDoesNotRemoveTheRequest()
    {
        var alice = NewUser("alice");
        var bob = NewUser("bob");
        var run = await Execute([new Req(11, "movie", 603, alice.Id)], alice, bob);
        Assert.Empty(run.Deleted);
    }

    [Fact]
    public async Task TurnedOffSendsNothing()
    {
        var alice = NewUser("alice");
        var run = await Execute([new Req(11, "movie", 603, alice.Id)], alice, alice, enabled: false);
        Assert.Empty(run.Deleted);
        Assert.Empty(run.Queries);
    }

    [Fact]
    public async Task PendingRequestsAreKept()
    {
        var alice = NewUser("alice");
        var run = await Execute([new Req(11, "movie", 603, alice.Id, Status: 1)], alice, alice);
        Assert.Empty(run.Deleted);
    }

    [Fact]
    public async Task ABlockedRequesterIsSkipped()
    {
        var alice = NewUser("alice");
        var run = await Execute([new Req(11, "movie", 603, alice.Id)], alice, alice, blocked: alice.Id.ToString("N"));
        Assert.Empty(run.Deleted);
    }

    [Fact]
    public async Task AFailedPageRemovesNothing()
    {
        var alice = NewUser("alice");
        var requests = Enumerable.Range(1, 150).Select(i => new Req(i, "movie", 603, alice.Id)).ToArray();
        var run = await Execute(requests, alice, alice, failSecondPage: true);
        Assert.Empty(run.Deleted);
        // Shown as failed in Scheduled Tasks, not as a run that found nothing to remove.
        Assert.Contains("nothing was removed", run.Failed);
    }

    [Fact]
    public async Task EveryPageIsReadBeforeActing()
    {
        var alice = NewUser("alice");
        var requests = Enumerable.Range(1, 150).Select(i => new Req(i, "movie", i == 150 ? 603 : 999, alice.Id)).ToArray();
        var run = await Execute(requests, alice, alice);
        Assert.Equal(2, run.Queries.Count);
        Assert.Equal(["/api/v1/request/150"], run.Deleted);
    }

    [Fact]
    public async Task ARequestAlreadyGoneCountsAsRemoved()
    {
        var alice = NewUser("alice");
        var run = await Execute([new Req(11, "movie", 603, alice.Id), new Req(12, "movie", 603, alice.Id)], alice, alice, deleteStatus: 404);
        Assert.Equal(["/api/v1/request/11", "/api/v1/request/12"], run.Deleted);
    }

    // A proxy in front of Seerr answers with its own page, or with a message in JSON: nothing was removed.
    [Theory]
    [InlineData(204, null, 1)]
    [InlineData(200, "application/json", 0)]
    [InlineData(200, "text/html", 0)]
    public async Task OnlySeerrsOwnAnswerCountsAsRemoved(int status, string? answer, int removed)
    {
        var alice = NewUser("alice");
        var run = await Execute([new Req(11, "movie", 603, alice.Id)], alice, alice, deleteStatus: status, deleteAnswer: answer);
        Assert.Equal(["/api/v1/request/11"], run.Deleted);
        Assert.Contains($"Removed {removed} of 1 requests", run.Log);
        Assert.Equal(removed == 0, run.Failed != null);
    }

    // A run that left something undone does not show as "Completed" in Scheduled Tasks.
    [Theory]
    [InlineData(500, false)]
    [InlineData(204, true)]
    public async Task ARequestThatCouldNotBeCheckedOrRemovedIsAFailedRun(int deleteStatus, bool watchedUnknown)
    {
        var alice = NewUser("alice");
        var run = await Execute([new Req(11, "movie", 603, alice.Id)], alice, alice, deleteStatus: deleteStatus, watchedUnknown: watchedUnknown);
        Assert.StartsWith("1 request(s) could not be checked, or their removal was not confirmed.", run.Failed);
    }

    private static Episode Ep(int season, int episode) => new() { Id = Guid.NewGuid(), ParentIndexNumber = season, IndexNumber = episode };

    [Fact]
    public async Task AFullyWatchedSeasonRemovesTheSeriesRequest()
    {
        // The list has no season statuses, so the task reads them from the request itself.
        var alice = NewUser("alice");
        var run = await Execute([new Req(21, "tv", 1399, alice.Id, Seasons: [1])], alice, alice, episodes: [Ep(1, 1), Ep(1, 2)]);
        Assert.Equal(["/api/v1/request/21"], run.DetailReads);
        Assert.Equal(["/api/v1/request/21"], run.Deleted);

        var noEpisodes = await Execute([new Req(21, "tv", 1399, alice.Id, Seasons: [1])], alice, alice);
        Assert.Empty(noEpisodes.Deleted);
    }

    [Fact]
    public async Task AnUnwatchedSeriesRequestCostsNoExtraCall()
    {
        var alice = NewUser("alice");
        var bob = NewUser("bob");
        var run = await Execute([new Req(21, "tv", 1399, alice.Id, Seasons: [1])], alice, bob, episodes: [Ep(1, 1)]);
        Assert.Empty(run.DetailReads);
        Assert.Empty(run.Deleted);
    }

    [Fact]
    public async Task ASeasonSeerrStillCallsUnavailableKeepsTheSeriesRequest()
    {
        var alice = NewUser("alice");
        var run = await Execute([new Req(21, "tv", 1399, alice.Id, MediaStatus: 4, Seasons: [1])], alice, alice, episodes: [Ep(1, 1)]);
        Assert.Equal(["/api/v1/request/21"], run.DetailReads);
        Assert.Empty(run.Deleted);
    }

    [Fact]
    public async Task AnUnreadableRequestIsKeptForTheNextRun()
    {
        var alice = NewUser("alice");
        var run = await Execute([new Req(21, "tv", 1399, alice.Id, Seasons: [1]), new Req(11, "movie", 603, alice.Id)], alice, alice,
            episodes: [Ep(1, 1)], detailStatus: 500);
        Assert.Equal(["/api/v1/request/11"], run.Deleted);
        Assert.Contains("1 watched request(s) could not be read", run.Failed);
    }
    // The seasons asked for, and what the library has: "s0e1" was watched by the requester, "s0e1-" was not.
    [Theory]
    [InlineData(new[] { 0 }, "s0e1 s0e2", true)]
    [InlineData(new[] { 0, 1 }, "s0e1 s1e1", true)]
    [InlineData(new[] { 0 }, "s0e1 s0e2-", false)]
    [InlineData(new[] { 0, 1 }, "s0e1- s1e1", false)]
    [InlineData(new[] { 0, 1 }, "s0e1 s1e1-", false)]
    [InlineData(new[] { 0, 1 }, "s1e1", false)] // the specials are not in the library
    [InlineData(new[] { 1 }, "s0e1- s1e1", true)] // the specials were not asked for
    public async Task TheSpecialsCountLikeAnyOtherSeasonThatWasAskedFor(int[] seasons, string library, bool removed)
    {
        var alice = NewUser("alice");
        var episodes = library.Split(' ').Select(name => (Watched: name[^1] != '-', Episode: Ep(name[1] - '0', name[3] - '0'))).ToArray();
        var run = await Execute([new Req(21, "tv", 1399, alice.Id, Seasons: seasons)], alice, alice,
            episodes: [.. episodes.Select(e => e.Episode)], unwatched: [.. episodes.Where(e => !e.Watched).Select(e => e.Episode)]);
        Assert.Equal(removed ? ["/api/v1/request/21"] : [], run.Deleted);
    }

    // It may be the one season that was not watched.
    [Fact]
    public async Task ARequestWithASeasonThatHasNoNumberIsKept()
    {
        var alice = NewUser("alice");
        var run = await Execute([], alice, alice, episodes: [Ep(1, 1)], list: $$$"""
            {"results":[{"id":21,"status":2,"type":"tv","seasons":[{"seasonNumber":1},{}],"requestedBy":{"id":1,"jellyfinUserId":"{{{alice.Id}}}"},
             "media":{"tmdbId":1399,"status":5,"seasons":[{"seasonNumber":1,"status":5},{"seasonNumber":2,"status":5}]}}]}
            """);
        Assert.Empty(run.Deleted);
    }

    [Fact]
    public async Task SpecialsThatOnlySomebodyElseWatchedKeepTheRequest()
    {
        var alice = NewUser("alice");
        var run = await Execute([new Req(21, "tv", 1399, alice.Id, Seasons: [0])], alice, NewUser("bob"), episodes: [Ep(0, 1)]);
        Assert.Empty(run.Deleted);
    }
}
