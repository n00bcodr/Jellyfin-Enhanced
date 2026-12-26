using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using Moq;

namespace JE.Tests.Shared.Library;

/// <summary>Which titles carry a number of another service is read once, and again as soon as Jellyfin says that one of them changed.</summary>
public sealed class NumberedTitlesTests : IDisposable
{
    private static readonly (string Provider, string Value) Number = ("Tmdb", "11");
    private readonly SqliteDatabase _database = new();
    private readonly Mock<ILibraryManager> _library = new();

    public void Dispose() => _database.Dispose();

    [Fact]
    public async Task ANumberIsLookedUpOnceAlsoWhenNoTitleHasIt()
    {
        var film = Save(new Movie { Id = Guid.NewGuid() }, "11");
        Assert.Equal([film.Id], await Titles(Number, ("Tmdb", "12")));
        var reads = _database.Reads;

        Assert.Equal([film.Id], await Titles(Number, ("Tmdb", "12")));
        Assert.Equal(reads, _database.Reads);

        // Only what is not known yet is asked for.
        Assert.Equal([film.Id], await Titles(Number, ("Imdb", "tt1")));
        Assert.Equal(reads + 1, _database.Reads);
    }

    // Any account may ask about any text: 50,000 made-up numbers as long as an address were 800 MB of memory.
    [Fact]
    public async Task ATextLongerThanAnyNumberIsNotRemembered()
    {
        var film = Save(new Movie { Id = Guid.NewGuid() }, "11");
        (string, string)[] asked = [Number, ("Tmdb", new string('1', NumberedTitles.Longest + 1)), (new string('T', NumberedTitles.Longest + 1), "11")];
        await Titles(asked);
        var reads = _database.Reads;

        Assert.Equal([film.Id], await Titles(Number));
        Assert.Equal(reads, _database.Reads);
        // One read for each name of a service.
        Assert.Equal([film.Id], await Titles(asked));
        Assert.Equal(reads + 2, _database.Reads);
    }

    [Theory]
    [InlineData("added")]
    [InlineData("gets the number")]
    [InlineData("loses the number")]
    [InlineData("removed")]
    public async Task AChangeOfTheLibraryIsInTheNextAnswer(string change)
    {
        var film = Save(new Movie { Id = Guid.NewGuid() }, "11");
        var other = Save(new Movie { Id = Guid.NewGuid() }, "99");
        Assert.Equal([film.Id], await Titles(Number));

        Guid[] now = [film.Id];
        switch (change)
        {
            case "added":
                now = [film.Id, Save(new Movie { Id = Guid.NewGuid() }, "11").Id];
                break;
            case "gets the number":
                Save(other, "11");
                now = [film.Id, other.Id];
                break;
            case "loses the number":
                Save(film, "12");
                now = [];
                break;
            case "removed":
                _database.Write(db => db.BaseItems.Remove(db.BaseItems.Single(i => i.Id == film.Id)));
                _library.Raise(l => l.ItemRemoved += null, _library.Object, new ItemChangeEventArgs { Item = film });
                now = [];
                break;
        }

        Assert.Equal(now.Order(), (await Titles(Number)).Order());
    }

    [Fact]
    public async Task AChangeDuringTheReadIsNotCoveredByWhatWasRead()
    {
        Save(new Movie { Id = Guid.NewGuid() }, "11");
        var titles = NumberedTitles.Of(_library.Object);
        // The film is reported after the statement ran and before its answer is kept.
        var changes = titles.Changes;
        var read = await Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions.JellyfinDbExtension.GetItemIdsByProvidersBatchAsync(_database, [Number]);
        Save(new Movie { Id = Guid.NewGuid() }, "11");
        titles.Keep("", [Number], read, changes);

        Assert.Equal(2, (await Titles(Number)).Length);
    }

    [Fact]
    public async Task OtherTitlesOfTheLibraryChangeWithoutAnotherRead()
    {
        var film = Save(new Movie { Id = Guid.NewGuid() }, "11");
        await Titles(Number);
        Save(new Movie { Id = Guid.NewGuid() }, "12");
        var reads = _database.Reads;
        Assert.Equal([film.Id], await Titles(Number));
        Assert.Equal(reads, _database.Reads);
    }

    // A channel's film: Jellyfin saves it and tells nobody.
    [Fact]
    public async Task WhatJellyfinDoesNotReportIsFoundAfterAWhile()
    {
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        NumberedTitles.Of(_library.Object).Clock = clock;
        Assert.Empty(await Titles(Number));
        var film = Save(new Movie { Id = Guid.NewGuid() }, "11", reported: false);
        Assert.Empty(await Titles(Number));
        clock.Advance(NumberedTitles.KeepFor);
        Assert.Equal([film.Id], await Titles(Number));
    }

    [Fact]
    public async Task TheSpellingOfANumberCountsAsInTheDatabaseAndAChangeForgetsEach()
    {
        var film = Save(new Movie { Id = Guid.NewGuid() }, "tt11", "Imdb");
        Assert.Equal([film.Id], await Titles(("Imdb", "tt11")));
        Assert.Empty(await Titles(("Imdb", "TT11")));
        Assert.Equal([film.Id], await Titles(("Imdb", "tt11")));
        Save(film, "12", "Imdb");
        Assert.Empty(await Titles(("Imdb", "tt11")));
    }

    private async Task<Guid[]> Titles(params (string Provider, string Value)[] numbers)
        => [.. (await NumberedTitles.Of(_library.Object).FindAsync(_database, numbers)).Values.SelectMany(titles => titles).Select(title => title.ItemId)];

    /// <summary>Saves a title with one number and reports it, as Jellyfin does afterwards.</summary>
    private BaseItem Save(BaseItem item, string number, string provider = "Tmdb", bool reported = true)
    {
        var isNew = false;
        _database.Write(db =>
        {
            isNew = !db.BaseItems.Any(i => i.Id == item.Id);
            if (isNew) db.BaseItems.Add(new BaseItemEntity { Id = item.Id, Type = item.GetType().FullName! });
            db.BaseItemProviders.RemoveRange(db.BaseItemProviders.Where(p => p.ItemId == item.Id));
            db.BaseItemProviders.Add(new BaseItemProvider { Item = null!, ItemId = item.Id, ProviderId = provider, ProviderValue = number });
        });
        item.ProviderIds = new() { [provider] = number };
        if (!reported) return item;
        var change = new ItemChangeEventArgs { Item = item };
        if (isNew) _library.Raise(l => l.ItemAdded += null, _library.Object, change);
        else _library.Raise(l => l.ItemUpdated += null, _library.Object, change);
        return item;
    }
}
