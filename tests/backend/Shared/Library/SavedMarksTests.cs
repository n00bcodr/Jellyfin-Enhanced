using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using Moq;

namespace JE.Tests.Shared.Library;

/// <summary>
/// A person's mark of a title, saved while somebody else saves the same state (<see cref="SavedMarks"/>). The callers are in
/// <see cref="LibraryTaskReadsTests"/> and ReviewRatingMirrorTests; here is what they cannot bring about: time, and who saves in between.
/// </summary>
public class SavedMarksTests
{
    private readonly User _viewer = new("viewer", "default", "default") { Id = Guid.NewGuid() };
    private readonly StoredLibrary _library;
    private readonly VirtualClock _clock = new(DateTimeOffset.UnixEpoch);
    private readonly Guid _film;
    private int _listeners;

    public SavedMarksTests()
    {
        _library = new(_viewer);
        _film = _library.Add("603");
        _library.WatchStates.SetupAdd(d => d.UserDataSaved += It.IsAny<EventHandler<UserDataSaveEventArgs>>()).Callback(() => Interlocked.Increment(ref _listeners));
        _library.WatchStates.SetupRemove(d => d.UserDataSaved -= It.IsAny<EventHandler<UserDataSaveEventArgs>>()).Callback(() => Interlocked.Decrement(ref _listeners));
    }

    private void Save(double? mark, UserItemData? seen = null)
        => _library.WatchStates.Object.SaveRating(_library.Manager.Object, _viewer, _library.Manager.Object.GetItemById(_film)!, seen ?? _library.Kept(_film), mark, null, _clock);

    private (double? Rating, bool Played, bool Favorite) Stored => _library[_film].UserData!.Select(row => (row.Rating, row.Played, row.IsFavorite)).SingleOrDefault();

    // The playback read its state before the mark was there and waits for the same database, up to a minute: JE's save is long over then.
    [Theory]
    [InlineData(null, 10, 0)][InlineData(10, null, 0)][InlineData(null, 8, 0)][InlineData(6, null, 0)]
    [InlineData(null, 10, 60)][InlineData(10, null, 60)]
    public async Task AFilmWhoseEndIsSavedAfterTheMarkIsWatchedAndHasTheMark(int? before, int? mark, int secondsLater)
    {
        if (before != null) _library.Rate(_film, before);
        var end = _library.Ending(_film);
        Save(mark);
        _clock.Advance(TimeSpan.FromSeconds(secondsLater));

        await Late(end);

        Assert.Equal((mark, true, false), Stored);
        Assert.Equal((mark, true), (_library.Kept(_film).Rating, _library.Kept(_film).Played));
        await NobodyListensInTheEnd();
    }

    // The player's last report and the end of the film both wait. JE's save is between the two, or before both.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task AFilmWhoseEndIsSavedAfterAReportOfThePlayerIsWatchedAndHasTheMark(bool reportIsFirst)
    {
        var (report, end) = (_library.Saving(_film, UserDataSaveReason.PlaybackProgress, state => state.PlaybackPositionTicks = 5), _library.Ending(_film));
        if (reportIsFirst) _library.WhileASaveWaits = _ => report();
        Save(8);
        if (!reportIsFirst) await Late(report);

        await Late(end);

        Assert.Equal((8, true, false), Stored);
        await NobodyListensInTheEnd();
    }

    [Fact]
    public async Task AHeartSavedLateByWhoDidNotKnowTheMarkIsKeptWithIt()
    {
        var heart = _library.Saving(_film, UserDataSaveReason.UpdateUserRating, state => state.IsFavorite = true);
        Save(8);
        await Late(heart);
        Assert.Equal((8, false, true), Stored);
    }

    // Later the viewer gives another mark, or takes this one away. That is their last word, also when a playback is saved after it.
    [Theory]
    [InlineData(3)]
    [InlineData(null)]
    public void WhatTheViewerChoosesLaterStays(int? chosen)
    {
        Save(8);
        _library.Watch(_film);
        _library.Rate(_film, chosen);
        Assert.Equal(0, _listeners);
        Assert.Equal((chosen, true, false), Stored);
    }

