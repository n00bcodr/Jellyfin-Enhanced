using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Newtonsoft.Json;

namespace JE.Tests;

public class CorePersistenceTests
{
    private const string User = "abcdefabcdefabcdefabcdefabcdefab";
    public class Counter { public int Count { get; set; } }

    [Fact]
    public void CanonicalIdentityPersistsAcrossManagersAndIsolatesUsers()
    {
        using var f = new CoreFixture();
        var id = Guid.Parse(User);
        f.Manager.SaveUserConfiguration(id.ToString("D").ToUpperInvariant(), "settings.json", new JellyfinEnhancedUserSettings { DisplayLanguage = "日本語", AutoPauseEnabled = true });
        var reopened = new UserConfigurationManager(f.Paths.Object, f.Logger);
        Assert.Equal("日本語", reopened.GetUserConfiguration<JellyfinEnhancedUserSettings>(User, "settings.json").DisplayLanguage);
        Assert.False(reopened.GetUserConfiguration<JellyfinEnhancedUserSettings>(Guid.NewGuid().ToString("N"), "settings.json").AutoPauseEnabled);
        Assert.Same(f.Manager.GetUserFileLock(User, "settings.json"), reopened.GetUserFileLock(id.ToString("D").ToUpperInvariant(), "settings.json"));
        Assert.NotSame(f.Manager.GetUserFileLock(User, "settings.json"), reopened.GetUserFileLock(User, "other.json"));
    }

    [Theory]
    [InlineData("")][InlineData(" ")][InlineData("null")][InlineData("{broken")]
    public void CorruptReadsAreLenientButStrictReadsQuarantineExactlyOnce(string content)
    {
        using var f = new CoreFixture();
        var path = f.Write(User, content);
        Assert.Equal(5, f.Manager.GetUserConfiguration<JellyfinEnhancedUserSettings>(User, "settings.json").PauseScreenDelaySeconds);
        Assert.Equal(content, File.ReadAllText(path));
        Assert.ThrowsAny<Exception>(() => f.Manager.GetUserConfigurationStrict<JellyfinEnhancedUserSettings>(User, "settings.json"));
        Assert.False(File.Exists(path));
        Assert.Equal(content, File.ReadAllText(Assert.Single(Directory.GetFiles(Path.GetDirectoryName(path)!, "*.corrupt-*"))));
        Assert.Equal(5, f.Manager.GetUserConfigurationStrict<JellyfinEnhancedUserSettings>(User, "settings.json").PauseScreenDelaySeconds);
    }

    // Putting a corrupt file aside appends ".corrupt-<timestamp>-<id>"; if that rename fails, the original file is never deleted.
    [Fact]
    [System.Runtime.Versioning.UnsupportedOSPlatform("windows")]
    public void StrictReadNeverDeletesACorruptFileWhenPuttingItAsideFails()
    {
        using var f = new CoreFixture();
        var longName = new string('a', 230) + ".json";
        var path = Path.Combine(f.ConfigRoot, User, longName);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, "{broken");

        Assert.ThrowsAny<Exception>(() => f.Manager.GetUserConfigurationStrict<JellyfinEnhancedUserSettings>(User, longName));

