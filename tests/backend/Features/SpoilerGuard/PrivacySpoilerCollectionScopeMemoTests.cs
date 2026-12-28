using System.Collections;
using System.Reflection;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Library;
using static JE.Tests.Features.SpoilerGuard.PrivacySpoilerCollectionScopeTests;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;

namespace JE.Tests.Features.SpoilerGuard;

/// <summary>
/// The collection-scope memo's sweep schedule and the per-request <see cref="MovieScopeBatch"/>: answers match one
/// lookup per movie, a request reads each opted collection at most once and never further than one lookup per
/// movie would, the memo is shared with lookups that pass no batch and dated by the reads its answers came from,
/// and expired entries are swept at most once per sweep interval.
/// </summary>
[Collection("Plugin singleton")]
public class PrivacySpoilerCollectionScopeMemoTests : IDisposable
{
    // The memo's time, which only a test moves. It starts at a moment (about one in 700 is such) at which a virtual clock
    // that is less exact than a real one makes 5000 ms of 4999.
    private readonly VirtualClock _clock = new(new DateTimeOffset(639340614675709940, TimeSpan.Zero));
    private DateTime Now => _clock.GetUtcNow().UtcDateTime;

    public PrivacySpoilerCollectionScopeMemoTests()
    {
        SpoilerUserResolver.CollectionScopeClock = _clock;
        // The memo is static: tests that ran before in this process leave entries, and the sweep's size floor counts them.
        ((IDictionary)typeof(SpoilerUserResolver).GetField("_collectionScopeCache", BindingFlags.Static | BindingFlags.NonPublic)!.GetValue(null)!).Clear();
    }

    public void Dispose()
    {
        // The next test's sweep is due, on the real clock again.
        SpoilerUserResolver.CollectionScopeClock = TimeProvider.System;
        SpoilerUserResolver.SetCollectionScopeSweptAtForTest(DateTime.UtcNow.AddHours(-1));
    }

    private static SpoilerUserResolver Resolver(CoreFixture core, CollectionLibrary library)
        => new(core.Manager, library.Library.Object, core.Logger, null!);

    /// <summary>Fills the memo past its sweep floor (1024) with entries that expired long ago; returns their keys.</summary>
    private string[] SeedExpired(int count = 1100) => Enumerable.Range(0, count).Select(_ =>
    {
        var key = "expired-" + Guid.NewGuid().ToString("N");
        SpoilerUserResolver.SeedCollectionScopeCacheForTest(key, null, Now.AddHours(-1));
        return key;
    }).ToArray();

