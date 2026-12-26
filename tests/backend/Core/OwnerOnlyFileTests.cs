using Jellyfin.Plugin.JellyfinEnhanced.Features.Catchup.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence;

namespace JE.Tests;

/// <summary>Files with keys or with what somebody did are for Jellyfin's own account, not for every account of the machine.</summary>
public class OwnerOnlyFileTests
{
    private const UnixFileMode Owner = UnixFileMode.UserRead | UnixFileMode.UserWrite;
    private const UnixFileMode Everyone = Owner | UnixFileMode.GroupRead | UnixFileMode.OtherRead;
    private static readonly string User = new('a', 32);

    private static string Old(string path)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, "{}");
        if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(path, Everyone);
        return path;
    }

    private static void AssertOwnerOnly(string path)
    {
        if (!OperatingSystem.IsWindows()) Assert.True(File.GetUnixFileMode(path) == Owner, $"{Path.GetFileName(path)}: {File.GetUnixFileMode(path)}");
    }

    [Fact]
    public void WhatIsWrittenAboutPeopleIsForJellyfinsAccountOnly()
    {
        using var f = new CoreFixture();
        f.Manager.SaveUserConfiguration(User, "bookmark.json", new { Bookmarks = new Dictionary<string, string>() });
        f.Manager.UpsertReview(User, "movie", "603", "Good", 4, "2026-12-24T00:00:00Z");
        f.Manager.RecordActivity(User, new string('b', 32), "watched", "2026-12-24T00:00:00Z");
        var log = new CatchUpLogService(f.Paths.Object, f.Logger);
        log.Append(new CatchUpEvent { UserId = User, Action = "watched" });

        var written = Directory.GetFiles(f.Root, "*", SearchOption.AllDirectories);
        foreach (var name in new[] { "bookmark.json", "reviews.json", "activity.json", "catchup-log.jsonl" }) Assert.Contains(written, path => Path.GetFileName(path) == name);
        // JE's log keeps the rights of Jellyfin's own log, beside which it lies: administrators read both.
        Assert.All(written.Where(path => !path.EndsWith(".log", StringComparison.Ordinal)), AssertOwnerOnly);
    }

    /// <summary>Written again and again, a file stays as closed as it was made, and one from an earlier version gets closed.</summary>
    [Fact]
    public void AFileFromAnEarlierVersionIsClosedWithTheNextChange()
    {
        using var f = new CoreFixture();
        var path = Old(Path.Combine(f.ConfigRoot, User, "bookmark.json"));
        f.Manager.SaveUserConfiguration(User, "bookmark.json", new { Bookmarks = new Dictionary<string, string> { ["a"] = "b" } });

        AssertOwnerOnly(path);
    }

    [Fact]
    public void FilesOfEarlierVersionsAreClosedAsJellyfinStartsAndOthersAreLeftAlone()
    {
        using var f = new CoreFixture();
        var closed = new[]
        {
            Path.Combine(f.ConfigRoot, User, "settings.json"),
            Path.Combine(f.ConfigRoot, User + ".migrated-20260101", "hidden-content.json"),
            Path.Combine(f.ConfigRoot, "reviews.json"),
            Path.Combine(f.ConfigRoot, "activity.json"),
            Path.Combine(f.ConfigRoot, "catchup-log.jsonl"),
            Path.Combine(f.ConfigRoot, "catchup-log.1.jsonl"),
            Path.Combine(f.ConfigRoot, "maintenance-state.json"),
        }.Select(Old).ToArray();
        var open = new[] { Path.Combine(f.ConfigRoot, "custom_branding", "icon-transparent.png"), Path.Combine(f.ConfigRoot, "awards-cache.json") }.Select(Old).ToArray();

        f.Manager.KeepFilesFromOtherAccounts();

        Assert.All(closed, AssertOwnerOnly);
        if (!OperatingSystem.IsWindows()) Assert.All(open, path => Assert.Equal(Everyone, File.GetUnixFileMode(path)));
    }

    [Fact]
    public void AFileThatIsGoneIsNoReasonToStop()
    {
        string? problem = null;
        OwnerOnlyFile.Tighten(Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N")), message => problem = message);
        OwnerOnlyFile.TightenAll(Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N")), "*");

        Assert.Equal(OperatingSystem.IsWindows(), problem == null);
    }
}
