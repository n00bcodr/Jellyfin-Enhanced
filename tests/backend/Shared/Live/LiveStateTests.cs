using System.Text;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;

namespace JE.Tests.Shared.Live;

public class LiveStateTests
{
    private const string Alice = "a1", Bob = "b1";

    private static LiveState Started()
    {
        var live = new LiveState();
        live.Start("1.0-build1", new PluginConfiguration());
        return live;
    }

    [Fact]
    public void AStampNamesTheBuildAndNothingOfWhatChanged()
    {
        var live = Started();
        live.ConfigurationSaved(new PluginConfiguration { TMDB_API_KEY = "secret-key" });

        var parts = live.For(Alice).Split(',');
        Assert.Equal("1.0-build1", parts[0]);
        Assert.Equal(3, parts.Length);
        Assert.All(parts.Skip(1), part => Assert.Matches("^[0-9a-f]{8}\\.[0-9]+$", part));
        Assert.Matches("^[0-9a-f]{8}\\.[0-9]+\\.[0-9]+\\.[0-9a-f]{16}$", live.Answers(Alice, () => "rights"));
    }

    [Fact]
    public void ASaveThatChangedNothingIsNoNews()
    {
        var live = Started();
        var told = 0;
        live.Changed += _ => told++;
        var before = live.For(Alice);

        live.ConfigurationSaved(new PluginConfiguration());

        Assert.Equal(before, live.For(Alice));
        Assert.Equal(0, told);
    }

    [Fact]
    public void TheFirstSaveAfterAStartIsComparedWithWhatTheServerStartedWith()
    {
        var live = Started();
        var before = live.For(Alice);

        live.ConfigurationSaved(new PluginConfiguration { ToastDuration = 4321 });
        var first = live.For(Alice);
        live.ConfigurationSaved(new PluginConfiguration { ToastDuration = 4321 });

        Assert.NotEqual(before, first);
        Assert.Equal(first, live.For(Alice));
    }

    [Fact]
    public void TheUsageReportsOwnNotesAreNoNews()
    {
        var live = Started();
        var before = live.For(Alice);

        live.ConfigurationSaved(new PluginConfiguration { AnalyticsLastPayloadJson = "{}", AnalyticsInstallId = "x" });

        Assert.Equal(before, live.For(Alice));
    }

    [Fact]
    public void ASettingPagesAreGivenChangesTheConfigurationPartOnly()
    {
        var live = Started();
        var (before, answers) = (live.For(Alice), live.Answers(Alice, () => "rights"));

        live.ConfigurationSaved(new PluginConfiguration { QualityTagsEnabled = !new PluginConfiguration().QualityTagsEnabled });

        Assert.NotEqual(before, live.For(Alice));
        Assert.Equal(answers, live.Answers(Alice, () => "rights"));
    }

    [Fact]
    public void ASettingPagesAreNotGivenSaysThatAnswersMayBeDifferent()
    {
        var live = Started();
        var answers = live.Answers(Alice, () => "rights");

        live.ConfigurationSaved(new PluginConfiguration { JellyseerrApiKey = "changed" });

        Assert.NotEqual(answers, live.Answers(Alice, () => "rights"));
    }

    [Fact]
    public void WhoseReviewsAreHiddenSaysThatAnswersMayBeDifferentAlthoughPagesAreGivenIt()
    {
        var live = Started();
        var answers = live.Answers(Alice, () => "rights");

        live.ConfigurationSaved(new PluginConfiguration { HideReviewsFromHiddenUsers = !new PluginConfiguration().HideReviewsFromHiddenUsers });
        var second = live.Answers(Alice, () => "rights");
        live.ConfigurationSaved(new PluginConfiguration
        {
            HideReviewsFromHiddenUsers = !new PluginConfiguration().HideReviewsFromHiddenUsers, HideReviewsFromDisabledUsers = !new PluginConfiguration().HideReviewsFromDisabledUsers,
        });

        Assert.NotEqual(answers, second);
        Assert.NotEqual(second, live.Answers(Alice, () => "rights"));
    }

    [Fact]
    public void SpoilerGuardForTheServerSaysThatAnswersMayBeDifferentAlthoughPagesAreGivenIt()
    {
        var live = Started();
        var answers = live.Answers(Alice, () => "rights");

        live.ConfigurationSaved(new PluginConfiguration { SpoilerBlurEnabled = true, SpoilerReplaceTitle = false });
        var second = live.Answers(Alice, () => "rights");
        live.ConfigurationSaved(new PluginConfiguration { SpoilerBlurEnabled = true, SpoilerReplaceTitle = true });

        Assert.NotEqual(answers, second);
        Assert.NotEqual(second, live.Answers(Alice, () => "rights"));
    }

    [Fact]
    public void AUsersFileConcernsThatUserOnly()
    {
        var live = Started();
        var told = new List<string?>();
        live.Changed += told.Add;
        var (alice, bob, answers) = (live.For(Alice), live.For(Bob), live.Answers(Alice, () => "rights"));

        live.UserFileSaved(Alice, "hidden-content.json");

        Assert.NotEqual(alice, live.For(Alice));
        Assert.Equal(answers, live.Answers(Alice, () => "rights"));
        Assert.Equal(bob, live.For(Bob));
        Assert.Equal(new string?[] { Alice }, told);
    }

