using System.Diagnostics.CodeAnalysis;
using System.Reflection;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Mdblist;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Globalization;
using MediaBrowser.Model.Tasks;
using Moq;

namespace JE.Tests;

/// <summary>
/// A task whose service did not answer is shown as failed under Scheduled Tasks, with a sentence that says so. What is
/// known stays, and stopping at the quota reserve is no failure.
/// </summary>
[Collection("Plugin singleton")]
public sealed class TaskServiceAwayTests : IDisposable
{
    private const string Oscar = "{\"results\":{\"bindings\":[{\"awardLabel\":{\"value\":\"Academy Award for Best Picture\"},\"result\":{\"value\":\"Won\"},\"year\":{\"value\":\"2020\"}}]}}";

    // The quarter of a second towards MDBList's next batch.
    private readonly PassedDelays _pacing = new(250);
    private readonly ApiPluginFixture _plugin = new();
    private readonly Mock<ILibraryManager> _library = new();
    private readonly VirtualClock _clock = new(DateTimeOffset.UtcNow);
    private readonly IntegrationTransport _transport;
    private MdblistService _mdblist;
    private WikidataAwardsService _wikidata;
    private AwardTagsService _awards;
    private TagCacheService _cache;
    // What answers: the account, a batch of ratings (by its number), an award list, Wikidata (by its number).
    private int _remaining = 1000;
    private bool _account = true, _list = true;
    private Func<int, bool> _batch = _ => true, _oscars = _ => true;
    private int _batches, _questions;
    // A title MDBList's answer to a batch says nothing about.
    private long _leftOut;

