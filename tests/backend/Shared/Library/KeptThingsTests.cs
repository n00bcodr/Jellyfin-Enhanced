using System.Runtime.Versioning;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Bookmarks.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Transport;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using Newtonsoft.Json.Linq;

namespace JE.Tests.Shared.Library;

/// <summary>
/// What users keep under a film's id when its file is replaced: bookmarks, the look they or the administrator gave its tags, and
/// the rows of the activity page. For which films it counts then is told in <see cref="ReplacedFilesTableTests"/>.
/// </summary>
[Collection("Plugin singleton")]
public class KeptThingsTests
{
    private const string Before = "2026-01-02T03:04:05Z";

    private static string Key(Movie film) => film.Id.ToString("N");

    private static JObject Bookmarks(FilmLibrary library, int user)
        => (JObject)JObject.Parse(library.Files.TryReadUserConfigurationText(library.UserKey(user), "bookmark.json")!).GetValue("bookmarks", StringComparison.OrdinalIgnoreCase)!;

    private static void SaveBookmarks(FilmLibrary library, int user, params (string Id, string Record)[] records)
        => library.Files.SaveUserConfiguration(library.UserKey(user), "bookmark.json", new JObject { ["bookmarks"] = new JObject(records.Select(one => new JProperty(one.Id, JObject.Parse(one.Record)))) });

    [Fact]
    public async Task ABookmarkIsOnTheNewFileAsItWas()
    {
        await using var library = new FilmLibrary(people: 1);
        var old = library.Old("/films/Film/Film WEBDL.mkv", '1');
        SaveBookmarks(library, 0,
            ("bm_1", $$"""{"itemId":"{{Key(old)}}","tmdbId":"603","mediaType":"movie","name":"Film","timestamp":61.5,"label":"Song","createdAt":"{{Before}}","updatedAt":"{{Before}}","colour":"red"}"""),
            ("bm_2", $$"""{"itemId":"{{Guid.NewGuid():N}}","timestamp":5,"label":"Other film","createdAt":"{{Before}}"}"""));

        library.Goes(old);
        var better = library.Comes("/films/Film/Film Bluray.mkv", '1');
        await library.EndAsync();

        var records = Bookmarks(library, 0);
        Assert.Equal(2, records.Count);
        Assert.Equal("Other film", (string?)records["bm_2"]!["label"]);
        var moved = (JObject)records.Properties().Single(record => record.Name != "bm_2").Value;
        // The card of a bookmark that came from another file has the button that corrects its time.
        Assert.Equal((Key(better), Key(old)), ((string?)moved["itemId"], (string?)moved["syncedFrom"]));
        Assert.Equal((61.5, "Song", Before, "603", "red"), ((double)moved["timestamp"]!, (string?)moved["label"], moved["createdAt"]!.ToString(Newtonsoft.Json.Formatting.None).Trim('"'), (string?)moved["tmdbId"], (string?)moved["colour"]));
    }

    [Fact]
    public async Task ABookmarkThatIsOnTheNewFileAlreadyIsNotDoubled()
    {
        await using var library = new FilmLibrary(people: 1);
        var old = library.Old("/films/Film/Film WEBDL.mkv", '1');
        // Radarr can put the better file there before it removes the old one: the user has bookmarks on both.
        var better = library.Comes("/films/Film/Film Bluray.mkv", '1');
        string Record(Movie film, double time, string label) => $$"""{"itemId":"{{Key(film)}}","timestamp":{{time}},"label":"{{label}}","createdAt":"{{Before}}"}""";
        SaveBookmarks(library, 0, ("old1", Record(old, 10, "Song")), ("old2", Record(old, 20, "")), ("own", Record(better, 10, "Song")), ("own2", Record(better, 20, "Fight")));

        library.Goes(old);
        await library.EndAsync();

        var records = Bookmarks(library, 0);
        Assert.Equal(["10 Song", "20 ", "20 Fight"], records.PropertyValues().Select(record => $"{record["timestamp"]} {record["label"]}").Order(StringComparer.Ordinal));
        Assert.All(records.PropertyValues(), record => Assert.Equal(Key(better), (string?)record["itemId"]));
        Assert.True(records.ContainsKey("own") && records.ContainsKey("own2"));
    }

