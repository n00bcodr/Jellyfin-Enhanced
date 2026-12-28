using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Model.Entities;

namespace JE.Tests.Shared.Library;

// For which new titles the choices made for an old one count. What is done with that is tested with Spoiler Guard
// (PrivacyArrivingTitlesTests) and Hidden Content (PrivacyHiddenContentPruneTests), and with both (ReplacedFilesTableTests).
public class ReplacedFilesTests
{
    private sealed class Clock : TimeProvider
    {
        public TimeSpan Passed { get; set; }

        public override long GetTimestamp() => Passed.Ticks;

        public override long TimestampFrequency => TimeSpan.TicksPerSecond;
    }

    private readonly Clock _clock = new();
    private readonly List<(Guid Gone, Guid By)> _pairs = [];
    private readonly List<ReplacedFiles.Change> _changes = [];
    private readonly ReplacedFiles _files;

    public ReplacedFilesTests() => _files = new ReplacedFiles(change =>
    {
        _changes.Add(change);
        if (change is { By: { } by, Wrong: false }) _pairs.Add((change.Gone.Id, by.Id));
    }, _clock);

    private static Movie Film(string path, string? tmdb = null, bool loose = false)
    {
        var film = new Movie { Id = Guid.NewGuid(), Path = path, IsInMixedFolder = loose };
        if (tmdb != null) film.ProviderIds["Tmdb"] = tmdb;
        return film;
    }

    private static Season Season(Guid series, int? number) => new() { Id = Guid.NewGuid(), Path = "/shows/Show/" + Guid.NewGuid(), SeriesId = series, IndexNumber = number };

    private static Episode Episode(Guid series, int? season, int? number) => new() { Id = Guid.NewGuid(), Path = "/shows/Show/" + Guid.NewGuid() + ".mkv", SeriesId = series, ParentIndexNumber = season, IndexNumber = number };

