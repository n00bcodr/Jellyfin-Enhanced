using System.Runtime.CompilerServices;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Catchup.Services;

namespace JE.Tests.Features.Catchup;

/// <summary>What administrators read of the Catch Up log: up to 10 MB, asked for again with every filter.</summary>
public class CatchUpLogTests
{
    private static CatchUpEvent Swipe(string user, string title) => new() { Ts = "2026-12-24T10:00:00Z", UserId = user, User = user, Type = "swipe", Action = "watched", ItemId = title, ItemName = title };

    [Fact]
    public void TheLogIsParsedOnceUntilItChanges()
    {
        using var f = new CoreFixture();
        using var log = new CatchUpLogService(f.Paths.Object, f.Logger);
        Assert.Empty(log.ReadAll());
        log.Append(Swipe("alice", "One"));
        log.Append(Swipe("bob", "Two"));

        var first = log.ReadAll();
        Assert.Equal(["One", "Two"], first.Select(e => e.ItemName));
        Assert.Same(first, log.ReadAll());

        log.Append(Swipe("alice", "Three"));
        var second = log.ReadAll();
        Assert.Equal(["One", "Two", "Three"], second.Select(e => e.ItemName));
        Assert.Same(second, log.ReadAll());
        // Who still reads the earlier answer does not see it change.
        Assert.Equal(2, first.Count);
    }

    [Fact]
    public void AnOlderFileComesFirstABrokenLineIsSkippedAndAnEditOnDiskCounts()
    {
        using var f = new CoreFixture();
        using var log = new CatchUpLogService(f.Paths.Object, f.Logger);
        log.Append(Swipe("alice", "Newer"));
        var live = Path.Combine(f.ConfigRoot, "catchup-log.jsonl");
        File.WriteAllText(Path.Combine(f.ConfigRoot, "catchup-log.1.jsonl"), "{\"ts\":\"2026-12-24T09:00:00Z\",\"user\":\"alice\",\"itemName\":\"Older\"}\n{broken\n\n");
        Assert.Equal(["Older", "Newer"], log.ReadAll().Select(e => e.ItemName));

        File.WriteAllText(live, "\uFEFF{\"ts\":\"2026-12-24T09:00:00Z\",\"user\":\"alice\",\"itemName\":\"Edited by hand\"}\r\n");
        Assert.Equal(["Older", "Edited by hand"], log.ReadAll().Select(e => e.ItemName));

        File.Delete(live);
        Assert.Equal(["Older"], log.ReadAll().Select(e => e.ItemName));
    }

    // The first event of the list, which is another object once its file was parsed again. Nothing of the caller keeps the list.
    [MethodImpl(MethodImplOptions.NoInlining)]
    private static CatchUpEvent FirstOf(CatchUpLogService log) => log.ReadAll()[0];

    [Fact]
    public void AnOpenPanelHasTheLogParsedOnceWhateverTheServerDoesWithItsMemoryAndAMinuteLaterItIsGone()
    {
        using var f = new CoreFixture();
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        using var log = new CatchUpLogService(f.Paths.Object, f.Logger, clock);
        log.Append(Swipe("alice", "One"));

        var first = FirstOf(log);
        for (var asked = 0; asked < 10; asked++)
        {
            GC.Collect();
            clock.Advance(TimeSpan.FromSeconds(10));
            Assert.Same(first, FirstOf(log));
        }

        clock.Advance(CatchUpLogService.KeepFor);
        Assert.Empty(clock.Due);
        Assert.NotSame(first, FirstOf(log));
    }

    [Fact]
    public void ASwipeHasOnlyTheFileItIsInParsedAgain()
    {
        using var f = new CoreFixture();
        using var log = new CatchUpLogService(f.Paths.Object, f.Logger);
        File.WriteAllText(Path.Combine(f.ConfigRoot, "catchup-log.1.jsonl"), "{\"ts\":\"2026-12-24T09:00:00Z\",\"user\":\"alice\",\"itemName\":\"Older\"}\n");
        log.Append(Swipe("alice", "One"));
        var before = log.ReadAll();

        log.Append(Swipe("alice", "Two"));
        var after = log.ReadAll();

        Assert.Equal(["Older", "One", "Two"], after.Select(e => e.ItemName));
        Assert.Same(before[0], after[0]);
        Assert.NotSame(before[1], after[1]);
    }

    [Fact]
    public void ASwipeIsSeenWhenTheLogIsALinkToAnotherDisk()
    {
        using var f = new CoreFixture();
        using var log = new CatchUpLogService(f.Paths.Object, f.Logger);
        var elsewhere = Path.Combine(f.ConfigRoot, "moved.jsonl");
        File.WriteAllText(elsewhere, string.Empty);
        File.CreateSymbolicLink(Path.Combine(f.ConfigRoot, "catchup-log.jsonl"), elsewhere);
        log.Append(Swipe("alice", "One"));
        Assert.Single(log.ReadAll());

        log.Append(Swipe("alice", "Two"));
        Assert.Equal(["One", "Two"], log.ReadAll().Select(e => e.ItemName));
    }

