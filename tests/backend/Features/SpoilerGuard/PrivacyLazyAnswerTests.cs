using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.AspNetCore.Routing;
using Moq;

namespace JE.Tests.Features.SpoilerGuard;

// Jellyfin 12 builds some answers only while they are written (MoviesController.GetMovieRecommendations returns a
// projection): every reading makes new items, so what a filter changed on the ones it read never reaches the client.
[Collection("Plugin singleton")]
public class PrivacyLazyAnswerTests
{
    private static IEnumerable<RecommendationDto> Rows(params Func<BaseItemDto>[] items)
        => new[] { items }.Select(row => new RecommendationDto { BaselineItemName = "Baseline", Items = row.Select(make => make()).ToArray() });

    [Fact]
    public async Task RecommendationsAreStrippedInTheAnswerThatIsWritten()
    {
        using var library = new PrivacySpoilerCollectionScopeTests.CollectionLibrary();
        var movies = library.AddMovies(3);
        var state = new UserSpoilerBlur();
        state.Movies[movies[0].Id.ToString("N")] = new SpoilerBlurMovieEntry { MovieId = movies[0].Id.ToString("N") };
        var rows = Rows(
            () => PrivacySpoilerCollectionScopeTests.Dto(movies[0]),
            () => PrivacySpoilerCollectionScopeTests.Dto(movies[1]));

        var written = await PrivacySpoilerCollectionScopeTests.StripFields(library, Guid.NewGuid(), state, rows, "Movies", "GetMovieRecommendations");

        var items = Assert.IsAssignableFrom<IEnumerable<RecommendationDto>>(written).SelectMany(row => row.Items!).ToList();
        Assert.Equal(["Spoiler Guard activated", "Secret plot"], items.Select(item => item.Overview));
        Assert.Empty(items[0].Tags!);
    }

    [Fact]
    public async Task RecommendationsCarryTheViewersImageMarkInTheAnswerThatIsWritten()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.SpoilerBlurEnabled = true;
        var viewer = Guid.NewGuid();
        var markers = new SpoilerIdentityService(Mock.Of<IUserManager>(), plugin.Core.Logger, plugin.Core.Paths.Object);
        var filter = new SpoilerIdentityTagFilter(markers, null!, new NativePosterTagStamper(new NativeClientPolicy(), null!, null!, null!, markers, null!, null!, null!, null!));
        var http = new DefaultHttpContext { User = PrivacyPolicyTests.Principal(viewer) };
        var context = new ActionContext(http, new RouteData(), new ActionDescriptor(), new ModelStateDictionary());
        var result = new ObjectResult(Rows(() => new BaseItemDto
        {
            Id = Guid.NewGuid(), Type = BaseItemKind.Movie, ImageTags = new Dictionary<ImageType, string> { [ImageType.Primary] = "original" },
        }));

        await filter.OnActionExecutionAsync(new ActionExecutingContext(context, [], new Dictionary<string, object?>(), new object()),
            () => Task.FromResult(new ActionExecutedContext(context, [], new object()) { Result = result }));

        var item = Assert.Single(Assert.IsAssignableFrom<IEnumerable<RecommendationDto>>(result.Value).SelectMany(row => row.Items!));
        Assert.Equal(SpoilerIdentityService.AppendMarker("original", markers.MintMarker(viewer)), item.ImageTags![ImageType.Primary]);
    }
}