    public TaskServiceAwayTests()
    {
        var config = _plugin.Plugin.Configuration;
        config.MdblistApiKey = "test";
        config.MdblistFetchReserve = 400;
        config.MdblistRatingsEnabled = config.MdblistRatingsFetchEnabled = true;
        config.AwardsTagsEnabled = true;
        config.AwardsTagsImdb = config.AwardsTagsLetterboxd = config.AwardsTagsCertifiedFresh = config.AwardsTagsOscar = config.AwardsTagsEmmy = false;
        _transport = new IntegrationTransport(async (request, token) =>
        {
            var url = request.RequestUri!;
            if (url.Host == "query.wikidata.org") return _oscars(++_questions) ? IntegrationTransport.Response(Oscar) : throw new HttpRequestException("offline");
            if (url.AbsolutePath == "/user") return _account
                ? IntegrationTransport.Response($"{{\"rate_limit\":1000,\"rate_limit_remaining\":{_remaining},\"rate_limit_reset\":1900000000}}")
                : IntegrationTransport.Response("{}", 503);
            if (url.AbsolutePath.StartsWith("/lists/", StringComparison.Ordinal)) return _list
                ? IntegrationTransport.Response("{\"movies\":[{\"ids\":{\"tmdb\":1},\"rank\":7}]}")
                : IntegrationTransport.Response("{}", 502);
            if (!_batch(++_batches)) return IntegrationTransport.Response("{}", 502);
            using var requested = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token));
            return IntegrationTransport.Response(JsonSerializer.Serialize(requested.RootElement.GetProperty("ids").EnumerateArray()
                .Where(id => id.GetInt64() != _leftOut)
                .Select(id => new { ids = new { tmdb = id.GetInt64() }, ratings = new[] { new { source = "imdb", score = 81 } } })));
        });
        Start();
    }

    [MemberNotNull(nameof(_mdblist), nameof(_wikidata), nameof(_awards), nameof(_cache))]
    private void Start()
    {
        _mdblist = new MdblistService(_transport, _plugin.Core.Paths.Object, _plugin.Core.Logger);
        _wikidata = new WikidataAwardsService(_transport, _plugin.Core.Paths.Object, _plugin.Core.Logger) { Clock = _clock };
        _awards = new AwardTagsService(_plugin.Core.Paths.Object, _mdblist, _wikidata, _plugin.Core.Logger);
        _cache = new TagCacheService(_library.Object, _plugin.Core.Paths.Object, Mock.Of<ILocalizationManager>(), _plugin.Core.Logger,
            new MatroskaLanguageCache(_plugin.Core.Paths.Object, _plugin.Core.Logger), _mdblist, _awards);
    }

    private void Stop()
    {
        _cache.Dispose();
        _wikidata.Dispose();
        _mdblist.Dispose();
    }

    /// <summary>Jellyfin starts again a day later: every award is due (or only the lists), nothing known about MDBList's account.</summary>
    private void TheNextDay(bool onlyLists = false)
    {
        if (_mdblist.GetCachedEntry("movie", "1") is { } ratings)
        {
            ratings.FetchedAtUnixMs = DateTimeOffset.UtcNow.AddHours(-25).ToUnixTimeMilliseconds();
            _mdblist.MergeMediaBatchIntoCache("movie", ["1"], new Dictionary<string, MdblistCacheEntry> { ["1"] = ratings });
        }

        Stop();
        var path = Path.Combine(_plugin.Core.ConfigRoot, "award-tags.json");
        var disk = JsonSerializer.Deserialize<AwardTagsService.Disk>(File.ReadAllText(path))!;
        if (!onlyLists) foreach (var title in disk.Titles.Values) title.NextRefresh = 0;
        foreach (var list in disk.Lists.Values) list.NextRefresh = 0;
        File.WriteAllText(path, JsonSerializer.Serialize(disk));
        Start();
    }

    /// <summary>Every award list is due again, in a server that goes on running.</summary>
    private void AnHourPassesForTheLists()
    {
        var lists = (Dictionary<string, AwardTagsService.CachedList>)typeof(AwardTagsService).GetField("_lists", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(_awards)!;
        foreach (var list in lists.Values) list.NextRefresh = 0;
    }

    public void Dispose()
    {
        Stop();
        _transport.Dispose();
        _plugin.Dispose();
        _pacing.Dispose();
    }

    private void Movies(int count) => _library.Holds(Enumerable.Range(1, count)
        .Select(id => (BaseItem)new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = $"{id}" } }).ToArray());

    /// <summary>What Scheduled Tasks shows for a run: the message of a failed one, null for "Completed".</summary>
    private async Task<string?> Run(IScheduledTask task)
    {
        var run = task.ExecuteAsync(new Progress<double>(), default);
        while (await Task.WhenAny(run, _clock.Waiting()) != run) _clock.Advance(TimeSpan.FromMinutes(1));
        return (await Record.ExceptionAsync(() => run))?.Message;
    }

    private Task<string?> Ratings() => Run(new MdblistRatingsFetchTask(_library.Object, _mdblist, _plugin.Core.Logger));
    private Task<string?> Awards() => Run(new RefreshAwardTagsTask(_cache));

    [Fact]
    public async Task TheRatingsTaskFailsWhenMdblistIsAway()
    {
        Movies(1);
        _account = false;
        Assert.StartsWith("MDBList could not be read", await Ratings());
        _account = true;
        Assert.Null(await Ratings());
        Assert.NotNull(_mdblist.GetCachedEntry("movie", "1"));
    }

    [Fact]
    public async Task TheRatingsTaskFailsForOneUnansweredBatchAndKeepsTheOthers()
    {
        Movies(301);
        _batch = number => number != 2;
        Assert.StartsWith("MDBList could not be read", await Ratings());
        Assert.Equal(3, _batches);
        Assert.False(_mdblist.NeedsFetch("movie", "1"));
        Assert.True(_mdblist.NeedsFetch("movie", "151"));
        Assert.False(_mdblist.NeedsFetch("movie", "301"));
        // The log says the same as Scheduled Tasks.
        Assert.Contains("Ratings Fetch not complete: fetched 151/301", Log());
        Assert.Null(await Ratings());
        Assert.Contains("Ratings Fetch complete: fetched 150/150", Log());

        // Nothing left to ask for: one line says so.
        var before = Log().Split('\n').Length;
        Assert.Null(await Ratings());
        Assert.Equal(before + 1, Log().Split('\n').Length);
        Assert.Contains("nothing to fetch, the ratings of all 301 movies", Log());
    }

    private string Log() => string.Concat(Directory.GetFiles(_plugin.Core.Paths.Object.LogDirectoryPath, "JellyfinEnhanced_*.log").Select(File.ReadAllText));

    [Fact]
    public async Task StoppingAtTheReserveIsNoFailure()
    {
        Movies(1);
        _remaining = 400;
        var config = _plugin.Plugin.Configuration;
        config.AwardsTagsImdb = config.AwardsTagsCertifiedFresh = true;
        Assert.Null(await Ratings());
        Assert.Null(await Awards());
        Assert.Equal(0, _batches);
    }

    [Theory]
    [InlineData("account")][InlineData("list")][InlineData("ratings")]
    public async Task TheAwardsTaskFailsWhenMdblistIsAwayAndKeepsWhatIsKnown(string away)
    {
        Movies(1);
        var config = _plugin.Plugin.Configuration;
        config.AwardsTagsRefreshHours = 24;
        config.AwardsTagsImdb = away != "ratings";
        config.AwardsTagsCertifiedFresh = away != "list";
        config.AwardsTagsOscar = true;
        Assert.Null(await Awards());
        var known = _awards.GetCached("movie", "1", config)!;
        Assert.Equal((away == "ratings" ? null : 7, true), (known.ImdbRank, known.OscarWinner));

        TheNextDay();
        _account = away != "account";
        _list = away != "list";
        _batch = _ => away != "ratings";
        Assert.StartsWith("MDBList could not be read", await Awards());
        Assert.Equal(known, _awards.GetCached("movie", "1", config));
        // Started once more by hand: nothing is due for an hour, and nothing has come in either.
        Assert.StartsWith("MDBList could not be read", await Awards());

        TheNextDay();
        (_account, _list, _batch) = (true, true, _ => true);
        Assert.Null(await Awards());
    }

    [Theory]
    [InlineData(3, 0, true)] // a small library and no way to the internet
    [InlineData(40, 0, true)] // given up after ten questions
    [InlineData(40, 35, false)] // the last five of forty: a service that was busy for a moment
    [InlineData(40, 12, true)] // gone in the middle
    public async Task TheAwardsTaskFailsWhenWikidataIsAway(int titles, int answered, bool failed)
    {
        Movies(titles);
        _plugin.Plugin.Configuration.AwardsTagsOscar = true;
        _oscars = question => question <= answered;
        var message = await Awards();
        if (failed) Assert.StartsWith("Wikidata could not be read", message);
        else Assert.Null(message);
        Assert.Equal(answered > 0, _awards.GetCached("movie", "1", _plugin.Plugin.Configuration)!.OscarWinner);
    }

    // Titles whose awards are on record from before (opened pages, other settings) are not Wikidata's answer: they neither keep
    // the refresh asking, a minute for each title, nor are they left out once it has stopped.
    [Fact]
    public async Task AwardsOnRecordDoNotHideThatWikidataIsAway()
    {
        var config = _plugin.Plugin.Configuration;
        config.AwardsTagsOscar = true;
        _library.Holds(Enumerable.Range(1, 10).Select(id => (BaseItem)new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = $"{id * 4}" } }).ToArray());
        Assert.Null(await Awards());

        Movies(40);
        config.AwardsTagsEmmy = true; // another choice: every title is due
        _oscars = _ => false;
        _questions = 0;
        Assert.StartsWith("Wikidata could not be read", await Awards());
        Assert.Equal(AwardTagsService.FailuresToStopAt, _questions);
        Assert.True(_awards.GetCached("movie", "40", config)!.OscarWinner);
    }

    // Eight questions, none answered: the 32 titles beside them that needed none do not make that a success.
    [Fact]
    public async Task QuestionsWithoutAnAnswerAreNotOutnumberedByAwardsOnRecord()
    {
        var config = _plugin.Plugin.Configuration;
        config.AwardsTagsOscar = true;
        Movies(32);
        Assert.Null(await Awards());

        Movies(40);
        config.AwardsTagsEmmy = true; // another choice: every title is due
        _oscars = _ => false;
        _questions = 0;
        Assert.StartsWith("Wikidata could not be read", await Awards());
        Assert.Equal(8, _questions);
    }

    // A list that failed is asked for again after an hour. Until then a run says so, also when a new title is all it has to do.
    [Fact]
    public async Task AListThatFailedIsStillMissingForANewTitle()
    {
        _plugin.Plugin.Configuration.AwardsTagsImdb = true;
        _list = false;
        Movies(1);
        Assert.StartsWith("MDBList could not be read", await Awards());
        Movies(2);
        Assert.StartsWith("MDBList could not be read", await Awards());
        Assert.StartsWith("MDBList could not be read", await Awards());
    }

    [Fact]
    public async Task AListThatFailsWhenNoTitleIsDueIsSaid()
    {
        var config = _plugin.Plugin.Configuration;
        config.AwardsTagsRefreshHours = 24;
        config.AwardsTagsImdb = true;
        Movies(1);
        Assert.Null(await Awards());

        TheNextDay(onlyLists: true);
        _list = false;
        Assert.StartsWith("MDBList could not be read", await Awards());
        Assert.Equal(7, _awards.GetCached("movie", "1", config)!.ImdbRank);

        // MDBList is back an hour later, and still no title is due.
        _list = true;
        AnHourPassesForTheLists();
        Assert.Null(await Awards());
    }

    // Rating tags or an earlier run asked for the ratings already: nobody asks again for an hour, and nothing has come in.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task RatingsThatFailedWithinTheHourAreNoAnswer(bool known)
    {
        _plugin.Plugin.Configuration.AwardsTagsCertifiedFresh = true;
        Movies(1);
        if (known)
        {
            Assert.True(await _mdblist.WarmTagRatingsAsync([("movie", "1")], default));
            _mdblist.GetCachedEntry("movie", "1")!.FetchedAtUnixMs = DateTimeOffset.UtcNow.AddDays(-8).ToUnixTimeMilliseconds();
        }

        _batch = _ => false;
        Assert.False(await _mdblist.WarmTagRatingsAsync([("movie", "1")], default));
        var asked = _batches;
        Assert.StartsWith("MDBList could not be read", await Awards());
        Assert.StartsWith("MDBList could not be read", await Awards());
        Assert.Equal(asked, _batches);

        // The hour is over.
        _batch = _ => true;
        var failed = _mdblist.GetCachedEntry("movie", "1")!;
        if (known) failed.RetryAfterUnixMs = 0;
        else failed.FetchedAtUnixMs = 0;
        Assert.Null(await Awards());
    }

    // MDBList's answer left a title out, and its own question would have gone into the reserve.
    [Fact]
    public async Task ATitleLeftForTheReserveIsNoFailure()
    {
        _plugin.Plugin.Configuration.AwardsTagsCertifiedFresh = true;
        Movies(2);
        _remaining = 401;
        _leftOut = 2;
        Assert.Null(await Awards());
        Assert.Null(await Awards());
        Assert.False(_mdblist.GetCachedEntry("movie", "2")!.Confirmed);
    }

    [Fact]
    public async Task BothServicesAreNamed()
    {
        Movies(1);
        var config = _plugin.Plugin.Configuration;
        config.AwardsTagsImdb = config.AwardsTagsOscar = true;
        _list = false;
        _oscars = _ => false;
        Assert.StartsWith("MDBList and Wikidata could not be read", await Awards());
    }

    [Fact]
    public async Task AFirstLookupAfterASaveIsNotBrokenByIt()
    {
        Movies(1);
        _plugin.Plugin.Configuration.AwardsTagsOscar = true;
        _oscars = _ => false;
        await _cache.RefreshAwardsAsync(new Progress<double>(), default);
        Assert.NotNull(_awards.GetCached("movie", "1", _plugin.Plugin.Configuration));
    }
}