    private static string Add(FilmLibrary library, int user, Movie film, double timestamp, string label)
    {
        var (service, id) = (new BookmarkDocumentService(library.Files), "bm_" + Guid.NewGuid().ToString("N"));
        var fields = System.Text.Json.JsonSerializer.SerializeToElement(new { itemId = Key(film), tmdbId = "603", mediaType = "movie", name = "Film", timestamp, label, createdAt = DateTimeOffset.UtcNow.ToString("O"), syncedFrom = "" });
        var operations = new[] { new BookmarkOperation { Kind = "create", Id = id, Fields = fields } };
        while (!service.TryMutate(library.UserKey(user), new() { Revision = service.Read(library.UserKey(user)).Revision, Operations = operations }, out _)) ;
        return id;
    }

    // Somebody watches the film while its file is replaced, and the player goes on saving under the id it was opened with.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ABookmarkAddedInAPlayerThatIsStillOpenOnTheOldFileIsOnTheNewOne(bool hadOneBefore)
    {
        await using var library = new FilmLibrary(people: 2);
        var old = library.Old("/films/Film/Film WEBDL.mkv", '1');
        if (hadOneBefore) library.Keep(0, old, Before);
        library.Goes(old);
        var better = library.Comes("/films/Film/Film Bluray.mkv", '1');
        await library.WriteAsync();

        var added = Add(library, 0, old, 90, "Added");
        await library.WriteAsync();

        Assert.Equal(Enumerable.Repeat(better.Id, hadOneBefore ? 2 : 1), library.BookmarksOf(0));
        // The page that added it can go on with it: it is the same record.
        Assert.Equal((Key(better), Key(old)), ((string?)Bookmarks(library, 0)[added]!["itemId"], (string?)Bookmarks(library, 0)[added]!["syncedFrom"]));

        // Removed on the new one, and made once more in the old player: that is a bookmark of its own.
        library.Undo(0, better);
        Add(library, 0, old, 90, "Added");
        await library.EndAsync();
        Assert.Equal([better.Id], library.BookmarksOf(0));
        Assert.Empty(library.BookmarksOf(1));
        Assert.False(library.HasLook(0, better));
    }

    // It was made on the old file beside another copy, so it is not about that one. The player of the copy still shows it, found by
    // the film's number (features-bookmarks.test.mjs).
    [Fact]
    public async Task ABookmarkMadeOnTheOldFileWhileACopyWasThereStaysWhereItIs()
    {
        await using var library = new FilmLibrary(people: 1);
        var old = library.Old("/films/Film/Film WEBDL.mkv", '1');
        library.Keep(0, old, Before);
        var copy = library.Comes("/films-4k/Film/Film.mkv", '1');
        var later = Add(library, 0, old, 90, "Later");
        library.Goes(old);
        await library.WriteAsync();
        Add(library, 0, old, 95, "Later still");
        await library.EndAsync();

        Assert.Equal([old.Id, old.Id, copy.Id], library.BookmarksOf(0).OrderBy(id => id == copy.Id));
        Assert.Equal((Key(old), ""), ((string?)Bookmarks(library, 0)[later]!["itemId"], (string?)Bookmarks(library, 0)[later]!["syncedFrom"]));
    }

    // One library has the film in 4K, and is closed to the second user: that copy can be the first to come.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ABookmarkAndARowAreOnACopyThatTheirUserMayOpen(bool isClosedOneFirst)
    {
        await using var library = new FilmLibrary(people: 2, limited: 1);
        var old = library.Old("/films/Film/Film WEBDL.mkv", '1');
        library.Keep(0, old, Before);
        library.Keep(1, old, Before);
        var open = new Movie { Id = Guid.NewGuid(), Path = "/films/Film/Film Bluray.mkv", ProviderIds = { ["Tmdb"] = library.Number('1') }, DateLastRefreshed = DateTime.UtcNow };
        var closed = new Movie { Id = Guid.NewGuid(), Path = "/films-4k/Film/Film.mkv", ProviderIds = { ["Tmdb"] = library.Number('1') } };

        library.Goes(old);
        foreach (var film in isClosedOneFirst ? new[] { closed, open } : [open, closed])
        {
            library.Comes(film);
            await library.WriteAsync();
        }

        await library.EndAsync();

        Assert.Equal([open.Id], library.BookmarksOf(1));
        Assert.Equal([open.Id], library.RowsOf(1));
        // For who may open both, the first one took them.
        Assert.Equal([isClosedOneFirst ? closed.Id : open.Id], library.BookmarksOf(0));
        Assert.Equal([isClosedOneFirst ? closed.Id : open.Id], library.RowsOf(0));
    }

