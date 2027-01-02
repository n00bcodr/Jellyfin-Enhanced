using System.Reflection;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags.Rendering;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags;
using MediaBrowser.Common.Api;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Moq;
using SkiaSharp;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// Tag images (#958): an administrator's image per quality catalog label or award, stored by TagImageStore,
/// drawn instead of the chip's text in native posters (the web side is tests/frontend/features/media-tags/features-quality-tag-images.test.mjs).
/// </summary>
[Collection("Plugin singleton")]
public class TagImageTests
{
    internal static byte[] Encoded(int width, int height, SKColor color, SKEncodedImageFormat format)
    {
        using var bitmap = new SKBitmap(width, height);
        bitmap.Erase(color);
        using var image = SKImage.FromBitmap(bitmap);
        return image.Encode(format, 100).ToArray();
    }

    private static readonly TagCacheEntry Movie4K = new()
    {
        Type = "Movie",
        StreamData = new() { Streams = [new() { Type = "Video", Height = 2160, Codec = "hevc", VideoRangeType = "SDR" }] },
    };

    private static PosterTagSettings Settings(bool quality = true, TagHiddenValues? hidden = null) => PosterTagSettings.FromUserSettings(
        new() { QualityTagsEnabled = quality, TagLayoutSettingsVersion = 1 }, new PluginConfiguration { TagHiddenValues = hidden }, null);

    /// <summary>Runs <paramref name="body"/> with the store on an empty temporary folder, restoring it afterwards.</summary>
    private static void WithStore(Action<string> body) => WithStore(TagImageStore.Quality, body);

    internal static void WithStore(TagImageStore store, Action<string> body)
    {
        var dir = Path.Combine(Path.GetTempPath(), "je-qti-" + Guid.NewGuid().ToString("N"));
        var previous = store.DirectoryProvider;
        store.DirectoryProvider = () => dir;
        store.Reload();
        try
        {
            body(dir);
        }
        finally
        {
            store.DirectoryProvider = previous;
            store.Reload();
            if (Directory.Exists(dir)) Directory.Delete(dir, true);
        }
    }

    [Fact]
    public void EveryCatalogLabelHasItsOwnSafeFileNameAndNothingElseResolves()
    {
        var labels = TagImageStore.Quality.Labels;
        Assert.Equal(TagStyleCatalog.Quality.Count, labels.Count);
        Assert.Equal(labels.Count, labels.Select(l => l.Slug).Distinct(StringComparer.Ordinal).Count());
        Assert.All(labels, l => Assert.Matches("^[a-z0-9]+(-[a-z0-9]+)*$", l.Slug));
        Assert.All(labels, l => Assert.Equal(l.Label, TagImageStore.Quality.LabelOf(l.Slug)));
        Assert.Equal("hdr10-plus", labels.Single(l => l.Label == "HDR10+").Slug);
        Assert.Equal("hdr10", labels.Single(l => l.Label == "HDR10").Slug);
        Assert.Equal("director-s-cut", labels.Single(l => l.Label == "Director's Cut").Slug);
        foreach (var bad in new[] { null, "", "../4k", "4k.png", "4K", "4k/..", "..", "%2e%2e" })
        {
            Assert.Null(TagImageStore.Quality.LabelOf(bad));
        }
    }

