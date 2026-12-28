using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.LiveTv;
using MediaBrowser.Controller.MediaSegments;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Moq;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// The tag cache on disk: one whole snapshot, and beside it a file with what changed since. Whatever is written, and
/// wherever it is cut off, a start holds the entries of the last save that can be read, or none.
/// </summary>
[Collection("Plugin singleton")]
public class TagCacheJournalTests
{
    private sealed class Server : IDisposable
    {
        private readonly ApiPluginFixture _fixture = new();
        private readonly (ILibraryManager, IMediaSourceManager, IMediaSegmentManager, IRecordingsManager) _previous = (BaseItem.LibraryManager, BaseItem.MediaSourceManager, BaseItem.MediaSegmentManager, Video.RecordingsManager);
        private readonly Mock<ILibraryManager> _library = new();
        public readonly List<Movie> Films = [];
        public int ItemsRead;
        public List<MediaStream> Tracks = [];
        /// <summary>What a build waits for before it learns which films there are.</summary>
        public Task Library = Task.CompletedTask;
        /// <summary>The oldest version whose entries a start shows.</summary>
        public int Oldest = TagCacheService.OldestServableSchemaVersion;

        public Server(int films)
        {
            _fixture.Plugin.Configuration.TagCacheServerMode = true;
            for (var i = 0; i < films; i++) Films.Add(Film(i));
            _library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => !Library.Wait(Until.Hang) || !q.IncludeItemTypes.Contains(BaseItemKind.Movie) ? []
                : Films.Where(film => q.MinDateLastSaved is not { } since || film.DateLastSaved >= since).Select(film => film.Id).ToArray());
            _library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
            {
                var found = Films.Where(film => q.ItemIds.Contains(film.Id)).ToArray<BaseItem>();
                Interlocked.Add(ref ItemsRead, found.Length);
                return found;
            });
            _library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => Films.Find(film => film.Id == id));
            _library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => Films.Find(film => film.Id == id));
            _library.Setup(l => l.GetLinkedAlternateVersions(It.IsAny<Video>())).Returns([]);
            _library.Setup(l => l.GetLocalAlternateVersionIds(It.IsAny<Video>())).Returns([]);
            var media = new Mock<IMediaSourceManager>();
            media.Setup(m => m.GetMediaAttachments(It.IsAny<Guid>())).Returns([]);
            media.Setup(m => m.GetMediaStreams(It.IsAny<Guid>())).Returns(() => Tracks);
            BaseItem.LibraryManager = _library.Object;
            BaseItem.MediaSourceManager = media.Object;
            BaseItem.MediaSegmentManager = Mock.Of<IMediaSegmentManager>();
            Video.RecordingsManager = Mock.Of<IRecordingsManager>();
            Directory.CreateDirectory(_fixture.Core.ConfigRoot);
        }

        public PluginConfiguration Settings => _fixture.Plugin.Configuration;

        public string Snapshot => Path.Combine(_fixture.Core.ConfigRoot, "tag-cache.json");

        public string Changes => Path.Combine(_fixture.Core.ConfigRoot, "tag-cache-changes.jsonl");

        public static Movie Film(int number) => new()
        {
            Id = Guid.NewGuid(), Name = "Film " + number, Path = $"/films/Film {number}.mkv", Genres = ["Drama", "Genre " + number], CommunityRating = 5, DateLastSaved = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc),
        };

        public TagCacheService Start(bool load = true)
        {
            var cache = new TagCacheService(_library.Object, _fixture.Core.Paths.Object, Mock.Of<ILocalizationManager>(), _fixture.Core.Logger, new MatroskaLanguageCache(_fixture.Core.Paths.Object, _fixture.Core.Logger)) { OldestServable = Oldest };
            if (load) cache.LoadFromDisk();
            return cache;
        }

        /// <summary>A server that has built its cache and saved it whole.</summary>
        public TagCacheService Built()
        {
            var cache = Start(load: false);
            cache.BuildFullCache(null, CancellationToken.None);
            return cache;
        }

        /// <summary>Does something in the middle of the next save: when the cache asks for its folder for the n-th time from now.</summary>
        public void DuringASave(int n, Action act)
        {
            var root = _fixture.Core.Root;
            _fixture.Core.Paths.PluginsPathProvider = () =>
            {
                if (--n == 0) act();
                return root;
            };
        }

        /// <summary>Jellyfin saved or removed these films: they are applied, then saved to disk.</summary>
        public static void Save(TagCacheService cache, params Movie[] films)
        {
            Apply(cache, films);
            cache.SaveToDisk();
        }

        public static void Apply(TagCacheService cache, params Movie[] films)
        {
            foreach (var film in films)
            {
                if (BaseItem.LibraryManager.GetItemById(film.Id) == null) cache.EnqueueRemoval(film.Id);
                else cache.EnqueueUpdate(film.Id);
            }

            typeof(TagCacheService).GetMethod("FlushPending", BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(cache, null);
        }

        /// <summary>What the next start holds.</summary>
        public string AfterRestart()
        {
            using var cache = Start();
            return Contents(cache);
        }

        public void Dispose()
        {
            (BaseItem.LibraryManager, BaseItem.MediaSourceManager, BaseItem.MediaSegmentManager, Video.RecordingsManager) = _previous;
            _fixture.Dispose();
        }
    }

    private static readonly Jellyfin.Database.Implementations.Entities.User Nobody = new("nobody", "default", "default") { Id = Guid.NewGuid() };

    /// <summary>Every entry, the version and cursor clients compare, and the removals they are told of.</summary>
    private static string Contents(TagCacheService cache)
    {
        var entries = (IDictionary<string, TagCacheEntry>)typeof(TagCacheService).GetField("_cache", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache)!;
        cache.GetCacheForUser(Nobody, out var version, out var lastModified, out _, out var removed, 1, null);
        return JsonSerializer.Serialize(new { Entries = new SortedDictionary<string, TagCacheEntry>(entries, StringComparer.Ordinal), version, lastModified, Removed = removed?.Order() });
    }

    [Fact]
    public void OneChangedFilmWritesOneEntryAndARestartHoldsIt()
    {
        using var server = new Server(films: 200);
        using var cache = server.Built();
        var whole = File.ReadAllBytes(server.Snapshot);

        server.Films[7].CommunityRating = 9;
        Server.Save(cache, server.Films[7]);

        Assert.Equal(whole, File.ReadAllBytes(server.Snapshot)); // not written again for one film
        var saved = JsonNode.Parse(Assert.Single(File.ReadAllLines(server.Changes)))!["Items"]!.AsObject();
        Assert.Equal(server.Films[7].Id.ToString("N"), Assert.Single(saved).Key);
        Assert.InRange(new FileInfo(server.Changes).Length, 1, whole.Length / 50);
        Assert.Equal(Contents(cache), server.AfterRestart());
    }

    [Fact]
    public void FilmsThatComeGoAndReturnAreTheSameAfterARestart()
    {
        using var server = new Server(films: 200);
        using var cache = server.Built();
        var (gone, back, added) = (server.Films[0], server.Films[1], Server.Film(500));

        server.Films.RemoveRange(0, 2);
        server.Films.Add(added);
        Server.Save(cache, gone, back, added);
        Assert.Equal(Contents(cache), server.AfterRestart());
        Assert.False(cache.TryGetEntry(gone.Id, out _));

        back.CommunityRating = 2;
        server.Films.Add(back);
        Server.Save(cache, back);
        Assert.Equal(2, File.ReadAllLines(server.Changes).Length);
        Assert.Equal(Contents(cache), server.AfterRestart());

        // A server that goes on from there adds to the same file.
        using (var next = server.Start())
        {
            added.CommunityRating = 1;
            Server.Save(next, added);
            Assert.Equal(3, File.ReadAllLines(server.Changes).Length);
            Assert.Equal(Contents(next), server.AfterRestart());
        }
    }

    /// <summary>A crash in the middle of a save loses that save only, and its films are found by their save date.</summary>
    [Fact]
    public void ASaveCutOffHalfwayIsLeftOutAndMadeUpForByTheNextReconcile()
    {
        using var server = new Server(films: 200);
        string before;
        using (var cache = server.Built())
        {
            server.Films[3].CommunityRating = 8;
            Server.Save(cache, server.Films[3]);
            before = Contents(cache);
            server.Films[4].CommunityRating = 8;
            server.Films[4].DateLastSaved = DateTime.UtcNow;
            Server.Save(cache, server.Films[4]);
        }

        var saves = File.ReadAllBytes(server.Changes);
        File.WriteAllBytes(server.Changes, saves[..^100]);
        Assert.Equal(before, server.AfterRestart());

        using var next = server.Start();
        next.ReconcileCache(null, CancellationToken.None);
        Assert.True(next.TryGetEntry(server.Films[4].Id, out var entry));
        Assert.Equal(8, entry.CommunityRating);
        // Nothing is put behind the damaged line, where no start would read it.
        Assert.False(File.Exists(server.Changes));
        Assert.Equal(Contents(next), server.AfterRestart());
    }

    [Theory]
    [InlineData("another-snapshot")]
    [InlineData("another-schema")]
    [InlineData("missing-lists")]
    [InlineData("not-json")]
    [InlineData("null")]
    public void ALineThatDoesNotBelongIsNotApplied(string damage)
    {
        using var server = new Server(films: 200);
        string whole;
        using (var cache = server.Built())
        {
            whole = Contents(cache);
            server.Films[3].CommunityRating = 8;
            Server.Save(cache, server.Films[3]);
        }

        var line = JsonNode.Parse(File.ReadAllText(server.Changes))!.AsObject();
        switch (damage)
        {
            case "another-snapshot": line["SnapshotId"] = Guid.NewGuid().ToString("N"); break;
            case "another-schema": line["SchemaVersion"] = TagCacheService.SnapshotSchemaVersion + 1; break;
            case "missing-lists": line.Remove("StatusListRefs"); break;
        }

        File.WriteAllText(server.Changes, (damage switch { "not-json" => "{\"Items\":", "null" => "null", _ => line.ToJsonString() }) + "\n");
        Assert.Equal(whole, server.AfterRestart());
    }

    [Fact]
    public void ManyChangesWriteTheSnapshotAnewAndEmptyTheFileBesideIt()
    {
        using var server = new Server(films: 200);
        using var cache = server.Built();
        var saves = 0;
        for (; saves < 200 && (saves == 0 || File.Exists(server.Changes)); saves++)
        {
            server.Films[saves].CommunityRating = 9;
            Server.Save(cache, server.Films[saves]);
            if (File.Exists(server.Changes)) Assert.InRange(new FileInfo(server.Changes).Length, 1, new FileInfo(server.Snapshot).Length / 4);
        }

        Assert.InRange(saves, 10, 100); // small changes were added, and not without end
        Assert.Equal(Contents(cache), server.AfterRestart());

        // Half the library at once: whole again, in one save.
        var whole = File.ReadAllBytes(server.Snapshot);
        foreach (var film in server.Films.Take(100)) film.CommunityRating = 3;
        Server.Save(cache, server.Films.Take(100).ToArray());
        Assert.NotEqual(whole, File.ReadAllBytes(server.Snapshot));
        Assert.False(File.Exists(server.Changes));
        Assert.Equal(Contents(cache), server.AfterRestart());
    }

    [Fact]
    public void AFileSomebodyElseWroteToIsNotAddedTo()
    {
        using var server = new Server(films: 200);
        using var cache = server.Built();
        server.Films[3].CommunityRating = 8;
        Server.Save(cache, server.Films[3]);
        File.AppendAllText(server.Changes, "{\"half");

        server.Films[4].CommunityRating = 8;
        Server.Save(cache, server.Films[4]);
        Assert.False(File.Exists(server.Changes));
        Assert.Equal(Contents(cache), server.AfterRestart());
    }

    [Fact]
    public void ASaveThatFailedIsMadeWholeByTheNextOne()
    {
        using var server = new Server(films: 200);
        using var cache = server.Built();
        Directory.CreateDirectory(server.Changes); // nothing can be written there
        server.Films[3].CommunityRating = 8;
        Server.Save(cache, server.Films[3]);
        Directory.Delete(server.Changes);

        cache.SaveToDisk();
        Assert.Equal(Contents(cache), server.AfterRestart());
    }

    /// <summary>An update that only adds to the entries does not take every tag away until the library is read again.</summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ASnapshotOfTheVersionBeforeIsShownUntilTheBuildReplacesIt(bool servable)
    {
        // As after an update that only adds to the entries, whether or not the last one was.
        using var server = new Server(films: 50) { Oldest = TagCacheService.CurrentCacheSchemaVersion - 1 };
        string whole;
        using (var cache = server.Built()) whole = Contents(cache);
        var node = JsonNode.Parse(File.ReadAllText(server.Snapshot))!;
        var schema = TagCacheService.SnapshotSchemaVersion - (servable ? 1 : 2);
        node["SchemaVersion"] = schema;
        File.WriteAllText(server.Snapshot, node.ToJsonString());

        using var updated = server.Start();
        Assert.Equal(servable ? 50 : 0, updated.Count);
        Assert.True(updated.NeedsFullBuild);
        if (servable)
        {
            Assert.Equal(whole, Contents(updated));
            // A change before the build is saved, and the entries are still not called current.
            server.Films[3].CommunityRating = 8;
            Server.Save(updated, server.Films[3]);
            using var again = server.Start();
            Assert.True(again.NeedsFullBuild);
            Assert.Equal(Contents(updated), Contents(again));
        }

        var version = updated.Version;
        server.ItemsRead = 0;
        updated.ReconcileCache(null, CancellationToken.None);
        Assert.Equal(50, server.ItemsRead); // every film, though none was saved since
        Assert.False(updated.NeedsFullBuild);
        Assert.True(updated.Version > version); // so browsers holding the old entries read them again
        Assert.Equal(TagCacheService.SnapshotSchemaVersion, JsonNode.Parse(File.ReadAllText(server.Snapshot))!["SchemaVersion"]!.GetValue<int>());
        using var next = server.Start();
        Assert.False(next.NeedsFullBuild);
    }

    private static List<MediaStream> SomeTracks() =>
    [
        new() { Type = MediaStreamType.Video, Index = 0, Codec = "hevc", Width = 3840, Height = 2160 },
        new() { Type = MediaStreamType.Audio, Index = 1, Codec = "eac3", Channels = 6, Language = "eng", Title = "Ünï \"quoted\" \\ }" },
        new() { Type = MediaStreamType.Subtitle, Index = 2, Codec = "subrip", Language = "ger" },
    ];

    private static int TracksRead(TagCacheService cache)
        => ((IDictionary<string, TagCacheEntry>)typeof(TagCacheService).GetField("_cache", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache)!).Values.Count(entry => !entry.SavedStreams!.IsText);

    /// <summary>Three quarters of a saved index are tracks. Reading them all took most of the processor time of a server start.</summary>
    [Fact]
    public void AStartReadsNoTracksAndAPosterOnlyItsOwn()
    {
        using var server = new Server(films: 200) { Tracks = SomeTracks() };
        string whole;
        using (var cache = server.Built())
        {
            server.Films[7].CommunityRating = 9;
            Server.Save(cache, server.Films[7]); // one film comes from the file beside the snapshot
            whole = Contents(cache);
        }

        using var next = server.Start();
        Assert.Equal(200, next.Count);
        Assert.Equal(0, TracksRead(next));

        var shown = next.GetEntriesForUser(Nobody, [server.Films[7].Id.ToString("N"), server.Films[8].Id.ToString("N")], out _);
        Assert.Equal(0, TracksRead(next)); // not by finding the entries
        Assert.All(shown.Values, entry => Assert.Equal(["Video", "Audio", "Subtitle"], entry.StreamData!.Streams!.Select(track => track.Type)));
        Assert.Equal(shown.Count, TracksRead(next));
        Assert.Equal(whole, Contents(next));
    }

    /// <summary>A whole save writes the tracks nobody asked for as they were read, and a copy of an entry does not read them.</summary>
    [Fact]
    public void ASaveAndACopyLeaveTheTracksUnread()
    {
        using var server = new Server(films: 200) { Tracks = SomeTracks() };
        string tracks, whole;
        using (var cache = server.Built()) tracks = Tracks(server.Snapshot);
        using (var next = server.Start())
        {
            foreach (var film in server.Films.Take(100)) film.CommunityRating = 3;
            Server.Save(next, server.Films.Take(100).ToArray());
            Assert.False(File.Exists(server.Changes)); // written whole
            Assert.Equal(100, TracksRead(next));       // the films built anew
            Assert.True(next.TryGetEntry(server.Films[150].Id, out var entry));
            var copy = entry.Clone();
            Assert.True(copy.SavedStreams!.IsText);
            Assert.Same(copy.StreamData, entry.StreamData); // read once for both
            whole = Contents(next);
        }

        Assert.Equal(tracks, Tracks(server.Snapshot));
        Assert.Equal(whole, server.AfterRestart());

        static string Tracks(string file) => string.Join('\n', JsonNode.Parse(File.ReadAllText(file))!["Items"]!.AsObject().OrderBy(item => item.Key, StringComparer.Ordinal).Select(item => item.Value!["StreamData"]!.ToJsonString()));
    }

    /// <summary>
    /// A library scan saves every title again. The index compares each with what it has: unread tracks stay text, or such a
    /// night would leave the memory full of tracks nobody shows.
    /// </summary>
    [Fact]
    public void AScanOfUnchangedFilmsLeavesTheirTracksUnread()
    {
        using var server = new Server(films: 40) { Tracks = SomeTracks() };
        server.Built().Dispose();
        using var next = server.Start();
        var before = next.LastModified;
        Server.Save(next, server.Films.ToArray());
        Assert.Equal((before, 0), (next.LastModified, TracksRead(next)));

        server.Tracks[0].Height = 1080; // another file under the same name
        server.Tracks[0].Width = 1920;
        Server.Save(next, server.Films[5]);
        Assert.Equal((true, 1), (next.LastModified > before, TracksRead(next))); // seen, and built anew
    }

    /// <summary>
    /// Part of the saved index was lost or changed by hand. A start only looks for the end of a title's tracks, so damage among
    /// them shows later, to the first who asks: that title has none, the others keep theirs, and every title is read again, as
    /// after a start that refused the file.
    /// </summary>
    [Theory]
    [InlineData("\"Codec\":\"eac3\"", "\"Codec\":eac")]
    [InlineData("\"Channels\":6", "\"Channels\":\"six\"")]
    [InlineData("\"Codec\":\"eac3\"", "\"Codec\":5")]
    public async Task ADamagedIndexIsBuiltAgainWhenItsDamageShows(string saved, string found)
    {
        using var server = new Server(films: 20) { Tracks = SomeTracks() };
        server.Built().Dispose();
        BreakTracks(server, server.Films[3], saved, found);

        using var next = server.Start();
        Assert.Equal((20, false), (next.Count, next.NeedsFullBuild));
        server.ItemsRead = 0;
        Assert.True(next.TryGetEntry(server.Films[4].Id, out var other) && next.TryGetEntry(server.Films[3].Id, out var damaged) && damaged.StreamData!.Streams == null);
        Assert.Equal(3, other.StreamData!.Streams!.Count);

        await next.AfterSaveWork.WaitAsync(Until.Hang);
        Assert.True(next.TryGetEntry(server.Films[3].Id, out var repaired));
        Assert.Equal(3, repaired.StreamData!.Streams?.Count);
        Assert.Equal((20, false), (server.ItemsRead, next.NeedsFullBuild));
        Assert.Equal(Contents(next), server.AfterRestart());
    }

    /// <summary>
    /// The same damage, or a file somebody only gave line breaks, and a fact of that film changes before anybody asks for its
    /// tracks. Written as they stand among the later changes, such tracks would end their reading: the next start would drop
    /// that save and every one after it.
    /// </summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task TracksChangedInTheFileTakeNoLaterChangeWithThem(bool damaged)
    {
        using var server = new Server(films: 200) { Tracks = SomeTracks() };
        server.Built().Dispose();
        if (damaged) BreakTracks(server, server.Films[3], "\"Codec\":\"eac3\"", "\"Codec\":eac");
        else GiveLineBreaks(server);

        SignTwoFilms(server);
        using var next = server.Start();
        await next.AfterSaveWork.WaitAsync(Until.Hang);
        Assert.Equal((2, 0), (Signed(server, next), TracksRead(next)));
        next.SaveToDisk();
        await next.AfterSaveWork.WaitAsync(Until.Hang); // what the save found wrong

        using var again = server.Start();
        Assert.Equal((200, 2, false), (again.Count, Signed(server, again), again.NeedsFullBuild));
        Assert.True(again.TryGetEntry(server.Films[3].Id, out var film));
        Assert.Equal(3, film.StreamData!.Streams?.Count);
    }

    /// <summary>
    /// Both together, and the server stops with that save. The save does not try to read the tracks: it would write that the
    /// film has none, and no start would find anything wrong with that.
    /// </summary>
    [Fact]
    public async Task DamageBetweenLineBreaksIsStillFoundAfterASaveAndAStop()
    {
        using var server = new Server(films: 200) { Tracks = SomeTracks() };
        server.Built().Dispose();
        BreakTracks(server, server.Films[3], "\"Channels\":6", "\"Channels\":\"six\"");
        GiveLineBreaks(server);
        SignTwoFilms(server);
        using (var next = server.Start())
        {
            await next.AfterSaveWork.WaitAsync(Until.Hang);
            Assert.Equal((2, 0), (Signed(server, next), TracksRead(next)));
        }

        using var again = server.Start();
        Assert.Equal((200, 2, false), (again.Count, Signed(server, again), again.NeedsFullBuild));
        Assert.True(again.TryGetEntry(server.Films[3].Id, out var film));
        Assert.Null(film.StreamData!.Streams);
        await again.AfterSaveWork.WaitAsync(Until.Hang);
        Assert.True(again.TryGetEntry(server.Films[3].Id, out film));
        Assert.Equal(3, film.StreamData!.Streams?.Count);
    }

    /// <summary>
    /// Somebody opens the damaged film while the whole index is being written, and the server is stopped hard before the index was
    /// built again. Whenever that is, the next start has the damage to find, or knows that it has to build: a file that says that
    /// the film has no tracks would be believed for good.
    /// </summary>
    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    [InlineData(3)]
    [InlineData(4)]
    public async Task DamageThatShowsWhileTheIndexIsWrittenIsNotSavedAsAFilmWithoutTracks(int moment)
    {
        using var server = new Server(films: 20) { Tracks = SomeTracks() };
        server.Built().Dispose();
        BreakTracks(server, server.Films[3], "\"Codec\":\"eac3\"", "\"Codec\":eac");
        var left = server.Snapshot + ".left";
        using (var next = server.Start())
        {
            foreach (var film in server.Films.Skip(10)) film.CommunityRating = 3;
            Server.Apply(next, server.Films.Skip(10).ToArray()); // too many to go beside the snapshot
            var stopped = new TaskCompletionSource();
            server.Library = stopped.Task;
            var opened = false;
            server.DuringASave(moment, () => opened = next.TryGetEntry(server.Films[3].Id, out var film) && film.StreamData!.Streams == null);
            next.SaveToDisk();
            Assert.True(opened);
            File.Copy(server.Snapshot, left);
            stopped.SetResult();
            await next.AfterSaveWork.WaitAsync(Until.Hang);
        }

        File.Move(left, server.Snapshot, overwrite: true);
        File.Delete(server.Changes);
        using var again = server.Start();
        if (again.NeedsFullBuild) return;
        Assert.True(again.TryGetEntry(server.Films[3].Id, out var found));
        _ = found.StreamData;
        await again.AfterSaveWork.WaitAsync(Until.Hang);
        Assert.True(again.TryGetEntry(server.Films[3].Id, out found));
        Assert.Equal(3, found.StreamData!.Streams?.Count);
    }

    // The next start finds other rules than the index was made under, and gives two films their tag without reading any tracks.
    private static void SignTwoFilms(Server server)
    {
        server.Films[3].Tags = server.Films[4].Tags = ["Signed"];
        server.Settings.CustomTagRules = CustomTagRuleSet.Normalize([new CustomTagRule { Match = "tag", Value = "Signed", Label = "Signed" }]);
    }

    private static int Signed(Server server, TagCacheService cache) => server.Films.Count(film => cache.TryGetEntry(film.Id, out var entry) && entry.CustomTags?.Length == 1);

    private static void GiveLineBreaks(Server server) =>
        File.WriteAllText(server.Snapshot, JsonNode.Parse(File.ReadAllText(server.Snapshot))!.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));

    private static void BreakTracks(Server server, Movie film, string saved, string found)
    {
        var text = File.ReadAllText(server.Snapshot);
        var at = text.IndexOf(saved, text.IndexOf($"\"{film.Id:N}\":{{", StringComparison.Ordinal), StringComparison.Ordinal);
        File.WriteAllText(server.Snapshot, text[..at] + found + text[(at + saved.Length)..]);
    }

    /// <summary>The snapshot is read in pieces: entries lie across their ends, and one is larger than a piece.</summary>
    [Fact]
    public void ALargeSnapshotIsReadAsItWasWritten()
    {
        using var server = new Server(films: 3000);
        foreach (var film in server.Films) film.Genres = ["Drama", "Ünï \"quoted\" \\ " + film.Name, string.Join(' ', Enumerable.Repeat(film.Name, 60))];
        server.Films[1500].Genres = [new string('x', 3_000_000), "Drama"];
        using var cache = server.Built();
        Assert.True(new FileInfo(server.Snapshot).Length > 5_000_000);
        Assert.Equal(Contents(cache), server.AfterRestart());

        // The properties in another order, with white space and one this version does not know.
        var node = JsonNode.Parse(File.ReadAllText(server.Snapshot))!.AsObject();
        var turned = new JsonObject(node.Reverse().Select(property => KeyValuePair.Create(property.Key, property.Value?.DeepClone()))) { ["Later"] = new JsonObject { ["Items"] = new JsonArray(1, "}") } };
        File.WriteAllText(server.Snapshot, turned.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
        Assert.Equal(Contents(cache), server.AfterRestart());
    }

    [Theory]
    [InlineData(0.0)]
    [InlineData(0.3)]
    [InlineData(0.9999)]
    public void ASnapshotCutOffIsNotLoaded(double kept)
    {
        using var server = new Server(films: 2000);
        using (server.Built()) { }
        var whole = File.ReadAllBytes(server.Snapshot);
        File.WriteAllBytes(server.Snapshot, whole[..(int)(whole.Length * kept)]);
        using var cache = server.Start();
        Assert.Equal(0, cache.Count);
        Assert.True(cache.NeedsFullBuild);
    }

    [Theory]
    [InlineData("null")]
    [InlineData("[]")]
    [InlineData("{}")]
    [InlineData("{\"SchemaVersion\":1053,\"Items\":null}")]
    [InlineData("{\"SchemaVersion\":1053,\"Items\":[]}")]
    [InlineData("{\"SchemaVersion\":1053,\"StatusLists\":[],\"StatusListRefs\":{},\"Items\":{}}")]
    public void AFileWithoutEntriesStartsEmpty(string content)
    {
        using var server = new Server(films: 1);
        File.WriteAllText(server.Snapshot, content);
        using var cache = server.Start();
        Assert.Equal(0, cache.Count);
        Assert.True(cache.NeedsFullBuild);
    }

    [Fact]
    public void TheLastOfTwoEntriesWithOneKeyCounts()
    {
        using var server = new Server(films: 1);
        var key = server.Films[0].Id.ToString("N");
        File.WriteAllText(server.Snapshot, $$"""{"SchemaVersion":{{TagCacheService.CurrentCacheSchemaVersion}},"Version":3,"Items":{"{{key}}":{"Type":"Movie","CommunityRating":1},"{{key}}":{"Type":"Movie","CommunityRating":2} } }""");
        using var cache = server.Start();
        Assert.True(cache.TryGetEntry(server.Films[0].Id, out var entry));
        Assert.Equal(2, entry.CommunityRating);
    }

    /// <summary>Turning the server-side cache off gives its memory back: nothing may still hold the old entries.</summary>
    [Fact]
    public void AReleasedCacheIsNotKeptByWhatTheFilesHold()
    {
        using var server = new Server(films: 20);
        using var cache = server.Built();
        cache.OnServerModeDisabled();
        Assert.Null(typeof(TagCacheService).GetField("_savedCache", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache));
    }

    /// <summary>One edited film shows its new tags when its editor goes back to it; the changes of a scan still gather.</summary>
    [Fact]
    public void AChangeAfterAQuietTimeIsAppliedAtOnceAndTheNextOnesGather()
    {
        static FieldInfo Field(string name) => typeof(TagCacheService).GetField(name, BindingFlags.Instance | BindingFlags.NonPublic)!;
        static TimeSpan Waits(TagCacheService cache) => TimeSpan.FromTicks((long)Field("_batchDebounceTicks").GetValue(cache)!);
        using var server = new Server(films: 3);
        using (var quiet = server.Built())
        {
            Field("_lastFlushTicks").SetValue(quiet, 0L);
            quiet.EnqueueUpdate(server.Films[0].Id);
            Assert.InRange(Waits(quiet), TimeSpan.Zero, TimeSpan.FromMilliseconds(300));
        }

        using var scanning = server.Built();
        scanning.EnqueueUpdate(server.Films[0].Id);
        Field("_lastFlushTicks").SetValue(scanning, 0L);
        scanning.EnqueueUpdate(server.Films[1].Id);
        Assert.Equal(TimeSpan.FromSeconds(3), Waits(scanning)); // the batch it joins was already waiting
        Server.Save(scanning);
        Assert.NotEqual(0L, Field("_lastFlushTicks").GetValue(scanning));

        var flushed = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        Assert.Equal(TimeSpan.FromSeconds(3), TagCacheService.DebounceAfter(flushed.Ticks, flushed.AddSeconds(3)));
        Assert.Equal(TimeSpan.FromMilliseconds(300), TagCacheService.DebounceAfter(flushed.Ticks, flushed.AddSeconds(3.1)));
    }
}
