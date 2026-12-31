using System.Globalization;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Catchup;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Catchup.Services;
using JE.Tests.Features.SpoilerGuard;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.Catchup;

/// <summary>What a swipe on the Catch Up page writes to the log (catchup-log.jsonl), and what the administrator's page makes of it.</summary>
[Collection("Plugin singleton")]
public class CatchUpSwipeTests
{
    private sealed class Lab : IDisposable
    {
        public ApiPluginFixture Plugin { get; } = new();
        public User Alice { get; } = new("alice", "default", "default") { Id = Guid.NewGuid() };
        public CatchUpLogService Log { get; }
        private readonly Mock<IUserManager> _users = new();

        public Lab()
        {
            Plugin.Plugin.Configuration.CatchUpEnabled = Plugin.Plugin.Configuration.CatchUpLogEnabled = true;
            _users.Setup(u => u.GetUserById(Alice.Id)).Returns(Alice);
            _users.Setup(u => u.GetUserById(Guid.Empty)).Throws(new ArgumentException("Guid can't be empty"));
            Log = new CatchUpLogService(Plugin.Core.Paths.Object, Plugin.Core.Logger);
        }

        public void Swipe(string action, Guid item, string? undoOf = null) => Assert.IsType<NoContentResult>(Controller(false).PostEvent(new() { Type = "swipe", Action = action, ItemId = item, UndoOf = undoOf, Ok = true }));

        public CatchUpSummary Summary() => Controller(true).GetSummary().Value!;

        public CatchUpEventsResponse Feed(string? user = null) => Controller(true).GetEvents(user, null, null, null).Value!;

        public void AddLine(object line) => File.AppendAllText(Path.Combine(Plugin.Core.ConfigRoot, "catchup-log.jsonl"), JsonSerializer.Serialize(line) + "\n");

        public JeCatchupController Controller(bool admin, Guid? caller = null)
        {
            var controller = (JeCatchupController)ApiAssetTests.Controller(typeof(JeCatchupController), Plugin.Core, Log, _users.Object, Mock.Of<ILibraryManager>());
            controller.HttpContext.User = PrivacyPolicyTests.Principal(caller ?? Alice.Id, admin);
            return controller;
        }

        public void Dispose()
        {
            Log.Dispose();
            Plugin.Dispose();
        }
    }

    [Theory]
    [InlineData("th-TH")]
    [InlineData("fa-IR")]
    [InlineData("ar-SA")]
    public void TheDayOfASwipeIsTheSameForEveryLanguageOfTheBrowser(string language)
    {
        using var lab = new Lab();
        var before = DateTimeOffset.UtcNow.AddSeconds(-1);
        using (new InCulture(language)) lab.Swipe("watched", Guid.NewGuid());
        var at = DateTimeOffset.Parse(Assert.Single(lab.Log.ReadAll()).Ts, CultureInfo.InvariantCulture);
        Assert.InRange(at, before, DateTimeOffset.UtcNow);
    }

    // An API key has the empty id: nobody swiped.
    [Fact]
    public void ASwipeSentWithAnApiKeyIsRefusedAndNotWritten()
    {
        using var lab = new Lab();
        Assert.IsType<UnauthorizedResult>(lab.Controller(true, Guid.Empty).PostEvent(new() { Type = "swipe", Action = "watched", ItemId = Guid.NewGuid(), Ok = true }));
        Assert.Empty(lab.Log.ReadAll());
    }

    [Fact]
    public void AUserWhoWasRenamedStaysOneRowUnderTheNewName()
    {
        using var lab = new Lab();
        Guid kept = Guid.NewGuid(), undone = Guid.NewGuid();
        lab.Swipe("watched", kept);
        lab.Swipe("watched", undone);
        lab.Alice.Username = "alicia";
        lab.Swipe("undo", undone, "watched");

        var summary = lab.Summary();

        var row = Assert.Single(summary.Users);
        Assert.Equal(("alicia", 1), (row.User, row.Watched));
        var top = Assert.Single(summary.TopWatched);
        Assert.Equal(kept.ToString("N"), top.ItemId);
        Assert.Equal(["alicia"], top.Users);

        // The other tab: one name to choose, with everything from before the renaming.
        Assert.Equal(["alicia"], lab.Feed().Users);
        Assert.Equal(["undo", "watched", "watched"], lab.Feed("Alicia").Events.Select(e => e.Action));
        Assert.Empty(lab.Feed("alice").Events);
    }

