using System.Xml.Linq;
using System.Xml.Serialization;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Serialization;
using Moq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Plugin = Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced;

namespace JE.Tests;

/// <summary>Jellyfin writes the defaults over a plugin configuration it cannot read; what was in it has to survive that.</summary>
[Collection("Plugin singleton")]
public class DamagedConfigurationTests
{
    /// <summary>Starts the plugin over a configuration file, with a serializer that reads and writes it as Jellyfin's does.</summary>
    private sealed class Started : IDisposable
    {
        private readonly Plugin? previous = Plugin.Instance;
        public CoreFixture Core { get; } = new();
        public Plugin Plugin { get; }
        public int Reads { get; private set; }
        public string Folder => Path.Combine(Core.Root, "config");
        public string[] Kept => Directory.GetFiles(Folder, "*.corrupt-*");

        public Started(string? stored)
        {
            Core.Paths.SetupGet(p => p.PluginConfigurationsPath).Returns(Folder);
            Core.Paths.SetupGet(p => p.WebPath).Returns(Path.Combine(Core.Root, "web"));
            Directory.CreateDirectory(Folder);
            var file = Path.Combine(Folder, "Jellyfin.Plugin.JellyfinEnhanced.xml");
            if (stored != null) File.WriteAllText(file, stored);
            var host = new Mock<IServerApplicationHost>();
            host.SetupGet(h => h.ApplicationVersion).Returns(new Version("12.0.0"));
            host.SetupGet(h => h.ApplicationVersionString).Returns("test-host");
            var xml = new Mock<IXmlSerializer>();
            xml.Setup(s => s.DeserializeFromFile(typeof(PluginConfiguration), It.IsAny<string>())).Returns((Type type, string path) =>
            {
                Reads++;
                using var stream = File.OpenRead(path);
                return new XmlSerializer(type).Deserialize(stream)!;
            });
            xml.Setup(s => s.SerializeToFile(It.IsAny<object>(), It.IsAny<string>())).Callback((object value, string path) =>
            {
                using var stream = File.Create(path);
                new XmlSerializer(value.GetType()).Serialize(stream, value);
            });
            Plugin = new Plugin(Core.Paths.Object, Mock.Of<IServerConfigurationManager>(), xml.Object, Core.Logger, null!, new HostCompatibilityService(host.Object));
        }

        public void Dispose()
        {
            typeof(Plugin).GetProperty(nameof(Plugin.Instance))!.SetValue(null, previous);
            Core.Dispose();
        }
    }

    private const string HandEdited = "<?xml version=\"1.0\"?>\n<PluginConfiguration>\n  <TMDB_API_KEY>my-key</TMDB_API_KEY>\n  <ElsewhereCustomBrandingText>Films & more</ElsewhereCustomBrandingText>\n</PluginConfiguration>";

    [Theory]
    [InlineData(HandEdited)]
    [InlineData("<?xml version=\"1.0\"?>\n<PluginConfiguration>\n  <TMDB_API_KEY>my-key</TMDB_API_KEY>\n  <Default")]
    public void AConfigurationThatCannotBeReadIsKeptBesideTheNewOne(string stored)
    {
        using var started = new Started(stored);

        Assert.Equal(string.Empty, started.Plugin.Configuration.TMDB_API_KEY);
        Assert.Equal(stored, File.ReadAllText(Assert.Single(started.Kept)));
    }

    [Fact]
    public void AReadableConfigurationIsUsedAsItIsAndReadOnce()
    {
        using var started = new Started(HandEdited.Replace(" & ", " &amp; ", StringComparison.Ordinal).Replace("<TMDB_API_KEY>", "<NotASettingAnyMore>1</NotASettingAnyMore><TMDB_API_KEY>", StringComparison.Ordinal));

        Assert.Equal("my-key", started.Plugin.Configuration.TMDB_API_KEY);
        Assert.Equal("Films & more", started.Plugin.Configuration.ElsewhereCustomBrandingText);
        Assert.Equal(1, started.Reads);
        Assert.Empty(started.Kept);
    }

    /// <summary>The XML reader adds the stored shortcuts to those a new configuration starts with.</summary>
    [Fact]
    public void AStartWithNothingToRepairDoesNotWriteTheConfigurationAgain()
    {
        var saved = new PluginConfiguration();
        saved.Shortcuts.Find(shortcut => shortcut.Name == "SubtitleMenu")!.Key = "X";
        saved.Shortcuts.Reverse();
        using var text = new StringWriter();
        new XmlSerializer(typeof(PluginConfiguration)).Serialize(text, saved);
        var stored = text.ToString().Replace("utf-16", "utf-8", StringComparison.Ordinal);
        using var started = new Started(stored);

        Assert.Equal(saved.Shortcuts.Select(shortcut => (shortcut.Name, shortcut.Key)), started.Plugin.Configuration.Shortcuts.Select(shortcut => (shortcut.Name, shortcut.Key)));
        Assert.Equal(stored, File.ReadAllText(Path.Combine(started.Folder, "Jellyfin.Plugin.JellyfinEnhanced.xml")));
        Assert.All(Directory.GetFiles(started.Core.Root, "*.log"), log => Assert.DoesNotContain("Normalized shortcut list", File.ReadAllText(log), StringComparison.Ordinal));
    }