    [Fact]
    public void OnlyPngOrWebpWithinTheLimitsIsAcceptedAndItIsStoredAsPlainPng()
    {
        var png = Encoded(120, 40, SKColors.Red, SKEncodedImageFormat.Png);
        var stored = TagImageStore.Normalize(png, out var error);
        Assert.Null(error);
        using (var codec = SKCodec.Create(SKData.CreateCopy(stored!))) Assert.Equal(SKEncodedImageFormat.Png, codec.EncodedFormat);

        var webp = TagImageStore.Normalize(Encoded(60, 30, SKColors.Blue, SKEncodedImageFormat.Webp), out error);
        Assert.Null(error);
        using (var codec = SKCodec.Create(SKData.CreateCopy(webp!)))
        {
            Assert.Equal(SKEncodedImageFormat.Png, codec.EncodedFormat);
            Assert.Equal(new SKSizeI(60, 30), codec.Info.Size);
        }

        // Trailing bytes after the image (a polyglot) do not survive.
        var padded = png.Concat("<script>alert(1)</script>"u8.ToArray()).ToArray();
        var cleaned = TagImageStore.Normalize(padded, out error)!;
        Assert.DoesNotContain("script", System.Text.Encoding.Latin1.GetString(cleaned), StringComparison.Ordinal);

        Assert.Null(TagImageStore.Normalize(Encoded(60, 30, SKColors.Blue, SKEncodedImageFormat.Jpeg), out error));
        Assert.Contains("PNG or WebP", error, StringComparison.Ordinal);
        Assert.Null(TagImageStore.Normalize("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"10\" height=\"10\"/>"u8.ToArray(), out _));
        Assert.Null(TagImageStore.Normalize("\x89PNG\r\n\x1a\nnot really"u8.ToArray(), out _));
        Assert.Null(TagImageStore.Normalize(Array.Empty<byte>(), out _));
        Assert.Null(TagImageStore.Normalize(png.Take(png.Length / 2).ToArray(), out _));
        Assert.Null(TagImageStore.Normalize(Encoded(TagImageStore.MaxWidth + 1, 20, SKColors.Red, SKEncodedImageFormat.Png), out error));
        Assert.Contains("1024x512", error, StringComparison.Ordinal);
        Assert.Null(TagImageStore.Normalize(Encoded(20, TagImageStore.MaxHeight + 1, SKColors.Red, SKEncodedImageFormat.Png), out _));
        Assert.Null(TagImageStore.Normalize(Encoded(4, 4, SKColors.Red, SKEncodedImageFormat.Png), out _));
        Assert.Null(TagImageStore.Normalize(new byte[TagImageStore.MaxFileBytes + 1], out error));
        Assert.Contains("KB", error, StringComparison.Ordinal);
    }

    [Fact]
    public void AnUploadThatGrowsPastTheLimitAsPngIsRefusedSoUndoCanAlwaysSendTheStoredFileBack()
    {
        using var bitmap = new SKBitmap(TagImageStore.MaxWidth, TagImageStore.MaxHeight);
        var noise = new byte[bitmap.Width * bitmap.Height * 3];
        new Random(958).NextBytes(noise);
        bitmap.Pixels = Enumerable.Range(0, bitmap.Width * bitmap.Height).Select(i => new SKColor(noise[i * 3], noise[i * 3 + 1], noise[i * 3 + 2])).ToArray();

        using var image = SKImage.FromBitmap(bitmap);
        var webp = image.Encode(SKEncodedImageFormat.Webp, 10).ToArray();
        Assert.True(webp.Length <= TagImageStore.MaxFileBytes);

        Assert.Null(TagImageStore.Normalize(webp, out var error));
        Assert.Contains("once saved as PNG", error, StringComparison.Ordinal);
    }

    [Fact]
    public void ReplacingAnImageKeepsOneDecodedCopyPerTagSoTheCacheNeverFills()
    {
        WithStore(_ =>
        {
            using var assets = PosterTagAssets.Load();
            var keys = new List<string>();
            // Past the cache's cap: every new version must still be drawable.
            for (var i = 0; i < 300; i++)
            {
                var color = new SKColor((byte)(i % 256), (byte)(i / 256), 0);
                var stored = TagImageStore.Quality.Store("4K", Encoded(16, 8, color, SKEncodedImageFormat.Png), out var _)!;
                Assert.NotNull(assets.GetTagImage(stored.Key));
                keys.Add(stored.Key);
            }

            // The replaced versions are gone from the cache and from disk.
            Assert.Null(assets.GetTagImage(keys[0]));
        });
    }