    [Theory]
    [InlineData("discovery-filter-profiles.json")]
    [InlineData("spoilerblur.json")]
    public void AUsersFilePagesAreNotGivenSaysThatTheirAnswersMayBeDifferent(string file)
    {
        var live = Started();
        var (alice, bob) = (live.Answers(Alice, () => "rights"), live.Answers(Bob, () => "rights"));

        live.UserFileSaved(Alice, file);

        Assert.NotEqual(alice, live.Answers(Alice, () => "rights"));
        Assert.Equal(bob, live.Answers(Bob, () => "rights"));
    }

    [Theory]
    [InlineData("processed-watchlist-items.json")]
    [InlineData("watchlist-sync-state.json")]
    [InlineData("requests-seen.json")]
    public void WhatTheServerNotesForItselfIsNoNews(string file)
    {
        var live = Started();
        var before = live.For(Alice);

        live.UserFileSaved(Alice, file);

        Assert.Equal(before, live.For(Alice));
    }

    private static readonly byte[] Secret = [1, 2, 3], OtherSecret = [1, 2, 4];

    private static string Kept(LiveState live, string user = Alice, string? rights = "rights", byte[]? secret = null, string? titles = "none")
        => live.Kept(user, live.For(user), live.Answers(user, () => rights), titles is null ? null : () => titles, secret ?? Secret);

    [Fact]
    public void WhatABrowserComparesBeforeItShowsALastAnswerOutlivesARestart()
    {
        var before = Started();
        before.UserFileSaved(Alice, "spoilerblur.json");

        Assert.Matches("^[0-9a-f]{32}$", Kept(before));
        Assert.Equal(Kept(before), Kept(Started()));
    }

    [Fact]
    public void ItIsAnotherOneForAnotherUserOtherRightsOtherTitlesAnotherBuildAndAnySetting()
    {
        var settings = new LiveState();
        settings.Start("1.0-build1", new PluginConfiguration { SonarrApiKey = "changed" });
        var build = new LiveState();
        build.Start("1.0-build2", new PluginConfiguration());
        var saved = Started();
        saved.ConfigurationSaved(new PluginConfiguration { SonarrApiKey = "changed" });

        string[] all = [Kept(Started()), Kept(Started(), Bob), Kept(Started(), rights: "fewer"), Kept(Started(), titles: "one guarded"), Kept(settings), Kept(build), Kept(Started(), secret: OtherSecret)];

        Assert.Equal(all.Length, all.Distinct().Count());
        Assert.Equal(Kept(settings), Kept(saved));
    }

    [Fact]
    public void NothingIsKeptWhileTheRightsTheTitlesOrTheSettingsAreNotKnown()
    {
        Assert.Empty(Kept(Started(), rights: null));
        Assert.Empty(Kept(Started(), titles: null));
        Assert.Empty(Kept(new LiveState()));
    }

    [Fact]
    public void TheDigestOfTheTitlesIsMadeOnceUntilSomethingOfTheUserOrASettingIsSaved()
    {
        var live = Started();
        var made = 0;
        string Of(string titles) => live.Kept(Alice, live.For(Alice), live.Answers(Alice, () => "rights"), () => { made++; return titles; }, Secret);

        var first = Of("none");
        Assert.Equal(first, Of("none"));
        Assert.Equal(1, made);

        live.UserFileSaved(Alice, "spoilerblur.json");
        Assert.NotEqual(first, Of("one guarded"));
        live.ConfigurationSaved(new PluginConfiguration { SpoilerBlurEnabled = true });
        Of("none");
        Assert.Equal(3, made);
    }

    [Fact]
    public void ARestartedServerHasOtherStamps() => Assert.NotEqual(Started().For(Alice), Started().For(Alice));

    [Fact]
    public void DevicesWithoutASessionAreForgotten()
    {
        var live = Started();
        live.Opened("tv");
        live.Opened("phone");
        live.Opened(null);
        live.Forget(["tv", "phone"]); // both have one

        live.Forget(["phone"]);

        Assert.False(live.IsOpen("tv"));
        Assert.True(live.IsOpen("phone"));
        Assert.False(live.IsOpen(null));
    }

    [Fact]
    public void AnAccountsRightsAreReadOnceUntilJellyfinTellsOfAChange()
    {
        var live = Started();
        var read = 0;
        string Answers(string? rights) => live.Answers(Alice, () => { read++; return rights; });

        Assert.EndsWith(".0", Answers(null));
        var first = Answers("rights"); // what could not be read is asked for again
        Assert.Equal(first, Answers("rights"));
        Assert.Equal(2, read);

        live.UserChanged(Alice);
        Assert.NotEqual(first.Split('.')[^1], Answers("fewer rights").Split('.')[^1]);
        Assert.Equal(3, read);
    }
}
