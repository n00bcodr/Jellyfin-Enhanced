using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// The style editor's labels and palettes ship with JE: they are worked out for the first request (6 MB handed out for an
/// answer of 24 KB) and are the same for every later one.
/// </summary>
public class TagStyleCatalogRouteTests
{
    [Fact]
    public void TheCatalogIsWorkedOutOnce()
    {
        using var core = new CoreFixture();
        object? Ask() => Assert.IsType<JsonResult>(((JeMediaTagsController)ApiAssetTests.Controller(typeof(JeMediaTagsController), core)).GetTagStyleCatalog()).Value;

        var first = Ask();

        Assert.NotNull(first);
        Assert.Same(first, Ask());
    }
}