    [Fact]
    public void StoringReplacingAndRemovingChangesTheSetTheFileAndTheKey()
    {
        WithStore(dir =>
        {
            Assert.False(TagImageStore.Quality.Current.Any);
            var first = TagImageStore.Quality.Store("4K", Encoded(120, 40, SKColors.Red, SKEncodedImageFormat.Png), out var error);
            Assert.Null(error);
            Assert.Equal(("4k", 120, 40), (first!.Slug, first.Width, first.Height));
            Assert.True(File.Exists(Path.Combine(dir, "4k.png")));
            Assert.Empty(Directory.GetFiles(dir, "*.tmp"));
            Assert.Same(first, TagImageStore.Quality.Current.Of("4K"));
            Assert.NotNull(TagImageStore.ReadBytes(first.Key));

            Assert.Null(TagImageStore.Quality.Store("NotALabel", Encoded(20, 20, SKColors.Red, SKEncodedImageFormat.Png), out error));
            Assert.Null(TagImageStore.Quality.Store("4K", "junk"u8.ToArray(), out error));
            Assert.Same(first, TagImageStore.Quality.Current.Of("4K"));

            var second = TagImageStore.Quality.Store("4K", Encoded(90, 30, SKColors.Lime, SKEncodedImageFormat.Png), out _)!;
            Assert.NotEqual(first.Version, second.Version);
            Assert.Null(TagImageStore.ReadBytes(first.Key));
            Assert.NotNull(TagImageStore.ReadBytes(second.Key));

            // A restart reads the same set back.
            TagImageStore.Quality.Reload();
            Assert.Equal(second, TagImageStore.Quality.Current.Of("4K"));

            Assert.True(TagImageStore.Quality.Remove("4K"));
            Assert.False(TagImageStore.Quality.Remove("4K"));
            Assert.False(TagImageStore.Quality.Current.Any);
            Assert.Null(TagImageStore.ReadBytes(second.Key));
        });
    }

    [Fact]
    public void ThePosterDigestChangesWithEveryImageAndOnlyWhenQualityTagsShow()
    {
        WithStore(_ =>
        {
            var none = Settings();
            var off = Settings(quality: false);
            var image = TagImageStore.Quality.Store("4K", Encoded(120, 40, SKColors.Red, SKEncodedImageFormat.Png), out _)!;
            var one = Settings();
            Assert.NotEqual(none.Digest, one.Digest);
            Assert.Equal(off.Digest, Settings(quality: false).Digest);
            TagImageStore.Quality.Store("4K", Encoded(120, 40, SKColors.Blue, SKEncodedImageFormat.Png), out _);
            var replaced = Settings();
            Assert.NotEqual(one.Digest, replaced.Digest);
            TagImageStore.Quality.Remove("4K");
            Assert.Equal(none.Digest, Settings().Digest);
            Assert.NotEqual(image.Key, TagImageStore.Quality.Current.Of("4K")?.Key);
        });
    }

    [Fact]
    public void TheSettingsProviderRebuildsAfterAnImageChange()
    {
        WithStore(_ =>
        {
            using var f = new ApiPluginFixture();
            using var provider = new PosterTagSettingsProvider(f.Core.Manager, new PosterTagUserCache(Mock.Of<IUserManager>()));
            var user = Guid.NewGuid();
            f.Core.Manager.SaveUserConfiguration(user.ToString("N"), "settings.json", new JellyfinEnhancedUserSettings { QualityTagsEnabled = true });
            var before = provider.Get(user);
            Assert.Same(before, provider.Get(user));
            TagImageStore.Quality.Store("HDR", Encoded(60, 20, SKColors.Red, SKEncodedImageFormat.Png), out _);
            var after = provider.Get(user);
            Assert.NotSame(before, after);
            Assert.NotEqual(before.Digest, after.Digest);
            Assert.NotNull(after.QualityImages.Of("HDR"));
        });
    }