    // A line, then blank ones, so that no test has to read megabytes of swipes.
    private static string Swiped(string title, int blankMegabytes = 0) => $"{{\"ts\":\"2026-12-24T09:00:00Z\",\"user\":\"alice\",\"type\":\"swipe\",\"itemName\":\"{title}\"}}\n" + new string('\n', blankMegabytes * 1024 * 1024);

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public void AFullLogIsMovedAsideAlsoBehindALinkWhichStays(bool isLink, bool olderIsLink)
    {
        using var f = new CoreFixture();
        using var log = new CatchUpLogService(f.Paths.Object, f.Logger);
        var elsewhere = Directory.CreateDirectory(Path.Combine(f.ConfigRoot, "elsewhere")).FullName;
        string Place(string name, bool link)
        {
            var path = Path.Combine(f.ConfigRoot, name);
            return link ? File.CreateSymbolicLink(path, Path.Combine(elsewhere, name)).LinkTarget! : path;
        }

        var (live, older) = (Place("catchup-log.jsonl", isLink), Place("catchup-log.1.jsonl", olderIsLink));
        File.WriteAllText(live, Swiped("Older", 5));

        log.Append(Swipe("alice", "One"));
        log.Append(Swipe("alice", "Two"));

        Assert.Equal(["Older", "One", "Two"], log.ReadAll().Select(e => e.ItemName));
        Assert.Equal(2, File.ReadAllLines(live).Length);
        Assert.True(new FileInfo(older).Length > 5 * 1024 * 1024);
        Assert.Equal((isLink ? 1 : 0) + (olderIsLink ? 1 : 0), new DirectoryInfo(f.ConfigRoot).GetFiles("catchup-log*").Count(file => file.LinkTarget != null));
        if (isLink && !OperatingSystem.IsWindows()) Assert.Equal(UnixFileMode.UserRead | UnixFileMode.UserWrite, File.GetUnixFileMode(older));
    }

    [Fact]
    public void ASwipeIsKeptWhenTheLinkLeadsToNoFileYet()
    {
        using var f = new CoreFixture();
        using var log = new CatchUpLogService(f.Paths.Object, f.Logger);
        File.CreateSymbolicLink(Path.Combine(f.ConfigRoot, "catchup-log.jsonl"), Path.Combine(f.ConfigRoot, "moved.jsonl"));
        log.Append(Swipe("alice", "One"));
        Assert.Equal(["One"], log.ReadAll().Select(e => e.ItemName));
    }

    /// <param name="noRoom">The disk of the older file is full; else that file cannot be opened at all.</param>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ASwipeIsKeptWhenTheFullLogCannotBeMovedAsideWhichIsNotTriedWithEverySwipe(bool noRoom)
    {
        if (noRoom && !OperatingSystem.IsLinux()) return;
        using var f = new CoreFixture();
        using var log = new CatchUpLogService(f.Paths.Object, f.Logger);
        var (elsewhere, older) = (Path.Combine(f.ConfigRoot, "moved.jsonl"), Path.Combine(f.ConfigRoot, "catchup-log.1.jsonl"));
        File.CreateSymbolicLink(Path.Combine(f.ConfigRoot, "catchup-log.jsonl"), elsewhere);
        File.WriteAllText(elsewhere, Swiped("One", 5));
        if (noRoom) File.CreateSymbolicLink(older, "/dev/full");
        else Directory.CreateDirectory(older);
        log.Append(Swipe("alice", "Two"));
        Assert.Equal(["One", "Two"], log.ReadAll().Select(e => e.ItemName));

        // There is room again, and still the next swipe does not copy 5 MB; one does when the log has grown on.
        if (noRoom) File.Delete(older);
        else Directory.Delete(older);
        log.Append(Swipe("alice", "Three"));
        Assert.False(File.Exists(older));
        File.AppendAllText(elsewhere, Swiped("Four", 1));
        log.Append(Swipe("alice", "Five"));
        Assert.Single(File.ReadAllLines(elsewhere));
        Assert.Equal(["One", "Two", "Three", "Four", "Five"], log.ReadAll().Select(e => e.ItemName));
    }

    [Fact]
    public void OfALogThatGrewFarTooLargeOnlyTheNewestPartIsMovedAside()
    {
        using var f = new CoreFixture();
        using var log = new CatchUpLogService(f.Paths.Object, f.Logger);
        var elsewhere = Path.Combine(f.ConfigRoot, "moved.jsonl");
        File.WriteAllText(elsewhere, Swiped("Oldest", 6) + Swiped("Older", 6));
        File.CreateSymbolicLink(Path.Combine(f.ConfigRoot, "catchup-log.jsonl"), elsewhere);
        log.Append(Swipe("alice", "One"));

        Assert.Equal(["Older", "One"], log.ReadAll().Select(e => e.ItemName));
        Assert.Equal(10 * 1024 * 1024, new FileInfo(Path.Combine(f.ConfigRoot, "catchup-log.1.jsonl")).Length);
    }
}