    // Jellyfin stores what the viewer chooses, and reads the database once more before it says so. JE's own mark came in between, from
    // the state with their choice in it. A review of theirs that comes in between is the later word.
    [Theory]
    [InlineData(null, false, null)]
    [InlineData(1, false, 1)]
    [InlineData(null, true, 8)]
    public async Task AChoiceJellyfinTellsOfOnlyAfterJesNextMarkStays(int? chosen, bool isReview, int? stays)
    {
        _library.Rate(_film, 10);
        var film = _library.Manager.Object.GetItemById(_film)!;
        _library.BeforeItIsSaid = () =>
        {
            var seen = _library.WatchStates.Object.StatesToSave(_library.Manager.Object, _viewer, _film)[_film];
            Assert.Equal(chosen, (int?)seen.Rating);
            Assert.Equal(MarkOutcome.Saved, isReview ? _library.WatchStates.Object.SaveRating(_library.Manager.Object, _viewer, film, seen, 8, null, _clock)
                : _library.WatchStates.Object.SaveLikes(_library.Manager.Object, _viewer, film, seen, true, null, _clock));
        };

        _library.Rate(_film, chosen);
        await Until.True(() => _listeners == 0, "JE has looked at what they chose");

        Assert.Equal((stays, false, false), Stored);
    }

    // JE's watchlist looked at the film when the player had just written the stars away, and they are not back yet.
    [Fact]
    public void StarsThatWereJustWrittenAwayAreNotTakenForNone()
    {
        var (end, seen) = (_library.Ending(_film), _library.Kept(_film));
        Save(8);
        using (SavedMarks.Turn(_viewer, _library.Manager.Object.GetItemById(_film)!))
        {
            end();
            _library.WatchStates.Object.SaveLikes(_library.Manager.Object, _viewer, _library.Manager.Object.GetItemById(_film)!, seen, true, null, _clock);
        }

        Assert.Equal((8, true, false), Stored);
    }

    // A film that was on nobody's watchlist. Jellyfin says the same of the heart as of the watchlist.
    [Fact]
    public async Task AHeartJellyfinTellsOfOnlyAfterJesMarkDoesNotTakeTheMarkAway()
    {
        var film = _library.Manager.Object.GetItemById(_film)!;
        _library.BeforeItIsSaid = () =>
        {
            var seen = _library.WatchStates.Object.StatesToSave(_library.Manager.Object, _viewer, _film)[_film];
            Assert.Equal(MarkOutcome.Saved, _library.WatchStates.Object.SaveLikes(_library.Manager.Object, _viewer, film, seen, true, null, _clock));
        };

        _library.Saving(_film, UserDataSaveReason.UpdateUserRating, state => state.IsFavorite = true)();
        await Until.True(() => _listeners == 0, "JE has looked at what they chose");

        Assert.Equal((10, false, true), Stored);
    }

    // The heart waits since before both ratings.
    [Fact]
    public async Task AHeartSavedAfterTwoRatingsIsKeptWithTheLastOne()
    {
        var heart = _library.Saving(_film, UserDataSaveReason.UpdateUserRating, state => state.IsFavorite = true);
        Save(8);
        Save(3);
        Assert.Equal(1, _listeners);
        await Late(heart);
        Assert.Equal((3, false, true), Stored);
        await NobodyListensInTheEnd();
    }

    // The library scan makes a new object of the film after JE's save. Its page shows the state that is in that one.
    [Fact]
    public async Task AMarkThatIsSavedAgainShowsOnThePageOfAFilmThatWasScannedMeanwhile()
    {
        var end = _library.Ending(_film);
        Save(8);
        _library.Scan(_film);
        await Late(end);
        var page = _library.WatchStates.Object.GetUserData(_viewer, _library.Manager.Object.GetItemById(_film)!)!;
        Assert.Equal((8, true), (page.Rating, page.Played));
    }

    // Something that saves its own old state again and again, long after the mark: after a few times JE leaves it as it is.
    [Fact]
    public async Task WhoSavesAnOldStateAgainAndAgainIsNotAnsweredForEver()
    {
        var report = _library.Saving(_film, UserDataSaveReason.PlaybackProgress, state => state.PlaybackPositionTicks = 5);
        Save(8);
        for (var time = 0; time < SavedMarks.MostSaves; time++)
        {
            await Late(report);
            Assert.Equal(8, Stored.Rating);
        }

        report();
        Assert.Equal((0, null), (_listeners, Stored.Rating));
    }

    // The film starts and Jellyfin forgets the tracks the viewer chose the last time. It says so to nobody.
    [Fact]
    public void AMarkTheViewerTakesAwayStaysAwayWhenTheTracksWereForgottenMeanwhile()
    {
        _library.Saving(_film, UserDataSaveReason.PlaybackProgress, state => (state.AudioStreamIndex, state.PlaybackPositionTicks) = (2, 1))();
        Save(8);
        _library.ForgetTracks(_film);
        _library.Rate(_film, null);
        Assert.Equal((0, null), (_listeners, Stored.Rating));
    }

    /// <summary>Somebody who waited for the database is saved now, and then JE has done what it does about it.</summary>
    private async Task Late(Action save)
    {
        var somebodyListens = _listeners > 0;
        save();
        if (somebodyListens) await _clock.Waiting();
    }

