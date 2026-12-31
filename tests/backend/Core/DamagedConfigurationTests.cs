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

        public string Settings => Path.Combine(Folder, "Jellyfin.Plugin.JellyfinEnhanced.xml");
        public string Beside => Settings + ".je-new";

        /// <summary>The list of the plugin Plugin Pages, in which JE enters its pages.</summary>
        public string Pages => Path.Combine(Folder, "Jellyfin.Plugin.PluginPages", "config.json");
        public string StartPage => Path.Combine(Core.Root, "web", "index.html");

        /// <summary>The lines of the log with this in them.</summary>
        public string[] Log(string text) => Directory.GetFiles(Core.Root, "*.log").SelectMany(File.ReadAllLines).Where(line => line.Contains(text, StringComparison.Ordinal)).ToArray();

        /// <summary>Happens during every write of the settings.</summary>
        public Action WhileWritten { get; set; } = () => { };

        /// <summary>The drive is full: a write gets this many bytes in, then fails.</summary>
        public int? Room
        {
            get;
            set
            {
                field = value;
                // /dev/full takes a file's name and then has no room for its text.
                File.CreateSymbolicLink(Beside, "/dev/full");
            }
        }

        /// <summary>Lets Jellyfin's account at the file and its folder again.</summary>
        public void Open()
        {
            if (OperatingSystem.IsWindows()) return;
            File.SetUnixFileMode(Folder, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
            foreach (var file in new[] { Settings, Beside }.Where(file => File.Exists(file) && new FileInfo(file).LinkTarget == null)) File.SetUnixFileMode(file, UnixFileMode.UserRead | UnixFileMode.UserWrite);
        }

        /// <summary>The administrator opens Active Streams to all on the settings page.</summary>
        /// <returns>What the page says then; null when it is saved.</returns>
        public string? Change() => Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PluginConfigurationPatch.ApplyPageSettings(
            Plugin, new Dictionary<string, System.Text.Json.JsonElement> { [nameof(PluginConfiguration.ActiveStreamsAllUsers)] = System.Text.Json.JsonSerializer.SerializeToElement(true) }, null).Error;

        /// <summary>JE saves something by itself, as at every start for new translations.</summary>
        /// <returns>Whether it is saved.</returns>
        public bool Note() => Plugin.UpdateConfiguration(config => { config.ClearTranslationCacheTimestamp = 1; return config; }, fullSave: false);

        public Started(string? stored, string? beside = null, UnixFileMode? rights = null, UnixFileMode? folderRights = null, UnixFileMode? besideRights = null, bool link = false, string? pages = null)
        {
            Core.Paths.PluginConfigurationsPath = Folder;
            Core.Paths.WebPath = Path.Combine(Core.Root, "web");
            Directory.CreateDirectory(Folder);
            if (link) File.CreateSymbolicLink(Settings, Path.Combine(Directory.CreateDirectory(Path.Combine(Core.Root, "drive")).FullName, "settings.xml"));
            if (stored != null) File.WriteAllText(Settings, stored);
            Directory.CreateDirectory(Path.GetDirectoryName(Pages)!);
            if (pages != null) File.WriteAllText(Pages, pages);
            Directory.CreateDirectory(Path.GetDirectoryName(StartPage)!);
            File.WriteAllText(StartPage, "<html><body></body></html>");
            if (beside != null) File.WriteAllText(Beside, beside);
            if (rights is { } mode && !OperatingSystem.IsWindows()) File.SetUnixFileMode(Settings, mode);
            if (besideRights is { } besideMode && !OperatingSystem.IsWindows()) File.SetUnixFileMode(Beside, besideMode);
            if (folderRights is { } folderMode && !OperatingSystem.IsWindows()) File.SetUnixFileMode(Folder, folderMode);
            var host = new Mock<IServerApplicationHost>();
            host.SetupGet(h => h.ApplicationVersion).Returns(new Version("12.0.0"));
            host.SetupGet(h => h.ApplicationVersionString).Returns("test-host");
            var xml = new Mock<IXmlSerializer>();
            object Read(Type type, Stream stream)
            {
                Reads++;
                using (stream) return new XmlSerializer(type).Deserialize(stream)!;
            }

            xml.Setup(s => s.DeserializeFromFile(typeof(PluginConfiguration), It.IsAny<string>())).Returns((Type type, string path) => Read(type, File.OpenRead(path)));
            xml.Setup(s => s.DeserializeFromStream(typeof(PluginConfiguration), It.IsAny<Stream>())).Returns(Read);
            xml.Setup(s => s.SerializeToStream(It.IsAny<object>(), It.IsAny<Stream>())).Callback((object value, Stream stream) =>
            {
                WhileWritten();
                using var writer = new System.Xml.XmlTextWriter(new StreamWriter(stream, leaveOpen: true)) { Formatting = System.Xml.Formatting.Indented }; // As Jellyfin's.
                new XmlSerializer(value.GetType()).Serialize(writer, value);
            });
            xml.Setup(s => s.SerializeToFile(It.IsAny<object>(), It.IsAny<string>())).Callback((object value, string path) =>
            {
                using var stream = new FileStream(path, FileMode.Create, FileAccess.Write);
                if (Room is { } room)
                {
                    using var whole = new MemoryStream();
                    new XmlSerializer(value.GetType()).Serialize(whole, value);
                    stream.Write(whole.ToArray(), 0, room);
                    throw new IOException("No space left on device") { HResult = 28 };
                }

                new XmlSerializer(value.GetType()).Serialize(stream, value);
            });
            Plugin = new Plugin(Core.Paths.Object, Mock.Of<IServerConfigurationManager>(), xml.Object, Core.Logger, null!, new HostCompatibilityService(host.Object));
        }

        public void Dispose()
        {
            typeof(Plugin).GetProperty(nameof(Plugin.Instance))!.SetValue(null, previous);
            Open();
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

    /// <summary>JE's own bookkeeping, or any save. The statistics note that they were sent, and every start notes new translations.</summary>
    [Fact]
    public void ASaveOnAFullDriveLeavesTheStoredSettings()
    {
        if (!OperatingSystem.IsLinux()) return;
        string left;
        using (var started = new Started(null))
        {
            started.Plugin.Configuration.TMDB_API_KEY = "my-key";
            started.Plugin.Configuration.JellyseerrUrls = "http://seerr.test";
            started.Plugin.SaveConfiguration();
            started.Room = 4096;
            Assert.ThrowsAny<IOException>(() => started.Plugin.UpdateConfiguration(config => { config.ClearTranslationCacheTimestamp = 1; return config; }, fullSave: false));
            left = File.ReadAllText(started.Settings);
        }

        using var restarted = new Started(left);
        Assert.Equal(("my-key", "http://seerr.test"), (restarted.Plugin.Configuration.TMDB_API_KEY, restarted.Plugin.Configuration.JellyseerrUrls));
    }

    /// <summary>The administrator was told that it is not saved. Open to all, Active Streams shows everybody what the others watch.</summary>
    [Fact]
    public void AChangeThatCouldNotBeSavedIsNotInForce()
    {
        if (!OperatingSystem.IsLinux()) return;
        using var started = new Started(null);
        started.Plugin.SaveConfiguration();
        const string name = nameof(PluginConfiguration.ActiveStreamsAllUsers);
        started.Room = 0;
        var changes = new Dictionary<string, System.Text.Json.JsonElement> { [name] = System.Text.Json.JsonSerializer.SerializeToElement(true) };
        Assert.ThrowsAny<IOException>(() => Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PluginConfigurationPatch.ApplyPageSettings(started.Plugin, changes, null));
        Assert.False(started.Plugin.Configuration.ActiveStreamsAllUsers, name + " is on although the save failed");
    }

    /// <summary>A drive can take long, and may then say no. A right given by a change that is not saved is given to nobody.</summary>
    [Fact]
    public void AChangeIsInForceOnceItIsSaved()
    {
        using var started = new Started(null);
        started.Plugin.SaveConfiguration();
        List<bool> inForce = [];
        started.WhileWritten = () => inForce.Add(started.Plugin.Configuration.ActiveStreamsAllUsers);
        started.Plugin.ConfigurationChanged += (_, _) => inForce.Add(started.Plugin.Configuration.ActiveStreamsAllUsers);
        started.Plugin.UpdateConfiguration(new PluginConfiguration { ActiveStreamsAllUsers = true });
        Assert.Equal([false, true], inForce);
    }

    /// <summary>Who reads the file meanwhile, a backup for example, gets all of one save too.</summary>
    [Fact]
    public async Task SavesAtTheSameMomentLeaveAWholeFile()
    {
        using var started = new Started(null);
        started.Plugin.Configuration.TMDB_API_KEY = "my-key";
        started.Plugin.SaveConfiguration();
        var saves = Task.WhenAll(Enumerable.Range(0, 4).Select(_ => Task.Run(() =>
        {
            for (var i = 0; i < 10; i++) started.Plugin.SaveConfiguration();
        })));
        do
        {
            using var file = new FileStream(started.Settings, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            Assert.Equal("my-key", XDocument.Load(file).Root!.Element("TMDB_API_KEY")!.Value);
        }
        while (!saves.IsCompleted);
        await saves;
        Assert.Equal([started.Settings], Directory.GetFiles(started.Folder));
    }

    /// <summary>The power went before the new file was in its place.</summary>
    [Fact]
    public void WhatASaveThatWasCutOffLeftIsRemovedAndNotRead()
    {
        using var started = new Started("<?xml version=\"1.0\"?>\n<PluginConfiguration>\n  <TMDB_API_KEY>my-key</TMDB_API_KEY>\n</PluginConfiguration>", beside: "<?xml version=\"1.0\"?>\n<PluginConfiguration>\n  <TMDB_API_KEY>half-a-k");
        Assert.Equal("my-key", started.Plugin.Configuration.TMDB_API_KEY);
        Assert.Equal([started.Settings], Directory.GetFiles(started.Folder));
    }

    private const string Good = "<?xml version=\"1.0\"?>\n<PluginConfiguration>\n  <TMDB_API_KEY>my-key</TMDB_API_KEY>\n</PluginConfiguration>";
    private const UnixFileMode Closed = 0;
    private const UnixFileMode NoNewFiles = UnixFileMode.UserRead | UnixFileMode.UserExecute;

    /// <summary>
    /// Where the file cannot change places with the new one, it is written over. The power went in the middle of that: what was to
    /// be in it is whole beside it, and counts. So it does where the file is gone, as Windows can leave it.
    /// </summary>
    [Theory]
    [InlineData("<?xml version=\"1.0\"?>\n<PluginConfiguration>\n  <TMDB_API_KEY>my-k")]
    [InlineData("")]
    [InlineData(null)]
    public void AFileThatWasCutOffWhileItWasWrittenOverComesBackFromTheOneBesideIt(string? stored)
    {
        using var started = new Started(stored, beside: Good);
        Assert.Equal("my-key", started.Plugin.Configuration.TMDB_API_KEY);
        Assert.Equal("my-key", XDocument.Load(started.Settings).Root!.Element("TMDB_API_KEY")!.Value);
        Assert.False(File.Exists(started.Beside));
        Assert.Equal(stored == null ? 0 : 1, started.Kept.Length);
    }

    /// <summary>
    /// Jellyfin runs as somebody else from now on, a program has the file locked, a share does not answer yet: nothing is wrong
    /// with the file. The defaults count meanwhile, and neither JE nor the administrator can write them over it.
    /// </summary>
    [Theory]
    [InlineData(UnixFileMode.UserWrite, null)]
    [InlineData(null, Closed)]
    public void AGoodFileThatCannotBeReadAtTheStartIsNotWrittenOver(UnixFileMode? rights, UnixFileMode? folderRights)
    {
        // An administrator's account may read everything.
        if (OperatingSystem.IsWindows() || Environment.IsPrivilegedProcess) return;
        using var started = new Started(Good, rights: rights, folderRights: folderRights);
        Assert.NotEmpty(started.Plugin.Configuration.Shortcuts);
        Assert.ThrowsAny<Exception>(() => started.Plugin.SaveConfiguration());
        Assert.False(started.Note());
        // The task that does so at every start, and may be run by hand.
        new Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks.ClearTranslationCacheTask(started.Core.Logger).ExecuteAsync(new Progress<double>(), default).GetAwaiter().GetResult();
        Assert.All(Directory.GetFiles(started.Core.Root, "*.log"), log => Assert.DoesNotContain("clear signal set", File.ReadAllText(log), StringComparison.Ordinal));
        Assert.Contains(started.Settings, started.Change(), StringComparison.Ordinal);

        // The page shows the defaults still, and this change was made with those in view.
        started.Open();
        Assert.Contains("Reload", started.Change(), StringComparison.Ordinal);
        Assert.Equal(Good, File.ReadAllText(started.Settings));
        Assert.Equal(("my-key", false), (started.Plugin.Configuration.TMDB_API_KEY, started.Plugin.Configuration.ActiveStreamsAllUsers));

        Assert.Null(started.Change());
        var stored = XDocument.Load(started.Settings).Root!;
        Assert.Equal(("my-key", "true"), (stored.Element("TMDB_API_KEY")!.Value, stored.Element("ActiveStreamsAllUsers")!.Value));
        Assert.Empty(started.Kept);
    }

    [Fact]
    public void WhatJESavesByItselfGoesIntoTheFileThatCanBeReadAgain()
    {
        if (OperatingSystem.IsWindows() || Environment.IsPrivilegedProcess) return;
        using var started = new Started(Good, rights: UnixFileMode.UserWrite);
        started.Open();
        Assert.True(started.Note());
        var stored = XDocument.Load(started.Settings).Root!;
        Assert.Equal(("my-key", "1"), (stored.Element("TMDB_API_KEY")!.Value, stored.Element("ClearTranslationCacheTimestamp")!.Value));
        Assert.Empty(started.Kept);
    }

    /// <summary>
    /// Jellyfin's own address takes all settings at once. A script that read them while the defaults were in force, and sends
    /// them back with one change after the file could be read again, would put the defaults over every key.
    /// </summary>
    [Fact]
    public void AllSettingsReadBeforeTheFileCouldBeAreNotSavedOverIt()
    {
        if (OperatingSystem.IsWindows() || Environment.IsPrivilegedProcess) return;
        using var started = new Started(Good, rights: UnixFileMode.UserWrite);
        PluginConfiguration Script(PluginConfiguration read)
        {
            var sent = System.Text.Json.JsonSerializer.Deserialize<PluginConfiguration>(System.Text.Json.JsonSerializer.Serialize(read))!;
            sent.ActiveStreamsAllUsers = true;
            return sent;
        }

        var early = Script(started.Plugin.Configuration);
        started.Open();
        Assert.True(started.Note());
        Assert.ThrowsAny<IOException>(() => started.Plugin.UpdateConfiguration(early));
        Assert.Equal("my-key", XDocument.Load(started.Settings).Root!.Element("TMDB_API_KEY")!.Value);
        started.Plugin.UpdateConfiguration(Script(started.Plugin.Configuration));
        Assert.Equal(("my-key", true), (started.Plugin.Configuration.TMDB_API_KEY, started.Plugin.Configuration.ActiveStreamsAllUsers));
    }

    /// <summary>
    /// The administrator took the file away, or the whole drive went: nobody can tell which. What protects stays on, no file is
    /// made in its place, and it is said what to do.
    /// </summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task WithoutAFileNothingIsSavedUntilJellyfinIsStartedAgain(bool wasThere)
    {
        if (OperatingSystem.IsWindows() || Environment.IsPrivilegedProcess) return;
        using var started = wasThere ? new Started(Good, rights: UnixFileMode.UserWrite) : new Started(null, folderRights: NoNewFiles);
        started.Open();
        if (wasThere) File.Delete(started.Settings);
        Assert.False(started.Note());
        Assert.Contains("start Jellyfin again", started.Change(), StringComparison.Ordinal);
        Assert.Throws<Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence.SettingsNotReadException>(() => started.Plugin.UpdateConfiguration(new PluginConfiguration()));
        Assert.True(started.Plugin.Configuration.SpoilerBlurEnabled);
        Assert.False(File.Exists(started.Settings));

        File.WriteAllText(started.Settings, Good);
        await Until.True(() => started.Plugin.Configuration.TMDB_API_KEY == "my-key", "the settings that are back");
        Assert.Null(started.Change());
    }

    /// <summary>Nobody has to save anything or start Jellyfin again, and open pages hear of it as of a save.</summary>
    [Fact]
    public async Task AFileThatCanBeReadAgainCountsWithoutARestart()
    {
        if (OperatingSystem.IsWindows() || Environment.IsPrivilegedProcess) return;
        using var started = new Started(Good, rights: UnixFileMode.UserWrite);
        string? told = null;
        started.Plugin.ConfigurationChanged += (_, saved) => Volatile.Write(ref told, ((PluginConfiguration)saved).TMDB_API_KEY);
        started.Open();
        await Until.True(() => started.Plugin.Configuration.TMDB_API_KEY == "my-key" && Volatile.Read(ref told) == "my-key", "the settings of the file");
        Assert.Equal(Good, File.ReadAllText(started.Settings));
    }

    /// <summary>
    /// What is in the file is unknown then, and unknown is not "off": who has titles hidden, or guarded, finds them so. Everything
    /// that shows others something, asks for something or sends something is off, as it is on a new server.
    /// </summary>
    [Fact]
    public async Task WhatProtectsIsOnWhileTheFileCannotBeRead()
    {
        if (OperatingSystem.IsWindows() || Environment.IsPrivilegedProcess) return;
        const string Entered = """{"pages":[{"Id":"Jellyfin.Plugin.JellyfinEnhanced.BookmarksPage","Version":1}]}""";
        using var started = new Started(Good.Replace("</P", "<BookmarksUsePluginPages>true</BookmarksUsePluginPages><DisableScriptInjectionMiddleware>true</DisableScriptInjectionMiddleware></P", StringComparison.Ordinal), rights: UnixFileMode.UserWrite, pages: Entered);
        var (defaults, meanwhile) = (new PluginConfiguration(), started.Plugin.Configuration);
        string Text(object? value) => JsonConvert.SerializeObject(value);
        Assert.Equal(
            [
                "ClearTranslationCacheTimestamp=-1",
                "HiddenContentAdmin=false",
                "HiddenContentEnabled=true",
                "SpoilerAutoEnableOnLibraryAdd=true",
                "SpoilerBlurArtwork=true",
                "SpoilerBlurEnabled=true",
                "SpoilerKeepMoviePosters=false",
                "SpoilerStripCastMode=\"All\"",
                "TagCacheServerMode=false",
            ],
            typeof(PluginConfiguration).GetProperties().Where(setting => Text(setting.GetValue(defaults)) != Text(setting.GetValue(meanwhile))).Select(setting => $"{setting.Name}={Text(setting.GetValue(meanwhile))}").Order(StringComparer.Ordinal));
        Assert.Equal(Entered, File.ReadAllText(started.Pages));

        // Its own way into the start page is off according to the file: the page gets the script the other way, without a restart.
        started.Open();
        await Until.True(() => started.Plugin.Configuration.TMDB_API_KEY == "my-key" && File.ReadAllText(started.StartPage).Contains("<script", StringComparison.Ordinal), "the script in the start page");
        Assert.False(started.Plugin.Configuration.SpoilerBlurEnabled);
        Assert.Contains("BookmarksPage", File.ReadAllText(started.Pages), StringComparison.Ordinal);
    }

    /// <summary>There is no room for a copy of a damaged file, or no right to make one: the file is the only one there is.</summary>
    [Fact]
    public void ADamagedFileThatCannotBeKeptIsNotWrittenOver()
    {
        if (OperatingSystem.IsWindows() || Environment.IsPrivilegedProcess) return;
        using var started = new Started(HandEdited, folderRights: NoNewFiles);
        Assert.NotEmpty(started.Plugin.Configuration.Shortcuts);
        Assert.False(started.Note());
        Assert.NotNull(started.Change());
        Assert.Equal(HandEdited, File.ReadAllText(started.Settings));
        Assert.Single(started.Log("could not be kept either")); // Not at every look.

        started.Open();
        Assert.Contains("Reload", started.Change(), StringComparison.Ordinal);
        Assert.False(started.Plugin.Configuration.SpoilerBlurEnabled);
        Assert.Null(started.Change());
        Assert.Equal(HandEdited, File.ReadAllText(Assert.Single(started.Kept)));
        Assert.True(started.Plugin.Configuration.ActiveStreamsAllUsers);
    }

    /// <summary>
    /// No copy of the damaged file can be made, so it is not written over. What was to be in it can be read all the same, and
    /// is the only whole text there is: it counts, and stays until it is in the file.
    /// </summary>
    [Fact]
    public void AWholeCopyBesideADamagedFileCountsBeforeItCanTakeItsPlace()
    {
        if (OperatingSystem.IsWindows() || Environment.IsPrivilegedProcess) return;
        using var started = new Started(HandEdited, beside: Good, folderRights: NoNewFiles);
        Assert.Equal("my-key", started.Plugin.Configuration.TMDB_API_KEY);
        Assert.Contains(Directory.GetFiles(started.Core.Root, "*.log"), log => File.ReadAllText(log).Contains(started.Beside, StringComparison.Ordinal));
        Assert.ThrowsAny<Exception>(() => started.Change());
        Assert.Equal((HandEdited, Good, false), (File.ReadAllText(started.Settings), File.ReadAllText(started.Beside), started.Plugin.Configuration.ActiveStreamsAllUsers));

        started.Open();
        Assert.Null(started.Change());
        var stored = XDocument.Load(started.Settings).Root!;
        Assert.Equal(("my-key", "true"), (stored.Element("TMDB_API_KEY")!.Value, stored.Element("ActiveStreamsAllUsers")!.Value));
        Assert.Equal(HandEdited, File.ReadAllText(Assert.Single(started.Kept)));
        Assert.False(File.Exists(started.Beside));
    }

    /// <summary>It may be the only whole text there is, so nothing is written over it either.</summary>
    [Theory]
    [InlineData(HandEdited)]
    [InlineData(null)]
    public void ACopyBesideTheFileThatCannotBeReadStays(string? stored)
    {
        if (OperatingSystem.IsWindows() || Environment.IsPrivilegedProcess) return;
        using var started = new Started(stored, beside: Good, besideRights: UnixFileMode.UserWrite);
        Assert.NotEmpty(started.Plugin.Configuration.Shortcuts);
        Assert.Contains(started.Beside, started.Change(), StringComparison.Ordinal);
        Assert.ThrowsAny<Exception>(() => started.Plugin.SaveConfiguration());
        Assert.False(started.Note());
        Assert.Equal(stored != null, File.Exists(started.Settings));

        started.Open();
        Assert.Contains("Reload", started.Change(), StringComparison.Ordinal);
        Assert.Equal("my-key", started.Plugin.Configuration.TMDB_API_KEY);
        Assert.Equal("my-key", XDocument.Load(started.Settings).Root!.Element("TMDB_API_KEY")!.Value);
    }

    /// <summary>All of the new text is in the file. A program that looks at every new file, or the folder's rights, only keep the copy beside it from going.</summary>
    [Fact]
    public void ASaveIsOneAlsoWhenTheCopyBesideTheFileCannotGo()
    {
        if (OperatingSystem.IsWindows() || Environment.IsPrivilegedProcess) return;
        using var started = new Started(Good, beside: "cut off", folderRights: NoNewFiles);
        Assert.Null(started.Change());
        Assert.True(started.Plugin.Configuration.ActiveStreamsAllUsers);
        Assert.Equal("true", XDocument.Load(started.Settings).Root!.Element("ActiveStreamsAllUsers")!.Value);

        started.Open();
        Assert.True(started.Note());
        Assert.Equal([started.Settings], Directory.GetFiles(started.Folder));
    }

    /// <summary>
    /// Jellyfin was up before the drive with its settings: the folder was empty, and JE made a file there. The drive's own is
    /// another one, and neither the defaults nor what was changed in them goes over it.
    /// </summary>
    [Fact]
    public void AFileThatComesLaterIsNotWrittenOver()
    {
        using var started = new Started(null);
        started.Plugin.SaveConfiguration();
        Assert.Null(started.Change());
        File.WriteAllText(started.Settings, Good);
        Assert.Contains("Reload", started.Change(), StringComparison.Ordinal);
        Assert.Equal(Good, File.ReadAllText(started.Settings));
        Assert.Equal(("my-key", false), (started.Plugin.Configuration.TMDB_API_KEY, started.Plugin.Configuration.ActiveStreamsAllUsers));
        Assert.Null(started.Change());
        Assert.Null(started.Change());
        Assert.Equal("my-key", XDocument.Load(started.Settings).Root!.Element("TMDB_API_KEY")!.Value);
    }

    /// <summary>
    /// The second time a drive is late, the file that JE made in the empty folder the first time is there at the start, and reads as
    /// a good one. The drive's is another one than JE read, and that is asked before every save.
    /// </summary>
    [Fact]
    public void ADriveThatIsLateASecondTimeIsNotWrittenOver()
    {
        string leftBehind;
        using (var first = new Started(null))
        {
            first.Plugin.SaveConfiguration();
            leftBehind = File.ReadAllText(first.Settings);
        }

        using var started = new Started(leftBehind);
        Assert.False(started.Plugin.Configuration.ActiveStreamsAllUsers);
        File.WriteAllText(started.Settings, Good);
        Assert.Contains("Reload", started.Change(), StringComparison.Ordinal);
        Assert.Equal(Good, File.ReadAllText(started.Settings));
        Assert.Equal(("my-key", false), (started.Plugin.Configuration.TMDB_API_KEY, started.Plugin.Configuration.ActiveStreamsAllUsers));
        Assert.Null(started.Change());
        Assert.Null(started.Change());
        Assert.Equal("my-key", XDocument.Load(started.Settings).Root!.Element("TMDB_API_KEY")!.Value);
    }

    /// <summary>
    /// The administrator puts the file back while Jellyfin runs, as the message says. What copies it empties the file first and
    /// fills it a moment later, and JE looks in between: that is no damage, and what protects stays on until the file is whole.
    /// </summary>
    [Fact]
    public async Task AFileThatIsBeingCopiedIsReadAgainUntilItIsWhole()
    {
        if (OperatingSystem.IsWindows() || Environment.IsPrivilegedProcess) return;
        using var started = new Started(Good, rights: UnixFileMode.UserWrite);
        started.Open();
        foreach (var part in new[] { string.Empty, Good[..60], Good[..90] })
        {
            File.WriteAllText(started.Settings, part);
            Assert.False(started.Note());
            Assert.Contains("somebody is still writing it", started.Change(), StringComparison.Ordinal);
            Assert.Equal((part, true), (File.ReadAllText(started.Settings), started.Plugin.Configuration.SpoilerBlurEnabled));
        }

        File.WriteAllText(started.Settings, Good);
        await Until.True(() => started.Plugin.Configuration.TMDB_API_KEY == "my-key", "the settings that are back");
        Assert.Equal(Good, File.ReadAllText(started.Settings));
        Assert.Empty(started.Kept);
        Assert.Single(started.Log("somebody is still writing it"));
    }

    /// <summary>Nobody goes on with it: the same text, to the byte, for a minute. Then it is what a damaged file is at a start.</summary>
    [Fact]
    public void AFileThatStaysCutOffForAMinuteIsDamaged()
    {
        if (OperatingSystem.IsWindows() || Environment.IsPrivilegedProcess) return;
        using var started = new Started(Good, rights: UnixFileMode.UserWrite);
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        started.Plugin.Clock = clock;
        started.Open();
        foreach (var part in new[] { Good[..60], Good[..90] })
        {
            File.WriteAllText(started.Settings, part);
            Assert.False(started.Note());
            clock.Advance(TimeSpan.FromSeconds(59));
            Assert.False(started.Note());
            Assert.Empty(started.Kept);
        }

        clock.Advance(TimeSpan.FromSeconds(1));
        Assert.Contains("Reload", started.Change(), StringComparison.Ordinal);
        Assert.Equal(Good[..90], File.ReadAllText(Assert.Single(started.Kept)));
        Assert.False(started.Plugin.Configuration.SpoilerBlurEnabled);
        Assert.Null(started.Change());
    }

    /// <summary>
    /// JE has good settings, and somebody makes a slip in an edit of the file, in the first run after the installation or in any other:
    /// the good ones stay in force, and the edit is not written over while it may still be put right.
    /// </summary>
    [Theory]
    [InlineData(null, true)]
    [InlineData(null, false)]
    [InlineData(Good, true)]
    [InlineData(Good, false)]
    public async Task ASlipInAnEditLeavesTheSettingsInForce(string? stored, bool isPutRight)
    {
        using var started = new Started(stored);
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        started.Plugin.Clock = clock;
        if (stored == null) started.Plugin.SaveConfiguration();
        Assert.Null(started.Change());
        File.WriteAllText(started.Settings, HandEdited);
        Assert.False(started.Note());
        Assert.Contains(started.Settings, started.Change(), StringComparison.Ordinal);
        Assert.Equal((true, false), (started.Plugin.Configuration.ActiveStreamsAllUsers, started.Plugin.Configuration.SpoilerBlurEnabled));
        Assert.Equal(HandEdited, File.ReadAllText(started.Settings));
        Assert.Empty(started.Kept);

        if (isPutRight)
        {
            File.WriteAllText(started.Settings, HandEdited.Replace("&", "&amp;", StringComparison.Ordinal));
            await Until.True(() => started.Plugin.Configuration.ElsewhereCustomBrandingText == "Films & more", "the edit that was put right");
            Assert.Empty(started.Kept);
            return;
        }

        // Nobody puts it right: it is kept, and the settings in force are in the file again before anybody saves or starts Jellyfin again.
        clock.Advance(TimeSpan.FromMinutes(1));
        await Until.True(() => started.Plugin.Configuration.ActiveStreamsAllUsers && File.ReadAllText(started.Settings).Contains("<ActiveStreamsAllUsers>true<", StringComparison.Ordinal), "the settings in force in the file");
        Assert.Equal(HandEdited, File.ReadAllText(Assert.Single(started.Kept)));
        Assert.Null(started.Change());
    }

    /// <summary>JE knows what is in it, so nothing is unknown: only a save has to wait.</summary>
    [Fact]
    public void AFileThatCannotBeReadForAWhileLeavesTheSettingsInForce()
    {
        if (OperatingSystem.IsWindows() || Environment.IsPrivilegedProcess) return;
        using var started = new Started(Good);
        File.SetUnixFileMode(started.Settings, Closed);
        Assert.Contains(started.Settings, started.Change(), StringComparison.Ordinal);
        Assert.Equal(("my-key", false, null), (started.Plugin.Configuration.TMDB_API_KEY, started.Plugin.Configuration.SpoilerBlurEnabled, started.Plugin.WhySettingsAreUnknown));
        started.Open();
        Assert.Null(started.Change());
        Assert.Empty(started.Kept);
    }

    /// <summary>What JE made meanwhile says nothing about the settings of the drive.</summary>
    [Fact]
    public async Task AFileThatComesLaterAndCannotBeReadIsUnknownToo()
    {
        if (OperatingSystem.IsWindows() || Environment.IsPrivilegedProcess) return;
        using var started = new Started(null);
        started.Plugin.SaveConfiguration();
        File.WriteAllText(started.Settings, Good);
        File.SetUnixFileMode(started.Settings, UnixFileMode.UserWrite);
        Assert.Contains(started.Settings, started.Change(), StringComparison.Ordinal);
        Assert.True(started.Plugin.Configuration.SpoilerBlurEnabled);
        started.Open();
        await Until.True(() => started.Plugin.Configuration.TMDB_API_KEY == "my-key", "the settings of the drive");
        Assert.False(started.Plugin.Configuration.SpoilerBlurEnabled);
    }

    /// <summary>The settings are a link to a drive that is not there yet. No file is made in its place, and the drive's counts as soon as it is there.</summary>
    [Fact]
    public async Task ALinkWhoseFileIsAwayIsAFileThatCannotBeRead()
    {
        if (OperatingSystem.IsWindows()) return;
        using var started = new Started(null, link: true);
        var drive = Path.GetDirectoryName(new FileInfo(started.Settings).LinkTarget)!;
        Assert.Contains(started.Settings, started.Change(), StringComparison.Ordinal);
        Assert.False(started.Note());
        Assert.Empty(Directory.GetFiles(drive));

        File.WriteAllText(Path.Combine(drive, "settings.xml"), Good);
        await Until.True(() => started.Plugin.Configuration.TMDB_API_KEY == "my-key", "the settings of the drive");
        Assert.Null(started.Change());
        Assert.NotNull(new FileInfo(started.Settings).LinkTarget);
    }

    /// <summary>
    /// A text copied from another program can hold a character nobody sees. XML has no way to write it, so Jellyfin wrote what
    /// no reader takes, and after the next start every setting was gone. The rest of the text stays as it was typed.
    /// </summary>
    [Fact]
    public void ACharacterThatXmlCannotHoldCostsNoSettings()
    {
        const string Kept = "Films &#xB; & <more>\ttab\nline\u0085\u200B\u00AD\uFFFD\U0001F3AC";
        var not = string.Concat(Enumerable.Range(0, 0x20).Where(code => code is not (9 or 10 or 13)).Append(0xFFFE).Append(0xFFFF).Select(code => (char)code));
        string file;
        using (var started = new Started(null))
        {
            started.Plugin.Configuration.TMDB_API_KEY = "my-key";
            started.Plugin.UpdateConfiguration(config => { config.ElsewhereCustomBrandingText = not + Kept + not; return config; }, fullSave: false);
            file = File.ReadAllText(started.Settings);
        }

        using var restarted = new Started(file);
        Assert.Empty(restarted.Kept);
        Assert.Equal(("my-key", Kept), (restarted.Plugin.Configuration.TMDB_API_KEY, restarted.Plugin.Configuration.ElsewhereCustomBrandingText));
    }

    /// <summary>An earlier version has written it, and Jellyfin starts for the first time since.</summary>
    [Fact]
    public void ACharacterThatXmlCannotHoldIsLeftOutOfAFileThatHasIt()
    {
        using var started = new Started("<?xml version=\"1.0\"?>\n<PluginConfiguration>\n  <TMDB_API_KEY>my-key</TMDB_API_KEY>\n  <ElsewhereCustomBrandingText>Films&#xB; and &amp;#xB; more</ElsewhereCustomBrandingText>\n</PluginConfiguration>");
        Assert.Equal(("my-key", "Films and &#xB; more"), (started.Plugin.Configuration.TMDB_API_KEY, started.Plugin.Configuration.ElsewhereCustomBrandingText));
        Assert.Empty(started.Kept);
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
        AssertNoWarning(started.Core);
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