    private bool Replaces(BaseItem old, BaseItem other, bool addedFirst = false)
    {
        _pairs.Clear();
        if (addedFirst) _files.Saved(other, added: true);
        _files.Removed(old);
        if (!addedFirst) _files.Saved(other, added: true);
        return _pairs.Contains((old.Id, other.Id));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ATitleIsKnownByItsPlaceOrItsNumberAndByNothingElse(bool addedFirst)
    {
        Assert.True(Replaces(Film("/a/Film/1.mkv"), Film("/a/Film/2.mkv"), addedFirst));
        Assert.True(Replaces(Film("/b/Film/1.mkv", "1"), Film("/c/Movie/2.mkv", "1"), addedFirst));
        Assert.True(Replaces(new Movie { Id = Guid.NewGuid(), Path = "/d/Film", VideoType = VideoType.BluRay }, Film("/d/Film/2.mkv"), addedFirst));
        // Films that lie together, as in the library's own folder, have the folder in common and nothing else.
        Assert.False(Replaces(Film("/e/1.mkv", loose: true), Film("/e/2.mkv", loose: true), addedFirst));
        Assert.False(Replaces(Film("/f/Film/1.mkv", "2"), Film("/f/Film/2.mkv", "3"), addedFirst));
        Assert.False(Replaces(Film(""), Film(""), addedFirst));
        var series = Guid.NewGuid();
        Assert.True(Replaces(Episode(series, 1, 2), Episode(series, 1, 2), addedFirst));
        Assert.False(Replaces(Episode(series, 1, 3), Episode(series, 1, 4), addedFirst));
        Assert.False(Replaces(Episode(series, 1, 5), Episode(Guid.NewGuid(), 1, 5), addedFirst));
        Assert.False(Replaces(Episode(series, null, null), Episode(series, null, null), addedFirst));
        Assert.True(Replaces(Season(series, 1), Season(series, 1), addedFirst));
        Assert.False(Replaces(Season(series, 2), Season(series, 3), addedFirst));
        Assert.False(Replaces(Season(series, 4), Season(Guid.NewGuid(), 4), addedFirst));
        // A season and an episode are never the same place.
        Assert.False(Replaces(Season(series, 5), Episode(series, 5, 1), addedFirst));
        // Only its folder can be the same: another id is another season.
        Assert.False(Replaces(new Season { Id = Guid.NewGuid(), Path = "/shows/Show/Season 1" }, new Season { Id = Guid.NewGuid(), Path = "/shows/Show/Season 1" }, addedFirst));
    }

    // Nobody can know which of several copies is "the film" for a user.
    [Fact]
    public void WhatWasChosenForATitleCountsForEveryOneWithItsNumber()
    {
        var (hd, uhd) = (Film("/films/Film/1.mkv", "1"), Film("/films-4k/Film/1.mkv", "1"));
        _files.Removed(hd);
        _files.Removed(uhd);
        var (newHd, newUhd) = (Film("/films/Film (2020)/2.mkv", "1"), Film("/films-4k/Film (2020)/2.mkv", "1"));
        _files.Saved(newHd, added: true);
        _files.Saved(newUhd, added: true);
        Assert.Equal([(hd.Id, newHd.Id), (uhd.Id, newHd.Id), (hd.Id, newUhd.Id), (uhd.Id, newUhd.Id)], _pairs);
        _files.Saved(Film("/films/Other/1.mkv", "2"), added: true);
        Assert.Equal(4, _pairs.Count);
    }

    // A copy the user knew about when they chose is as they left it, unless it lies where the old one lay.
    [Theory]
    [InlineData("/films-4k/Film/2.mkv", false, -1, true)]
    [InlineData("/films-4k/Film/2.mkv", false, 1, false)]
    [InlineData("/films/Film/2.mkv", false, 1, true)]
    [InlineData("/films-4k/Film/2.mkv", true, 1, true)] // it came after the old one went, whatever a clock says
    public void ACopyThatWasThereWhenTheUserChoseIsLeftAlone(string path, bool oldGoesFirst, int choseHoursLater, bool covers)
    {
        Assert.True(Replaces(Film("/films/Film/1.mkv", "1"), Film(path, "1"), addedFirst: !oldGoesFirst));
        var change = _changes.Single(change => change.By != null);
        Assert.Equal(covers, change.Covers(DateTimeOffset.UtcNow.AddHours(choseHoursLater).ToString("o")));
        Assert.True(change.Covers("no time"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ADayLaterItIsAnotherTitle(bool addedFirst)
    {
        var (old, late) = (Film("/films/Film/1.mkv", "1"), Film("/films/Film/2.mkv", "1"));
        var (first, second) = addedFirst ? (late, old) : (old, late);
        void Happens(Movie film)
        {
            if (film == old) _files.Removed(film);
            else _files.Saved(film, added: true);
        }

        Happens(first);
        _clock.Passed += TimeSpan.FromDays(1);
        Happens(second);
        Assert.Empty(_pairs);
    }

    // Somebody moves a whole library to another folder, and one scan finds that.
    [Fact]
    public void ALibraryOfTwentyThousandFilmsThatMovesIsFoundAgain()
    {
        for (var i = 1; i <= 20_000; i++) _files.Removed(Film($"/films/{i}/Film.mkv", $"{i}"));
        for (var i = 1; i <= 20_000; i++) _files.Saved(Film($"/movies/{i}/Film.mkv", $"{i}"), added: true);
        Assert.Equal(20_000, _pairs.Count);
    }

    // What an information file says when nobody knew the number.
    [Theory]
    [InlineData("0")]
    [InlineData("-1")]
    [InlineData("tt0111161")]
    [InlineData(" ")]
    public void ANumberThatIsNoneSaysNothing(string none)
    {
        Assert.False(Replaces(Film("/a/One/1.mkv", none), Film("/b/Two/2.mkv", none)));
        // Its folder says it, as for one without any.
        Assert.True(Replaces(Film("/c/Film/1.mkv", none), Film("/c/Film/2.mkv", "1")));
        Assert.True(Replaces(Film("/d/Film/1.mkv", "2"), Film("/d/Film/2.mkv", none)));
    }

    // A folder full of films has one wrong number, and is renamed. Which of them somebody has chosen something for is not known here.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void OfManyTitlesWithOneWrongNumberNoneIsForgotten(bool addedFirst)
    {
        var (old, better) = (Enumerable.Range(0, 300).Select(i => Film($"/a/{i}/1.mkv", "1")).ToList(), Enumerable.Range(0, 300).Select(i => Film($"/b/{i}/1.mkv", "1")).ToList());
        if (!addedFirst) old.ForEach(_files.Removed);
        better.ForEach(film => _files.Saved(film, added: true));
        if (addedFirst) old.ForEach(_files.Removed);
        Assert.Equal(300 * 300, _pairs.Distinct().Count());
        Assert.Equal(300 * 300, _pairs.Count);
    }

    // Until its number is known, each counts as the one that lay there before.
    [Fact]
    public void TwoFilmsThatSwapTheirFoldersStayWhatTheyAre()
    {
        var (one, two) = (Film("/films/One/1.mkv", "1"), Film("/films/Two/2.mkv", "2"));
        _files.Removed(one);
        _files.Removed(two);
        var (newOne, newTwo) = (Film("/films/Two/1.mkv"), Film("/films/One/2.mkv"));
        _files.Saved(newOne, added: true);
        _files.Saved(newTwo, added: true);
        Assert.Equal([(two.Id, newOne.Id), (one.Id, newTwo.Id)], _pairs);
        _pairs.Clear();
        newOne.ProviderIds["Tmdb"] = "1";
        _files.Saved(newOne, added: false);
        newTwo.ProviderIds["Tmdb"] = "2";
        _files.Saved(newTwo, added: false);
        Assert.Equal([(one.Id, newOne.Id), (two.Id, newTwo.Id)], _pairs);
    }

    // Jellyfin reports a change of any title in the library, and a title is found once.
    [Fact]
    public void OnlyATitleThatIsNewCanTurnOutToBeTheOldOne()
    {
        var (old, longThere, better) = (Film("/films/Film/1.mkv", "1"), Film("/films-4k/Film/1.mkv", "1"), Film("/films/Film (2020)/2.mkv"));
        _files.Removed(old);
        _files.Saved(longThere, added: false);
        _files.Saved(better, added: true);
        Assert.Empty(_pairs);
        better.ProviderIds["Tmdb"] = "1";
        _files.Saved(better, added: false);
        _files.Saved(better, added: false);
        Assert.Equal([(old.Id, better.Id)], _pairs);
    }

    [Fact]
    public void ATitleThatIsBackIsItself()
    {
        var film = Film("/films/Film/1.mkv");
        Assert.True(Replaces(film, film));
    }
}