    private async Task NobodyListensInTheEnd()
    {
        _clock.Advance(TimeSpan.FromMinutes(2));
        await Until.True(() => _listeners == 0, "nobody listens any more");
    }

    // The first save has written over the end of the film, so the second one is owed: one "database is locked" does not end it.
    [Fact]
    public void AFilmThatEndedStaysWatchedWhenTheSaveThatBringsItBackFailsOnce()
    {
        _library.WhileASaveWaits = _ =>
        {
            _library.Watch(_film);
            _library.WhileASaveWaits = _ => throw new InvalidOperationException("database is locked");
        };

        Record.Exception(() => Save(8));

        Assert.Equal((8, true, false), Stored);
    }

    [Fact]
    public async Task WhenNobodyElseSavesItIsOneSaveAndNoWait()
    {
        Save(8);
        Assert.Equal(1, _library.StatesSaved);
        await NobodyListensInTheEnd();
    }

    // A player that saves all the time. After three saves its own state is what stays, whether it was first or last, and also when it
    // saves once more while that state is put back.
    [Theory]
    [InlineData(true, SavedMarks.MostSaves)]
    [InlineData(false, SavedMarks.MostSaves)]
    [InlineData(true, SavedMarks.MostSaves + 1)]
    public void APlayerThatSavesEachTimeKeepsItsStateAndNotForEver(bool isFirst, int times)
    {
        var reports = 0;
        void Reports()
        {
            if (reports == times) return;
            _library.Saving(_film, UserDataSaveReason.PlaybackProgress, state => (state.Rating, state.PlaybackPositionTicks) = (null, ++reports))();
            if (isFirst) _library.WhileASaveWaits = _ => Reports();
            else _library.RightAfterASave = Reports;
        }

        if (isFirst) _library.WhileASaveWaits = _ => Reports();
        else _library.RightAfterASave = Reports;
        Save(8);

        var row = Assert.Single(_library[_film].UserData!);
        Assert.Equal((times, null), (row.PlaybackPositionTicks, row.Rating));
        Assert.Equal(row.PlaybackPositionTicks, _library.Kept(_film).PlaybackPositionTicks);
        Assert.Equal((2 * times) + (isFirst ? 1 : 0), _library.StatesSaved);
        Assert.Equal(0, _listeners);
    }

    // Below five percent of a film a player reports a state that is the one from before, without the mark: nobody took it away.
    [Fact]
    public void APlaybackThatChangesNothingDoesNotTakeTheMarkAway()
    {
        _library.RightAfterASave = _library.Saving(_film, UserDataSaveReason.PlaybackProgress, _ => { });
        Save(8);
        Assert.Equal((8, false, false), Stored);
    }

