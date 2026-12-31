using System.Reflection;
using System.Security.Claims;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags.Rendering;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using MediaBrowser.Controller.Drawing;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Newtonsoft.Json;
using SkiaSharp;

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

    /// <summary>The badge "New Episode" goes from the poster of whoever has watched all of the series, so the preview for that person has none either.</summary>
    [Theory]
    [InlineData(false, null, "rendered")]
    [InlineData(true, null, "passthrough")]
    [InlineData(true, false, "passthrough")]
    public async Task ThePreviewForAViewerWhoWatchedAllOfASeriesHasNoNewEpisode(bool watchedAll, bool? offset, string status)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.NativePosterTagsEnabled = f.Plugin.Configuration.StatusTagsEnabled = f.Plugin.Configuration.TagCacheServerMode = true;
        f.Plugin.Configuration.StatusTagsTrending = false;
        var admin = new User("admin", "default", "default") { Id = Admin };
        var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(Admin)).Returns(admin);
        users.Setup(u => u.GetUserById(viewer.Id)).Returns(viewer);
        var series = new Series { Id = ItemId, ImageInfos = [new() { Type = ImageType.Primary, Path = "/media/series/primary.jpg" }] };
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemById<BaseItem>(ItemId, viewer)).Returns(series);
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns([]);
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns([]);
        var userData = new Mock<IUserDataManager>();
        userData.Setup(u => u.GetUserDataDto(series, viewer)).Returns(new UserItemDataDto { Key = "k", Played = watchedAll, UnplayedItemCount = watchedAll ? 0 : 1 });
        f.Core.Manager.SaveUserConfiguration(viewer.Id.ToString("N"), "settings.json", new JellyfinEnhancedUserSettings { StatusTagsEnabled = true, TagLayoutSettingsVersion = 1, TagLayout = "corners" });
        // In the library for a year, with an episode added an hour ago.
        var entry = new TagCacheEntry { Type = "Series", DateCreated = DateTimeOffset.UtcNow.AddYears(-1).ToUnixTimeMilliseconds(), LatestEpisodeAdded = DateTimeOffset.UtcNow.AddHours(-1).ToUnixTimeMilliseconds() };
        var userCache = new PosterTagUserCache(users.Object);
        using var settings = new PosterTagSettingsProvider(f.Core.Manager, userCache);
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        cache.BuildFullCache(null, default); // An empty library; the series' entry follows.
        ((IDictionary<string, TagCacheEntry>)typeof(TagCacheService).GetField("_cache", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache)!)[ItemId.ToString("N")] = entry;
        using var data = new PosterTagDataProvider(cache, library.Object, null!, null!, new PosterTagReviewRatings(f.Core.Manager, userCache, f.Core.Logger), f.Core.Logger);
        using var renderer = new PosterTagRenderer();
        using var services = new ServiceCollection().AddSingleton(renderer).AddSingleton(new PosterTagStatusProvider(null!, data, library.Object)).BuildServiceProvider();
        var composer = new PosterTagComposer(data, CompositeImageCache.Create(null, 1 << 24, 0, 1, Until.Hang, _ => { }), services);
        using var bitmap = new SKBitmap(360, 540);
        bitmap.Erase(SKColors.DarkSlateBlue);
        using var encoded = bitmap.Encode(SKEncodedImageFormat.Jpeg, 90);
        var file = Path.Combine(f.Core.Root, "poster.jpg");
        await File.WriteAllBytesAsync(file, encoded.ToArray());
        var processor = new Mock<IImageProcessor>();
        processor.Setup(p => p.ProcessImage(It.IsAny<ImageProcessingOptions>())).ReturnsAsync((file, "image/jpeg", DateTime.UtcNow));
        var controller = (JeMediaTagsController)ApiAssetTests.Controller(typeof(JeMediaTagsController), f.Core, users.Object, library.Object, userData.Object, cache);
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity(
        [
            new Claim("Jellyfin-UserId", Admin.ToString()),
            new Claim(ClaimTypes.Role, "Administrator"),
        ], "Test"));

        var result = await controller.PreviewNativePosterTags(ItemId, viewer.Id, null, null, offset, composer, settings, processor.Object);

        var image = Assert.IsType<FileContentResult>(result);
        Assert.Equal(status, controller.Response.Headers["X-JE-Poster-Tags-Status"].ToString());
        Assert.Equal(watchedAll, image.FileContents.SequenceEqual(encoded.ToArray()));
    }
}