    [Fact]
    public void NativePostersDrawTheImageInsteadOfTheTextAndKeepTheOthersAsText()
    {
        WithStore(_ =>
        {
            var image = TagImageStore.Quality.Store("4K", Encoded(120, 40, new SKColor(255, 0, 255), SKEncodedImageFormat.Png), out _)!;
            var layout = PosterTagResolver.Resolve(Movie4K, Settings(), new("Movie", false, null, null, null), false)!;
            var tags = layout.Groups.Single(g => g.Group == PosterTagGroup.Quality).Tags.OfType<QualityTag>().ToList();
            Assert.Equal(image.Key, tags.Single(t => t.Label == "4K").Image);
            Assert.All(tags.Where(t => t.Label != "4K"), t => Assert.Null(t.Image));

            // A hidden label is not drawn at all, image or not.
            var hidden = PosterTagResolver.Resolve(Movie4K, Settings(hidden: new TagHiddenValues { Quality = new[] { "4K" } }), new("Movie", false, null, null, null), false);
            Assert.DoesNotContain(hidden?.Groups.SelectMany(g => g.Tags).OfType<QualityTag>() ?? [], t => t.Label == "4K");

            using var renderer = new PosterTagRenderer();
            var plan = renderer.Plan(360, 540, layout);
            var items = plan.Groups.Single(g => g.Group == PosterTagGroup.Quality).Items;
            var picture = items.Single(i => i.Kind == PosterTagTileKind.TagImage);
            var text = items.First(i => i.Kind == PosterTagTileKind.Quality);
            Assert.Equal(image.Key, picture.Text);
            Assert.Equal(text.Height, picture.Height);
            Assert.Equal(picture.Height * 3, picture.Width, 0);

            using var poster = new SKBitmap(360, 540);
            poster.Erase(new SKColor(20, 20, 20));
            using var drawn = renderer.Render(poster, layout)!;
            var scale = 360f / plan.CardWidth;
            Assert.Equal(new SKColor(255, 0, 255), drawn.GetPixel((int)((picture.X + picture.Width / 2) * scale), (int)((picture.Y + picture.Height / 2) * scale)));

            // Replaced: a new key, and the new pixels (no stale decode or tile).
            var lime = TagImageStore.Quality.Store("4K", Encoded(120, 40, SKColors.Lime, SKEncodedImageFormat.Png), out _)!;
            var again = PosterTagResolver.Resolve(Movie4K, Settings(), new("Movie", false, null, null, null), false)!;
            Assert.Equal(lime.Key, again.Groups.SelectMany(g => g.Tags).OfType<QualityTag>().Single(t => t.Label == "4K").Image);
            using var redrawn = renderer.Render(poster, again)!;
            Assert.Equal(SKColors.Lime, redrawn.GetPixel((int)((picture.X + picture.Width / 2) * scale), (int)((picture.Y + picture.Height / 2) * scale)));

            // Removed: the tag resolves without an image, so the chip is text again.
            TagImageStore.Quality.Remove("4K");
            var removed = PosterTagResolver.Resolve(Movie4K, Settings(), new("Movie", false, null, null, null), false)!;
            Assert.DoesNotContain(renderer.Plan(360, 540, removed).Groups.SelectMany(g => g.Items), i => i.Kind == PosterTagTileKind.TagImage);
        });
    }

    [Theory]
    [InlineData(120, 40, 360)]
    [InlineData(136, 72, 400)]
    [InlineData(168, 72, 300)]
    [InlineData(205, 72, 500)]
    public void TheImageFillsTheWholeChipBoxAsTallAsTheTextChips(int width, int height, int posterWidth)
    {
        WithStore(_ =>
        {
            TagImageStore.Quality.Store("4K", Encoded(width, height, new SKColor(255, 0, 255), SKEncodedImageFormat.Png), out _);
            var layout = PosterTagResolver.Resolve(Movie4K, Settings(), new("Movie", false, null, null, null), false)!;
            using var renderer = new PosterTagRenderer();
            var plan = renderer.Plan(posterWidth, posterWidth * 3 / 2, layout);
            var items = plan.Groups.Single(g => g.Group == PosterTagGroup.Quality).Items;
            var picture = items.Single(i => i.Kind == PosterTagTileKind.TagImage);
            Assert.Equal(items.First(i => i.Kind == PosterTagTileKind.Quality).Height, picture.Height);

            using var poster = new SKBitmap(posterWidth, posterWidth * 3 / 2);
            poster.Erase(new SKColor(20, 20, 20));
            using var drawn = renderer.Render(poster, layout)!;
            var scale = posterWidth / plan.CardWidth;
            // The first and last whole device rows and columns inside the box are the image's, not the poster's.
            int top = (int)MathF.Ceiling(picture.Y * scale), bottom = (int)MathF.Floor((picture.Y + picture.Height) * scale) - 1;
            int left = (int)MathF.Ceiling(picture.X * scale), right = (int)MathF.Floor((picture.X + picture.Width) * scale) - 1;
            int midX = (int)((picture.X + (picture.Width / 2)) * scale), midY = (int)((picture.Y + (picture.Height / 2)) * scale);
            foreach (var (x, y) in new[] { (midX, top), (midX, bottom), (left, midY), (right, midY) })
            {
                // Within a step of rounding: the poster behind it is (20, 20, 20).
                var pixel = drawn.GetPixel(x, y);
                Assert.True(pixel.Red >= 250 && pixel.Green <= 5 && pixel.Blue >= 250, $"{pixel} at {x},{y}");
            }
        });
    }

