using System.Globalization;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Moq;

namespace JE.Tests.Features.DetailsProviders;

/// <summary>
/// The scheduled task that has the content warnings of new titles ready before anybody opens them. It shares one small
/// monthly allowance with the people who browse, so what it asks for, how fast and when it stops is what counts.
/// </summary>
[Collection("Plugin singleton")]
public sealed class ContentWarningsFetchTaskTests : IDisposable
{
    private readonly ApiPluginFixture _plugin = new();
    private readonly Mock<ILibraryManager> _library = new();
    private readonly VirtualClock _clock = new(new DateTimeOffset(2026, 12, 15, 12, 0, 0, TimeSpan.Zero));
    private readonly IntegrationTransport _transport;
    private DoesTheDogDieService _service;
    private readonly List<BaseItem> _titles = [];

    // What was searched for, in this order, and when each request was sent.
    private readonly List<string> _searched = [];
    private readonly List<DateTimeOffset> _sent = [];
    // What the key has left this month (null: the answers do not say), and what the service does with the search for a title.
    private int? _remaining = 5000;
    private Func<string, (int Status, TimeSpan? RetryAfter)> _search = _ => (200, null);
    // Titles whose answer has no list of votes.
    private string[] _withoutVotes = [];
    // What the search answers in place of the title, and the votes the title has.
    private string? _found;
    private string _votes = Votes(yes: 9);
    private static string Votes(int yes) => $$"""{"topicId":1,"topicName":"a dog dies","yesSum":{{yes}},"noSum":1}""";

    public ContentWarningsFetchTaskTests()
    {
        _plugin.Plugin.Configuration.DoesTheDogDieEnabled = true;
        _plugin.Plugin.Configuration.DoesTheDogDieApiKey = "key";
        _library.Holds(_titles);
        _transport = new IntegrationTransport((request, _) =>
        {
            _sent.Add(_clock.GetUtcNow());
            var id = request.RequestUri!.Query.Replace("?tmdb=", string.Empty, StringComparison.Ordinal);
            var (status, retryAfter) = (200, (TimeSpan?)null);
            if (id.Length > 0)
            {
                _searched.Add(id);
                (status, retryAfter) = _search(id);
            }

            var answer = IntegrationTransport.Response(id.Length > 0
                ? _found ?? $$"""[{"id":{{id}},"itemTypeId":15,"itemTypeName":"Movie"},{"id":{{id}},"itemTypeId":16,"itemTypeName":"TV Show"}]"""
                : _withoutVotes.Contains(request.RequestUri.Segments[^1]) ? """{"name":"Title"}"""
                : $$"""{"name":"Title","topicItemStats":[{{_votes}}]}""", status);
            if (_remaining is { } remaining)
            {
                _remaining = --remaining;
                answer.Headers.Add("x-ratelimit-remaining-month", remaining.ToString(CultureInfo.InvariantCulture));
                answer.Headers.Add("x-ratelimit-limit-month", "5000");
            }

            if (retryAfter is { } wait) answer.Headers.RetryAfter = new(wait);
            return Task.FromResult(answer);
        });
        _service = Service();
    }

    private DoesTheDogDieService Service() => new(_transport, _plugin.Core.Paths.Object, _plugin.Core.Logger) { Clock = _clock };

    public void Dispose()
    {
        _service.Dispose();
        _transport.Dispose();
        _plugin.Dispose();
    }

    private void Has<T>(string? tmdbId, double daysAgo) where T : BaseItem, new()
    {
        var title = new T { Id = Guid.NewGuid(), DateCreated = _clock.GetUtcNow().UtcDateTime.AddDays(-daysAgo) };
        if (tmdbId != null) title.ProviderIds = new() { ["Tmdb"] = tmdbId };
        _titles.Add(title);
        title.GetBaseItemKind();
    }

