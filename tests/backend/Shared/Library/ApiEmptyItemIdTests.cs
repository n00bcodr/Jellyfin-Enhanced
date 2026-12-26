using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Jellyfin.Plugin.JellyfinEnhanced.Features.HiddenContent;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Shared.Library;

/// <summary>Jellyfin 12 throws when it is asked for the empty id. A route that gets one answers as for any unknown item.</summary>
[Collection("Plugin singleton")]
public sealed class ApiEmptyItemIdTests : IDisposable
{
    private sealed class Movie : MediaBrowser.Controller.Entities.Movies.Movie
    {
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => [];
    }

    private readonly ApiPluginFixture _fixture = new();
    private readonly User _viewer = new("viewer", "default", "default") { Id = Guid.NewGuid() };
    private readonly Mock<ILibraryManager> _library = new();
    private readonly Mock<IUserManager> _users = new();

    public ApiEmptyItemIdTests()
    {
        _fixture.Plugin.Configuration.SpoilerBlurEnabled = false;
        _users.Setup(u => u.GetUserById(_viewer.Id)).Returns(_viewer);
        _library.Setup(l => l.GetItemById<BaseItem>(Guid.Empty, It.IsAny<User?>())).Throws(new ArgumentException("Guid can't be empty", "id"));
    }

    public void Dispose() => _fixture.Dispose();

    private T Controller<T>(params object[] services) where T : ControllerBase
    {
        var controller = (T)ApiAssetTests.Controller(typeof(T), _fixture.Core, [_users.Object, _library.Object, .. services]);
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", _viewer.Id.ToString())], "test"));
        return controller;
    }

    [Theory]
    [InlineData("item-stats")]
    [InlineData("file-size")]
    [InlineData("watch-progress")]
    [InlineData("next-up/hide")]
    public void AnEmptyIdIsAnsweredAsAnUnknownItem(string route)
    {
        IActionResult Call(Guid id) => route switch
        {
            "item-stats" => Controller<JeDetailsProvidersController>().GetItemStatsByItemId(_viewer.Id, id),
            "file-size" => Controller<JeDetailsProvidersController>().GetFileSizeByItemId(_viewer.Id, id),
            "watch-progress" => Controller<JeDetailsProvidersController>().GetWatchProgressByItemId(_viewer.Id, id),
            _ => Controller<JeHiddenContentController>().HideFromNextUp(id.ToString("N")),
        };

        var unknown = Call(Guid.NewGuid());
        Assert.Equal(404, Assert.IsAssignableFrom<Microsoft.AspNetCore.Mvc.Infrastructure.IStatusCodeActionResult>(unknown).StatusCode);
        Assert.Equal(JsonSerializer.Serialize(unknown, unknown.GetType()), JsonSerializer.Serialize(Call(Guid.Empty), unknown.GetType()));
    }

    [Fact]
    public void OneEmptyIdDoesNotCostTheOtherItemsTheirTags()
    {
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Film" };
        _library.Setup(l => l.GetItemById<BaseItem>(movie.Id, _viewer)).Returns(movie);
        using var cache = new TagCacheService(_library.Object, _fixture.Core.Paths.Object, Mock.Of<ILocalizationManager>(), _fixture.Core.Logger,
            new MatroskaLanguageCache(_fixture.Core.Paths.Object, _fixture.Core.Logger));

        var answer = Assert.IsType<OkObjectResult>(Controller<JeMediaTagsController>(cache).GetTagData(_viewer.Id, [Guid.Empty.ToString("N"), movie.Id.ToString("N")]).GetAwaiter().GetResult());

        var items = JsonSerializer.SerializeToElement(answer.Value).GetProperty("Items");
        Assert.Equal(1, items.GetArrayLength());
    }
}