    [Fact]
    public void TheAdminListGroupsEveryLabelByItsQualityCategory()
    {
        // tests/frontend/fixtures/quality-tag-image-labels.json is what GET quality-tag-images lists (without images);
        // the admin card's test groups it. Run with JE_UPDATE_FIXTURES=1 to rewrite it after the catalog changes.
        var current = string.Join("\n", TagImageStore.Quality.Labels.Select(l =>
            System.Text.Json.JsonSerializer.Serialize(new { l.Label, l.Slug, TagImageStore.Quality.PlaceOf(l.Label).Category, TagImageStore.Quality.PlaceOf(l.Label).Rank },
                new System.Text.Json.JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping })));
        current = "[\n" + current.Replace("\n", ",\n") + "\n]\n";
        var path = Path.Combine(Architecture.Arch.RepoRoot, "tests", "frontend", "fixtures", "quality-tag-image-labels.json");
        if (Environment.GetEnvironmentVariable("JE_UPDATE_FIXTURES") == "1") File.WriteAllText(path, current);
        Assert.Equal(current, File.ReadAllText(path).ReplaceLineEndings("\n"));

        Assert.Equal(("resolution", (int?)1), TagImageStore.Quality.PlaceOf("4K"));
        Assert.Equal("dynamicRange", TagImageStore.Quality.PlaceOf("Dolby Vision").Category);
        Assert.Equal("videoCodec", TagImageStore.Quality.PlaceOf("HEVC").Category);
        Assert.Equal("audioInfo", TagImageStore.Quality.PlaceOf("TRUEHD ATMOS").Category);
        Assert.Equal("source", TagImageStore.Quality.PlaceOf("REMUX").Category);
        Assert.Equal("specialFormat", TagImageStore.Quality.PlaceOf("IMAX").Category);
        Assert.Equal(("edition", (int?)null), TagImageStore.Quality.PlaceOf("Director's Cut"));
        Assert.Equal("other", TagImageStore.Quality.PlaceOf("Mixed").Category);
    }

    [Fact]
    public void AVeryWideImageIsDrawnAtMostFiveTimesAsWideAsHigh()
    {
        WithStore(_ =>
        {
            TagImageStore.Quality.Store("4K", Encoded(1000, 50, SKColors.Red, SKEncodedImageFormat.Png), out _);
            var layout = PosterTagResolver.Resolve(Movie4K, Settings(), new("Movie", false, null, null, null), false)!;
            using var renderer = new PosterTagRenderer();
            var picture = renderer.Plan(360, 540, layout).Groups.SelectMany(g => g.Items).Single(i => i.Kind == PosterTagTileKind.TagImage);
            Assert.True(picture.Width <= picture.Height * TagImageStore.MaxAspect + 1);
        });
    }

    [Fact]
    public void WritesAreForAdministratorsAndOnlyTheImageItselfIsAnonymous()
    {
        // Here the routes are JeMediaTagsController's, with Jellyfin's rule for every account beside upstream's RequiresElevation.
        var type = typeof(JeMediaTagsController);
        foreach (var name in new[] { nameof(JeMediaTagsController.ListQualityTagImages), nameof(JeMediaTagsController.UploadQualityTagImage), nameof(JeMediaTagsController.RemoveQualityTagImage),
            nameof(JeMediaTagsController.ListAwardsTagImages), nameof(JeMediaTagsController.UploadAwardsTagImage), nameof(JeMediaTagsController.RemoveAwardsTagImage) })
        {
            Assert.Equal([null, Policies.RequiresElevation], type.GetMethod(name)!.GetCustomAttributes<AuthorizeAttribute>().Select(rule => rule.Policy).Order());
            Assert.Null(type.GetMethod(name)!.GetCustomAttribute<AllowAnonymousAttribute>());
        }

        Assert.NotNull(type.GetMethod(nameof(JeMediaTagsController.GetQualityTagImage))!.GetCustomAttribute<AllowAnonymousAttribute>());
        Assert.NotNull(type.GetMethod(nameof(JeMediaTagsController.GetAwardsTagImage))!.GetCustomAttribute<AllowAnonymousAttribute>());

        using var f = new ApiPluginFixture();
        using var cache = new TagCacheService(Mock.Of<ILibraryManager>(), f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        var controller = ApiAssetTests.Controller(f.Core, cache);
        controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), false) } };
        var tags = ApiAssetTests.SiblingOf<JeMediaTagsController>(controller);
        Assert.IsType<ForbidResult>(tags.ListQualityTagImages());
        Assert.IsType<ForbidResult>(tags.UploadQualityTagImage("4k").GetAwaiter().GetResult());
        Assert.IsType<ForbidResult>(tags.RemoveQualityTagImage("4k"));
        Assert.IsType<ForbidResult>(tags.ListAwardsTagImages());
        Assert.IsType<ForbidResult>(tags.UploadAwardsTagImage("oscar").GetAwaiter().GetResult());
        Assert.IsType<ForbidResult>(tags.RemoveAwardsTagImage("oscar"));
    }

    [Fact]
    public void AnUndoThatNamesItsImageLeavesAnotherOneAndARequestWithoutOneTakesWhateverIsThere()
    {
        WithStore(_ =>
        {
            byte[] Png(SKColor color) => Encoded(120, 40, color, SKEncodedImageFormat.Png);
            var first = TagImageStore.Quality.Store("4K", Png(SKColors.Red), out var error, TagImageStore.NoImage)!;
            Assert.Equal((null, first), (error, TagImageStore.Quality.Current.Of("4K")));
            var second = TagImageStore.Quality.Store("4K", Png(SKColors.Lime), out _, first.Version)!;

            Assert.Null(TagImageStore.Quality.Store("4K", Png(SKColors.Blue), out error, first.Version));
            Assert.Null(error);
            Assert.Null(TagImageStore.Quality.Store("4K", Png(SKColors.Blue), out error, TagImageStore.NoImage));
            using var f = new ApiPluginFixture();
            using var cache = new TagCacheService(Mock.Of<ILibraryManager>(), f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
            var controller = ApiAssetTests.Controller(f.Core, cache);
            controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), true) } };
            var tags = ApiAssetTests.SiblingOf<JeMediaTagsController>(controller);
            var there = System.Text.Json.JsonSerializer.SerializeToElement(Assert.IsType<ConflictObjectResult>(tags.RemoveQualityTagImage("4k", first.Version)).Value);
            Assert.Equal(("4K", second.Version), (there.GetProperty("Label").GetString(), there.GetProperty("Version").GetString()));
            Assert.Equal(second, TagImageStore.Quality.Current.Of("4K"));

            Assert.IsType<NoContentResult>(tags.RemoveQualityTagImage("4k", second.Version));
            TagImageStore.Quality.Store("4K", Png(SKColors.Red), out _);
            Assert.NotNull(TagImageStore.Quality.Store("4K", Png(SKColors.Lime), out _));
            Assert.IsType<NoContentResult>(tags.RemoveQualityTagImage("4k"));
            Assert.False(TagImageStore.Quality.Current.Any);
        });
    }

    [Fact]
    public void AnAwardIsDrawnAsItsImageAsTallAsTheOtherAwardsAndKeepsItsOwnFilesAndKeys()
    {
        Assert.Equal(new[] { ("imdbTop250", "IMDb Top 250", "imdbtop250"), ("certifiedFresh", "Certified Fresh", "certifiedfresh"), ("oscar", "Oscar Winner", "oscar"), ("emmy", "Emmy Winner", "emmy"), ("letterboxdTop250", "Letterboxd Top 250", "letterboxdtop250") }, TagImageStore.Awards.Labels);
        Assert.Equal(("awards", (int?)2), TagImageStore.Awards.PlaceOf("oscar"));
        Assert.Null(TagImageStore.Awards.LabelOf("4k"));
        Assert.Null(TagImageStore.Quality.LabelOf("oscar"));

        WithStore(TagImageStore.Awards, dir =>
        {
            var entry = new TagCacheEntry { Type = "Movie", Awards = new() { OscarWinner = true, EmmyWinner = true } };
            PosterTagSettings Awards(bool on = true, string[]? hidden = null) => PosterTagSettings.FromUserSettings(new() { AwardsTagsEnabled = on, TagLayoutSettingsVersion = 1 },
                new PluginConfiguration { AwardsTagsEnabled = true, TagHiddenValues = hidden is null ? null : new TagHiddenValues { Awards = hidden } }, null);
            PosterTagLayout Resolved(PosterTagSettings settings) => PosterTagResolver.Resolve(entry, settings, new("Movie", false, null, null, null), false)!;
            var (none, off, quality) = (Awards().Digest, Awards(on: false).Digest, Settings().Digest);

            var image = TagImageStore.Awards.Store("oscar", Encoded(80, 40, new SKColor(255, 0, 255), SKEncodedImageFormat.Png), out _)!;
            Assert.True(File.Exists(Path.Combine(dir, "oscar.png")));
            Assert.StartsWith("awards/oscar@", image.Key, StringComparison.Ordinal);
            Assert.NotNull(TagImageStore.ReadBytes(image.Key));
            Assert.Null(TagImageStore.ReadBytes(image.Key["awards/".Length..]));
            Assert.NotEqual(none, Awards().Digest);
            Assert.Equal((off, quality), (Awards(on: false).Digest, Settings().Digest));

            var layout = Resolved(Awards());
            Assert.Equal([("oscar", image.Key), ("emmy", null)], layout.Groups.Single().Tags.Cast<AwardTag>().Select(t => (t.Id, t.Image)));
            Assert.DoesNotContain(Resolved(Awards(hidden: ["oscar"])).Groups.Single().Tags.Cast<AwardTag>(), t => t.Id == "oscar");

            using var renderer = new PosterTagRenderer();
            var plan = renderer.Plan(360, 540, layout);
            var items = plan.Groups.Single().Items;
            var picture = items.Single(i => i.Kind == PosterTagTileKind.TagImage);
            Assert.Equal(items.Single(i => i.Kind == PosterTagTileKind.Award).Height, picture.Height);
            Assert.Equal(picture.Height * 2, picture.Width, 0);
            using var poster = new SKBitmap(360, 540);
            poster.Erase(new SKColor(20, 20, 20));
            using var drawn = renderer.Render(poster, layout)!;
            var scale = 360f / plan.CardWidth;
            Assert.Equal(new SKColor(255, 0, 255), drawn.GetPixel((int)((picture.X + picture.Width / 2) * scale), (int)((picture.Y + picture.Height / 2) * scale)));

            TagImageStore.Awards.Remove("oscar");
            Assert.Equal(none, Awards().Digest);
            Assert.DoesNotContain(renderer.Plan(360, 540, Resolved(Awards())).Groups.SelectMany(g => g.Items), i => i.Kind == PosterTagTileKind.TagImage);
        });
    }

    [Fact]
    public void TheSettingsProviderRebuildsAfterAnAwardImageChange()
    {
        WithStore(TagImageStore.Awards, _ =>
        {
            using var f = new ApiPluginFixture();
            using var provider = new PosterTagSettingsProvider(f.Core.Manager, new PosterTagUserCache(Mock.Of<IUserManager>()));
            var user = Guid.NewGuid();
            var before = provider.Get(user);
            Assert.Same(before, provider.Get(user));
            TagImageStore.Awards.Store("emmy", Encoded(60, 20, SKColors.Red, SKEncodedImageFormat.Png), out _);
            Assert.NotNull(provider.Get(user).AwardsImages.Of("emmy"));
        });
    }
}
