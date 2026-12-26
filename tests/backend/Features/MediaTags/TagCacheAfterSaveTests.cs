using System.Collections.Concurrent;
using System.Text.Json;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Movie = JE.Tests.Features.MediaTags.TagCacheSubtitleLanguagesTests.Movie;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// What the server keeps from before a save of its settings is dropped or made again by the save itself: not at the
/// nightly task, not at a restart, and not by a page that loads. The save never waits for it.
/// </summary>
[Collection("Plugin singleton")]
public sealed class TagCacheAfterSaveTests : IDisposable
{
    // The quarter of a second towards MDBList's next batch.
    private readonly PassedDelays _pacing = new(250);
    private readonly ApiPluginFixture _plugin = new();
    private readonly ILibraryManager? _previousLibrary = BaseItem.LibraryManager;
    private readonly Mock<ILibraryManager> _library = new();
    private readonly CollectionFolder _films = new() { Id = Guid.NewGuid(), Name = "Films", PhysicalFolderIds = [Guid.NewGuid()] };
    private readonly CollectionFolder _kids = new() { Id = Guid.NewGuid(), Name = "Kids", PhysicalFolderIds = [Guid.NewGuid()] };
    private readonly Movie _film = Film("Film", "7");
    private readonly Movie _kidsFilm = Film("Kids film", "8");
    private readonly BoxSet _leaving;
    private readonly ConcurrentQueue<string> _asked = new();
    private readonly ConcurrentQueue<InternalItemsQuery> _idQueries = new();
    private readonly IntegrationTransport _transport;
    private readonly MdblistService _mdblist;
    private readonly WikidataAwardsService _wikidata;
    private readonly TagCacheService _cache;
    private readonly VirtualClock _clock = new(DateTimeOffset.UtcNow);
    private Func<string, CancellationToken, Task> _onAsked = (_, _) => Task.CompletedTask;
    private Action? _whenIdsAreAsked;
    private int _news;

    private static Movie Film(string name, string tmdb) => new() { Id = Guid.NewGuid(), Name = name, ProviderIds = new() { ["Tmdb"] = tmdb }, DateLastSaved = DateTime.UtcNow.AddYears(-1) };