    [Fact]
    public void ExpiredScopesAreSweptAtMostOncePerIntervalAndOnlyOverTheSizeFloor()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(4);
        var state = Opt(library.AddBox(movies[0]));
        var resolver = Resolver(core, library);
        // Due (last sweep long ago): the next stored answer sweeps every expired entry.
        var first = SeedExpired();
        SpoilerUserResolver.SetCollectionScopeSweptAtForTest(Now.AddHours(-1));
        Assert.Equal(state.Collections.Keys.Single(), resolver.FindOptedInCollectionForMovie(state, movies[0].Id)?.ToString("N"));
        Assert.DoesNotContain(first, SpoilerUserResolver.IsCollectionScopeCachedForTest);
        // Within the sweep interval (5 s), more stored answers leave expired entries in place (reads skip them).
        var second = SeedExpired();
        _clock.Advance(TimeSpan.FromMilliseconds(4999));
        Assert.Null(resolver.FindOptedInCollectionForMovie(state, movies[1].Id));
        Assert.All(second, key => Assert.True(SpoilerUserResolver.IsCollectionScopeCachedForTest(key)));
        // An interval later the next stored answer sweeps again.
        _clock.Advance(TimeSpan.FromMilliseconds(1));
        Assert.Null(resolver.FindOptedInCollectionForMovie(state, movies[2].Id));
        Assert.DoesNotContain(second, SpoilerUserResolver.IsCollectionScopeCachedForTest);
        // Due again, but a small memo is left alone.
        var few = SeedExpired(3);
        _clock.Advance(TimeSpan.FromSeconds(5));
        Assert.Null(resolver.FindOptedInCollectionForMovie(state, movies[3].Id));
        Assert.All(few, key => Assert.True(SpoilerUserResolver.IsCollectionScopeCachedForTest(key)));
    }

    [Fact]
    public void ALookupThatFinishesAfterANewerOneSweptDoesNotSweepAgain()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(2);
        var slow = library.AddBox(movies[0]);
        var quick = library.AddBox(movies[1]);
        var resolver = Resolver(core, library);
        string[] seeded = [];
        // While one request's lookup reads its collection, another request's lookup starts later, finishes first
        // and sweeps (the sweep is due); then the memo fills past the floor with expired entries.
        library.Library.Setup(l => l.GetItemById(slow.Id)).Returns(() =>
        {
            _clock.Advance(TimeSpan.FromMilliseconds(20));
            Assert.Equal(quick.Id, resolver.FindOptedInCollectionForMovie(Opt(quick), movies[1].Id));
            seeded = SeedExpired();
            return slow;
        });
        SpoilerUserResolver.SetCollectionScopeSweptAtForTest(Now.AddHours(-1));
        Assert.Equal(slow.Id, resolver.FindOptedInCollectionForMovie(Opt(slow), movies[0].Id));
        // The slower lookup finishes inside the interval the newer one claimed: no second sweep.
        Assert.NotEmpty(seeded);
        Assert.All(seeded, key => Assert.True(SpoilerUserResolver.IsCollectionScopeCachedForTest(key)));
    }

    [Fact]
    public void ABatchAnswersLikeOneLookupPerMovieAndFillsTheSharedMemo()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(40);
        var first = library.AddBox(movies[..10]);
        var second = library.AddBox(movies[5..20]);
        var state = new UserSpoilerBlur();
        state.Collections["not-a-guid"] = new();
        // An item that exists but is not a collection is skipped too.
        state.Collections[movies[39].Id.ToString("N")] = new();
        state.Collections[second.Id.ToString("N")] = new();
        state.Collections[first.Id.ToString("N")] = new();
        var resolver = Resolver(core, library);
        var batch = new MovieScopeBatch(state);
        var before = library.CollectionLookups;
        var answers = movies.Select(m => resolver.FindOptedInCollectionForMovie(state, m.Id, batch)).ToArray();
        Assert.Equal(2, library.CollectionLookups - before);
        for (var i = 0; i < movies.Length; i++)
        {
            // `second` was opted first, so it holds the movies both collections share.
            Guid? expected = i >= 5 && i < 20 ? second.Id : i < 5 ? first.Id : null;
            Assert.Equal(expected, answers[i]);
        }
        // Lookups without a batch (image filter, scope endpoint) read what the batch stored.
        var afterBatch = library.CollectionLookups;
        Assert.Equal(answers, movies.Select(m => resolver.FindOptedInCollectionForMovie(state, m.Id)));
        Assert.Equal(afterBatch, library.CollectionLookups);
    }

    [Fact]
    public void ABatchReadsNoFurtherThanOneLookupPerMovieWould()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(14);
        var boxes = new[] { library.AddBox(movies[..12]), library.AddBox(), library.AddBox(movies[12]) }
            .Concat(Enumerable.Range(0, 37).Select(_ => library.AddBox(library.AddMovie()))).ToArray();
        var state = Opt(boxes);
        var resolver = Resolver(core, library);
        var batch = new MovieScopeBatch(state);
        var before = library.CollectionLookups;
        // The first collection's page: one read, not one per movie and not every opted collection.
        Assert.All(movies[..12], m => Assert.Equal(boxes[0].Id, resolver.FindOptedInCollectionForMovie(state, m.Id, batch)));
        Assert.Equal(1, library.CollectionLookups - before);
        // A movie of the third collection continues where the first read stopped.
        Assert.Equal(boxes[2].Id, resolver.FindOptedInCollectionForMovie(state, movies[12].Id, batch));
        Assert.Equal(3, library.CollectionLookups - before);
        // A movie in no collection reads the rest once; nothing is read twice.
        Assert.Null(resolver.FindOptedInCollectionForMovie(state, movies[13].Id, batch));
        Assert.Equal(boxes.Length, library.CollectionLookups - before);

        // Past 64 opted collections nothing is memoised, so a response that asks about the same movie twice
        // (a poster's Primary and Thumb) answers the repeat from the batch.
        var many = Opt([library.AddBox(movies[0]), .. Enumerable.Range(0, 69).Select(_ => library.AddBox())]);
        foreach (var movie in new[] { movies[0], movies[13] })
        {
            var perResponse = new MovieScopeBatch(many);
            var start = library.CollectionLookups;
            var first = resolver.FindOptedInCollectionForMovie(many, movie.Id, perResponse);
            Assert.Equal(first, resolver.FindOptedInCollectionForMovie(many, movie.Id, perResponse));
            Assert.Equal(movie == movies[0] ? 1 : 70, library.CollectionLookups - start);
        }
    }

    [Fact]
    public void ABatchReadsAgainOnceTheLibraryReportsACollectionChangeAndStoresNoAnswerReadBeforeOne()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(4);
        var box = library.AddBox(movies[0]);
        var later = library.AddBox();
        var state = Opt(box, later);
        string Key(Guid movieId) => movieId.ToString("N") + SpoilerUserResolver.CollectionScopeKeySuffix(state);
        var resolver = Resolver(core, library);
        var batch = new MovieScopeBatch(state);
        Assert.Equal(box.Id, resolver.FindOptedInCollectionForMovie(state, movies[0].Id, batch));
        var before = library.CollectionLookups;

        // A movie update (scans and refreshes raise these in bulk) changes no collection: nothing is read again.
        library.Library.Raise(l => l.ItemUpdated += null, library.Library.Object, new ItemChangeEventArgs { Item = movies[3] });
        Assert.Null(resolver.FindOptedInCollectionForMovie(state, movies[3].Id, batch));
        Assert.Equal(before + 1, library.CollectionLookups);

        // A movie added to the collection after the batch read it: the next miss reads it again and finds it.
        library.AddToBox(box, movies[1]);
        Assert.Equal(box.Id, resolver.FindOptedInCollectionForMovie(state, movies[1].Id, batch));
        Assert.Equal(before + 2, library.CollectionLookups);

        // An edit reported while a miss is reading: the answer rests on a read from before it, as one lookup's
        // would, but is not stored, so the next lookup (here the scope endpoint's) reads the collection again.
        library.Library.Setup(l => l.GetItemById(later.Id)).Returns(() =>
        {
            if (!box.LinkedChildren.Any(c => c.ItemId == movies[2].Id)) library.AddToBox(box, movies[2]);
            return later;
        });
        Assert.Null(resolver.FindOptedInCollectionForMovie(state, movies[2].Id, batch));
        Assert.False(SpoilerUserResolver.IsCollectionScopeCachedForTest(Key(movies[2].Id)));
        Assert.True(resolver.TryGetMovieScope(state, movies[2].Id, out var inScope) && inScope);
    }

    [Fact]
    public void OneMoviesLookupScansTheCollectionsItReadsAndASecondMovieIndexesThem()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(500);
        var outside = library.AddMovie();
        var many = Opt([library.AddBox(movies), .. Enumerable.Range(0, 69).Select(_ => library.AddBox(library.AddMovie()))]);
        var resolver = Resolver(core, library);
        // A single movie's response (a detail page, a poster's Primary and Thumb): its collection is scanned only as
        // far as the movie, like one lookup, and nothing is indexed. Past 64 opted collections (no memo) the repeat
        // is answered from the batch.
        var single = new MovieScopeBatch(many);
        var before = library.CollectionLookups;
        Assert.Equal(many.Collections.Keys.First(), resolver.FindOptedInCollectionForMovie(many, movies[0].Id, single)?.ToString("N"));
        Assert.Equal(many.Collections.Keys.First(), resolver.FindOptedInCollectionForMovie(many, movies[0].Id, single)?.ToString("N"));
        Assert.Equal(1, library.CollectionLookups - before);
        Assert.Empty(single.Members);
        // A second movie indexes what was read instead of reading it again, then reads on as far as it needs.
        Assert.Equal(many.Collections.Keys.First(), resolver.FindOptedInCollectionForMovie(many, movies[499].Id, single)?.ToString("N"));
        Assert.Equal(1, library.CollectionLookups - before);
        Assert.Equal(500, single.Members.Count);
        Assert.Null(resolver.FindOptedInCollectionForMovie(many, outside.Id, single));
        Assert.Equal(70, library.CollectionLookups - before);
        Assert.Equal(569, single.Members.Count);

        // A first movie in no collection scans every one once; the second movie answers from them without reading.
        var none = new MovieScopeBatch(many);
        before = library.CollectionLookups;
        Assert.Null(resolver.FindOptedInCollectionForMovie(many, outside.Id, none));
        Assert.Empty(none.Members);
        Assert.Equal(many.Collections.Keys.First(), resolver.FindOptedInCollectionForMovie(many, movies[250].Id, none)?.ToString("N"));
        Assert.Equal(70, library.CollectionLookups - before);
    }

    [Fact]
    public void ABatchDatesItsAnswersByTheReadsTheyCameFromAndReadsAgainOnceThoseExpire()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(3);
        var state = Opt(library.AddBox(movies[0], movies[1]));
        string Key(Guid movieId) => movieId.ToString("N") + SpoilerUserResolver.CollectionScopeKeySuffix(state);
        var resolver = Resolver(core, library);
        var batch = new MovieScopeBatch(state);
        Assert.True(resolver.IsMovieInSpoilerScope(state, movies[0].Id, batch));
        var readAt = SpoilerUserResolver.CollectionScopeCachedAtForTest(Key(movies[0].Id));
        Assert.Equal(Now, readAt);
        _clock.Advance(TimeSpan.FromMilliseconds(20));
        // Answered from that same read later in the request: memoised as old as the read, so a library edit
        // after it is picked up within the TTL of the read, as with one lookup per movie.
        var before = library.CollectionLookups;
        Assert.True(resolver.IsMovieInSpoilerScope(state, movies[1].Id, batch));
        Assert.Equal(before, library.CollectionLookups);
        Assert.Equal(readAt, SpoilerUserResolver.CollectionScopeCachedAtForTest(Key(movies[1].Id)));
        // A request still running a TTL after its first read reads the collections again.
        _clock.Advance(TimeSpan.FromSeconds(30) - TimeSpan.FromMilliseconds(20));
        Assert.False(resolver.IsMovieInSpoilerScope(state, movies[2].Id, batch));
        Assert.Equal(before + 1, library.CollectionLookups);
        Assert.Equal(Now, SpoilerUserResolver.CollectionScopeCachedAtForTest(Key(movies[2].Id)));
    }

    [Fact]
    public void ASingleMissThroughABatchCostsWhatOneLookupDid()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(5);
        var boxes = movies.Select(m => library.AddBox(m)).ToArray();
        var state = Opt(boxes);
        var resolver = Resolver(core, library);
        var before = library.CollectionLookups;
        // In the first opted collection: one lookup, not one per collection.
        Assert.Equal(boxes[0].Id, resolver.FindOptedInCollectionForMovie(state, movies[0].Id, new MovieScopeBatch(state)));
        Assert.Equal(1, library.CollectionLookups - before);
    }

    [Fact]
    public void ABatchForAnotherStateIsIgnored()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(4);
        var mine = Opt(library.AddBox(movies[0], movies[1]));
        var other = Opt(library.AddBox(movies[2], movies[3]));
        var resolver = Resolver(core, library);
        var batch = new MovieScopeBatch(other);
        Assert.Equal([true, true, false, false], movies.Select(m => resolver.IsMovieInSpoilerScope(mine, m.Id, batch)));
        Assert.Equal([false, false, true, true], movies.Select(m => resolver.IsMovieInSpoilerScope(other, m.Id, batch)));
    }

    [Fact]
    public void AFailedBatchFallsBackToOneLookupPerMovieAndCachesNoFailure()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(4);
        var first = library.AddBox(movies[0]);
        var unreadable = library.AddBox();
        var last = library.AddBox(movies[3]);
        library.Break(unreadable.Id);
        var state = Opt(first, unreadable, last);
        var resolver = Resolver(core, library);
        var batch = new MovieScopeBatch(state);
        // Every movie misses; reading the unreadable collection fails, so that movie and every later one are walked
        // alone: the one found before it keeps its answer, the others fail (unknown, so guarded, and never stored).
        Assert.Equal([true, true, true, true], movies.Select(m => resolver.IsMovieInSpoilerScope(state, m.Id, batch)));
        library.Break(unreadable.Id, broken: false);
        Assert.Equal([true, false, false, true], movies.Select(m => resolver.IsMovieInSpoilerScope(state, m.Id, batch)));
        Assert.True(resolver.TryGetMovieScope(state, movies[3].Id, out var inScope) && inScope);
    }
}
