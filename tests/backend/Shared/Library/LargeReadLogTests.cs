using System.Data.Common;
using System.Diagnostics;

using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Logging;
using Moq;

namespace JE.Tests.Shared.Library;

// A database read of JE that returns far more rows than it has titles is one line in the log, not a guess from the memory used.
[Collection("Plugin singleton")]
public sealed class LargeReadLogTests : IDisposable
{
    private readonly CoreFixture _core = new();
    private readonly VirtualClock _clock = new(DateTimeOffset.UnixEpoch);
    private readonly DiagnosticListener _database = new("Microsoft.EntityFrameworkCore");
    private readonly Mock<ILibraryManager> _library = new();
    private int _reads;

    public LargeReadLogTests()
    {
        LargeReadLog.Reset();
        LargeReadLog.Clock = _clock;
        LargeReadLog.Start(_core.Logger);
    }

    public void Dispose()
    {
        LargeReadLog.Clock = TimeProvider.System;
        LargeReadLog.Reset();
        _database.Dispose();
        _core.Dispose();
    }

    private string[] Lines => Directory.EnumerateFiles(_core.Root, "*.log").SelectMany(path =>
    {
        using var reader = new StreamReader(new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite));
        return reader.ReadToEnd().Split('\n');
    }).Where(line => line.Contains("rows in", StringComparison.Ordinal)).ToArray();

    /// <summary>What the database layer announces for a list read to its end: the statement was answered, then its rows were read.</summary>
    private void Read(int rows, string table = "BaseItems")
    {
        _reads++;
        var id = Guid.NewGuid();
        var command = new Mock<DbCommand>();
        command.SetupGet(c => c.CommandText).Returns($"SELECT \"b\".\"Id\", 'Secret title', '{id}' FROM \"{table}\" AS \"b\" WHERE \"b\".\"UserId\" = 'someone'");
        void Say(EventId name, object data)
        {
            if (_database.IsEnabled(name.Name!)) _database.Write(name.Name!, data);
        }

        Say(RelationalEventId.CommandExecuted, new CommandExecutedEventData(null!, null!, null!, command.Object, "", null, DbCommandMethod.ExecuteReader, id, Guid.Empty, null, false, false, default, TimeSpan.FromSeconds(61), CommandSource.LinqQuery));
        Say(RelationalEventId.DataReaderDisposing, new DataReaderDisposingEventData(null!, null!, command.Object, null!, null, id, Guid.Empty, -1, rows + 1, default, TimeSpan.FromSeconds(1.5)));
    }

    /// <summary>A read by JE itself: one of its own reads over the library, which asks the database.</summary>
    private void OwnRead(int rows, string table = "BaseItems")
    {
        _library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Callback(() => Read(rows, table)).Returns([]);
        Assert.Empty(_library.Object.ReadInPages([Guid.NewGuid()]));
    }

    [Fact]
    public void OneLineSaysWhatWasReadHowManyRowsAndHowLongAndNothingElse()
    {
        OwnRead(200_000);
        Assert.Empty(Lines);

        OwnRead(1_131_452);
        var line = Assert.Single(Lines);
        Assert.Contains("[WARN", line);
        Assert.Contains("1,131,452 rows in 62.5 s", line);
        Assert.Contains("LibraryReads.ReadPages", line);
        Assert.Contains("(table BaseItems)", line);
        foreach (var own in new[] { "Secret", "someone", "SELECT", "MoveNext", "<" + "ReadPages" }) Assert.DoesNotContain(own, line);
        Assert.Equal(2, _reads);
    }

    [Fact]
    public void TheSameKindOfReadIsReportedOnceAnHour()
    {
        OwnRead(300_000);
        OwnRead(400_000);
        _clock.Advance(LargeReadLog.Repeat - TimeSpan.FromSeconds(1));
        OwnRead(500_000);
        Assert.Single(Lines);

        // Another kind of read is news at once.
        OwnRead(300_000, "UserData");
        Assert.Equal(2, Lines.Length);

        _clock.Advance(TimeSpan.FromSeconds(1));
        OwnRead(600_000);
        Assert.Equal(3, Lines.Length);
        Assert.Contains("600,000 rows", Lines[^1]);
    }

    [Fact]
    public void ReadsOfJellyfinItselfAreNotReportedNotEvenInsideAFilterOfJe()
    {
        Read(1_000_000);

        // JE's filters stand around Jellyfin's answers: JE is on the stack, with the web framework between it and the read.
        IEnumerable<Guid> AnswerOfJellyfin()
        {
            new ApplicationBuilder(Mock.Of<IServiceProvider>()).Use((RequestDelegate next) => { Read(1_000_000); return next; }).Build();
            yield break;
        }

        Assert.Empty(_library.Object.ReadInPages(AnswerOfJellyfin()));
        Assert.Equal(2, _reads);
        Assert.Empty(Lines);
    }

    [Fact]
    public void TheEndlessStatementsBesideItAreNotLookedAt()
    {
        Assert.False(_database.IsEnabled(RelationalEventId.CommandExecuting.Name!));
        Assert.False(_database.IsEnabled(RelationalEventId.ConnectionOpened.Name!));
        Assert.True(_database.IsEnabled(RelationalEventId.DataReaderDisposing.Name!));
    }
}