    /// <summary>Runs the task to its end; the time it waits for passes at once.</summary>
    private async Task Run(CancellationToken cancellationToken = default, Action? waited = null)
    {
        var run = new ContentWarningsFetchTask(_library.Object, _service, _plugin.Core.Logger).ExecuteAsync(new Progress<double>(), cancellationToken);
        while (true)
        {
            await Until.True(() => run.IsCompleted || _clock.Due.Length > 0, "the task goes on or ends");
            if (run.IsCompleted) break;
            waited?.Invoke();
            _clock.Advance(_clock.Due[0] - _clock.GetUtcNow());
        }

        await run;
    }

    [Fact]
    public async Task LooksUpWhatWasAddedInTheLastThirtyDaysTheNewestFirstAndOnlyOnce()
    {
        Has<Movie>("1", daysAgo: 29);
        Has<Movie>("2", daysAgo: 31);
        Has<Series>("3", daysAgo: 1);
        Has<Movie>("4", daysAgo: 5);
        // The same film in a second library, one without a usable number, and one somebody has opened already.
        Has<Movie>("4", daysAgo: 2);
        Has<Movie>(null, daysAgo: 1);
        Has<Movie>("tt5", daysAgo: 1);
        Has<Movie>("6", daysAgo: 1);
        await _service.GetWarningsAsync("movie", "6", "viewer", default);
        _searched.Clear();

        await Run();
        Assert.Equal(["3", "4", "1"], _searched);

        // Whoever opens one of them has the warnings without a request, and the next run asks for nothing.
        var sent = _sent.Count;
        Assert.Equal("a dog dies", Assert.Single((await _service.GetWarningsAsync("tv", "3", "viewer", default)).Topics).Name);
        Assert.False(_service.NeedsFetch("movie", "4"));
        await Run();
        Assert.Equal(sent, _sent.Count);
    }