    [Fact]
    public async Task TheLooksOfAFilmAreOnItsNewFile()
    {
        await using var library = new FilmLibrary(people: 2);
        var (old, other) = (library.Old("/films/Film/Film WEBDL.mkv", '1'), library.Old("/films/Other/Other.mkv", '2'));
        library.Keep(0, old, Before);
        library.Keep(1, other, Before);

        library.Goes(old);
        var better = library.Comes("/films/Film/Film Bluray.mkv", null);
        library.IsRead(better, '1');
        await library.EndAsync();

        Assert.True(library.HasLook(0, better));
        Assert.False(library.HasLook(0, old));
        Assert.Equal((Key(better), "summary"), library.LooksForEverybody.Select(look => (look.ItemId, look.Layout)).Single());
        Assert.False(library.HasLook(1, better));
        Assert.True(library.HasLook(1, other));
    }

    [Fact]
    public async Task ALookTheNewFileHasAlreadyStays()
    {
        await using var library = new FilmLibrary(people: 1);
        var old = library.Old("/films/Film/Film WEBDL.mkv", '1');
        var better = library.Comes("/films/Film/Film Bluray.mkv", '1');
        library.Keep(0, old, Before);
        library.Files.RmwUserConfiguration<JellyfinEnhancedUserSettings>(library.UserKey(0), "settings.json", settings =>
        {
            settings.TagLayoutLocks![Key(better)] = new TagLayoutLock { Layout = "corners", LockedAt = 1 };
            return 1;
        });
        library.LooksForEverybody = [.. library.LooksForEverybody, new TagLookItemOverride { ItemId = Key(better), Layout = "corners", LockedAt = 1 }];

        library.Goes(old);
        await library.EndAsync();

        var look = Assert.Single(library.Files.GetUserConfiguration<JellyfinEnhancedUserSettings>(library.UserKey(0), "settings.json").TagLayoutLocks!);
        Assert.Equal((Key(better), "corners"), (look.Key, look.Value.Layout));
        Assert.Equal([(Key(better), "corners")], library.LooksForEverybody.Select(one => (one.ItemId, one.Layout)));
    }

    [Fact]
    public async Task TheRowsOfTheActivityPageAreAboutTheNewFile()
    {
        await using var library = new FilmLibrary(people: 2);
        var old = library.Old("/films/Film/Film WEBDL.mkv", '1');
        library.Files.RecordActivity(library.UserKey(0), Key(old), "Watched", "2026-01-02T03:04:05Z", completed: true, progress: 1);
        library.Files.RecordActivity(library.UserKey(0), Key(old), "Favorited", "2026-01-02T03:04:05Z");
        library.Files.RecordActivity(library.UserKey(1), Key(old), "Watched", "2026-01-03T03:04:05Z", progress: 0.4);
        var better = library.Comes("/films/Film/Film Bluray.mkv", '1');
        // Watched again, and not to the end, before the old file goes: one row, and it stays completed.
        library.Files.RecordActivity(library.UserKey(0), Key(better), "Watched", "2026-01-04T03:04:05Z", progress: 0.2);

        library.Goes(old);
        await library.EndAsync();

        var rows = library.Files.GetAllActivity().Entries;
        Assert.All(rows, row => Assert.Equal($"{row.Value.UserId}:{Key(better)}:{row.Value.ActivityType}", row.Key));
        Assert.All(rows.Values, row => Assert.Equal(Key(better), row.ItemId));
        Assert.Equal(
            [(library.UserKey(0), "Favorited", "2026-01-02T03:04:05Z", false, 0), (library.UserKey(0), "Watched", "2026-01-04T03:04:05Z", true, 1), (library.UserKey(1), "Watched", "2026-01-03T03:04:05Z", false, 0.4)],
            rows.Values.Select(row => (row.UserId, row.ActivityType, row.OccurredAt, row.Completed, row.Progress)).OrderBy(row => row.UserId != library.UserKey(0)).ThenBy(row => row.ActivityType));
    }

