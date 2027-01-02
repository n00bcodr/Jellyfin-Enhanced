using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags.Rendering;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags;
using SkiaSharp;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// Award images larger than the tags on native posters: each award's size, the arrangement and order, with the rules
/// of the web (tests/frontend/features/media-tags/features-large-award-images.test.mjs).
/// </summary>
[Collection("Plugin singleton")]
public class LargeAwardImageTests
{
    private static readonly TagCacheEntry Title = new()
    {
        Type = "Movie", CommunityRating = 8.1f,
        Awards = new() { OscarWinner = true, EmmyWinner = true, ImdbRank = 12, LetterboxdRank = 24 },
    };

    private static PosterTagSettings Settings(int size = 40, string arrangement = "stack", string[]? order = null, string? sizes = null, string position = "bottom-right", int cap = 0, string layout = "corners", bool rating = false)
        => PosterTagSettings.FromUserSettings(
            new() { AwardsTagsEnabled = true, AwardsTagsPosition = position, RatingTagsEnabled = rating, RatingTagsPosition = position, TagLayoutSettingsVersion = 1, TagLayout = layout, TagGroupCaps = new() { Awards = cap } },
            new PluginConfiguration { AwardsTagsEnabled = true, AwardsTagImageSizes = sizes ?? Sizes(size), AwardsTagImageArrangement = arrangement, AwardsTagsOrder = order }, null);

    private static string Sizes(int size) => JsonSerializer.Serialize(AwardImageSettings.DefaultOrder.ToDictionary(id => id, _ => size));

    private static PosterTagLayout Resolve(PosterTagSettings settings, bool played = false)
        => PosterTagResolver.Resolve(Title, settings, new("Movie", played, null, null, null), false)!;

    /// <summary>Oscar and IMDb get a square image, Letterboxd one twice as wide as high; Emmy keeps its tag.</summary>
    private static void WithImages(Action<PosterTagRenderer> body) => TagImageTests.WithStore(TagImageStore.Awards, _ =>
    {
        foreach (var (id, width, colour) in new[] { ("oscar", 80, SKColors.Red), ("imdbTop250", 80, SKColors.Lime), ("letterboxdTop250", 160, SKColors.Blue) })
            Assert.NotNull(TagImageStore.Awards.Store(id, TagImageTests.Encoded(width, 80, colour, SKEncodedImageFormat.Png), out var _));
        using var renderer = new PosterTagRenderer();
        body(renderer);
    });

    private static string[] Ids(IEnumerable<PlannedItem> items) => items.Select(i => ((AwardTag)i.Tag).Id).ToArray();

    private static (string[] Large, string[] Tags) Shown(PosterTagPlan plan) => (Ids(plan.Groups.Where(g => g.Large).SelectMany(g => g.Items)), Ids(plan.Groups.Where(g => !g.Large).SelectMany(g => g.Items)));

    [Fact]
    public void StackedImagesTouchTheCornerOneAboveTheOtherAndTheTagsFollow() => WithImages(renderer =>
    {
        var plan = renderer.Plan(400, 600, Resolve(Settings()));
        var (large, tags) = Shown(plan);
        Assert.Equal(new[] { "oscar", "imdbTop250", "letterboxdTop250" }, large);
        Assert.Equal(new[] { "emmy" }, tags);
        var items = plan.Groups.Single(g => g.Large).Items;
        Assert.All(items, i => Assert.Equal(plan.CardWidth, i.X + i.Width, 2));
        Assert.Equal(plan.CardHeight, items[0].Y + items[0].Height, 2);
        Assert.Equal(plan.CardWidth * 0.4f, items[0].Width, 1);
        Assert.Equal((items[2].Width / 2, plan.CardWidth * 0.4f), (items[2].Height, items[2].Width), new Near());
        Assert.True(items[1].Y + items[1].Height < items[0].Y && items[2].Y + items[2].Height < items[1].Y);
        var emmy = plan.Groups.Single(g => !g.Large).Items.Single();
        Assert.True(emmy.Y + emmy.Height <= items[2].Y);

        using var poster = new SKBitmap(400, 600);
        poster.Erase(new SKColor(20, 20, 20));
        using var drawn = renderer.Render(poster, Resolve(Settings()))!;
        Assert.Equal(SKColors.Red, drawn.GetPixel(398, 598));
        Assert.Equal(SKColors.Red, drawn.GetPixel(245, 445));
        Assert.Equal(new SKColor(20, 20, 20), drawn.GetPixel(235, 598));
    });

