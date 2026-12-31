using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags.Rendering;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// Posters and wide images are shown in rows of one height, so a tag must cover the same share of that height on both.
/// </summary>
public class PosterWideImageSizeTests
{
    [Theory]
    [InlineData(800, 450)]
    [InlineData(600, 450)]
    public void Tags_on_wide_images_are_as_large_as_on_a_poster_of_the_same_height(int width, int height)
    {
        using var assets = PosterTagAssets.Load();
        using var text = new PosterTagText(assets.TextTypeface);
        var planner = new PosterTagPlanner(assets, text);
        PosterTagGroupLayout[] groups =
        [
            new(PosterTagGroup.Quality, PosterTagCorner.TopLeft, [new QualityTag("4K", "resolution")]),
            new(PosterTagGroup.Rating, PosterTagCorner.BottomRight, [new RatingTag(PosterRatingSource.Community, "8.1", false)]),
            new(PosterTagGroup.Genre, PosterTagCorner.TopRight, [new GenreTag("Drama", "theater_comedy")]),
        ];

        var poster = planner.Plan(300, 450, new PosterTagLayout(groups, false, false));
        var wide = planner.Plan(width, height, new PosterTagLayout(groups, false, true));

        Assert.Equal(poster.Scale, wide.Scale, 3);
        Assert.Equal(poster.CardHeight, wide.CardHeight, 3);
        Assert.Equal(
            poster.Groups.SelectMany(g => g.Items).Select(i => (i.Width, i.Height)),
            wide.Groups.SelectMany(g => g.Items).Select(i => (i.Width, i.Height)));
        // The wide image's extra width is real room: right-hand groups still sit at the right edge.
        var right = wide.Groups.Single(g => g.Corner == PosterTagCorner.BottomRight);
        Assert.Equal(wide.CardWidth - 6f, right.X + right.Width, 3);
    }
}