    [Fact]
    public void AHeartGivenByWhoDidNotKnowTheMarkYetIsKeptWithIt()
    {
        _library.RightAfterASave = _library.Saving(_film, UserDataSaveReason.UpdateUserRating, state => state.IsFavorite = true);
        Save(8);
        Assert.Equal((8, false, true), Stored);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void AMarkTheViewerChoseStaysWhenAPlaybackIsSavedAfterIt(bool playbackKnewOnlyTheOldOne)
    {
        var end = _library.Ending(_film);
        _library.RightAfterASave = () => { _library.Rate(_film, 3); (playbackKnewOnlyTheOldOne ? end : _library.Ending(_film))(); };
        Save(8);
        Assert.Equal((3, true, false), Stored);
    }

    // Jellyfin forgets a remembered track in the object it keeps: the one that was read here, or after the save the one that was saved.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ATrackThatIsForgottenMeanwhileStaysForgotten(bool isFirst)
    {
        _library.Saving(_film, UserDataSaveReason.PlaybackProgress, state => (state.AudioStreamIndex, state.SubtitleStreamIndex, state.PlaybackPositionTicks) = (2, 5, 1))();
        var seen = _library.Kept(_film);
        if (isFirst) _library.WhileASaveWaits = _ => _library.ForgetTracks(_film);
        else _library.RightAfterASave = () => _library.ForgetTracks(_film);

        Save(8, seen);

        var row = Assert.Single(_library[_film].UserData!);
        Assert.Equal((null, null, 8, 1), (row.AudioStreamIndex, row.SubtitleStreamIndex, row.Rating, row.PlaybackPositionTicks));
        Assert.Null(_library.Kept(_film).AudioStreamIndex);
    }

    // The film was deleted and is back, and Jellyfin has given back what the viewer had of it. It goes on remembering the empty state from before.
    [Fact]
    public void WhatJellyfinGaveBackStaysWhenAMarkIsSaved()
    {
        var had = new UserItemData { Key = "603", Played = true, PlayCount = 4, LastPlayedDate = StoredLibrary.Seen, PlaybackPositionTicks = 7, IsFavorite = true, AudioStreamIndex = 2, SubtitleStreamIndex = 5 };
        Assert.False(_library.Kept(_film).Played);
        _library.GiveBack(_film, had);

        Save(8);

        var row = Assert.Single(_library[_film].UserData!);
        Assert.Equal((true, 4, StoredLibrary.Seen, 7, true, 8), (row.Played, row.PlayCount, row.LastPlayedDate, row.PlaybackPositionTicks, row.IsFavorite, row.Rating));
        Assert.Equal((2, 5), (row.AudioStreamIndex, row.SubtitleStreamIndex));
        Assert.Equal((true, 8), (_library.Kept(_film).Played, _library.Kept(_film).Rating));
    }

    // Somebody rates the film between the look at its state and the save. JE's watchlist leaves that alone; new stars are the later word.
    [Theory]
    [InlineData(8, 1)]
    [InlineData(3, 2)]
    public void StarsAreSavedUnlessTheyAreThereAlready(int now, int saves)
    {
        var seen = _library.Kept(_film);
        _library.Rate(_film, now);
        Save(8, seen);
        Assert.Equal((8, saves), (Stored.Rating, _library.StatesSaved));
    }

    [Fact]
    public void TheWatchlistLeavesAMarkAloneThatWasGivenSinceItLooked()
    {
        var seen = _library.Kept(_film);
        _library.Rate(_film, 3);
        _library.WatchStates.Object.SaveLikes(_library.Manager.Object, _viewer, _library.Manager.Object.GetItemById(_film)!, seen, true, null, _clock);
        Assert.Equal((3, 1), (Stored.Rating, _library.StatesSaved));
    }

    [Theory]
    [InlineData("another title")]
    [InlineData("another person")]
    public void OnlySavesOfTheSameStateCount(string whose)
    {
        _library.RightAfterASave = () => _library.WatchStates.Raise(d => d.UserDataSaved += null, new UserDataSaveEventArgs
        {
            UserId = whose == "another person" ? Guid.NewGuid() : _viewer.Id, Item = whose == "another title" ? new Movie { Id = Guid.NewGuid() } : _library[_film],
            UserData = new() { Key = "film", Played = true }, SaveReason = UserDataSaveReason.PlaybackFinished,
        });
        Save(8);
        Assert.Equal((1, false), (_library.StatesSaved, Stored.Played));
    }

    [Fact]
    public void NobodyListensAnyMoreAfterASaveThatFailed()
    {
        _library.WhileASaveWaits = _ => throw new InvalidOperationException("database is locked");
        Assert.Throws<InvalidOperationException>(() => Save(8));
        Assert.Equal(0, _listeners);
        Assert.Null(_library.Kept(_film).Rating);
    }

    // What is saved is a copy: a field of Jellyfin's that it did not know would be wiped.
    [Fact]
    public void AMarkKeepsEverythingElseOfTheState()
    {
        var before = new UserItemData { Key = "film" };
        var fields = typeof(UserItemData).GetProperties().Where(field => field.Name is not (nameof(UserItemData.Rating) or nameof(UserItemData.Likes))).ToArray();
        foreach (var field in fields)
        {
            var type = Nullable.GetUnderlyingType(field.PropertyType) ?? field.PropertyType;
            field.SetValue(before, type == typeof(DateTime) ? new DateTime(2026, 1, 2) : Convert.ChangeType(1, type, System.Globalization.CultureInfo.InvariantCulture));
        }

        UserItemData? saved = null;
        var (film, library, data) = (new Movie { Id = Guid.NewGuid() }, new Mock<ILibraryManager>(), new Mock<IUserDataManager>());
        library.Holds([film]);
        data.Setup(d => d.GetUserDataBatch(It.IsAny<IReadOnlyList<BaseItem>>(), _viewer)).Returns(new Dictionary<Guid, UserItemData> { [film.Id] = before });
        data.Setup(d => d.SaveUserData(_viewer, film, It.IsAny<UserItemData>(), It.IsAny<UserDataSaveReason>(), It.IsAny<CancellationToken>()))
            .Callback((User _, BaseItem _, UserItemData state, UserDataSaveReason _, CancellationToken _) => saved = state);
        data.Object.SaveLikes(library.Object, _viewer, film, before, true);
        Assert.True(saved!.Likes);
        Assert.All(fields, field => Assert.Equal(field.GetValue(before), field.GetValue(saved)));
    }
}