    [Fact]
    public void SideBySideKeepsWhatFitsTheWidthAndTheRestAreTagsWithTheirImage() => WithImages(renderer =>
    {
        var plan = renderer.Plan(400, 600, Resolve(Settings(arrangement: "row", position: "top-left")));
        var (large, tags) = Shown(plan);
        Assert.Equal(new[] { "oscar", "imdbTop250" }, large);
        Assert.Equal(new[] { "emmy", "letterboxdTop250" }, tags);
        var items = plan.Groups.Single(g => g.Large).Items;
        Assert.Equal((0f, 0f, 0f), (items[0].X, items[0].Y, items[1].Y));
        Assert.True(items[1].X >= items[0].X + items[0].Width);
        Assert.Contains(plan.Groups.Single(g => !g.Large).Items, i => i.Kind == PosterTagTileKind.TagImage);
    });

    [Fact]
    public void OnlyTheFirstWithAnImageIsLargeAndTheOthersAreTextWithinTheirOwnLimit() => WithImages(renderer =>
    {
        var layout = Resolve(Settings(arrangement: "single", order: ["emmy", "imdbTop250", "oscar"], cap: 2));
        var (large, tags) = Shown(renderer.Plan(400, 600, layout));
        Assert.Equal(new[] { "imdbTop250" }, large);
        Assert.Equal(new[] { "emmy", "oscar" }, tags);
        Assert.DoesNotContain(renderer.Plan(400, 600, layout).Groups.Where(g => !g.Large).SelectMany(g => g.Items), i => i.Kind == PosterTagTileKind.TagImage);
        Assert.Equal(new[] { "oscar", "emmy" }, Ids(renderer.Plan(400, 600, Resolve(Settings(cap: 2))).Groups.SelectMany(g => g.Items)));
    });

    [Fact]
    public void EachAwardHasItsOwnSizeAndOneWithoutStaysWithTheTags() => WithImages(renderer =>
    {
        var plan = renderer.Plan(400, 600, Resolve(Settings(sizes: "{\"oscar\":50,\"letterboxdTop250\":20}")));
        var (large, tags) = Shown(plan);
        Assert.Equal(new[] { "oscar", "letterboxdTop250" }, large);
        Assert.Equal(new[] { "emmy", "imdbTop250" }, tags);
        var items = plan.Groups.Single(g => g.Large).Items;
        Assert.Equal(plan.CardWidth * 0.5f, items[0].Width, 1);
        Assert.Equal(plan.CardWidth * 0.2f, items[1].Width, 1);
        Assert.Equal(plan.CardWidth, items[1].X + items[1].Width, 2);
        Assert.Equal(new[] { "imdbTop250" }, Shown(renderer.Plan(400, 600, Resolve(Settings(arrangement: "single", sizes: "{\"imdbTop250\":30}")))).Large);
    });

    [Theory]
    [InlineData(0, "corners", "bottom-right")]
    [InlineData(40, "bands", "bottom-right")]
    [InlineData(40, "corners", "bottom-center")]
    public void ImagesStayAsSmallAsTheTagsElsewhere(int size, string layout, string position) => WithImages(renderer =>
        Assert.DoesNotContain(renderer.Plan(400, 600, Resolve(Settings(size, layout: layout, position: position))).Groups, g => g.Large));

    [Fact]
    public void ALargeImageKeepsClearOfThePlayedMarkAndStaysNearestTheCornerBeforeAnyOtherGroup() => WithImages(renderer =>
    {
        PosterTagPlan Plan(bool played) => renderer.Plan(400, 600, Resolve(Settings(arrangement: "single", position: "top-right", rating: true), played));
        PlannedGroup Large(PosterTagPlan plan) => plan.Groups.Single(g => g.Large);
        Assert.Equal(0f, Large(Plan(false)).Y);
        var marked = Plan(true);
        Assert.True(Large(marked).Y > 20);
        Assert.Equal(marked.CardWidth, Large(marked).X + Large(marked).Width, 2);
        Assert.All(marked.Groups.Where(g => !g.Large), g => Assert.True(g.Y >= Large(marked).Y + Large(marked).Height));
        Assert.Contains(marked.Groups, g => g.Group == PosterTagGroup.Rating);
    });