    /// <summary>
    /// The settings page then knows which Seerr it was when the administrator goes back to that choice after another one was
    /// saved. A key changed in the file itself says the same as one changed on the page.
    /// </summary>
    [Theory]
    [InlineData("", true)]
    [InlineData("<AutoMovieRequestCustomSeerr>of-another</AutoMovieRequestCustomSeerr>", false)]
    public void AChoiceForAutomaticFilmsCountsAsMadeInTheSeerrOfItsFileUnlessThatSaysOtherwise(string noted, bool isOfTheSeerrOfNow)
    {
        using var started = new Started($"<?xml version=\"1.0\"?>\n<PluginConfiguration>\n  <JellyseerrApiKey>seerr-key</JellyseerrApiKey><AutoMovieRequestCustomServerId>1</AutoMovieRequestCustomServerId>{noted}\n</PluginConfiguration>");

        Assert.NotEmpty(started.Plugin.Configuration.AutoMovieRequestCustomSeerr);
        Assert.Equal(isOfTheSeerrOfNow, !Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr.AutoMovieChoice.IsOfAnotherSeerr(started.Plugin.Configuration));
    }

    [Fact]
    public void AStoredListWithoutOneOfTheShortcutsGetsItBack()
    {
        using var started = new Started("<?xml version=\"1.0\"?>\n<PluginConfiguration>\n  <Shortcuts><Shortcut><Name>SubtitleMenu</Name><Key>X</Key><Label>Subtitle Menu</Label><Category>Player</Category></Shortcut></Shortcuts>\n</PluginConfiguration>");

        var shortcuts = started.Plugin.Configuration.Shortcuts;
        Assert.Equal(new PluginConfiguration().Shortcuts.Select(shortcut => shortcut.Name).Order(), shortcuts.Select(shortcut => shortcut.Name).Order());
        Assert.Equal("X", Assert.Single(shortcuts, shortcut => shortcut.Name == "SubtitleMenu").Key);
    }

    /// <summary>Settings are live, so nothing loads the page again after a Spoiler Guard toggle and the setting for it is gone.</summary>
    [Fact]
    public void AConfigurationWithTheRetiredStrictRefreshSettingLoadsAndLosesItWithTheNextSave()
    {
        using var started = new Started("<?xml version=\"1.0\"?>\n<PluginConfiguration>\n  <SpoilerBlurEnabled>true</SpoilerBlurEnabled>\n  <SpoilerBlurStrictRefresh>true</SpoilerBlurStrictRefresh>\n  <SpoilerKeepSeasonPosters>true</SpoilerKeepSeasonPosters>\n</PluginConfiguration>");
        var configuration = started.Plugin.Configuration;

        Assert.True(configuration.SpoilerBlurEnabled && configuration.SpoilerKeepSeasonPosters);
        Assert.Empty(started.Kept);
        AssertNoWarning(started.Core);

        started.Plugin.SaveConfiguration();
        Assert.DoesNotContain("StrictRefresh", File.ReadAllText(Path.Combine(started.Folder, "Jellyfin.Plugin.JellyfinEnhanced.xml")), StringComparison.Ordinal);

        // What the admin page, or a script from before, sends.
        var sent = System.Text.Json.JsonSerializer.Deserialize<PluginConfiguration>("{\"SpoilerBlurEnabled\":true,\"SpoilerBlurStrictRefresh\":true,\"SpoilerKeepSeasonPosters\":true}")!;
        Assert.True(sent.SpoilerBlurEnabled && sent.SpoilerKeepSeasonPosters);
        Assert.DoesNotContain("StrictRefresh", System.Text.Json.JsonSerializer.Serialize(sent), StringComparison.Ordinal);
    }

    /// <summary>The keys of every service are in this file, and Jellyfin makes it for all accounts of the machine to read.</summary>
    [Theory]
    [InlineData(null)]
    [InlineData("<?xml version=\"1.0\"?>\n<PluginConfiguration>\n  <TMDB_API_KEY>my-key</TMDB_API_KEY>\n</PluginConfiguration>")]
    [InlineData(HandEdited)]
    public void TheFileWithTheKeysIsForJellyfinsAccountOnly(string? stored)
    {
        if (OperatingSystem.IsWindows()) return;
        using var started = new Started(stored);
        started.Plugin.UpdateConfiguration(started.Plugin.Configuration);

        var files = Directory.GetFiles(started.Folder);
        Assert.Contains(files, path => path.EndsWith(".xml", StringComparison.Ordinal));
        Assert.All(files, path => Assert.Equal(UnixFileMode.UserRead | UnixFileMode.UserWrite, File.GetUnixFileMode(path)));
        Assert.Equal(stored == HandEdited ? 1 : 0, started.Kept.Length);
    }