    [Fact]
    public void ANameThatIsMissingInTheNewestLineIsTakenFromAnOlderOne()
    {
        using var lab = new Lab();
        lab.Swipe("watched", Guid.NewGuid());
        lab.AddLine(new { ts = "2026-12-24T00:00:00Z", userId = lab.Alice.Id.ToString("N"), user = (string?)null, type = "swipe", action = "watched", itemId = "x" });

        var row = Assert.Single(lab.Summary().Users);
        Assert.Equal(("alice", 2), (row.User, row.Watched));
        // An empty name in the list would be the choice "All users".
        Assert.Equal(["alice"], lab.Feed().Users);
        Assert.Equal(2, lab.Feed("alice").Events.Count);
    }

    // Until the time was written the same for all, each line had the separator and the calendar of the browser's language.
    [Fact]
    public void ASwipeStoredInAnyLanguageHasItsRealTime()
    {
        using var lab = new Lab();
        var at = new DateTime(2026, 12, 24, 10, 20, 30, DateTimeKind.Utc);
        var languages = CultureInfo.GetCultures(CultureTypes.AllCultures);
        foreach (var language in languages)
            lab.Log.Append(new() { Ts = at.ToString("yyyy-MM-ddTHH:mm:ssZ", language), User = "alice", Type = "swipe", Action = "watched", ItemId = language.Name });

        var read = lab.Log.ReadAll();
        Assert.True(read.Select(e => e.ItemId).Distinct().Count() > 300 && languages.Any(l => l.Name == "th-TH"), "the computer knows no languages");
        Assert.Empty(read.Where(e => e.Ts != "2026-12-24T10:20:30Z").Select(e => e.ItemId + " " + e.Ts));
        Assert.Equal(languages.Length, read.Count);
    }

    // A browser that meets a time it cannot read, or an event without a type, shows none of the events.
    [Fact]
    public void ALineNoBrowserCanReadDoesNotReachThePage()
    {
        using var lab = new Lab();
        lab.AddLine(new { user = "alice", type = "swipe", action = "watched", itemId = "no time" });
        lab.AddLine(new { ts = "yesterday", user = "alice", type = "swipe", action = "watched", itemId = "no time either" });
        lab.AddLine(new { ts = "٢٠٢٦-١٢-٢٤T١٠:٠٠:٠٠Z", user = "alice", type = "swipe", action = "watched", itemId = "typed on an Arabic keyboard" });
        lab.AddLine(new { ts = "2026-12-24T10:00:00Z", user = "alice", type = (string?)null, action = "watched", itemId = "no type" });
        // What a browser in Danish, Finnish or Indonesian had stored before the time was written the same for all.
        lab.AddLine(new { ts = "2026-12-24T12.30.05Z", user = "alice", type = "swipe", action = "watched", itemId = "dots", seasons = new[] { "1", null } });
        lab.AddLine(new { ts = "2026-12-24T14:00:00+01:00", user = "alice", type = "swipe", action = "watched", itemId = "by hand" });

        Assert.Equal([("by hand", "2026-12-24T13:00:00Z"), ("dots", "2026-12-24T12:30:05Z")], lab.Feed().Events.Select(e => (e.ItemId!, e.Ts)));
        Assert.Equal(["1"], lab.Feed().Events[1].Seasons!);
        Assert.Equal("2026-12-24T13:00:00Z", Assert.Single(lab.Summary().Users).LastSeen);
    }

    [Fact]
    public void ALineWithoutANameLeavesTheOthersInTheSummary()
    {
        using var lab = new Lab();
        lab.Swipe("watched", Guid.NewGuid());
        lab.AddLine(new { ts = "2026-12-24T00:00:00Z", userId = (string?)null, user = (string?)null, type = "swipe", action = "watched", itemId = "x" });
        Assert.Contains(lab.Summary().Users, u => u.User == "alice" && u.Watched == 1);
    }
}