    [Fact]
    public void OtherTagsKeepTheirPlaceAndWhatHasNoRoomOnTheCardIsNotDrawn() => WithImages(renderer =>
    {
        // Centre tags keep the whole width they have without large images.
        var centre = new PosterTagGroupLayout(PosterTagGroup.Status, PosterTagCorner.TopCenter, new PosterTag[] { new StatusTag("leavingSoon", "Leaving soon", "leavingSoon") });
        PlannedItem Status(int size)
        {
            var layout = Resolve(Settings(size, arrangement: "single", position: "top-left"));
            return renderer.Plan(400, 600, layout with { Groups = [.. layout.Groups.Select(g => g with { Tags = g.Tags.Take(1).ToArray() }), centre] }).Groups.Single(g => g.Group == PosterTagGroup.Status).Items[0];
        }

        Assert.Equal("Leaving soon", Status(50).Text);
        Assert.False(Status(50).Hidden);

        // A corner that large images fill: a tag that would leave the card is left out, never cut.
        var full = Resolve(Settings(50, sizes: "{\"oscar\":50,\"imdbTop250\":50}", position: "top-left"));
        var many = Enumerable.Range(0, 8).Select(i => (PosterTag)new AwardTag("emmy", "Emmy " + i)).ToArray();
        var plan = renderer.Plan(400, 600, full with { Groups = [full.Groups[0] with { Tags = [.. full.Groups[0].Tags.Where(t => t is AwardTag { Large: > 0 }), .. many] }] });
        var tags = plan.Groups.Single(g => !g.Large).Items;
        Assert.Contains(tags, i => i.Hidden);
        Assert.Contains(tags, i => !i.Hidden);
        Assert.All(tags.Where(i => !i.Hidden), i => Assert.True(i.Y + i.Height <= plan.CardHeight + 1));
    });

    [Fact]
    public void LargeImagesStayAboveTheProgressBarBesideThePlayedMarkAndFadeWithTheAwardsKind() => WithImages(renderer =>
    {
        var bar = renderer.Plan(400, 600, Resolve(Settings()) with { ProgressBarHeight = 5 });
        Assert.Equal(bar.CardHeight - 5, bar.Groups.Single(g => g.Large).Y + bar.Groups.Single(g => g.Large).Height, 2);

        string[] Row(bool played) => Shown(renderer.Plan(400, 600, Resolve(Settings(30, "row", position: "top-left"), played))).Large;
        Assert.Equal(new[] { "oscar", "imdbTop250", "letterboxdTop250" }, Row(false));
        Assert.Equal(new[] { "oscar", "imdbTop250" }, Row(true));

        var faded = Resolve(Settings()) with { KindLooks = new Dictionary<string, TagKindLookValue> { ["awards"] = new(50, 100) } };
        Assert.All(renderer.Plan(400, 600, faded).Groups.SelectMany(g => g.Items), i => Assert.Equal(0.5f, i.Opacity));
    });

    [Fact]
    public void ALandscapeImageMeasuresByItsHeight() => WithImages(renderer =>
    {
        var layout = PosterTagResolver.Resolve(Title, Settings(), new("Movie", false, null, null, null), true)!;
        var plan = renderer.Plan(960, 540, layout);
        Assert.Equal(new[] { "oscar", "imdbTop250" }, Shown(plan).Large);
        Assert.Equal(plan.CardHeight * 0.4f, plan.Groups.Single(g => g.Large).Items[0].Height, 1);
    });

    [Fact]
    public void EveryChoiceGivesPostersANewAddressOnlyWhereItChangesThem()
    {
        Assert.Equal(Settings(0).Digest, Settings(40).Digest);
        Assert.Equal(Settings().Digest, Settings(order: [.. AwardImageSettings.DefaultOrder]).Digest);
        Assert.NotEqual(Settings().Digest, Settings(order: ["emmy"]).Digest);
        WithImages(_ => Assert.Equal(5, new[] { Settings(0), Settings(30), Settings(sizes: "{\"oscar\":30}"), Settings(arrangement: "row"), Settings(arrangement: "single") }.Select(s => s.Digest).Distinct().Count()));
    }

    [Fact]
    public void StoredValuesOutOfRangeAreReadAsTheNearestOnes()
    {
        Assert.Equal("{\"oscar\":50,\"imdbTop250\":10}", AwardImageSettings.NormalizeSizes("{\"imdbTop250\":3,\"oscar\":900,\"emmy\":0,\"letterboxdTop250\":-4,\"certifiedFresh\":\"30\",\"bafta\":30}"));
        Assert.All(new[] { null, " ", "{broken", "[40]", "{\"emmy\":0}" }, json => Assert.Null(AwardImageSettings.NormalizeSizes(json)));
        Assert.Equal(new[] { "row", "stack", "stack" }, new[] { " Row ", "pile", null }.Select(AwardImageSettings.NormalizeArrangement));
        Assert.Equal(new[] { "emmy", "oscar", "imdbTop250", "letterboxdTop250", "certifiedFresh" }, AwardImageSettings.NormalizeOrder(["emmy", null, "bafta", "emmy"]));
        Assert.Equal(AwardImageSettings.DefaultOrder, AwardImageSettings.NormalizeOrder(null));
    }

    private sealed class Near : IEqualityComparer<(float, float)>
    {
        public bool Equals((float, float) a, (float, float) b) => Math.Abs(a.Item1 - b.Item1) < 0.1f && Math.Abs(a.Item2 - b.Item2) < 0.1f;

        public int GetHashCode((float, float) value) => 0;
    }
}