    [Fact]
    public void AFreshInstallKeepsNothingAside()
    {
        using var started = new Started(null);

        Assert.NotEmpty(started.Plugin.Configuration.Shortcuts);
        Assert.Empty(started.Kept);
    }

    // tests/fixtures/old-install is what version 12.5 left on a server. It is never written anew: see its README.
    private static string OldInstall() => Path.Combine(Architecture.Arch.RepoRoot, "tests", "fixtures", "old-install");

    private static void AssertNoWarning(CoreFixture core)
        => Assert.All(Directory.GetFiles(core.Root, "*.log"), log => Assert.DoesNotContain("[WARN", File.ReadAllText(log), StringComparison.Ordinal));

    /// <summary>Every setting as "name=value"; a list has one line for each thing in it.</summary>
    private static IEnumerable<string> Lines(string xml)
        => XDocument.Parse(xml).Root!.Elements().SelectMany(e => e.HasElements ? e.Elements().Select(item => $"{e.Name}={item.ToString(SaveOptions.DisableFormatting)}") : new[] { $"{e.Name}={e.Value}" });

    [Fact]
    public void AnOldInstallComesBackWithEverythingItSaid()
    {
        var old = File.ReadAllText(Path.Combine(OldInstall(), "Jellyfin.Plugin.JellyfinEnhanced.xml"));
        using var started = new Started(old);
        Assert.Empty(started.Kept);
        AssertNoWarning(started.Core);

        started.Plugin.SaveConfiguration();
        var now = Lines(File.ReadAllText(Path.Combine(started.Folder, "Jellyfin.Plugin.JellyfinEnhanced.xml"))).ToList();

        // Gone on purpose: SpoilerBlurStrictRefresh, since settings are live.
        Assert.Equal(new[] { "SpoilerBlurStrictRefresh=false" }, Lines(old).Except(now));
        var shortcuts = started.Plugin.Configuration.Shortcuts.Select(shortcut => shortcut.Name).ToList();
        Assert.Equal(shortcuts.Distinct(StringComparer.Ordinal), shortcuts);
    }

    [Fact]
    public void TheFilesOfItsUsersComeBackWithEverythingTheySaid()
    {
        const string User = "0000000000000000000000000abc0fff", Other = "0000000000000000000000000abc0ffd", Now = "2026-01-01T00:00:00.0000000Z";
        using var core = new CoreFixture();
        Directory.CreateDirectory(Path.Combine(core.ConfigRoot, "user"));
        var files = Directory.GetFiles(OldInstall(), "*.json", SearchOption.AllDirectories).Select(file => Path.GetRelativePath(OldInstall(), file)).ToList();
        files.ForEach(file => File.Copy(Path.Combine(OldInstall(), file), Path.Combine(core.ConfigRoot, file)));
        Directory.Move(Path.Combine(core.ConfigRoot, "user"), Path.Combine(core.ConfigRoot, User));

        // Each file is read and written again by today's build: a user's own as they are, the two all users share with one more entry.
        void Again<T>(string file) where T : class, new()
            => core.Manager.SaveUserConfiguration(User, file, core.Manager.GetUserConfigurationStrict<T>(User, file));
        Again<JellyfinEnhancedUserSettings>("settings.json");
        Again<UserShortcuts>("shortcuts.json");
        Again<UserBookmark>("bookmark.json");
        Again<ElsewhereSettings>("elsewhere.json");
        Again<UserHiddenContent>("hidden-content.json");
        Again<UserSpoilerBlur>("spoilerblur.json");
        Again<ProcessedWatchlistItems>("processed-watchlist-items.json");
        core.Manager.UpsertReview(Other, "movie", "900009", string.Empty, 3, Now);
        core.Manager.RecordActivity(Other, "0000000000000000000000000abc0009", "Watched", Now);
        // Maintenance is only read: a change of it would unlock the accounts first.
        var maintenance = new MaintenanceModeService(Mock.Of<IUserManager>(), Mock.Of<ISessionManager>(), core.Paths.Object, core.Logger).GetStatus();

        var asWritten = new JsonSerializerSettings { DateParseHandling = DateParseHandling.None };
        JObject Read(string path) => JsonConvert.DeserializeObject<JObject>(File.ReadAllText(path), asWritten)!;
        var lost = files.SelectMany(file =>
        {
            var now = file == "maintenance-state.json"
                ? JsonConvert.DeserializeObject<JObject>(JsonConvert.SerializeObject(maintenance), asWritten)!
                : Read(Path.Combine(core.ConfigRoot, file.Replace("user", User, StringComparison.Ordinal)));
            return Read(Path.Combine(OldInstall(), file)).Descendants().OfType<JValue>()
                .Where(value => !JToken.DeepEquals(value, now.SelectToken(value.Path))).Select(value => $"{file}: {value.Path} was {value}");
        });
        Assert.Empty(lost);
        Assert.Equal(files.Count, Directory.GetFiles(core.ConfigRoot, "*", SearchOption.AllDirectories).Length);
        AssertNoWarning(core);
    }
}
