using System.Globalization;
using Jellyfin.Plugin.JellyfinEnhanced;
using Microsoft.Extensions.Logging.Abstractions;

namespace JE.Tests;

/// <summary>JE's own log files: a server that runs for months keeps three days of them, whatever language its people read.</summary>
public class LoggerTests
{
    private static string[] Days(CoreFixture f) => [.. Directory.GetFiles(f.Root, "JellyfinEnhanced_*.log").Select(Path.GetFileNameWithoutExtension).Select(name => name![17..]).Order()];

    [Fact]
    public void OldFilesGoWhileTheServerRuns()
    {
        using var f = new CoreFixture();
        // Noon where the computer is: the log goes by the local day.
        var clock = new VirtualClock(new DateTimeOffset(new DateTime(2030, 5, 1, 12, 0, 0, DateTimeKind.Local)).ToUniversalTime());
        var logger = new Logger(f.Paths.Object, NullLoggerFactory.Instance) { Clock = clock };
        for (var day = 0; day < 10; day++)
        {
            logger.Info($"day {day}");
            clock.Advance(TimeSpan.FromDays(1));
        }

        Assert.Equal(["2030-05-07", "2030-05-08", "2030-05-09", "2030-05-10"], Days(f));
        Assert.Contains("day 9", File.ReadAllText(Path.Combine(f.Root, "JellyfinEnhanced_2030-05-10.log")));
    }

    // The line that takes the old files away is written like every other, and each day has a file of its own to fill.
    [Fact]
    public void TheFirstLineOfANewDayHasNoKeyInIt()
    {
        using var f = new CoreFixture();
        var clock = new VirtualClock(new DateTimeOffset(new DateTime(2030, 5, 1, 12, 0, 0, DateTimeKind.Local)).ToUniversalTime());
        var logger = new Logger(f.Paths.Object, NullLoggerFactory.Instance) { Clock = clock, MostFileBytes = 150 };
        for (var day = 0; day < 6; day++)
        {
            logger.Info("GET http://sonarr:8989/queue?apikey=0123abcd\nfailed");
            logger.Info(new string('x', 200));
            logger.Info("too much");
            clock.Advance(TimeSpan.FromDays(1));
        }

        Assert.Equal(["2030-05-03", "2030-05-04", "2030-05-05", "2030-05-06"], Days(f));
        Assert.All(Directory.GetFiles(f.Root, "JellyfinEnhanced_*.log"), path =>
        {
            var lines = File.ReadAllLines(path);
            Assert.Equal(3, lines.Length);
            Assert.EndsWith("queue?apikey=***\\nfailed", lines[0]);
            Assert.Equal(Logger.FileIsFull, lines[2]);
        });
    }

    // Copied or restored files are as young as the copy; the day is in the name.
    [Fact]
    public void AFileIsAsOldAsItsNameSays()
    {
        using var f = new CoreFixture();
        File.WriteAllText(Path.Combine(f.Root, "JellyfinEnhanced_2001-01-01.log"), "old");
        File.WriteAllText(Path.Combine(f.Root, "JellyfinEnhanced_notes.log"), "somebody's own");
        _ = new Logger(f.Paths.Object, NullLoggerFactory.Instance);
        Assert.Equal(["notes"], Days(f));
    }

    // A request runs in its browser's language. Thai counts the years from 543 earlier, Persian from 621 later.
    [Theory]
    [InlineData("th-TH")]
    [InlineData("fa-IR")]
    public void TheDayIsWrittenInOneCalendarWhateverTheBrowserSpeaks(string language)
    {
        using var f = new CoreFixture();
        // What an older version wrote for the same browser, long ago and today.
        foreach (var (name, written) in new[] { ("2569-01-02", DateTime.Now.AddDays(-20)), ("1405-01-02", DateTime.Now.AddDays(-20)), ("2569-12-24", DateTime.Now), ("1405-10-03", DateTime.Now) })
        {
            File.WriteAllText(Path.Combine(f.Root, $"JellyfinEnhanced_{name}.log"), "older");
            File.SetLastWriteTime(Path.Combine(f.Root, $"JellyfinEnhanced_{name}.log"), written);
        }

        var before = CultureInfo.CurrentCulture;
        CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo(language);
        try
        {
            var logger = new Logger(f.Paths.Object, NullLoggerFactory.Instance);
            Assert.Equal(["1405-10-03", "2569-12-24"], Days(f));
            logger.Info("saved");
            var today = DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            Assert.Contains(today, Days(f));
            Assert.StartsWith($"[{today} ", File.ReadAllText(logger.CurrentLogFilePath));
        }
        finally
        {
            CultureInfo.CurrentCulture = before;
        }
    }
}
