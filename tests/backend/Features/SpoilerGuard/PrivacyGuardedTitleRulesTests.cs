using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Moq;

namespace JE.Tests.Features.SpoilerGuard;

/// <summary>The rules the field filter, the image filter, the tag stripper and the Seerr redactor share.</summary>
[Collection("Plugin singleton")]
public class PrivacyGuardedTitleRulesTests
{
    [Theory]
    [InlineData(null, false)]
    [InlineData(0, true)]
    [InlineData(1, true)]
    [InlineData(2, false)]
    public void OnlySeasonOneAndTheSpecialsAlwaysShow(int? number, bool shows)
        => Assert.Equal(shows, SpoilerUserResolver.SeasonAlwaysShows(number));

    [Fact]
    public void AnItemIsGuardedThroughTheTitleItBelongsTo()
    {
        using var rules = new Rules();
        var series = new Series { Id = Guid.NewGuid() };
        var movie = new Movie { Id = Guid.NewGuid() };
        var state = new UserSpoilerBlur();
        state.Series[series.Id.ToString("N")] = new();
        state.Movies[movie.Id.ToString("N")] = new();

        BaseItem[] guarded = [series, new Season { SeriesId = series.Id }, new Episode { SeriesId = series.Id }, movie];
        Assert.All(guarded, item => Assert.True(rules.Resolver.IsGuarded(state, item)));

        // A series' id says nothing about a film, and the other way round; a video or a collection has no title of its own.
        BaseItem[] free =
        [
            new Series { Id = movie.Id }, new Season { SeriesId = movie.Id }, new Episode { SeriesId = Guid.NewGuid() }, new Episode(),
            new Movie { Id = series.Id }, new Video { Id = movie.Id }, new BoxSet { Id = movie.Id },
        ];
        Assert.All(free, item => Assert.False(rules.Resolver.IsGuarded(state, item)));
    }

    // Jellyfin lists a new file before it has read it in: until then an episode or a season carries no series, only the folder it lies in.
    [Fact]
    public void ANewEpisodeIsGuardedThroughItsFolderUntilItsSeriesIsKnown()
    {
        using var rules = new Rules();
        T Add<T>(T item) where T : BaseItem
        {
            item.Id = Guid.NewGuid();
            rules.Library.Setup(l => l.GetItemById(item.Id)).Returns(item);
            return item;
        }

        var (guarded, other) = (Add(new Series()), Add(new Series()));
        var state = new UserSpoilerBlur();
        state.Series[guarded.Id.ToString("N")] = new();
        var season = Add(new Season { ParentId = guarded.Id });
        Assert.All((BaseItem[])[season, new Episode { ParentId = guarded.Id }, new Episode { ParentId = season.Id }], item => Assert.True(rules.Resolver.IsGuarded(state, item)));
        Assert.All((BaseItem[])[new Season { ParentId = other.Id }, new Episode { ParentId = Add(new Season { ParentId = other.Id }).Id }], item => Assert.False(rules.Resolver.IsGuarded(state, item)));
        // Its own series counts as soon as it has one.
        Assert.False(rules.Resolver.IsGuarded(state, new Episode { SeriesId = other.Id, ParentId = season.Id }));

        rules.Library.Setup(l => l.GetItemById(season.Id)).Throws(new InvalidOperationException("database is locked"));
        Assert.True(rules.Resolver.IsGuarded(state, new Episode { ParentId = season.Id }));
        Assert.False(rules.Resolver.IsGuarded(new UserSpoilerBlur(), new Episode { ParentId = season.Id }));
    }

    [Fact]
    public void AMovieWhoseCollectionCannotBeReadIsGuarded()
    {
        using var rules = new Rules();
        var collection = Guid.NewGuid();
        rules.Library.Setup(l => l.GetItemById(collection)).Throws(new InvalidOperationException("database is locked"));
        var state = new UserSpoilerBlur();
        state.Collections[collection.ToString("N")] = new();
        Assert.True(rules.Resolver.IsGuarded(state, new Movie { Id = Guid.NewGuid() }));
    }

    [Fact]
    public void WhatCannotBeToldCountsAsUnwatched()
    {
        using var rules = new Rules();
        Assert.True(rules.Resolver.KnownWatched("test", Guid.NewGuid(), () => true));
        Assert.False(rules.Resolver.KnownWatched("test", Guid.NewGuid(), () => false));
        Assert.False(rules.Resolver.KnownWatched("test", Guid.NewGuid(), () => throw new InvalidOperationException("database is locked")));
    }

    [Theory]
    [InlineData(false, null, false)]
    [InlineData(false, true, false)]
    [InlineData(true, null, true)]
    [InlineData(true, true, true)]
    [InlineData(true, false, false)]
    public void AdvancedModeNeedsTheAdminAndIsTheUsersToRefuse(bool admin, bool? user, bool reveals)
    {
        var cfg = new PluginConfiguration { SpoilerAdvancedMode = admin };
        var state = new UserSpoilerBlur { Prefs = new SpoilerBlurUserPrefs { UseAdvancedCategories = user } };
        Assert.Equal(reveals, SpoilerNextUnwatchedService.RevealsByCategory(cfg, state));

        using var core = new CoreFixture();
        var viewer = new Jellyfin.Database.Implementations.Entities.User("viewer", "default", "default") { Id = Guid.NewGuid() };
        using var service = SeriesProgressFake.Service(Mock.Of<ILibraryManager>(), Mock.Of<IUserManager>(u => u.GetUserById(viewer.Id) == viewer), Mock.Of<IUserDataManager>(), core.Logger, out var reader);
        var next = Guid.NewGuid();
        var asked = 0;
        reader.Next = (_, _) =>
        {
            asked++;
            return new SpoilerNextUnwatchedService.NextUnwatchedBoundary(next, 2, 3);
        };
        var category = service.CategoryFor(cfg, state, viewer.Id, Guid.NewGuid(), next, 2, 3);
        Assert.Equal(reveals ? SpoilerEpisodeCategory.NextEpisode : SpoilerEpisodeCategory.Other, category);
        // Nothing is looked up for a user it does not apply to.
        Assert.Equal(reveals ? 1 : 0, asked);
    }

    private sealed class Rules : IDisposable
    {
        private readonly CoreFixture _core = new();

        public Rules()
        {
            Library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns([]);
            Resolver = new SpoilerUserResolver(_core.Manager, Library.Object, _core.Logger, null!);
        }

        public Mock<ILibraryManager> Library { get; } = new();

        public SpoilerUserResolver Resolver { get; }

        public void Dispose()
        {
            Resolver.Dispose();
            _core.Dispose();
        }
    }
}
