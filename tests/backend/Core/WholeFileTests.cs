using System.Runtime.InteropServices;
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

    // The link leads to a drive that is away at the moment: with a file in the link's place, what is on the drive would never be used again.
    [Fact]
    public void ALinkWhoseFileIsAwayStaysALink()
    {
        if (OperatingSystem.IsWindows()) return;
        using var f = new CoreFixture();
        var link = Path.Combine(f.Root, "settings.xml");
        File.CreateSymbolicLink(link, Path.Combine(f.Root, "away", "settings.xml"));
        Assert.ThrowsAny<IOException>(() => WholeFile.ReplaceWithKeys(link, "new"u8.ToArray()));
        Assert.NotNull(new FileInfo(link).LinkTarget);
        Directory.CreateDirectory(Path.Combine(f.Root, "away"));
        WholeFile.ReplaceWithKeys(link, "new"u8.ToArray());
        Assert.NotNull(new FileInfo(link).LinkTarget);
        Assert.Equal("new", File.ReadAllText(Path.Combine(f.Root, "away", "settings.xml")));
    }

    // A folder has its name, so nothing takes that place, as with a mounted file that is read-only: the copy beside it is the only whole text there is.
    [Fact]
    public void ACopyThatCannotTakeItsPlaceStays()
    {
        using var f = new CoreFixture();
        var file = Path.Combine(f.Root, "settings.xml");
        Directory.CreateDirectory(file);
        File.WriteAllText(file + ".je-new", "whole");
        Assert.ThrowsAny<Exception>(() => WholeFile.PutLeftover(file, "whole"u8.ToArray()));
        Assert.Equal("whole"u8.ToArray(), WholeFile.Leftover(file));
        Directory.Delete(file);
        WholeFile.PutLeftover(file, "whole"u8.ToArray());
        Assert.Equal(("whole", null), (File.ReadAllText(file), WholeFile.Leftover(file)));
    }

    // Nobody can read the file with the keys who could not before, and an administrator who has made it read-only finds it as it was.
    [Fact]
    public void AFileWithKeysKeepsItsRights()
    {
        if (!OperatingSystem.IsLinux()) return; // Elsewhere nobody says whose group it is.
        using var f = new CoreFixture();
        var file = Path.Combine(f.Root, "settings.xml");
        WholeFile.ReplaceWithKeys(file, "first"u8.ToArray());
        const UnixFileMode Own = UnixFileMode.UserRead | UnixFileMode.UserWrite;
        Assert.Equal(Own, File.GetUnixFileMode(file));
        File.SetUnixFileMode(file, Own | UnixFileMode.GroupRead);
        WholeFile.ReplaceWithKeys(file, "second"u8.ToArray());
        Assert.Equal(Own | UnixFileMode.GroupRead, File.GetUnixFileMode(file));
        if (Environment.IsPrivilegedProcess) return;
        File.SetUnixFileMode(file, UnixFileMode.UserRead);
        Assert.Throws<UnauthorizedAccessException>(() => WholeFile.ReplaceWithKeys(file, "third"u8.ToArray()));
        Assert.Equal("second", File.ReadAllText(file));
    }

    // Who may read a file besides its owner and its group, as "setfacl -m u:33:r" writes it: the owner everything, account 33 reading, the group and the others nothing.
    private static readonly byte[] For33 = [2, 0, 0, 0, .. Entry(1, 6), .. Entry(2, 4, 33), .. Entry(4, 0), .. Entry(16, 4), .. Entry(32, 0)];

    private static byte[] Entry(ushort whom, ushort rights, uint number = uint.MaxValue) => [.. BitConverter.GetBytes(whom), .. BitConverter.GetBytes(rights), .. BitConverter.GetBytes(number)];

    [DllImport("libc", EntryPoint = "setxattr")]
    private static extern int SetList(string path, string name, byte[] value, nint size, int flags);

    [DllImport("libc", EntryPoint = "getxattr")]
    private static extern nint GetList(string path, string name, byte[] value, nint size);

    private static byte[] ListOf(string path)
    {
        var list = new byte[1024];
        return list[..(int)Math.Max(0, GetList(path, "system.posix_acl_access", list, list.Length))];
    }

    // The group's rights are the most anybody on the list has then: taken over without the list, they let the group itself read the keys.
    [Fact]
    public void AFileWithKeysKeepsTheListOfThoseWhoMayReadIt()
    {
        if (!OperatingSystem.IsLinux()) return;
        using var f = new CoreFixture();
        var file = Path.Combine(f.Root, "settings.xml");
        WholeFile.ReplaceWithKeys(file, "first"u8.ToArray());
        if (SetList(file, "system.posix_acl_access", For33, For33.Length, 0) != 0) return; // A drive without such lists.
        using var before = new StreamReader(new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete));
        WholeFile.ReplaceWithKeys(file, "second"u8.ToArray());
        Assert.Equal(For33, ListOf(file));
        Assert.Equal(UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.GroupRead, File.GetUnixFileMode(file));
        Assert.Equal(("first", "second"), (before.ReadToEnd(), File.ReadAllText(file))); // another file in its place
    }

    // A folder can have a list for every new file in it. The one beside the settings is new, and takes their place.
    [Fact]
    public void AFileWithKeysGetsNoListFromItsFolder()
    {
        if (!OperatingSystem.IsLinux()) return;
        using var f = new CoreFixture();
        var file = Path.Combine(f.Root, "settings.xml");
        WholeFile.ReplaceWithKeys(file, "first"u8.ToArray());
        const UnixFileMode Rights = UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.GroupRead;
        File.SetUnixFileMode(file, Rights);
        if (SetList(f.Root, "system.posix_acl_default", For33, For33.Length, 0) != 0) return;
        WholeFile.ReplaceWithKeys(file, "second"u8.ToArray());
        Assert.Empty(ListOf(file));
        Assert.Equal(Rights, File.GetUnixFileMode(file));
        Assert.Equal("second", File.ReadAllText(file));
    }

    /// <summary>
    /// An old container tool refuses the question, macOS is not asked, and a container that does not know the owner of a file
    /// from outside says 65534 for each of them. Root's new file would take such a file from its owner. For other accounts the
    /// file they may write is their own, as a rule.
    /// </summary>
    [Theory]
    [InlineData(null, 0u, true, false)]
    [InlineData(null, null, true, false)]
    [InlineData(null, null, false, true)]
    [InlineData(65534u, 0u, true, false)]
    [InlineData(65534u, 1000u, false, false)]
    [InlineData(65534u, 65534u, false, true)]
    [InlineData(1000u, 0u, true, true)]
    public void AFileOfSomebodyUnknownIsNotSwapped(uint? old, uint? made, bool isRoot, bool isKnown)
    {
        static (uint, uint)? Whose(uint? account) => account is { } number ? (number, number) : null;
        Assert.Equal(isKnown, FileOwner.IsKnown(Whose(old), Whose(made), isRoot));
        if (old is { } user && made is { } own) Assert.Equal(isKnown, FileOwner.IsKnown((own, user), (own, own), isRoot)); // the same for the group
    }
}