    // Jellyfin knows a series and the numbers of an episode at once, and has no number of The Movie Database for one.
    [Fact]
    public async Task ABookmarkOfAnEpisodeIsOnItsNewFile()
    {
        await using var library = new FilmLibrary(people: 1);
        var series = Guid.NewGuid();
        Episode Of(int number, string file) => new() { Id = Guid.NewGuid(), Path = "/shows/Show/Season 1/" + file, SeriesId = series, ParentIndexNumber = 1, IndexNumber = number };
        var (old, better, next) = (Of(2, "Show S01E02 WEBDL.mkv"), Of(2, "Show S01E02 Bluray.mkv"), Of(3, "Show S01E03 Bluray.mkv"));
        SaveBookmarks(library, 0, ("bm_1", $$"""{"itemId":"{{old.Id:N}}","timestamp":61.5,"label":"Song","seasonNumber":1,"episodeNumber":2,"createdAt":"{{Before}}"}"""));

        library.Goes(old);
        library.Comes(next);
        library.Comes(better);
        await library.EndAsync();

        Assert.Equal(better.Id.ToString("N"), (string?)Assert.Single(Bookmarks(library, 0).PropertyValues())["itemId"]);
    }

    [Fact]
    public async Task WhatAUserRemovedFromTheNewFileDoesNotComeBackWithAnotherCopy()
    {
        await using var library = new FilmLibrary(people: 1);
        var old = library.Old("/films/Film/Film WEBDL.mkv", '1');
        library.Keep(0, old, Before);
        library.Goes(old);
        var better = library.Comes("/films/Film/Film Bluray.mkv", '1');
        await library.WriteAsync();
        Assert.True(library.HasLook(0, better) && library.IsLookForEverybody(better) && library.HasBookmark(0, better) && library.WasWatched(0, better));

        library.Undo(0, better);
        var copy = library.Comes("/films-4k/Film/Film.mkv", '1');
        library.Goes(better);
        var best = library.Comes("/films/Film/Film Remux.mkv", '1');
        await library.EndAsync();

        Assert.All([old, better, copy, best], film => Assert.False(library.HasLook(0, film) || library.IsLookForEverybody(film)));
        Assert.Empty(library.BookmarksOf(0));
        Assert.Empty(library.RowsOf(0));
    }

    // The same, when the old file is there again for a while.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task WhatAUserRemovedStaysRemovedWhenTheOldFileIsBack(bool fromTheNewOne)
    {
        await using var library = new FilmLibrary(people: 1);
        var old = library.Old("/films/Film/Film WEBDL.mkv", '1');
        library.Keep(0, old, Before);
        library.Goes(old);
        var better = library.Comes("/films/Film/Film Bluray.mkv", '1');
        await library.WriteAsync();
        if (fromTheNewOne) library.Undo(0, better);
        old = library.Comes(old.Path, '1', old.Id);
        await library.WriteAsync();
        Assert.Equal(!fromTheNewOne, library.HasLook(0, old));
        Assert.Equal(!fromTheNewOne, library.IsLookForEverybody(old));
        Assert.Equal(!fromTheNewOne, library.HasBookmark(0, old));

        library.Undo(0, old);
        library.Goes(fromTheNewOne ? old : better);
        var copy = library.Comes("/films-4k/Film/Film.mkv", '1');
        await library.EndAsync();

        Assert.False(library.HasLook(0, old) || library.IsLookForEverybody(old));
        // The new one still had its look when the user took that of the old one away, and it goes on from there.
        Assert.Equal((!fromTheNewOne, !fromTheNewOne), (library.HasLook(0, copy), library.IsLookForEverybody(copy)));
        Assert.Empty(library.BookmarksOf(0));
        Assert.Empty(library.RowsOf(0));
    }

