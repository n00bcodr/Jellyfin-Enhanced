using System.Security.Claims;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using MediaBrowser.Controller.Drawing;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using Microsoft.AspNetCore.Mvc;
using Moq;
using Newtonsoft.Json;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// The administrator preview of native poster tags draws on the item's Primary image, or on its Thumb when
/// <c>imageType=Thumb</c>; a missing image of that type is a 404 and any other type a 400 (upstream ca32aa70).
/// </summary>
[Collection("Plugin singleton")]
public sealed class ApiNativePosterPreviewTests
{
    private static readonly Guid Admin = Guid.NewGuid();
    private static readonly Guid ItemId = Guid.NewGuid();

    [Theory]
    [InlineData(null, "Primary,Thumb", 500, "Primary")]
    [InlineData("Primary", "Primary,Thumb", 500, "Primary")]
    [InlineData("thumb", "Primary,Thumb", 500, "Thumb")]
    [InlineData("Thumb", "Primary", 404, null)]
    [InlineData(null, "Thumb", 404, null)]
    [InlineData("Backdrop", "Primary,Thumb,Backdrop", 400, null)]
    public async Task PreviewDrawsOnTheRequestedImage(string? imageType, string images, int status, string? drawnOn)
    {
        using var f = new ApiPluginFixture();
        var admin = new User("admin", "default", "default") { Id = Admin };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(Admin)).Returns(admin);
        var movie = new Movie
        {
            Id = ItemId,
            ImageInfos = images.Split(',')
                .Select(t => new ItemImageInfo { Type = Enum.Parse<ImageType>(t), Path = $"/media/movie/{t.ToLowerInvariant()}.jpg" })
                .ToArray(),
        };
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemById<BaseItem>(ItemId, admin)).Returns(movie);
        ImageType? processed = null;
        var processor = new Mock<IImageProcessor>();
        // The image pipeline stops at the processor: the action answers 500 once it has handed over the image it chose.
        processor.Setup(p => p.ProcessImage(It.IsAny<ImageProcessingOptions>()))
            .Callback<ImageProcessingOptions>(o => processed = o.Image.Type)
            .ThrowsAsync(new IOException("stop"));
        var controller = (JeMediaTagsController)ApiAssetTests.Controller(typeof(JeMediaTagsController), f.Core, users.Object, library.Object);
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity(
        [
            new Claim("Jellyfin-UserId", Admin.ToString()),
            new Claim(ClaimTypes.Role, "Administrator"),
        ], "Test"));

        var result = await controller.PreviewNativePosterTags(ItemId, null, null, null, null, null!, null!, processor.Object, imageType);

        var answer = Assert.IsAssignableFrom<ObjectResult>(result);
        Assert.Equal(status, answer.StatusCode);
        Assert.Equal(drawnOn, processed?.ToString());
        var message = JsonConvert.SerializeObject(answer.Value);
        if (status == 404) Assert.Contains($"Item has no {imageType ?? "Primary"} image.", message);
        if (status == 400) Assert.Contains("imageType must be Primary or Thumb.", message);
    }
}
