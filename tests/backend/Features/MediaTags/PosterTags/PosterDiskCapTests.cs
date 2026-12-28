using System.Collections.Concurrent;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags.Rendering;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using SkiaSharp;

namespace JE.Tests.Features.MediaTags;

/// <summary>The size cap of the finished posters on disk, when posters are written while the cleanup is at work.</summary>
public sealed class PosterDiskCapTests : IDisposable
{
    // Every small file is charged one block; a cleanup goes down to 80% of the cap.
    private const long Block = 4096;
    private const int Cap = 10;
    private const int AfterCleanup = 8;

    private readonly string _folder = Directory.CreateTempSubdirectory("je-poster-cap-").FullName;
    private readonly ConcurrentQueue<string> _warnings = new();

    // Not disposed: a write that was counted late can start one more look after a test has ended.
    private readonly ManualResetEventSlim _measured = new();
    private readonly ManualResetEventSlim _goOn = new();

    public void Dispose()
    {
        _goOn.Set();
        Directory.Delete(_folder, recursive: true);
    }

    [Fact]
    public async Task PostersWrittenDuringTheFirstLookAtTheFolderCountTowardsTheCap()
    {
        var cache = Cache();
        cache.DiskMeasuredForTest = _ => StandStill();

        // The first poster starts the first look at the folder, which then stands still while 29 more are written.
        await Write(cache, 0, 1);
        Assert.True(_measured.Wait(Until.Hang));
        await Write(cache, 1, 30);
        Assert.Equal(30, Files());
        _goOn.Set();

        await Until.True(() => Files() == AfterCleanup, "the folder is back under its cap");
        Assert.Empty(_warnings);
    }

    [Fact]
    public async Task PostersWrittenDuringACleanupCountTowardsTheCap()
    {
        var cache = Cache();
        // Looks that find nothing to delete go on; the first that does stands still.
        cache.DiskMeasuredForTest = bytes => { if (bytes > Cap * Block) StandStill(); };

        await Write(cache, 0, Cap + 1);
        Assert.True(_measured.Wait(Until.Hang));
        await Write(cache, Cap + 1, 30);
        _goOn.Set();

        await Until.True(() => Files() == AfterCleanup, "the folder is back under its cap");
        Assert.Empty(_warnings);
    }

    private void StandStill()
    {
        _measured.Set();
        _goOn.Wait(Until.Hang);
    }

    private CompositeImageCache Cache() => CompositeImageCache.Create(_folder, 1 << 20, Cap * Block, 4, Until.Hang, _warnings.Enqueue);

    private async Task Write(CompositeImageCache cache, int from, int to)
    {
        for (var i = from; i < to; i++)
        {
            var number = i;
            await cache.GetOrCreateAsync(Key(number), ".jpg", () => Task.FromResult(new byte[1000]), CancellationToken.None);
            await Until.True(() => File.Exists(PathOf(number)), "poster " + number + " is on disk");
        }
    }

    private int Files() => Directory.GetFiles(_folder, "*.jpg", SearchOption.AllDirectories).Length;

    private string PathOf(int number) => Path.Combine(_folder, Key(number)[..2], Key(number) + ".jpg");

    private static string Key(int number) => number.ToString("x2") + new string('c', 62);
}

/// <summary>A finished poster on disk that is not whole any more is drawn again, not served.</summary>
[Collection("Plugin singleton")]
public sealed class PosterDiskDamageTests
{
    [Theory]
    [InlineData(SKEncodedImageFormat.Jpeg, "image/jpeg", 0)]
    [InlineData(SKEncodedImageFormat.Jpeg, "image/jpeg", 2)]
    [InlineData(SKEncodedImageFormat.Jpeg, "image/jpeg", 1500)]
    [InlineData(SKEncodedImageFormat.Png, "image/png", 1500)]
    [InlineData(SKEncodedImageFormat.Webp, "image/webp", 1500)]
    public async Task APosterThatWasCutOffOnTheDiskIsDrawnAgain(SKEncodedImageFormat format, string contentType, int left)
    {
        using var f = new ApiPluginFixture();
        var folder = Path.Combine(f.Core.Root, "posters");
        var library = new Mock<ILibraryManager>();
        using var tags = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        using var data = new PosterTagDataProvider(tags, library.Object, null!, null!, null!, f.Core.Logger);
        using var renderer = new PosterTagRenderer();
        using var services = new ServiceCollection().AddSingleton(renderer).BuildServiceProvider();
        using var bitmap = new SKBitmap(360, 540);
        bitmap.Erase(SKColors.DarkSlateBlue);
        using var encoded = bitmap.Encode(format, 90);
        var original = encoded.ToArray();
        var settings = PosterTagSettings.FromSettingsJson("{genreTagsEnabled:true}", new PluginConfiguration());
        var movie = new Movie { Id = Guid.NewGuid() };
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var snapshot = new PosterTagDataSnapshot(new TagCacheEntry { Type = "Movie", Genres = ["Drama"] }, PosterTagReviewSummary.None, "abcdef");
        var drawn = 0;

        // A server that has just started: nothing in memory.
        async Task<byte[]> Poster()
        {
            var composer = new PosterTagComposer(data, CompositeImageCache.Create(folder, 1 << 20, 1 << 24, 1, Until.Hang, _ => { }), services);
            var image = new PosterTagBaseImage(contentType, "base", () => { drawn++; return Task.FromResult(original); });
            var result = await composer.ComposeAsync(new DefaultHttpContext(), movie, user, settings, false, image, 90, useCache: true, CancellationToken.None, snapshot);
            Assert.Equal(PosterTagComposeStatus.Rendered, result.Status);
            return result.Bytes!;
        }

        var whole = await Poster();
        string? file = null;
        await Until.True(() => (file = Directory.Exists(folder) ? Directory.EnumerateFiles(folder, "*", SearchOption.AllDirectories).SingleOrDefault(p => !p.Contains(".tmp.")) : null) != null, "the poster is on disk");
        Assert.Equal(whole, await Poster());
        Assert.Equal(1, drawn);

        await File.WriteAllBytesAsync(file!, whole[..left]);
        Assert.Equal(whole, await Poster());
        Assert.Equal(2, drawn);
        await Until.True(() => new FileInfo(file!).Length == whole.Length, "the poster on disk is whole again");
        Assert.Equal(whole, await Poster());
        Assert.Equal(2, drawn);
    }
}