    [Fact]
    public async Task AsksTheLibraryOnlyForWhatWasAddedLately()
    {
        InternalItemsQuery? asked = null;
        _library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) => { asked = query; return []; });
        await Run();
        Assert.Equal(_clock.GetUtcNow().UtcDateTime.AddDays(-30), asked!.MinDateCreated);
    }

    // The other half is for the people who browse. A new server has added all of its titles in the last 30 days.
    [Theory]
    [InlineData(2506, 3)]
    [InlineData(2501, 1)]
    // Not known before the first answer, so one title is looked up to learn it.
    [InlineData(2000, 1)]
    // The answers do not say how many are left: that is not "enough".
    [InlineData(null, 1)]
    public async Task StopsWhenHalfOfTheMonthsRequestsAreLeft(int? remaining, int titles)
    {
        _remaining = remaining;
        for (var id = 1; id <= 9; id++) Has<Movie>(id.ToString(CultureInfo.InvariantCulture), daysAgo: id);
        await Run();
        Assert.Equal(titles, _searched.Count);

        // Known now, or still not said: at the most the one title again that it takes to ask.
        var again = _searched.Count;
        await Run();
        Assert.InRange(_searched.Count - again, 0, remaining == null ? 1 : 0);
    }

    // A free key allows 30 requests a minute, for everybody together, and an account 50 titles in seven days.
    [Fact]
    public async Task LeavesRoomInEachMinuteAndIsNotHeldToTheShareOfOneAccount()
    {
        for (var id = 1; id <= 60; id++) Has<Movie>(id.ToString(CultureInfo.InvariantCulture), daysAgo: 1);
        await Run();
        Assert.Equal(60, _searched.Count);
        Assert.InRange(_sent.Max(first => _sent.Count(at => at >= first && at < first.AddMinutes(1))), 1, 20);
    }

    [Theory]
    [InlineData(60)]
    [InlineData(300)]
    public async Task WaitsWhenTheServiceAsksForAPauseAndThenAsksForTheSameTitleAgain(int seconds)
    {
        Has<Movie>("1", daysAgo: 1);
        Has<Movie>("2", daysAgo: 2);
        _search = id => id == "1" && _searched.Count == 1 ? (429, TimeSpan.FromSeconds(seconds)) : (200, null);
        await Run();
        Assert.Equal(["1", "1", "2"], _searched);
        Assert.True(_sent[1] - _sent[0] >= TimeSpan.FromSeconds(seconds));
    }

    // The month's requests are used up: the next run goes on, and nothing has failed.
    [Fact]
    public async Task EndsWhenTheServiceAsksForALongPause()
    {
        Has<Movie>("1", daysAgo: 1);
        Has<Movie>("2", daysAgo: 2);
        _search = _ => (429, TimeSpan.FromDays(3));
        var begun = _clock.GetUtcNow();
        await Run();
        Assert.Equal(["1"], _searched);
        Assert.True(_clock.GetUtcNow() - begun < TimeSpan.FromMinutes(1));
    }

    // One title without an answer does not end the run, a service that is away does. Both show as failed, and who starts the
    // task again asks for them again at once.
    [Theory]
    [InlineData("2", "1 2 3 4 5", "2")]
    [InlineData("2 3 4", "1 2 3 4", "2 3 4 5")]
    public async Task ShowsAsFailedWhenTheServiceDidNotAnswer(string failing, string searched, string next)
    {
        for (var id = 1; id <= 5; id++) Has<Movie>(id.ToString(CultureInfo.InvariantCulture), daysAgo: id);
        _search = id => (failing.Split(' ').Contains(id) ? 503 : 200, null);
        var failed = await Assert.ThrowsAsync<InvalidOperationException>(() => Run());
        Assert.StartsWith("DoesTheDogDie gave no usable answer", failed.Message, StringComparison.Ordinal);
        Assert.Equal(searched, string.Join(' ', _searched));

        _searched.Clear();
        _search = _ => (200, null);
        await Run();
        Assert.Equal(next, string.Join(' ', _searched));
    }

    // The page shows nothing for a failure on record. This one is the task's, and whoever opens the title would have waited for the warnings.
    [Fact]
    public async Task ATitleItGotNoAnswerForIsStillLookedUpForWhoeverOpensIt()
    {
        Has<Movie>("1", daysAgo: 1);
        _search = _ => (503, null);
        await Assert.ThrowsAsync<InvalidOperationException>(() => Run());
        _search = _ => (200, null);
        Assert.True(_service.NeedsFetch("movie", "1"));
        Assert.True((await _service.GetWarningsAsync("movie", "1", "viewer", default)).Found);
    }

    // A new title has no votes yet, or few, and gets them over the weeks. Without the task, the first one to open it would have asked then.
    [Theory]
    [InlineData("[]", "", true)]
    [InlineData(null, "", true)]
    [InlineData(null, "1", true)]
    [InlineData(null, "9", false)]
    public async Task WhatItFoundCountsForADayAndIsThenRefreshedByWhoeverOpensTheTitle(string? found, string yes, bool waited)
    {
        Has<Movie>("1", daysAgo: 1);
        _found = found;
        _votes = yes.Length > 0 ? Votes(int.Parse(yes, CultureInfo.InvariantCulture)) : string.Empty;
        await Run();
        Assert.False(_service.NeedsFetch("movie", "1"));

        _clock.Advance(TimeSpan.FromDays(10));
        (_found, _votes) = (null, Votes(yes: 40));
        _service.Dispose();
        _service = Service();
        // The task itself leaves it at that: every new title would cost requests every night.
        var sent = _sent.Count;
        await Run();
        Assert.Equal(sent, _sent.Count);

        Assert.True(_service.NeedsFetch("movie", "1"));
        Assert.Equal(waited ? 40 : 9, Assert.Single((await _service.GetWarningsAsync("movie", "1", "viewer", default)).Topics).Yes);
        await Until.True(() => !_service.NeedsFetch("movie", "1"), "the refresh ends");
        _clock.Advance(TimeSpan.FromDays(20));
        Assert.Equal(40, Assert.Single((await _service.GetWarningsAsync("movie", "1", "viewer", default)).Topics).Yes);
        Assert.False(_service.NeedsFetch("movie", "1"));
    }

    [Fact]
    public async Task ItStillCountsForADayAfterARefreshThatFailedAndARestart()
    {
        Has<Movie>("1", daysAgo: 1);
        await Run();
        _clock.Advance(TimeSpan.FromDays(2));
        _withoutVotes = ["1"];
        Assert.Equal(9, Assert.Single((await _service.GetWarningsAsync("movie", "1", "viewer", default)).Topics).Yes);
        await Until.True(() => !_service.NeedsFetch("movie", "1"), "the refresh ends");
        _service.Dispose();
        _service = Service();
        Assert.True(_service.NeedsFetch("movie", "1"));
    }

    // It says that the log tells why. A refused key is no service that is away.
    [Theory]
    [InlineData(401, "Answered 401 to /items?tmdb=1: check the API key")]
    [InlineData(503, "Answered 503 to /items?tmdb=1")]
    [InlineData(200, "Answered the search for movie:1 without a list")]
    public async Task TheLogSaysWhatTheServiceAnswered(int status, string line)
    {
        Has<Movie>("1", daysAgo: 1);
        _search = _ => (status, null);
        _found = """{"message":"Closed for today"}""";
        await Assert.ThrowsAsync<InvalidOperationException>(() => Run());
        Assert.Contains(line, string.Concat(Directory.GetFiles(_plugin.Core.Paths.Object.LogDirectoryPath, "JellyfinEnhanced_*.log").Select(File.ReadAllText)), StringComparison.Ordinal);
    }

    // It did answer. The same newest titles would end every run otherwise, and no other would ever have its turn.
    [Theory]
    [InlineData(200)]
    [InlineData(404)]
    public async Task GoesOnPastTitlesTheServiceHasNoVotesFor(int search)
    {
        for (var id = 1; id <= 5; id++) Has<Movie>(id.ToString(CultureInfo.InvariantCulture), daysAgo: id);
        _withoutVotes = ["1", "2", "3"];
        _search = id => (_withoutVotes.Contains(id) ? search : 200, null);
        await Run();
        Assert.Equal("1 2 3 4 5", string.Join(' ', _searched));
        Assert.False(_service.NeedsFetch("movie", "5"));
    }

    // Hidden in the dashboard from then on, it could not be stopped there.
    [Theory]
    [InlineData(false, "key")]
    [InlineData(true, "")]
    public async Task EndsWhenContentWarningsAreSwitchedOffWhileItRuns(bool on, string key)
    {
        for (var id = 1; id <= 5; id++) Has<Movie>(id.ToString(CultureInfo.InvariantCulture), daysAgo: id);
        var asked = 0;
        await Run(waited: () =>
        {
            if (++asked != 2) return;
            _plugin.Plugin.Configuration.DoesTheDogDieEnabled = on;
            _plugin.Plugin.Configuration.DoesTheDogDieApiKey = key;
        });
        Assert.Equal("1 2", string.Join(' ', _searched));
    }

    [Theory]
    [InlineData(false, "key")]
    [InlineData(true, "")]
    public async Task AsksForNothingWhileContentWarningsAreOffOrWithoutAKey(bool on, string key)
    {
        _plugin.Plugin.Configuration.DoesTheDogDieEnabled = on;
        _plugin.Plugin.Configuration.DoesTheDogDieApiKey = key;
        Has<Movie>("1", daysAgo: 1);
        await Run();
        Assert.Empty(_sent);
    }

    [Fact]
    public async Task EndsWhenItIsCancelled()
    {
        using var stop = new CancellationTokenSource();
        Has<Movie>("1", daysAgo: 1);
        Has<Movie>("2", daysAgo: 2);
        _search = _ => { stop.Cancel(); throw new OperationCanceledException(stop.Token); };
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Run(stop.Token));
        Assert.Equal(["1"], _searched);
        // Cancelled is no answer about the title: nothing is noted, and the next one who asks gets it.
        Assert.True(_service.NeedsFetch("movie", "1"));
    }
}
