using System.Reflection;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;

namespace JE.Tests.Shared;

/// <summary>What Seerr, TMDB, Sonarr, Radarr and Shoko answered is kept for everybody: which saves drop it, and which must not.</summary>
[Collection("Plugin singleton")]
public class ServiceAnswerSourceTests
{
    // Settings of these services that change only how an answer is shown, filtered or linked to, after the cache is read.
    private static readonly string[] Shown =
    {
        "JellyseerrShow", "JellyseerrFilter", "JellyseerrExclude", "JellyseerrSearchExclude", "JellyseerrSingleSeason", "JellyseerrUseMoreInfo",
        "JellyseerrAvailablePoster", "JellyseerrAllowedTagExclusionPatterns", "JellyseerrEnable4K", "JellyseerrUrlMappings", "SeerrScanDebounceSeconds",
    };

    private static readonly PropertyInfo[] Settings = typeof(PluginConfiguration).GetProperties(BindingFlags.Public | BindingFlags.Instance)
        .Where(p => p.DeclaringType == typeof(PluginConfiguration) && p.GetSetMethod() != null).ToArray();

    // The configuration as the page sends it back: a copy with one value changed.
    private static PluginConfiguration With(PluginConfiguration current, PropertyInfo setting)
    {
        var copy = JsonSerializer.Deserialize<PluginConfiguration>(JsonSerializer.Serialize(current))!;
        setting.SetValue(copy, setting.GetValue(copy) switch { bool on => !on, int n => n + 1, var other => setting.PropertyType == typeof(string) ? "changed" : other });
        return copy;
    }

    private static bool IsOfAService(string name) => new[] { "Jellyseerr", "Seerr", "Sonarr", "Radarr", "Shoko", "TMDB_" }.Any(p => name.StartsWith(p, StringComparison.Ordinal));

    [Fact]
    public void EverySettingOfAServiceDropsItsAnswersUnlessItOnlyShowsThem()
    {
        var before = new PluginConfiguration();
        var source = ServiceAnswerSource.Of(before);
        var dropping = Settings.Where(p => ServiceAnswerSource.Of(With(before, p)) != source).Select(p => p.Name).Order(StringComparer.Ordinal);

        // A new setting of a service lands here first: add it to ServiceAnswerSource, or to Shown when no kept answer depends on it.
        Assert.Equal(Settings.Select(p => p.Name).Where(n => IsOfAService(n) && !Shown.Any(s => n.StartsWith(s, StringComparison.Ordinal))).Order(StringComparer.Ordinal), dropping);
    }

    [Theory]
    [InlineData("RandomButtonEnabled", 1)]
    [InlineData("JellyseerrShowQuotaInfo", 1)]
    [InlineData("JellyseerrImportBlockedUsers", 2)]
    [InlineData("TMDB_API_KEY", 2)]
    public async Task ASaveAsksSeerrAgainOnlyWhenWhatItAnsweredFromChanged(string name, int asked)
    {
        using var f = new Features.Seerr.ApiSeerrTests.SeerrFixture();
        f.Reply = _ => IntegrationTransport.Response("{\"id\":1}");
        await f.Controller.GetMovie(1);
        Assert.Equal(1, Movies());

        f.Plugin.Plugin.UpdateConfiguration(With(f.Plugin.Plugin.Configuration, Settings.Single(p => p.Name == name)));
        await f.NewController(f.UserId).GetMovie(1);

        Assert.Equal(asked, Movies());

        int Movies() => f.Calls.Count(c => c.Path == "/api/v1/movie/1");
    }

    [Fact]
    public void AServiceChangedInPlaceIsSeenToo()
    {
        using var f = new Features.Seerr.ApiSeerrTests.SeerrFixture();
        var generation = SeerrCaches.UserCacheGeneration;
        f.Plugin.Plugin.UpdateConfiguration(stored => { stored.ToastDuration++; return stored; });
        Assert.Equal(generation, SeerrCaches.UserCacheGeneration);

        f.Plugin.Plugin.UpdateConfiguration(stored => { stored.JellyseerrApiKey = "another key"; return stored; });
        Assert.NotEqual(generation, SeerrCaches.UserCacheGeneration);
    }

    [Fact]
    public void TheHashNamesNoKey()
    {
        const string key = "secret-value-1234567890";
        Assert.DoesNotContain(key, ServiceAnswerSource.Of(new PluginConfiguration { JellyseerrApiKey = key, TMDB_API_KEY = key }));
    }
}