        Assert.True(File.Exists(path));
        Assert.Equal("{broken", File.ReadAllText(path));
        Assert.Empty(Directory.GetFiles(Path.GetDirectoryName(path)!, "*.corrupt-*"));
    }

    [Fact]
    public void ReadOnlyStrictCheckPreservesCorruptionAndSchemaNullsPreserveOtherValues()
    {
        using var f = new CoreFixture();
        var path = f.Write(User, "broken");
        Assert.ThrowsAny<Exception>(() => f.Manager.ReadUserConfiguration<JellyfinEnhancedUserSettings>(User, "settings.json"));
        Assert.Equal("broken", File.ReadAllText(path));
        f.Write(User, "{\"AutoPauseEnabled\":null,\"DisplayLanguage\":\"fr\"}");
        Assert.Equal("fr", f.Manager.GetUserConfigurationStrict<JellyfinEnhancedUserSettings>(User, "settings.json").DisplayLanguage);
        Assert.False(f.Manager.GetUserConfiguration<JellyfinEnhancedUserSettings>(User, "settings.json").AutoPauseEnabled);
    }

    [Fact]
    public void StrictReadThatCannotOpenTheFileLeavesItInPlace()
    {
        using var f = new CoreFixture();
        const string stored = "{\"DisplayLanguage\":\"fr\"}";
        var path = f.Write(User, stored);
        // Another process holding the file exclusively (a backup or antivirus tool): the read
        // fails for a reason that says nothing about the content.
        using (new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        {
            Assert.ThrowsAny<IOException>(() => f.Manager.GetUserConfigurationStrict<JellyfinEnhancedUserSettings>(User, "settings.json"));
            Assert.ThrowsAny<IOException>(() => f.Manager.RmwUserConfiguration<JellyfinEnhancedUserSettings>(User, "settings.json", s => { s.DisplayLanguage = "de"; return 1; }));
        }
        Assert.Empty(Directory.GetFiles(Path.GetDirectoryName(path)!, "*.corrupt-*"));
        Assert.Equal(stored, File.ReadAllText(path));
        Assert.Equal("fr", f.Manager.GetUserConfigurationStrict<JellyfinEnhancedUserSettings>(User, "settings.json").DisplayLanguage);
    }

    // A folder that does not open says nothing about what is in it.
    [Fact]
    [System.Runtime.Versioning.UnsupportedOSPlatform("windows")]
    public void ReadsTellAFolderThatDoesNotOpenFromAFileThatIsNotThere()
    {
        const string other = "33333333333333333333333333333333";
        using var f = new CoreFixture();
        f.Write(User, "{\"DisplayLanguage\":\"fr\"}");
        string? Language(string user, string file) => f.Manager.ReadUserConfiguration<JellyfinEnhancedUserSettings>(user, file).DisplayLanguage;
        if (ClosedFolder.OpensAnyway) return;
        foreach (var folder in new[] { Path.Combine(f.ConfigRoot, User), f.ConfigRoot })
        {
            using var closed = new ClosedFolder(folder);
            Assert.Throws<UnauthorizedAccessException>(() => Language(User, "settings.json"));
            Assert.Throws<UnauthorizedAccessException>(() => f.Manager.GetUserConfigurationStrict<JellyfinEnhancedUserSettings>(User, "settings.json"));
            Assert.False(f.Manager.TryReadUserConfiguration<JellyfinEnhancedUserSettings>(User, "settings.json", out _));
            // Empty is "there, but unreadable"; null would be "none stored yet".
            Assert.Equal(string.Empty, f.Manager.TryReadUserConfigurationText(User, "settings.json"));
            Assert.True(f.Manager.UserConfigurationExists(User, "settings.json"));
        }

        Assert.Equal("fr", Language(User, "settings.json"));
        var fresh = new JellyfinEnhancedUserSettings().DisplayLanguage;
        foreach (var (user, file) in new[] { (User, "none.json"), (other, "settings.json") })
        {
            Assert.Equal(fresh, Language(user, file));
            Assert.Null(f.Manager.TryReadUserConfigurationText(user, file));
            Assert.False(f.Manager.UserConfigurationExists(user, file));
        }
    }

    [Theory]
    [InlineData("../escape.json")][InlineData("/tmp/escape.json")][InlineData("a/b")][InlineData("a\\b")][InlineData("..")][InlineData("")]
    public void InvalidFilenamesCannotReadOrWriteOutsideUserDirectory(string name)
    {
        using var f = new CoreFixture();
        Assert.Throws<ArgumentException>(() => f.Manager.SaveUserConfiguration(User, name, new Counter()));
        Assert.Throws<ArgumentException>(() => f.Manager.GetUserConfiguration<Counter>(User, name));
        Assert.False(f.Manager.UserConfigurationExists(User, name));
    }

    [Theory]
    [InlineData("../outside")][InlineData("../../outside")][InlineData("/tmp/outside")][InlineData("")]
    public void EscapingUserDirectoriesAreRejected(string user)
    {
        using var f = new CoreFixture();
        Assert.Throws<InvalidOperationException>(() => f.Manager.SaveUserConfiguration(user, "settings.json", new Counter()));
    }

    [Fact]
    public void ConcurrentRmwAcrossManagersLosesNoUpdatesAndLeavesNoTemporaryFiles()
    {
        using var f = new CoreFixture();
        var other = new UserConfigurationManager(f.Paths.Object, f.Logger);
        Parallel.For(0, 100, i => (i % 2 == 0 ? f.Manager : other).RmwUserConfiguration<Counter>(User, "settings.json", c => { c.Count++; return 1; }));
        Assert.Equal(100, f.Manager.GetUserConfiguration<Counter>(User, "settings.json").Count);
        Assert.Empty(Directory.GetFiles(f.ConfigRoot, "*.tmp.*", SearchOption.AllDirectories));
        Assert.Equal(0, f.Manager.RmwUserConfiguration<Counter>(User, "unused.json", c => 0));
        Assert.False(f.Manager.UserConfigurationExists(User, "unused.json"));
    }

    public class Payload { public int Version { get; set; } public List<string> Items { get; set; } = new(); }

    [Fact]
    public async Task ConcurrentStrictReadsNeverSeeAHalfWrittenSave()
    {
        using var f = new CoreFixture();
        // Large enough (some 160 KB) that a non-atomic save would be read half-written.
        const int items = 4000;
        static Payload Make(int version) => new() { Version = version, Items = Enumerable.Range(0, items).Select(i => $"item-{version}-{i}-padding-padding-padding").ToList() };
        f.Manager.SaveUserConfiguration(User, "payload.json", Make(0));
        using var done = new CancellationTokenSource();
        var reads = 0;
        var savesStarted = false;
        // Handshakes instead of timing: the saves start only after a first read, and wait halfway
        // for a read that finished after they started, however slowly the pool schedules the reader.
        var firstRead = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var readDuringSaves = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var reader = Task.Run(() =>
        {
            while (!done.IsCancellationRequested)
            {
                // Checked before the read starts, so only a read that began once the saves had
                // started counts as one during them.
                var startedAfterSaves = Volatile.Read(ref savesStarted);
                // A torn read throws here (and would quarantine the user's valid file).
                var read = f.Manager.GetUserConfigurationStrict<Payload>(User, "payload.json");
                Assert.Equal(items, read.Items.Count);
                Assert.Equal($"item-{read.Version}-{items - 1}-padding-padding-padding", read.Items[^1]);
                Interlocked.Increment(ref reads);
                firstRead.TrySetResult();
                if (startedAfterSaves) readDuringSaves.TrySetResult();
            }
        });
        try
        {
            // WhenAny with the reader so a failing first read surfaces instead of hanging.
            await Task.WhenAny(firstRead.Task, reader);
            Volatile.Write(ref savesStarted, true);
            for (var version = 1; version <= 30 && !reader.IsCompleted; version++)
            {
                f.Manager.SaveUserConfiguration(User, "payload.json", Make(version));
                if (version == 15) await Task.WhenAny(readDuringSaves.Task, reader);
            }
        }
        finally
        {
            done.Cancel();
        }
        await reader;
        Assert.True(readDuringSaves.Task.IsCompleted);
        // The first read came before the saves and another began after them.
        Assert.True(Volatile.Read(ref reads) > 1);
        Assert.Empty(Directory.GetFiles(f.ConfigRoot, "*.corrupt-*", SearchOption.AllDirectories));
        Assert.Equal(30, f.Manager.GetUserConfigurationStrict<Payload>(User, "payload.json").Version);
    }

    [Fact]
    public void SaveSupportsJsonElementAndSubscriberFailuresDoNotLoseData()
    {
        using var f = new CoreFixture();
        string? notified = null;
        f.Manager.UserConfigurationSaved += (user, file) => { notified = user; throw new Exception("subscriber failure"); };
        using var document = System.Text.Json.JsonDocument.Parse("{\"Count\":42}");
        f.Manager.SaveUserConfiguration(Guid.Parse(User).ToString("D").ToUpperInvariant(), "settings.json", document.RootElement);
        Assert.Equal(User, notified);
        Assert.Equal(42, f.Manager.GetUserConfiguration<Counter>(User, "settings.json").Count);
    }

    [Fact]
    public void RawReadDistinguishesMissingEmptyAndStoredContent()
    {
        using var f = new CoreFixture();
        Assert.Null(f.Manager.TryReadUserConfigurationText(User, "settings.json"));
        f.Write(User, " \n");
        Assert.Equal("", f.Manager.TryReadUserConfigurationText(User, "settings.json"));
        f.Write(User, "{\"Count\":9}");
        Assert.Equal("{\"Count\":9}", f.Manager.TryReadUserConfigurationText(User, "settings.json"));
    }

    [Fact]
    public void CaseVariantMigrationKeepsNewerSettingsAndForensicCopyAndIsIdempotent()
    {
        using var f = new CoreFixture();
        var canonical = f.Write(User, "{\"Count\":1}");
        var variant = f.Write(Guid.Parse(User).ToString("D").ToUpperInvariant(), "{\"Count\":2}");
        File.SetLastWriteTimeUtc(canonical, new DateTime(2020, 1, 1));
        File.SetLastWriteTimeUtc(variant, new DateTime(2021, 1, 1));
        var migrated = new UserConfigurationManager(f.Paths.Object, f.Logger);
        Assert.Equal(2, migrated.GetUserConfiguration<Counter>(User, "settings.json").Count);
        Assert.Equal(new[] { User }, migrated.GetAllUserIds());
        var backups = Directory.GetDirectories(f.ConfigRoot, "*.migrated-*");
        Assert.Single(backups);
        var again = new UserConfigurationManager(f.Paths.Object, f.Logger);
        Assert.Equal(2, again.GetUserConfiguration<Counter>(User, "settings.json").Count);
        Assert.Equal(backups, Directory.GetDirectories(f.ConfigRoot, "*.migrated-*"));
    }

    // Linux keeps a folder in capitals and one in small letters apart. The second half of a move onto an existing folder
    // failed, and what had been in the first was under a name nothing reads.
    [Fact]
    public void AFolderInCapitalsBesideTheUsersOwnIsMergedIntoIt()
    {
        using var f = new CoreFixture();
        f.Write(User, "{\"Count\":1}");
        File.Move(f.Write(User.ToUpperInvariant(), "{\"Count\":7}"), Path.Combine(f.ConfigRoot, User.ToUpperInvariant(), "bookmark.json"));
        if (Directory.GetDirectories(f.ConfigRoot).Length == 1) return; // a file system that knows no difference

        var migrated = new UserConfigurationManager(f.Paths.Object, f.Logger);

        Assert.Equal(1, migrated.GetUserConfiguration<Counter>(User, "settings.json").Count);
        Assert.Equal(7, migrated.GetUserConfiguration<Counter>(User, "bookmark.json").Count);
        Assert.Empty(Directory.GetDirectories(f.ConfigRoot, "*.case-rename-*"));
        Assert.Single(Directory.GetDirectories(f.ConfigRoot, "*.migrated-*"));
    }

    // What an earlier version left that way comes back, and never over what the user has saved since.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void AFolderLeftHalfRenamedByAnEarlierVersionComesBack(bool ownFolder)
    {
        using var f = new CoreFixture();
        if (ownFolder) f.Write(User, "{\"Count\":1}");
        var left = User.ToUpperInvariant() + ".case-rename-20260101120000000-0123abcd";
        var old = f.Write(left, "{\"Count\":2}");
        File.SetLastWriteTimeUtc(old, new DateTime(2020, 1, 1));
        File.Copy(old, Path.Combine(f.ConfigRoot, left, "bookmark.json"));

        var migrated = new UserConfigurationManager(f.Paths.Object, f.Logger);

        Assert.Equal(ownFolder ? 1 : 2, migrated.GetUserConfiguration<Counter>(User, "settings.json").Count);
        Assert.Equal(2, migrated.GetUserConfiguration<Counter>(User, "bookmark.json").Count);
        Assert.Equal(new[] { User }, migrated.GetAllUserIds());
        Assert.Empty(Directory.GetDirectories(f.ConfigRoot, "*.case-rename-*"));
    }

    // As with a full disk: what could not be copied is not put away as merged.
    [Fact]
    public void AFolderThatCouldNotBeMergedWholeIsTriedAgainAtTheNextStart()
    {
        using var f = new CoreFixture();
        f.Write(User, "{\"Count\":1}");
        var hyphenated = Guid.Parse(User).ToString("D");
        var old = f.Write(hyphenated, "{\"Count\":2}");
        File.SetLastWriteTimeUtc(old, new DateTime(2020, 1, 1));
        File.Copy(old, Path.Combine(f.ConfigRoot, hyphenated, "bookmark.json"));
        var inTheWay = Directory.CreateDirectory(Path.Combine(f.ConfigRoot, User, "bookmark.json"));

        _ = new UserConfigurationManager(f.Paths.Object, f.Logger);

        Assert.True(File.Exists(Path.Combine(f.ConfigRoot, hyphenated, "bookmark.json")), "the old folder was put away");
        Assert.Empty(Directory.GetFiles(Path.Combine(f.ConfigRoot, User), "*.part-*"));
        inTheWay.Delete();

        var again = new UserConfigurationManager(f.Paths.Object, f.Logger);

        Assert.Equal(2, again.GetUserConfiguration<Counter>(User, "bookmark.json").Count);
        Assert.Equal(1, again.GetUserConfiguration<Counter>(User, "settings.json").Count);
        Assert.Single(Directory.GetDirectories(f.ConfigRoot, "*.migrated-*"));
    }

    // Every start tries again, so a backup of a file that was never replaced would come back each time.
    [Fact]
    public void AFileThatCouldNotBeReplacedLeavesNoBackupOfItself()
    {
        using var f = new CoreFixture();
        File.SetLastWriteTimeUtc(f.Write(User, "{\"Count\":1}"), new DateTime(2020, 1, 1));
        var hyphenated = Guid.Parse(User).ToString("D");
        var newer = f.Write(hyphenated, "{\"Count\":2}");
        using (File.Open(newer, FileMode.Open, FileAccess.Read, FileShare.None))
        {
            var held = new UserConfigurationManager(f.Paths.Object, f.Logger);

            Assert.Equal(1, held.GetUserConfiguration<Counter>(User, "settings.json").Count);
            Assert.Equal(["settings.json"], Directory.GetFiles(Path.Combine(f.ConfigRoot, User)).Select(Path.GetFileName));
        }

        var again = new UserConfigurationManager(f.Paths.Object, f.Logger);

        Assert.Equal(2, again.GetUserConfiguration<Counter>(User, "settings.json").Count);
        Assert.Single(Directory.GetFiles(Path.Combine(f.ConfigRoot, User), "settings.json.pre-case-merge-*"));
    }

    [Fact]
    public void LoggerEscapesLineBreaksToPreventForgedEntries()
    {
        using var f = new CoreFixture();
        f.Logger.Warning("untrusted\r\n[INFO] forged");
        // The file name carries the date; whichever file the line landed in, it is the only one.
        var lines = File.ReadAllLines(Assert.Single(Directory.GetFiles(f.Root, "*.log")));
        Assert.Single(lines);
        Assert.Contains("untrusted\\r\\n[INFO] forged", lines[0]);
    }
}