    public TagCacheAfterSaveTests()
    {
        _leaving = new BoxSet { Id = Guid.NewGuid(), Name = "Last chance", LinkedChildren = [new LinkedChild { ItemId = _film.Id }], DateLastSaved = DateTime.UtcNow.AddYears(-1) };
        BaseItem[] items = [_film, _kidsFilm, _leaving, _films, _kids];
        Guid Top(BaseItem item) => item == _kidsFilm ? _kids.PhysicalFolderIds[0] : _films.PhysicalFolderIds[0];
        IEnumerable<BaseItem> Select(InternalItemsQuery q) => items.Where(i => i is not CollectionFolder
            && (q.ItemIds is not { Length: > 0 } || q.ItemIds.Contains(i.Id))
            && (q.IncludeItemTypes is not { Length: > 0 } || q.IncludeItemTypes.Contains(i.GetBaseItemKind()))
            && (q.TopParentIds is not { Length: > 0 } || q.TopParentIds.Contains(Top(i)))
            && (q.MinDateLastSaved is not { } since || i.DateLastSaved >= since)).Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue);
        _library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => { _idQueries.Enqueue(q); Interlocked.Exchange(ref _whenIdsAreAsked, null)?.Invoke(); return Select(q).Select(i => i.Id).ToArray(); });
        _library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).ToArray());
        _library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => items.SingleOrDefault(i => i.Id == id));
        _library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => items.SingleOrDefault(i => i.Id == id));
        _library.Setup(l => l.GetCollectionFolders(It.IsAny<BaseItem>())).Returns((BaseItem item) => [item == _kidsFilm ? _kids : _films]);
        _library.Setup(l => l.GetVirtualFolders()).Returns([new() { ItemId = _films.Id.ToString("N"), Name = "Films" }, new() { ItemId = _kids.Id.ToString("N"), Name = "Kids" }]);
        BaseItem.LibraryManager = _library.Object;

        _transport = new IntegrationTransport(async (request, token) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000}");
            _asked.Enqueue(path);
            await _onAsked(path, token);
            return IntegrationTransport.Response(path.StartsWith("/lists/", StringComparison.Ordinal)
                ? "{\"movies\":[{\"ids\":{\"tmdb\":7},\"rank\":" + path.Split('/')[2] + "}]}"
                : "[{\"ids\":{\"tmdb\":7},\"ratings\":[{\"source\":\"imdb\",\"score\":81}]}]");
        });
        var core = _plugin.Core;
        _mdblist = new MdblistService(_transport, core.Paths.Object, core.Logger);
        _wikidata = new WikidataAwardsService(_transport, core.Paths.Object, core.Logger);
        var config = _plugin.Plugin.Configuration;
        config.TagCacheServerMode = true;
        config.AwardsTagsOscar = config.AwardsTagsEmmy = config.AwardsTagsCertifiedFresh = config.AwardsTagsLetterboxd = false;
        _cache = new TagCacheService(_library.Object, core.Paths.Object, Mock.Of<ILocalizationManager>(), core.Logger, new MatroskaLanguageCache(core.Paths.Object, core.Logger), _mdblist,
            awardTagsService: new AwardTagsService(core.Paths.Object, _mdblist, _wikidata, core.Logger),
            leavingSoonService: new LeavingSoonService(_transport, Path.Combine(core.Root, "leaving-soon.json"), _library.Object, core.Logger)) { AfterSaveClock = _clock };
        _cache.BuildFullCache(null, default);
        LiveState.Current.Changed += Note;
    }

    public void Dispose()
    {
        LiveState.Current.Changed -= Note;
        _cache.Dispose();
        _wikidata.Dispose();
        _mdblist.Dispose();
        _transport.Dispose();
        BaseItem.LibraryManager = _previousLibrary;
        _plugin.Dispose();
        _pacing.Dispose();
    }

    private void Note(string? user)
    {
        if (user == null) Interlocked.Increment(ref _news);
    }

    /// <summary>A save from the administration page: another configuration object takes the place of the stored one.</summary>
    private void Save(Action<PluginConfiguration> change)
    {
        var posted = JsonSerializer.Deserialize<PluginConfiguration>(JsonSerializer.Serialize(_plugin.Plugin.Configuration))!;
        change(posted);
        _plugin.Plugin.UpdateConfiguration(posted);
    }

    /// <summary>Everything the saves so far set in motion has ended; returns how often the pages were told.</summary>
    private async Task<int> Settled()
    {
        var work = _cache.AfterSaveWork;
        await Until.True(() => TimePasses() && work.IsCompleted, "the work of the saves");
        return Interlocked.Exchange(ref _news, 0);
    }

    /// <summary>The saves before this follow each other without a pause; from here on their work may begin.</summary>
    private bool TimePasses()
    {
        _clock.Advance(TagCacheService.AfterSaveDelay);
        return true;
    }

    private TagCacheEntry? Entry(BaseItem item) => _cache.TryGetEntry(item.Id, out var entry) ? entry : null;

    [Fact]
    public async Task ANamedSourceHasItsScoresLookedUpByTheSaveThatChoosesIt()
    {
        Save(c => { c.RatingTagsEnabled = true; c.RatingTagsSources = ["imdb"]; });
        await Settled();
        Assert.Null(Entry(_film)!.Ratings); // no key yet

        Save(c => c.MdblistApiKey = "fixture-key");
        Interlocked.Exchange(ref _news, 0); // the save itself
        Assert.Equal(1, await Settled());
        Assert.Equal(8.1, Entry(_film)!.Ratings!.Imdb);

        // Nothing about scores: nothing is looked up, and no entry is touched.
        var asked = _asked.Count;
        Save(c => c.RatingTagsPosition = "top-left");
        Interlocked.Exchange(ref _news, 0);
        Assert.Equal(0, await Settled());
        Assert.Equal(asked, _asked.Count);

        Save(c => c.MdblistApiKey = "");
        await Settled();
        Assert.Null(Entry(_film)!.Ratings);
    }

    // The kids film is one of those a batch answer leaves out. Its own lookup takes its time.
    [Theory]
    [InlineData("the save of the key")]
    [InlineData("the task")]
    public async Task TheScoresOfTheBatchesAreOnThePostersBeforeTheFirstSingleLookupHasEnded(string fetchedBy)
    {
        static void Choose(PluginConfiguration c) { c.RatingTagsEnabled = true; c.RatingTagsSources = ["imdb"]; c.MdblistApiKey = "fixture-key"; }
        var answer = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _onAsked = (path, token) => path.EndsWith("/8", StringComparison.Ordinal) ? answer.Task.WaitAsync(token) : Task.CompletedTask;
        Task work;
        try
        {
            if (fetchedBy == "the task")
            {
                var config = _plugin.Plugin.Configuration;
                Choose(config);
                config.MdblistRatingsEnabled = config.MdblistRatingsFetchEnabled = true;
                work = new Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks.MdblistRatingsFetchTask(_library.Object, _mdblist, _plugin.Core.Logger).ExecuteAsync(new Progress<double>(), default);
            }
            else
            {
                Save(Choose);
                work = _cache.AfterSaveWork;
            }

            // Whoever lets the time pass also does the work that waited for it, and that one waits for the lookup.
            await Until.True(() =>
            {
                if (_clock.Due.Length > 0) _ = Task.Run(TimePasses);
                return Entry(_film)!.Ratings != null;
            }, "the scores of the batch");
            Assert.False(work.IsCompleted);
        }
        finally { answer.SetResult(); }
        // The answer to the lookup is none about the kids film, and the task says so.
        if (fetchedBy == "the task") await Assert.ThrowsAsync<InvalidOperationException>(() => work.WaitAsync(Until.Hang));
        await Settled();
        Assert.Contains("/tmdb/movie/8", _asked);
    }

    // The administrator saw no scores, found the slip in the key and saved the right one.
    [Fact]
    public async Task ACorrectedKeyHasTheScoresLookedUpByItsSave()
    {
        _onAsked = (_, _) => throw new HttpRequestException("refused");
        Save(c => { c.RatingTagsEnabled = true; c.RatingTagsSources = ["imdb"]; c.MdblistApiKey = "slip"; });
        await Settled();
        await _mdblist.GetRatingsAsync("movie", "7", default); // a page asked too, and was told nothing
        Assert.Null(Entry(_film)!.Ratings);

        _onAsked = (_, _) => Task.CompletedTask;
        Save(c => c.MdblistApiKey = "fixture-key");
        await Settled();
        Assert.Equal(8.1, Entry(_film)!.Ratings?.Imdb);
    }

    [Fact]
    public async Task ASaveNeverWaitsForACacheThatIsBusy()
    {
        Save(c => { c.RatingTagsEnabled = true; c.RatingTagsSources = ["imdb"]; c.MdblistApiKey = "fixture-key"; c.AwardsTagsEnabled = true; c.AwardsTagsImdbList = "12"; });
        await Settled();
        Assert.NotNull(Entry(_film)!.Ratings);
        Assert.Equal(12, Entry(_film)!.Awards!.ImdbRank);

        var held = new ManualResetEventSlim();
        var inside = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(() => { inside.TrySetResult(); held.Wait(Until.Hang); return []; });
        var rebuild = Task.Run(() => _cache.BuildFullCache(null, default));
        try
        {
            await inside.Task.WaitAsync(Until.Hang);
            await Task.Run(() => Save(c => { c.MdblistApiKey = ""; c.AwardsTagsEnabled = false; })).WaitAsync(Until.Hang);
            Assert.False(rebuild.IsCompleted);
        }
        finally { held.Set(); }
        await rebuild.WaitAsync(Until.Hang);
    }

    [Fact]
    public async Task SavesThatFollowEachOtherLookUpTheLastAwardListOnly()
    {
        foreach (var list in new[] { "11", "12", "13" })
            Save(c => { c.AwardsTagsEnabled = true; c.MdblistApiKey = "fixture-key"; c.AwardsTagsImdbList = list; });
        await Settled();
        Assert.Equal("/lists/13/", string.Join(' ', _asked.Where(path => path.StartsWith("/lists/", StringComparison.Ordinal)).Select(path => string.Join('/', path.Split('/').Take(3)) + "/")));
        Assert.Equal(13, Entry(_film)!.Awards!.ImdbRank);

        // Off: the ranks go. On again with the same list: they are known, nobody is asked.
        var asked = _asked.Count;
        Save(c => c.AwardsTagsEnabled = false);
        await Settled();
        Assert.Null(Entry(_film)!.Awards);
        Save(c => c.AwardsTagsEnabled = true);
        await Settled();
        Assert.Equal(13, Entry(_film)!.Awards!.ImdbRank);
        Assert.Equal(asked, _asked.Count);
    }

    [Fact]
    public async Task ALookUpForSettingsThatAreGoneStopsAndTheNewOnesGetTheirOwn()
    {
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _onAsked = async (path, token) =>
        {
            if (!path.StartsWith("/lists/21", StringComparison.Ordinal)) return;
            entered.TrySetResult();
            await Task.Delay(Timeout.Infinite, token);
        };
        Save(c => { c.AwardsTagsEnabled = true; c.MdblistApiKey = "fixture-key"; c.AwardsTagsImdbList = "21"; });
        await Until.True(() => TimePasses() && entered.Task.IsCompleted, "the first look-up");
        Save(c => c.AwardsTagsImdbList = "22");
        await Settled();
        Assert.Equal(22, Entry(_film)!.Awards!.ImdbRank);

        // Back to the list whose look-up was stopped: it is looked up to its end now.
        _onAsked = (_, _) => Task.CompletedTask;
        Save(c => c.AwardsTagsImdbList = "21");
        await Settled();
        Assert.Equal(21, Entry(_film)!.Awards!.ImdbRank);
    }

    [Fact]
    public async Task ALibraryLeavesTheCacheAndComesBackWithTheSaveInOneReconcile()
    {
        Assert.NotNull(Entry(_kidsFilm));
        _idQueries.Clear();
        Save(c => c.TagScale = "large");
        await Settled();
        Assert.Empty(_idQueries); // nothing of the cache depends on it

        Save(c => { c.TagCacheExcludeLibraries = true; c.TagCacheExcludedLibraryIds = _films.Id.ToString("N"); });
        Save(c => c.TagCacheExcludedLibraryIds = _kids.Id.ToString("N"));
        await Settled();
        Assert.Single(_idQueries, q => q.MinDateLastSaved != null); // one reconcile for both
        Assert.Null(Entry(_kidsFilm));
        Assert.NotNull(Entry(_film));

        // The same libraries written another way are no change.
        _idQueries.Clear();
        Save(c => c.TagCacheExcludedLibraryIds = " " + _kids.Id.ToString("D").ToUpperInvariant() + ",");
        await Settled();
        Assert.Empty(_idQueries);

        // Nothing in the library was saved since: it is back all the same.
        Save(c => c.TagCacheExcludeLibraries = false);
        await Settled();
        Assert.NotNull(Entry(_kidsFilm));
        Assert.NotNull(Entry(_film));
    }

    [Fact]
    public async Task ACollectionNamedForLeavingSoonIsReadByTheSaveAndThePagesHearOfIt()
    {
        Save(c => c.LeavingSoonCollections = "Last chance");
        Interlocked.Exchange(ref _news, 0); // the save itself
        Assert.Equal(1, await Settled());
        Assert.NotNull(Entry(_film)!.Leaving);
        Assert.Null(Entry(_kidsFilm)!.Leaving);

        Save(c => c.LeavingSoonHideWatched = !c.LeavingSoonHideWatched);
        Interlocked.Exchange(ref _news, 0);
        Assert.Equal(0, await Settled());

        Save(c => c.LeavingSoonCollections = "");
        await Settled();
        Assert.Null(Entry(_film)!.Leaving);
    }

    // An administrator who adds a rule looks at the posters next: nothing may wait for more saves that do not come.
    [Fact]
    public async Task ATagRuleIsOnThePostersWithoutAWaitAndThoseThatFollowItAreGathered()
    {
        _film.Tags = ["Favourite"];
        _kidsFilm.Tags = ["Favourite", "Bedtime"];
        void Rules(params string[] values) => Save(c => c.CustomTagRules = values.Select(value => new CustomTagRule { Match = "tag", Value = value, Label = value }).ToList());
        int Reads() => _library.Invocations.Count(call => call.Method.Name == nameof(ILibraryManager.GetItemList));

        Rules("Favourite");
        await _cache.AfterSaveWork.WaitAsync(Until.Hang); // no time passes on this clock
        Assert.Single(Entry(_film)!.CustomTags!);
        Assert.Single(Entry(_kidsFilm)!.CustomTags!);

        var before = Reads();
        Rules("Favourite", "B");
        Rules("Favourite", "Bed");
        Rules("Favourite", "Bedtime");
        await _clock.Waiting();
        Assert.Single(_clock.Due);
        Assert.Equal(before, Reads());
        await Settled();
        Assert.Equal(2, Entry(_kidsFilm)!.CustomTags!.Length);
        Assert.Equal(before + 1, Reads());
    }

    // Undo right after a rule was saved: the server is still matching the posters under it.
    [Fact]
    public async Task ARuleTakenBackOrSavedAgainWhileItsPostersAreMatchedEndsAsItWasSavedLast()
    {
        _film.Tags = ["Favourite"];
        void Rules(params string[] values) => Save(c => c.CustomTagRules = values.Select(value => new CustomTagRule { Match = "tag", Value = value, Label = value }).ToList());
        Action? whileItReads = null;
        BaseItem[] films = [_film, _kidsFilm];
        _library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
        {
            Interlocked.Exchange(ref whileItReads, null)?.Invoke();
            return films.Where(film => q.ItemIds is not { Length: > 0 } || q.ItemIds.Contains(film.Id)).ToArray();
        });
        async Task<int> Tags(Action during)
        {
            whileItReads = during;
            Rules("Favourite");
            do await Settled(); while (!_cache.AfterSaveWork.IsCompleted);
            Assert.Null(whileItReads); // it was in the middle of the matching
            return Entry(_film)!.CustomTags?.Length ?? 0;
        }

        Assert.Equal(0, await Tags(() => Rules()));
        Assert.Equal(1, await Tags(() => { Rules(); Rules("Favourite"); }));
        Rules();
        await Settled();
        Assert.Equal(0, Entry(_film)!.CustomTags?.Length ?? 0);
        Assert.Equal(0, await Tags(() => Rules()));
        Rules("Favourite");
        await Settled();
        Assert.Single(Entry(_film)!.CustomTags!);
    }

    // The save's own work finds everything matched then and leaves: the pages, which asked right after the save, hear of it from the build.
    [Fact]
    public async Task ARuleThatAWholeBuildMatchesBeforeTheWorkOfItsSaveIsOnTheOpenPagesToo()
    {
        _film.Tags = ["Favourite"];
        void Rule(string value) => Save(c => c.CustomTagRules = [new CustomTagRule { Match = "tag", Value = value, Label = value }]);
        Rule("Bedtime");
        await _cache.AfterSaveWork.WaitAsync(Until.Hang);
        Rule("Favourite"); // so soon after the other one that its work waits
        await _clock.Waiting();
        Interlocked.Exchange(ref _news, 0);

        _cache.BuildFullCache(null, default);
        Assert.Single(Entry(_film)!.CustomTags!);
        Assert.Equal(1, Volatile.Read(ref _news));
        Assert.Equal(1, await Settled()); // and not once more

        _cache.BuildFullCache(null, default);
        Assert.Equal(0, await Settled()); // no rule changed
    }

    private sealed class Steps(Action<double> report) : IProgress<double>
    {
        public void Report(double value) => report(value);
    }

    // The same while the cache is built again or the nightly task reads what was saved: those titles are matched under
    // the rules of that moment, and the save that brings the rule back finds the rules the cache had before. A rule that is
    // new then is on every title as it is read, with nothing left to match afterwards.
    [Theory]
    [InlineData(true, true)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(false, false)]
    public async Task ARuleSavedWhileTitlesAreReadIsOnAllOfThemAndOnTheOpenPages(bool wholeCache, bool takenBackBefore)
    {
        _film.Tags = _kidsFilm.Tags = ["Favourite"];
        _film.DateLastSaved = _kidsFilm.DateLastSaved = DateTime.UtcNow;
        void Rules(params string[] values) => Save(c => c.CustomTagRules = values.Select(value => new CustomTagRule { Match = "tag", Value = value, Label = value }).ToList());
        void SaveIt()
        {
            Rules("Favourite");
            Interlocked.Exchange(ref _news, 0);
        }

        if (takenBackBefore) Rules("Favourite");
        await Settled();

        Action? whenSomeAreBuilt = takenBackBefore ? SaveIt : null;
        _whenIdsAreAsked = takenBackBefore ? () => Rules() : SaveIt;
        var steps = new Steps(_ => Interlocked.Exchange(ref whenSomeAreBuilt, null)?.Invoke());
        if (wholeCache) _cache.BuildFullCache(steps, default);
        else _cache.ReconcileCache(steps, default);
        Assert.Null(_whenIdsAreAsked);
        Assert.Null(whenSomeAreBuilt);
        var told = 0;
        do told += await Settled(); while (!_cache.AfterSaveWork.IsCompleted);
        Assert.Single(Entry(_film)!.CustomTags!);
        Assert.Single(Entry(_kidsFilm)!.CustomTags!);
        Assert.Equal(1, told); // a page that asked right after the save has the older answer
    }
}
