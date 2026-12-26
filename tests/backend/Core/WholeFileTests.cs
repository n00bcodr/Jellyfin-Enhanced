using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence;

namespace JE.Tests;

/// <summary>Jellyfin's start page, when JE puts its script into it: nobody gets half a page.</summary>
public class WholeFileTests
{
    private static string Page(CoreFixture f, string text = "old")
    {
        var folder = Directory.CreateDirectory(Path.Combine(f.Root, "web")).FullName;
        var page = Path.Combine(folder, "index.html");
        File.WriteAllText(page, text);
        if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(page, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.GroupRead | UnixFileMode.OtherRead);
        return page;
    }

    [Fact]
    public async Task AReaderGetsTheOldOrTheNewPageNeverAPart()
    {
        using var f = new CoreFixture();
        string[] pages = [new string('a', 400_000), new string('b', 300_000)];
        var page = Page(f, pages[0]);
        using var done = new CancellationTokenSource();
        var writer = Task.Run(() =>
        {
            try
            {
                for (var i = 0; i < 50; i++) WholeFile.Replace(page, pages[i % 2]);
            }
            finally
            {
                done.Cancel();
            }
        });
        while (!done.IsCancellationRequested)
        {
            using var reader = new StreamReader(new FileStream(page, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete));
            var read = await reader.ReadToEndAsync();
            Assert.True(pages.Contains(read), $"{read.Length} characters");
        }

        await writer;
        Assert.Equal([page], Directory.GetFiles(Path.GetDirectoryName(page)!));
    }

    [Fact]
    public void ThePageKeepsItsRightsAndALinkToItStaysALink()
    {
        if (OperatingSystem.IsWindows()) return;
        using var f = new CoreFixture();
        var page = Page(f);
        const UnixFileMode Rights = UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.GroupRead | UnixFileMode.GroupWrite | UnixFileMode.OtherRead;
        File.SetUnixFileMode(page, Rights);
        var link = Path.Combine(f.Root, "link.html");
        File.CreateSymbolicLink(link, page);
        WholeFile.Replace(link, "new");
        Assert.Equal("new", File.ReadAllText(page));
        Assert.Equal(Rights, File.GetUnixFileMode(page));
        Assert.Equal(page, new FileInfo(link).LinkTarget);
    }

    // /dev/full takes a file's name and then has no room for its text.
    [Fact]
    public void WithoutRoomTheOldPageStays()
    {
        if (!OperatingSystem.IsLinux()) return;
        using var f = new CoreFixture();
        var page = Page(f);
        File.CreateSymbolicLink(page + ".je-new", "/dev/full");
        Assert.True(WholeFile.IsNoRoom(Assert.ThrowsAny<IOException>(() => WholeFile.Replace(page, new string('n', 100_000)))));
        Assert.Equal("old", File.ReadAllText(page));
        Assert.Equal([page], Directory.GetFiles(Path.GetDirectoryName(page)!));
        Assert.True(WholeFile.IsNoRoom(new IOException("Disk quota exceeded", 122)));
        Assert.False(WholeFile.IsNoRoom(new IOException("Read-only file system", 30)));
    }

    // Its new owner would be Jellyfin's account, and the group that may read it, a web server's perhaps, would lose it.
    [Fact]
    public void APageForAGroupIsWrittenInItsPlace()
    {
        if (OperatingSystem.IsWindows()) return;
        using var f = new CoreFixture();
        var page = Page(f);
        File.SetUnixFileMode(page, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.GroupRead);
        using var before = new StreamReader(new FileStream(page, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete));
        WholeFile.Replace(page, "new");
        Assert.Equal("new", before.ReadToEnd()); // the same file
    }

    // A server that may write the page but not add a file beside it, as many are set up.
    [Fact]
    public void APageInAFolderThatMayNotChangeIsWrittenAllTheSame()
    {
        using var f = new CoreFixture();
        var page = Page(f);
        Directory.CreateDirectory(page + ".je-new");
        WholeFile.Replace(page, "new");
        Assert.Equal("new", File.ReadAllText(page));
    }
}
