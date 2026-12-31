using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Moq;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// The tag index looks every title up here, an episode three times. What depends on the settings alone is worked out once
/// for them, not for every title: a lookup takes next to no memory, and follows a setting that changes at once.
/// </summary>
public class TitleLookupCostTests
{
    private const int Titles = 1000;

    private static long PerTitle(Action lookup)
    {
        lookup();
        var before = GC.GetAllocatedBytesForCurrentThread();
        for (var i = 0; i < Titles; i++) lookup();
        return (GC.GetAllocatedBytesForCurrentThread() - before) / Titles;
    }

    [Fact]
    public void ALeavingLookupDoesNotReadTheCollectionNamesAgain()
    {
        using var f = new CoreFixture();
        var leaving = new LeavingSoonService(Mock.Of<IHttpClientFactory>(), Path.Combine(f.Root, "leaving-soon.json"), null, f.Logger);
        var config = new PluginConfiguration { LeavingSoonCollections = string.Join('\n', Enumerable.Range(1, 20).Select(i => "Leaving in week " + i)) };
        var (episode, season, series) = (Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());

        // Reading the names took 31,900 bytes an episode.
        Assert.InRange(PerTitle(() => leaving.Resolve(episode, season, series, config)), 0, 500);

        var before = LeavingSoonService.Signature(config);
        config.LeavingSoonCollections = "Leaving in week 1";
        Assert.NotEqual(before, LeavingSoonService.Signature(config));
        config.LeavingSoonCollections = string.Empty;
        Assert.False(LeavingSoonService.HasSource(config));
        config.LeavingSoonMaintainerrEnabled = true;
        config.LeavingSoonMaintainerrUrl = "http://maintainerr.test";
        Assert.True(LeavingSoonService.HasSource(config));
    }

    [Fact]
    public void AnAwardsLookupDoesNotHashTheSettingsAgain()
    {
        using var f = new CoreFixture();
        var awards = new AwardTagsService(f.Paths.Object, null!, null!, f.Logger);
        var config = new PluginConfiguration { AwardsTagsEnabled = true, MdblistApiKey = "key", AwardsTagsImdbList = "https://mdblist.com/lists/somebody/imdb-top-250", AwardsTagsLetterboxdList = "https://mdblist.com/lists/somebody/letterboxd-top-250" };

        // The key of the title itself is 170 bytes; the settings took 900 more.
        Assert.InRange(PerTitle(() => awards.GetCached("movie", "603", config)), 0, 400);

        var before = AwardTagsService.ConfigurationIdentity(config);
        config.AwardsTagsOscar = !config.AwardsTagsOscar;
        Assert.NotEqual(before, AwardTagsService.ConfigurationIdentity(config));
        config.AwardsTagsOscar = !config.AwardsTagsOscar;
        Assert.Equal(before, AwardTagsService.ConfigurationIdentity(config));
    }
}
