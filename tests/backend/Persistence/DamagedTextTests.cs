using System.Text;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Bookmarks.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Settings;

namespace JE.Tests.Persistence;

/// <summary>
/// A stored file with bytes that are no text (saved by an editor in another encoding, or damaged on the disk) still reads,
/// with a sign in their place. The next save would write that sign over what was there, so the file as it was is kept.
/// </summary>
public class DamagedTextTests
{
    private const string User = "abcdefabcdefabcdefabcdefabcdefab";

    public static TheoryData<string, string> Stores => new()
    {
        { "reviews.json", "{\"Reviews\":{\"" + User + ":movie:1\":{\"UserId\":\"" + User + "\",\"TmdbId\":\"1\",\"MediaType\":\"movie\",\"Content\":\"Tr\u00e8s bien\"}}}" },
        { "activity.json", "{\"Entries\":{\"a\":{\"UserId\":\"" + User + "\",\"ItemId\":\"Am\u00e9lie\",\"ActivityType\":\"Watched\",\"OccurredAt\":\"2026-01-01T00:00:00Z\"}}}" },
        { User + "/hidden-content.json", "{\"Items\":{\"a\":{\"ItemId\":\"a\",\"Name\":\"Am\u00e9lie\"}}}" },
        { User + "/spoilerblur.json", "{\"Movies\":{\"a\":{\"MovieId\":\"a\",\"MovieName\":\"Am\u00e9lie\"}}}" },
        { User + "/settings.json", "{\"RandomSourceId\":\"Am\u00e9lie\"}" },
        { User + "/shortcuts.json", "{\"Shortcuts\":[{\"Name\":\"Am\u00e9lie\",\"Key\":\"Q\"}]}" },
        { User + "/elsewhere.json", "{\"Services\":[\"Am\u00e9lie\"]}" },
        { User + "/bookmark.json", "{\"Bookmarks\":{\"a\":{\"ItemId\":\"a\",\"Name\":\"Am\u00e9lie\",\"Timestamp\":3}}}" },
    };

    private static int Save(CoreFixture f, string store)
    {
        switch (Path.GetFileName(store))
        {
            case "reviews.json":
                f.Manager.UpsertReview(User, "movie", "2", "new", 4, "2026-12-24T00:00:00Z");
                return f.Manager.GetAllReviews().Reviews.Count;
            case "activity.json":
                f.Manager.RecordActivity(User, "b", "Watched", "2026-12-24T00:00:00Z");
                return f.Manager.GetAllActivity(throwOnCorruption: true).Entries.Count;
            case "hidden-content.json":
                f.Manager.RmwUserConfiguration<UserHiddenContent>(User, "hidden-content.json", hidden => { hidden.Items["b"] = new() { ItemId = "b" }; return 1; });
                return f.Manager.ReadUserConfiguration<UserHiddenContent>(User, "hidden-content.json").Items.Count;
            case "settings.json":
                var settings = new SettingsDocumentService(f.Manager);
                var loaded = settings.Read(User, () => throw new InvalidOperationException("there are settings"), false);
                loaded.Settings.AutoSkipIntro = true;
                Assert.True(settings.TrySave(User, new() { Revision = loaded.Revision, Settings = loaded.Settings }, false, out var saved));
                return (saved!.Settings.RandomSourceId.EndsWith("lie", StringComparison.Ordinal) ? 1 : 0) + (saved.Settings.AutoSkipIntro ? 1 : 0);
            case "shortcuts.json":
                f.Manager.RmwUserConfiguration<UserShortcuts>(User, "shortcuts.json", shortcuts => { shortcuts.Shortcuts.Add(new() { Name = "b", Key = "B" }); return 1; });
                return f.Manager.ReadUserConfiguration<UserShortcuts>(User, "shortcuts.json").Shortcuts.Count;
            case "elsewhere.json":
                var elsewhere = new ElsewhereDocumentService(f.Manager);
                Assert.True(elsewhere.TrySave(User, new() { ["Regions"] = new Newtonsoft.Json.Linq.JArray("DE") }));
                var choices = JsonSerializer.Deserialize<ElsewhereSettings>(elsewhere.ReadJson(User))!;
                return choices.Services.Count + choices.Regions.Count;
            case "bookmark.json":
                var bookmarks = new BookmarkDocumentService(f.Manager);
                Assert.True(bookmarks.TryMutate(User, new() { Revision = bookmarks.Read(User).Revision, Operations = [new() { Kind = "create", Id = "b", Fields = JsonSerializer.SerializeToElement(new { itemId = "b" }) }] }, out _));
                return f.Manager.ReadUserConfiguration<UserBookmark>(User, "bookmark.json").Bookmarks.Count;
            default:
                f.Manager.RmwUserConfiguration<UserSpoilerBlur>(User, "spoilerblur.json", guard => { guard.Movies["b"] = new() { MovieId = "b" }; return 1; });
                return f.Manager.ReadUserConfiguration<UserSpoilerBlur>(User, "spoilerblur.json").Movies.Count;
        }
    }

    [Theory]
    [MemberData(nameof(Stores))]
    public void ASaveOverAFileWithDamagedTextKeepsTheFileAsItWas(string store, string json)
    {
        using var f = new CoreFixture();
        var path = Path.Combine(f.ConfigRoot, store);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var damaged = Encoding.Latin1.GetBytes(json);
        File.WriteAllBytes(path, damaged);

        // Nothing stops working: the old entry is there with the new one.
        Assert.Equal(2, Save(f, store));
        Assert.Equal(damaged, File.ReadAllBytes(Assert.Single(Directory.GetFiles(Path.GetDirectoryName(path)!, "*.corrupt-*"))));
    }

    [Theory]
    [MemberData(nameof(Stores))]
    public void AFileWithSoundTextGetsNoCopy(string store, string json)
    {
        foreach (var encoding in new Encoding[] { new UTF8Encoding(false), new UTF8Encoding(true), Encoding.Unicode })
        {
            using var f = new CoreFixture();
            var path = Path.Combine(f.ConfigRoot, store);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, json, encoding);
            Assert.Equal(2, Save(f, store));
            Assert.Contains(json.Contains('\u00e8') ? '\u00e8' : '\u00e9', File.ReadAllText(path));
            Assert.Empty(Directory.GetFiles(Path.GetDirectoryName(path)!, "*.corrupt-*"));
        }
    }
}
