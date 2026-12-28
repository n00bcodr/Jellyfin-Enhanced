using Jellyfin.Data;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Moq;

namespace JE.Tests.Features.SpoilerGuard;

/// <summary>
/// Which titles of a Spoiler Guard list the user may see. Every page load of a user with a rating or library limit asks this,
/// and for the whole library it took two seconds of a page's start; the preview for existing titles asks it for every user.
/// The answer must stay the one for the whole library.
/// </summary>
public class PrivacyTitleVisibilityTests
{
    private static UserSpoilerBlur Guards(IEnumerable<string> keys)
    {
        var state = new UserSpoilerBlur();
        foreach (var (key, index) in keys.Select((key, index) => (key, index)))
        {
            if (index % 2 == 0) state.Series[key] = new() { SeriesId = key }; else state.Movies[key] = new() { MovieId = key };
        }

        return state;
    }

    private static string[] Keys(UserSpoilerBlur state) => [.. state.Series.Keys.Concat(state.Movies.Keys).Order()];

    [Theory]
    [InlineData(true, null)]
    [InlineData(true, 10)]
    [InlineData(false, null)]
    [InlineData(false, 10)]
    public void TheListHoldsWhatTheUserSeesOfTheWholeLibrary(bool everyLibrary, int? rating)
    {
        var (server, user) = (new PlacedLibrary { FilmsOnly = true }, PlacedLibrary.Viewer(everyLibrary, rating));
        var gone = Guid.NewGuid().ToString("N");
        var stored = server.Titles.Select(title => title.Id.ToString("N")).Append(gone).ToArray();
        // Without limits nothing is left out, not even what is no longer there.
        var limited = !everyLibrary || rating != null;
        var expected = limited ? [.. stored.Where(key => server.SeenBy(user).Contains(Guid.Parse(key)))] : stored;

        Assert.Equal(expected.Order(), Keys(SpoilerTitleVisibility.WithoutHiddenTitles(server.Library.Object, () => user, Guards(stored))));
        Assert.Equal(expected, SpoilerTitleVisibility.VisibleKeys(server.Library.Object, user, stored));
        var replacement = Guards([]);
        SpoilerTitleVisibility.KeepHiddenTitles(server.Library.Object, () => user, Guards(stored), replacement);
        Assert.Equal(stored.Except(expected).Order(), Keys(replacement));
        // Series and films as they are, every version of a film among them.
        server.Library.Verify(l => l.GetItemIds(It.Is<InternalItemsQuery>(query => query.IsVirtualItem != false || !query.IncludeOwnedItems || query.IncludeItemTypes.Length != 2
            || !query.IncludeItemTypes.Contains(BaseItemKind.Series) || !query.IncludeItemTypes.Contains(BaseItemKind.Movie))), Times.Never);
        // A key that is no id names no title.
        Assert.Equal(limited ? 0 : 1, SpoilerTitleVisibility.VisibleKeys(server.Library.Object, user, ["series"]).Count);
    }

    /// <summary>A library blocked for somebody counts in Jellyfin before the permission for all of them, and its titles were listed.</summary>
    [Fact]
    public void ABlockedLibraryLimitsSomebodyWithThePermissionForAllOfThem()
    {
        var (server, user) = (new PlacedLibrary { FilmsOnly = true }, PlacedLibrary.Viewer(everyLibrary: true, rating: null));
        Assert.True(VisibleItems.SeesEveryLibrary(user));
        user.SetPreference(PreferenceKind.BlockedMediaFolders, [Guid.NewGuid().ToString("N")]);
        Assert.False(VisibleItems.SeesEveryLibrary(user));
        Assert.NotNull(SpoilerTitleVisibility.VisibleTitles(server.Library.Object, user, [server.Titles[0].Id]));
    }

    [Theory]
    [InlineData(true, 10)]
    [InlineData(false, null)]
    public void OnlyTheListedTitlesAreAskedAboutAndNotEveryCollection(bool everyLibrary, int? rating)
    {
        var (server, user) = (new PlacedLibrary { FilmsOnly = true }, PlacedLibrary.Viewer(everyLibrary, rating));
        // One they see, one their rating hides if they have one, and one in a library that is closed to them if one is.
        var stored = new[] { server.In(PlacedLibrary.Films, adult: false), server.In(PlacedLibrary.Films, adult: true), server.In(PlacedLibrary.Closed, adult: false) }.Select(title => title.Id.ToString("N")).ToArray();

        Assert.Equal(2, Keys(SpoilerTitleVisibility.WithoutHiddenTitles(server.Library.Object, () => user, Guards(stored))).Length);
        server.AssertNarrow(everyLibrary ? 2 : 3);
    }

    [Theory]
    [InlineData(true, 10)]
    [InlineData(false, null)]
    public void TheTitlesToGuardForAUserAreAskedAboutWithoutEveryCollection(bool everyLibrary, int? rating)
    {
        var (server, user) = (new PlacedLibrary { FilmsOnly = true }, PlacedLibrary.Viewer(everyLibrary, rating));
        var (film, adult, closed) = (server.In(PlacedLibrary.Films, adult: false), server.In(PlacedLibrary.Films, adult: true), server.In(PlacedLibrary.Closed, adult: false));
        // The film has a version in the closed library. An entry names its title: that version's only for who sees it.
        var candidates = new[] { film.Id, adult.Id }.Select(id => new SpoilerAutoEnableArmer.Candidate { Id = id, IdN = id.ToString("N"), LibraryIds = [Guid.Empty], Versions = id == film.Id ? [film.Id, closed.Id] : [] }).ToList();
        user.SetPreference(PreferenceKind.EnabledFolders, [Guid.Empty]);

        var visible = SpoilerAutoEnableArmer.VisibleTo(server.Library.Object, user, candidates);

        Assert.Equal(rating == null ? [adult.Id, film.Id] : [film.Id], visible.Select(title => title.Id));
        Assert.Equal(everyLibrary ? [film.Id, closed.Id] : [film.Id], visible[^1].Versions);
        server.AssertNarrow(everyLibrary ? 2 : 3);
    }
}