    // Removed there and fixed anew, or changed: that is about the new file, and what was fixed on the old one is over.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ALookThatWasFixedAnewOnTheNewFileIsNotUndoneByAnotherCopy(bool isWrittenBetween)
    {
        await using var library = new FilmLibrary(people: 1);
        var old = library.Old("/films/Film/Film WEBDL.mkv", '1');
        library.Keep(0, old, Before);
        library.Goes(old);
        var better = library.Comes("/films/Film/Film Bluray.mkv", '1');
        await library.WriteAsync();
        library.Undo(0, better);
        if (isWrittenBetween) await library.WriteAsync();
        library.Keep(0, better, "2026-02-03T04:05:06Z");

        var copy = library.Comes("/films-4k/Film/Film.mkv", '1');
        await library.EndAsync();

        Assert.True(library.HasLook(0, better) && library.IsLookForEverybody(better));
        Assert.False(library.HasLook(0, copy) || library.IsLookForEverybody(copy));
    }

    [Fact]
    public async Task WhatAUserChangedOnTheNewFileGoesOnToTheOneAfterIt()
    {
        await using var library = new FilmLibrary(people: 1);
        var old = library.Old("/films/Film/Film WEBDL.mkv", '1');
        library.Keep(0, old, Before);
        library.Goes(old);
        var better = library.Comes("/films/Film/Film Bluray.mkv", '1');
        await library.WriteAsync();
        library.Files.RmwUserConfiguration<JellyfinEnhancedUserSettings>(library.UserKey(0), "settings.json", settings =>
        {
            settings.TagLayoutLocks![Key(better)] = new TagLayoutLock { Layout = "corners", LockedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() };
            return 1;
        });
        library.Files.RecordActivity(library.UserKey(0), Key(better), "Watched", "2026-02-02T03:04:05Z");

        library.Goes(better);
        var best = library.Comes("/films/Film/Film Remux.mkv", '1');
        await library.EndAsync();

        var look = Assert.Single(library.Files.GetUserConfiguration<JellyfinEnhancedUserSettings>(library.UserKey(0), "settings.json").TagLayoutLocks!);
        Assert.Equal((Key(best), "corners"), (look.Key, look.Value.Layout));
        Assert.Equal((Key(best), "2026-02-02T03:04:05Z", true), library.Files.GetAllActivity().Entries.Values.Select(row => (row.ItemId, row.OccurredAt, row.Completed)).Single());
    }

    // Only the place says at first that a film in the folder of another one is its new file.
    [Fact]
    public async Task WhatWasMovedToAnotherFilmGoesBackAsItWas()
    {
        await using var library = new FilmLibrary(people: 1);
        var old = library.Old("/films/Film/Film.mkv", '1');
        library.Keep(0, old, Before);
        string Now() => string.Join('\n', Bookmarks(library, 0), library.Files.TryReadUserConfigurationText(library.UserKey(0), "settings.json"),
            JToken.FromObject(library.Files.GetAllActivity().Entries), JToken.FromObject(library.LooksForEverybody));
        var before = Now();
        library.Goes(old);
        var other = library.Comes("/films/Film/Other.mkv", null);
        await library.WriteAsync();
        Assert.True(library.HasLook(0, other) && library.IsLookForEverybody(other) && library.HasBookmark(0, other) && library.WasWatched(0, other));

        library.IsRead(other, '2');
        await library.EndAsync();

        Assert.Equal(before, Now());
    }

    [Fact]
    public async Task AScanThatMovesThousandsOfFilmsWritesEachFileThreeTimesAtMost()
    {
        await using var library = new FilmLibrary(people: 2);
        library.Pause = TimeSpan.FromDays(1);
        var films = Enumerable.Range(0, 3000).Select(i => library.Old($"/films/Film {i}/Film WEBDL.mkv", (char)('\u1000' + i))).ToList();
        SaveBookmarks(library, 0, [.. films.Select((film, i) => ($"bm_{i}", $$"""{"itemId":"{{Key(film)}}","timestamp":{{i}},"createdAt":"{{Before}}"}"""))]);
        library.Files.RmwUserConfiguration<JellyfinEnhancedUserSettings>(library.UserKey(0), "settings.json", settings =>
        {
            settings.TagLayoutLocks = films.Take(TagLookValidation.MaxLocks).ToDictionary(Key, _ => new TagLayoutLock { Layout = "bands", LockedAt = 1 });
            return 1;
        });
        library.LooksForEverybody = [.. films.Take(TagLookValidation.MaxItemOverrides).Select(film => new TagLookItemOverride { ItemId = Key(film), Layout = "summary", LockedAt = 1 })];
        library.Files.RmwUserConfiguration<JellyfinEnhancedUserSettings>(library.UserKey(1), "settings.json", _ => 1);
        var (saves, looks) = (new System.Collections.Concurrent.ConcurrentBag<string>(), new HashSet<object>(ReferenceEqualityComparer.Instance));
        library.Files.UserConfigurationSaved += (user, file) => saves.Add($"{(user == library.UserKey(0) ? 0 : 1)} {file}");

        var better = new List<Movie>();
        foreach (var (film, i) in films.Select((film, i) => (film, i)))
        {
            library.Goes(film);
            better.Add(library.Comes($"/films/Film {i}/Film Bluray.mkv", (char)('\u1000' + i)));
            looks.Add(library.LooksForEverybody);
        }

        await library.EndAsync();
        looks.Add(library.LooksForEverybody);

        Assert.Equal(better.Select(film => film.Id).Order(), library.BookmarksOf(0).Order());
        Assert.All(better.Take(TagLookValidation.MaxLocks), film => Assert.True(library.HasLook(0, film)));
        Assert.All(better.Take(TagLookValidation.MaxItemOverrides), film => Assert.True(library.IsLookForEverybody(film)));
        // One pass at once, one for what came while it ran, and one after the pause. Nothing of a user who keeps nothing under
        // these films.
        Assert.Equal(["0 bookmark.json", "0 settings.json"], saves.Distinct().Order());
        Assert.All(saves.CountBy(save => save), save => Assert.InRange(save.Value, 1, 3));
        Assert.InRange(looks.Count, 2, 4);
    }

    // A list of looks holds 500. A second copy of a film gets none before it costs another film its own.
    [Fact]
    public async Task ACopyDoesNotPushTheLookOfAnotherFilmOutOfAFullList()
    {
        await using var library = new FilmLibrary(people: 1);
        var films = Enumerable.Range(0, TagLookValidation.MaxLocks).Select(i => library.Old($"/films/Film {i}/Film.mkv", (char)('\u1000' + i))).ToList();
        library.Files.RmwUserConfiguration<JellyfinEnhancedUserSettings>(library.UserKey(0), "settings.json", settings =>
        {
            settings.TagLayoutLocks = films.ToDictionary(Key, _ => new TagLayoutLock { Layout = "bands", LockedAt = 1 });
            return 1;
        });

        library.Goes(films[0]);
        var better = library.Comes("/films/Film 0/Film Bluray.mkv", '\u1000');
        library.Comes("/films-4k/Film 0/Film.mkv", '\u1000');
        await library.EndAsync();

        Assert.All(films.Skip(1).Append(better), film => Assert.True(library.HasLook(0, film)));
    }

    [Fact]
    [UnsupportedOSPlatform("windows")]
    public async Task WhatCannotBeWrittenIsTriedAgainAndHoldsUpNothingElse()
    {
        if (OperatingSystem.IsWindows()) return; // the failure comes from a folder without write permission
        await using var library = new FilmLibrary(people: 2);
        var old = library.Old("/films/Film/Film WEBDL.mkv", '1');
        library.Keep(0, old, Before);
        library.Keep(1, old, Before);
        var folder = library.FolderOf(0);
        var mode = File.GetUnixFileMode(folder);
        File.SetUnixFileMode(folder, UnixFileMode.UserRead | UnixFileMode.UserExecute);
        Movie better;
        try
        {
            try
            {
                File.WriteAllText(Path.Combine(folder, "probe"), "");
                return; // running as root, which ignores folder permissions
            }
            catch (UnauthorizedAccessException)
            {
            }

            library.Goes(old);
            better = library.Comes("/films/Film/Film Bluray.mkv", '1');
            await Until.True(() => library.HasBookmark(1, better) && library.HasLook(1, better) && library.IsLookForEverybody(better) && library.WasWatched(0, better), "everything else to be written");
            Assert.False(library.HasBookmark(0, better) || library.HasLook(0, better));
        }
        finally
        {
            File.SetUnixFileMode(folder, mode);
        }

        await Until.True(() => library.HasBookmark(0, better) && library.HasLook(0, better), "the next try");
        Assert.Single(library.BookmarksOf(0));
        Assert.Single(library.BookmarksOf(1));
    }
}
