using System.Reflection;
using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Media;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags.Resolution;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using MediaBrowser.Model.IO;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// Upstream ee1c92dc (#1029). A collection's language tags are the union of its linked members' (issue #1022):
/// when a member's file gains or loses an audio or subtitle track, or the member is
/// deleted, the collection's cache entry follows: through the incremental flush
/// (Jellyfin raises no event for the BoxSet itself), through the reconciliation for
/// a change made while nothing was listening, and once after loading a snapshot
/// written before collections followed their members.
/// </summary>
[Collection("Plugin singleton")]
public class TagCacheCollectionLanguagesTests
{
    // Jellyfin derives an item's kind from its class name, so the doubles keep it.
    private sealed class Movie : MediaBrowser.Controller.Entities.Movies.Movie
    {
        public List<MediaSourceInfo> Sources { get; set; } = [];
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => Sources;
    }

    /// <summary>A folder-based box set: Jellyfin loads its members from disk as real children.</summary>
    private sealed class BoxSet : MediaBrowser.Controller.Entities.Movies.BoxSet
    {
        public List<BaseItem> RealChildren { get; set; } = [];
        public override IEnumerable<BaseItem> Children => RealChildren;
        public override bool IsVisible(Jellyfin.Database.Implementations.Entities.User user, bool skipAllowedTagsCheck = false) => true;
    }

    private sealed class Episode : MediaBrowser.Controller.Entities.TV.Episode
    {
        public List<MediaSourceInfo> Sources { get; set; } = [];
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => Sources;
    }

    private static List<MediaSourceInfo> Tracks(params string[] audio) =>
        [new() { MediaStreams = [new() { Type = MediaStreamType.Video, Height = 1080 }, .. audio.Select(language => new MediaStream { Type = MediaStreamType.Audio, Language = language })] }];

    private sealed class Library
    {
        public readonly List<BaseItem> Items = new();
        public readonly Mock<ILibraryManager> Mock = new();
        /// <summary>When false, a reconciliation sees no item saved since its marker.</summary>
        public bool ReportSavedItems = true;
        /// <summary>
        /// Each item's top parent (the physical folder under the root) when set; a query's TopParentIds then
        /// match it exactly, as Jellyfin 12.4's item repository does for these kinds. Null ignores TopParentIds.
        /// </summary>
        public Dictionary<Guid, Guid>? TopParents;

        public Library()
        {
            IEnumerable<BaseItem> Select(InternalItemsQuery q)
            {
                if (q.MinDateLastSaved != null && !ReportSavedItems) return Array.Empty<BaseItem>();
                IEnumerable<BaseItem> selected = Items;
                if (q.ItemIds?.Length > 0) selected = selected.Where(i => q.ItemIds.Contains(i.Id));
                else if (q.IncludeItemTypes?.Length > 0) selected = selected.Where(i => q.IncludeItemTypes.Contains(i.GetBaseItemKind()));
                if (TopParents != null && q.TopParentIds?.Length > 0) selected = selected.Where(i => TopParents.TryGetValue(i.Id, out var top) && q.TopParentIds.Contains(top));
                if (q.ParentId != Guid.Empty) selected = selected.Where(i => i.ParentId == q.ParentId || (i is MediaBrowser.Controller.Entities.TV.Episode e && e.SeriesId == q.ParentId));
                return selected.Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue).ToArray();
            }

            Mock.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).Select(i => i.Id).ToArray());
            Mock.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).ToArray());
            Mock.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => Items.SingleOrDefault(i => i.Id == id));
            Mock.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => Items.SingleOrDefault(i => i.Id == id));
        }
    }

    private static void Flush(TagCacheService cache) =>
        typeof(TagCacheService).GetMethod("FlushPending", BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(cache, null);

    /// <summary>Two flushes: the member's own change, then the collection it queued.</summary>
    private static void FlushTwice(TagCacheService cache)
    {
        Flush(cache);
        Flush(cache);
    }

    private static string[] Audio(TagCacheService cache, BaseItem item) =>
        cache.TryGetEntry(item.Id, out var entry) ? (entry.AudioLanguages ?? Array.Empty<string>()).Order(StringComparer.Ordinal).ToArray() : throw new InvalidOperationException("no entry for " + item.Name);

    private static long Stamp(TagCacheService cache, BaseItem item) =>
        cache.TryGetEntry(item.Id, out var entry) ? entry.LastUpdated : throw new InvalidOperationException("no entry for " + item.Name);

    /// <summary>Runs <paramref name="body"/> with a fresh cache over <paramref name="library"/>.</summary>
    /// <param name="library">The library.</param>
    /// <param name="body">What to do with the cache.</param>
    /// <param name="serverMode">Whether the server keeps the cache; when it does not, every entry is built when asked for.</param>
    private static void WithCache(Library library, Action<TagCacheService> body, bool serverMode = true)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = serverMode;
        var previous = BaseItem.LibraryManager;
        var previousLogger = BaseItem.Logger;
        BaseItem.LibraryManager = library.Mock.Object;
        // Jellyfin logs a link it cannot resolve (a deleted member) through this.
        BaseItem.Logger = NullLogger<BaseItem>.Instance;
        try
        {
            using var cache = new TagCacheService(library.Mock.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
            if (serverMode) cache.BuildFullCache(null, CancellationToken.None);
            body(cache);
        }
        finally
        {
            BaseItem.LibraryManager = previous;
            BaseItem.Logger = previousLogger;
        }
    }

    /// <summary>
    /// A child whose rating limit hides one title of a collection got that title's languages in the collection's tags,
    /// though Jellyfin does not list it for them: the tags name only what the members this user can see carry, and a
    /// series counts with the episodes this user can see. Everyone who sees every member gets the whole union, and a
    /// member hidden later reaches a copy the browser already holds.
    /// </summary>
    [Fact]
    public void ACollectionNamesOnlyTheLanguagesOfTheMembersAUserCanSee()
    {
        var library = new Library();
        var open = new Movie { Id = Guid.NewGuid(), Name = "Open", Sources = Tracks("eng") };
        var secret = new Movie { Id = Guid.NewGuid(), Name = "Secret", Sources = Tracks("fre") };
        var show = new Series { Id = Guid.NewGuid(), Name = "Show" };
        Episode Make(int number, string audio) => new() { Id = Guid.NewGuid(), SeriesId = show.Id, ParentId = show.Id, ParentIndexNumber = 1, IndexNumber = number, Sources = Tracks(audio) };
        var seen = Make(1, "jpn");
        var late = Make(2, "kor");
        LinkedChild Link(BaseItem item) => new() { ItemId = item.Id };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [Link(open), Link(secret), Link(show)] };
        library.Items.AddRange(new BaseItem[] { open, secret, show, seen, late, box });
        var child = new Jellyfin.Database.Implementations.Entities.User("child", "default", "default") { Id = Guid.NewGuid(), MaxParentalRatingScore = 10 };
        var adult = new Jellyfin.Database.Implementations.Entities.User("adult", "default", "default") { Id = Guid.NewGuid() };
        var hidden = new List<BaseItem> { secret, late };
        var all = library.Mock.Object.GetItemIds(new InternalItemsQuery());
        library.Mock.Setup(l => l.GetItemIds(It.Is<InternalItemsQuery>(q => q.User == child)))
            .Returns((InternalItemsQuery q) => all.Except(hidden.Select(item => item.Id)).Where(id => q.ItemIds.Length == 0 || q.ItemIds.Contains(id)).ToArray());

        WithCache(library, cache =>
        {
            string[] Of(TagCacheEntry entry) => entry.AudioLanguages!.Order(StringComparer.Ordinal).ToArray();
            string[] Whole(Jellyfin.Database.Implementations.Entities.User user) => Of(cache.GetCacheForUser(user, out _, out _)[box.Id.ToString("N")]);
            string[] Asked(Jellyfin.Database.Implementations.Entities.User user) => Of(cache.GetEntriesForUser(user, [box.Id.ToString("N")], out _)[box.Id.ToString("N")]);
            string[] Poster(Jellyfin.Database.Implementations.Entities.User user) => cache.TryGetEntry(box.Id, out var entry) ? Of(cache.FilterForUser(entry, box.Id, user, box)) : [];

            Assert.Equal(["eng", "jpn"], Asked(child)); // before the whole access set is known
            Assert.Equal(["eng", "jpn"], Whole(child));
            Assert.Equal(["eng", "jpn"], Asked(child));
            Assert.Equal(["eng", "jpn"], Poster(child));
            foreach (var read in new[] { Whole, Asked, Poster }) Assert.Equal(["eng", "fre", "jpn", "kor"], read(adult));
            // What the browser asks for card by card (/tag-data) says the same.
            foreach (var viewer in new[] { child, adult })
                Assert.Equal(Poster(viewer), cache.GetContainerTagsForUser(box, viewer)!.AudioLanguages!.Order(StringComparer.Ordinal));

            // The movie is hidden too: the copy the browser holds is corrected by the next reconcile.
            _ = cache.GetCacheForUser(child, out _, out var cursor);
            hidden.Add(open);
            cache.InvalidateUserAccess();
            var delta = cache.GetReconcileForUser(child, cursor, null, false, out _, out _, out _, out _, out _);
            Assert.Equal(["jpn"], Of(delta[box.Id.ToString("N")]));
        });
    }

    // Native posters draw tags with the server's cache off too: then no member has an entry to read its languages from.
    [Fact]
    public void WithTheServerCacheOffACollectionPosterStillNamesWhatTheUserCanSee()
    {
        var library = new Library();
        var open = new Movie { Id = Guid.NewGuid(), Name = "Open", Sources = Tracks("eng") };
        var secret = new Movie { Id = Guid.NewGuid(), Name = "Secret", Sources = Tracks("fre") };
        var show = new Series { Id = Guid.NewGuid(), Name = "Show" };
        Episode Make(int number, string audio) => new() { Id = Guid.NewGuid(), SeriesId = show.Id, ParentId = show.Id, ParentIndexNumber = 1, IndexNumber = number, Sources = Tracks(audio) };
        var seen = Make(1, "jpn");
        var late = Make(2, "kor");
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new() { ItemId = open.Id }, new() { ItemId = secret.Id }, new() { ItemId = show.Id }] };
        library.Items.AddRange(new BaseItem[] { open, secret, show, seen, late, box });
        var child = new Jellyfin.Database.Implementations.Entities.User("child", "default", "default") { Id = Guid.NewGuid(), MaxParentalRatingScore = 10 };
        var adult = new Jellyfin.Database.Implementations.Entities.User("adult", "default", "default") { Id = Guid.NewGuid() };
        var hidden = new List<BaseItem> { secret, late };
        var (all, everything) = (library.Mock.Object.GetItemIds(new InternalItemsQuery()), new Func<InternalItemsQuery, IReadOnlyList<BaseItem>>(library.Mock.Object.GetItemList));
        var plain = everything(new InternalItemsQuery { ParentId = show.Id, IncludeItemTypes = [Jellyfin.Data.Enums.BaseItemKind.Episode] });
        library.Mock.Setup(l => l.GetItemIds(It.Is<InternalItemsQuery>(q => q.User == child)))
            .Returns((InternalItemsQuery q) => all.Except(hidden.Select(item => item.Id)).Where(id => q.ItemIds.Length == 0 || q.ItemIds.Contains(id)).ToArray());
        library.Mock.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.User == child)))
            .Returns((InternalItemsQuery q) => plain.Except(hidden).Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue).ToArray());
        PlacedLibrary.OneForAll(library.Mock);

        WithCache(library, cache =>
        {
            Assert.False(cache.TryGetEntry(open.Id, out _));
            string[] Poster(Jellyfin.Database.Implementations.Entities.User user) => cache.FilterForUser(cache.BuildEntryOnDemand(box)!, box.Id, user, box).AudioLanguages!.Order(StringComparer.Ordinal).ToArray();
            Assert.Equal(["eng", "jpn"], Poster(child));
            Assert.Equal(["eng", "fre", "jpn", "kor"], Poster(adult));
            Assert.Null(cache.GetContainerTagsForUser(box, adult)); // a list of posters does not wait for every member's media

            hidden.Remove(secret); // only an episode of the member is hidden
            Assert.Equal(["eng", "fre", "jpn"], Poster(child));
            // What cannot be read is left out, and the poster is still drawn.
            library.Mock.Setup(l => l.GetItemById(show.Id)).Throws(new InvalidOperationException("fixture: database is locked"));
            Assert.Equal(["eng", "fre"], Poster(child));
        }, serverMode: false);
    }

    [Fact]
    public void AMemberLosingATrackUpdatesItsCollectionsOnly()
    {
        var library = new Library();
        var dubbed = new Movie { Id = Guid.NewGuid(), Name = "Dubbed", Sources = Tracks("eng", "fre") };
        var other = new Movie { Id = Guid.NewGuid(), Name = "Other", Sources = Tracks("jpn") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = dubbed.Id }, new LinkedChild { ItemId = other.Id }] };
        var unrelated = new BoxSet { Id = Guid.NewGuid(), Name = "Unrelated", LinkedChildren = [new LinkedChild { ItemId = other.Id }] };
        library.Items.AddRange(new BaseItem[] { dubbed, other, box, unrelated });

        WithCache(library, cache =>
        {
            Assert.Equal(new[] { "eng", "fre", "jpn" }, Audio(cache, box));
            var unrelatedStamp = Stamp(cache, unrelated);

            // The file is remuxed without its French track; Jellyfin reports the movie only.
            dubbed.Sources = Tracks("eng");
            cache.EnqueueUpdate(dubbed.Id);
            FlushTwice(cache);

            Assert.Equal(new[] { "eng" }, Audio(cache, dubbed));
            Assert.Equal(new[] { "eng", "jpn" }, Audio(cache, box));
            Assert.Equal(new[] { "jpn" }, Audio(cache, unrelated));
            Assert.Equal(unrelatedStamp, Stamp(cache, unrelated));

            // A track added back reaches the collection the same way.
            dubbed.Sources = Tracks("eng", "ger");
            cache.EnqueueUpdate(dubbed.Id);
            FlushTwice(cache);
            Assert.Equal(new[] { "eng", "ger", "jpn" }, Audio(cache, box));
        });
    }

    /// <summary>
    /// "Just Added" on a collection reads its newest member's added date, never the collection's own:
    /// Jellyfin creates automatic TMDB collections again on a library scan, which resets that date.
    /// </summary>
    [Fact]
    public void ACollectionIsJustAddedByItsNewestMemberNotItsOwnDate()
    {
        var now = new DateTime(2026, 10, 30, 12, 0, 0, DateTimeKind.Utc);
        var library = new Library();
        var old = new Movie { Id = Guid.NewGuid(), Name = "Old", DateCreated = now.AddYears(-3), Sources = Tracks("eng") };
        var older = new Movie { Id = Guid.NewGuid(), Name = "Older", DateCreated = now.AddYears(-5), Sources = Tracks("eng") };
        // Recreated by last night's scan: its own date is new, its members are not.
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", DateCreated = now.AddHours(-6), LinkedChildren = [new LinkedChild { ItemId = old.Id }, new LinkedChild { ItemId = older.Id }] };
        var empty = new BoxSet { Id = Guid.NewGuid(), Name = "Empty", DateCreated = now.AddHours(-6) };
        library.Items.AddRange(new BaseItem[] { old, older, box, empty });
        var settings = PosterTagSettings.FromUserSettings(new Jellyfin.Plugin.JellyfinEnhanced.Configuration.JellyfinEnhancedUserSettings { StatusTagsEnabled = true },
            new Jellyfin.Plugin.JellyfinEnhanced.Configuration.PluginConfiguration { StatusTagsEnabled = true });
        var context = new PosterStatusContext(new DateTimeOffset(now));
        string? Badge(TagCacheService cache, BaseItem item) => cache.TryGetEntry(item.Id, out var entry) ? StatusRules.Resolve(entry, settings, context)?.Key : throw new InvalidOperationException("no entry");

        WithCache(library, cache =>
        {
            Assert.True(cache.TryGetEntry(box.Id, out var built));
            Assert.Equal(TagCacheService.ToUnixMilliseconds(old.DateCreated), built.LatestEpisodeAdded);
            Assert.Equal(old.Id.ToString("N"), built.LatestEpisodeId);
            Assert.Null(Badge(cache, box));
            Assert.True(cache.TryGetEntry(empty.Id, out var noMembers));
            Assert.Null(noMembers.LatestEpisodeAdded);
            Assert.Null(noMembers.LatestEpisodeId);
            Assert.Null(Badge(cache, empty));

            // A film arrives and joins the collection: Jellyfin reports the movie and the collection.
            var arrival = new Movie { Id = Guid.NewGuid(), Name = "Arrival", DateCreated = now.AddDays(-1), Sources = Tracks("eng") };
            library.Items.Add(arrival);
            box.LinkedChildren = [.. box.LinkedChildren, new LinkedChild { ItemId = arrival.Id }];
            // Cache off, or before the first build: a native poster's on-demand entry already reads the new member.
            Assert.Equal(TagCacheService.ToUnixMilliseconds(arrival.DateCreated), cache.BuildEntryOnDemand(box)!.LatestEpisodeAdded);
            // The collection first, before its member has an entry of its own.
            cache.EnqueueUpdate(box.Id);
            Flush(cache);
            cache.EnqueueUpdate(arrival.Id);
            FlushTwice(cache);
            Assert.True(cache.TryGetEntry(box.Id, out var joined));
            Assert.Equal(TagCacheService.ToUnixMilliseconds(arrival.DateCreated), joined.LatestEpisodeAdded);
            Assert.Equal(arrival.Id.ToString("N"), joined.LatestEpisodeId);
            Assert.Equal("just_added", Badge(cache, box));

            // Its Date Added is edited back two years; Jellyfin reports the movie only.
            arrival.DateCreated = now.AddYears(-2);
            cache.EnqueueUpdate(arrival.Id);
            FlushTwice(cache);
            Assert.True(cache.TryGetEntry(box.Id, out var edited));
            Assert.Equal(TagCacheService.ToUnixMilliseconds(arrival.DateCreated), edited.LatestEpisodeAdded);
            Assert.Null(Badge(cache, box));
            arrival.DateCreated = now.AddDays(-1);
            cache.EnqueueUpdate(arrival.Id);
            FlushTwice(cache);
            Assert.Equal("just_added", Badge(cache, box));

            // Deleted again: the collection goes back to its older members.
            library.Items.Remove(arrival);
            cache.EnqueueRemoval(arrival.Id);
            FlushTwice(cache);
            Assert.True(cache.TryGetEntry(box.Id, out var left));
            Assert.Equal(old.Id.ToString("N"), left.LatestEpisodeId);
            Assert.Null(Badge(cache, box));
        });
    }

    /// <summary>A collection of home videos or episodes (not only movies and series) is still badged by a member added recently.</summary>
    [Fact]
    public void ACollectionOfOtherTaggedKindsIsJustAddedByItsNewestMember()
    {
        var now = new DateTime(2026, 10, 30, 12, 0, 0, DateTimeKind.Utc);
        var library = new Library();
        var clip = new Video { Id = Guid.NewGuid(), Name = "Clip", DateCreated = now.AddDays(-1) };
        var oldClip = new Video { Id = Guid.NewGuid(), Name = "Old clip", DateCreated = now.AddYears(-2) };
        // Not a kind the cache holds: its date never counts (no user's access set could vouch for it).
        var album = new MediaBrowser.Controller.Entities.Audio.MusicAlbum { Id = Guid.NewGuid(), Name = "Album", DateCreated = now.AddHours(-1) };
        // A collection inside the collection, recreated by last night's scan: its own date says nothing either.
        var inner = new BoxSet { Id = Guid.NewGuid(), Name = "Inner", DateCreated = now.AddHours(-2), LinkedChildren = [new LinkedChild { ItemId = oldClip.Id }] };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Clips", DateCreated = now.AddYears(-1), LinkedChildren = [new LinkedChild { ItemId = clip.Id }, new LinkedChild { ItemId = oldClip.Id }, new LinkedChild { ItemId = album.Id }, new LinkedChild { ItemId = inner.Id }] };
        var outer = new BoxSet { Id = Guid.NewGuid(), Name = "Outer", DateCreated = now.AddYears(-1), LinkedChildren = [new LinkedChild { ItemId = inner.Id }, new LinkedChild { ItemId = oldClip.Id }] };
        // A folder-based box set: its members are real children, not links.
        var inFolder = new Video { Id = Guid.NewGuid(), Name = "In folder", DateCreated = now.AddDays(-2) };
        var folderBox = new BoxSet { Id = Guid.NewGuid(), Name = "Folder box", DateCreated = now.AddYears(-1), RealChildren = [inFolder] };
        library.Items.AddRange(new BaseItem[] { clip, oldClip, album, inner, box, outer, folderBox, inFolder });

        WithCache(library, cache =>
        {
            Assert.True(cache.TryGetEntry(box.Id, out var built));
            Assert.Equal(TagCacheService.ToUnixMilliseconds(clip.DateCreated), built.LatestEpisodeAdded);
            Assert.Equal(clip.Id.ToString("N"), built.LatestEpisodeId);
            Assert.True(cache.TryGetEntry(outer.Id, out var nested));
            Assert.Equal(oldClip.Id.ToString("N"), nested.LatestEpisodeId);
            Assert.True(cache.TryGetEntry(folderBox.Id, out var folderBuilt));
            Assert.Equal(inFolder.Id.ToString("N"), folderBuilt.LatestEpisodeId);
        });
    }

    /// <summary>A collection kept as a folder has its films as real children, not as links: they count as a linked film does.</summary>
    [Fact]
    public void ACollectionKeptAsAFolderNamesTheLanguagesOfItsFilms()
    {
        var library = new Library();
        var linked = new Movie { Id = Guid.NewGuid(), Name = "Linked", Sources = Tracks("eng") };
        var inFolder = new Movie { Id = Guid.NewGuid(), Name = "In folder", Sources = Tracks("ger") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Folder box", RealChildren = [inFolder, linked], LinkedChildren = [new LinkedChild { ItemId = linked.Id }] };
        library.Items.AddRange(new BaseItem[] { linked, inFolder, box });
        WithCache(library, cache =>
        {
            Assert.Equal(["eng", "ger"], Audio(cache, box));
            // A track that comes later reaches the collection, as from a linked film.
            inFolder.Sources = Tracks("ger", "jpn");
            cache.EnqueueUpdate(inFolder.Id);
            FlushTwice(cache);
            Assert.Equal(["eng", "ger", "jpn"], Audio(cache, box));
        });
    }

    /// <summary>The version before stored no languages for such a collection, and Jellyfin does not save it again by itself.</summary>
    [Fact]
    public void AfterAnUpdateTheNightlyRefreshGivesAFolderCollectionItsLanguages()
    {
        var library = new Library();
        var film = new Movie { Id = Guid.NewGuid(), Name = "In folder", Sources = Tracks("ger") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Folder box", RealChildren = [film] };
        library.Items.AddRange(new BaseItem[] { film, box });
        WithCache(library, cache =>
        {
            cache.SaveToDisk();
            var path = (string)typeof(TagCacheService).GetProperty("CacheFilePath", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache)!;
            var saved = JsonNode.Parse(File.ReadAllText(path))!.AsObject();
            saved["SchemaVersion"] = TagCacheService.SnapshotSchemaVersion - TagCacheService.CurrentCacheSchemaVersion + 53;
            var entry = saved["Items"]![box.Id.ToString("N")]!.AsObject();
            entry.Remove("AudioLanguages");
            entry["QualityEpisodeIds"] = new JsonArray();
            File.WriteAllText(path, saved.ToJsonString());
            cache.OldestServable = 53;
            cache.LoadFromDisk();
            Assert.Empty(Audio(cache, box));

            cache.ReconcileCache(null, CancellationToken.None);

            Assert.Equal(["ger"], Audio(cache, box));
        });
    }

    // A home video has streams like a movie (Jellyfin derives the kind from the class name).
    private sealed class Video : MediaBrowser.Controller.Entities.Video
    {
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => Tracks("eng");
    }

    /// <summary>
    /// A member that is no movie or series gives a collection its "Just Added" date too, so an edit of its Date
    /// Added, or its removal, reaches the collection like a movie's. Jellyfin reports only the member.
    /// </summary>
    [Theory]
    [InlineData("home video", false)]
    [InlineData("episode", false)]
    [InlineData("folder", false)]
    [InlineData("home video", true)] // after a restart on a snapshot whose member index names movies and series only
    public void ADateEditOrRemovalOfAnyDatedMemberReachesItsCollection(string member, bool olderSnapshot)
    {
        var now = new DateTime(2026, 10, 30, 12, 0, 0, DateTimeKind.Utc);
        var library = new Library();
        BaseItem edited = member == "episode"
            ? new Episode { Id = Guid.NewGuid(), Name = "Edited", DateCreated = now.AddDays(-1), Sources = Tracks("eng"), IndexNumber = 1, ParentIndexNumber = 1 }
            : new Video { Id = Guid.NewGuid(), Name = "Edited", DateCreated = now.AddDays(-1) };
        var other = new Video { Id = Guid.NewGuid(), Name = "Other", DateCreated = now.AddYears(-2) };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", DateCreated = now.AddYears(-1) };
        if (member == "folder") box.RealChildren = [edited, other];
        else box.LinkedChildren = [new LinkedChild { ItemId = edited.Id }, new LinkedChild { ItemId = other.Id }];
        library.Items.AddRange(new[] { edited, other, box });

        WithCache(library, cache =>
        {
            string? Newest() => cache.TryGetEntry(box.Id, out var entry) ? entry.LatestEpisodeId : "no entry";
            long? Added() => cache.TryGetEntry(box.Id, out var entry) ? entry.LatestEpisodeAdded : null;
            Assert.Equal(edited.Id.ToString("N"), Newest());
            if (olderSnapshot)
            {
                LoadAsOlderVersionSaved(cache, box);
            }

            edited.DateCreated = now.AddYears(-1);
            cache.EnqueueUpdate(edited.Id);
            FlushTwice(cache);
            Assert.Equal((edited.Id.ToString("N"), TagCacheService.ToUnixMilliseconds(edited.DateCreated)), (Newest(), Added()));

            // Saved again with nothing new: the collection is not rebuilt.
            var stamp = Stamp(cache, box);
            cache.EnqueueUpdate(edited.Id);
            FlushTwice(cache);
            Assert.Equal(stamp, Stamp(cache, box));

            library.Items.Remove(edited);
            box.RealChildren.Remove(edited);
            cache.EnqueueRemoval(edited.Id);
            FlushTwice(cache);
            Assert.Equal(other.Id.ToString("N"), Newest());
        });
    }

    /// <summary>Load the snapshot an older version would have saved: its member index names a collection's movies and series only.</summary>
    private static void LoadAsOlderVersionSaved(TagCacheService cache, BaseItem box, params BaseItem[] moviesAndSeries)
    {
        cache.SaveToDisk();
        var path = (string)typeof(TagCacheService).GetProperty("CacheFilePath", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache)!;
        var saved = JsonNode.Parse(File.ReadAllText(path))!.AsObject();
        saved.Remove("DatedCollectionMembers");
        saved["CollectionMembers"] = new JsonObject { [box.Id.ToString("N")] = new JsonArray(moviesAndSeries.Select(member => (JsonNode)member.Id.ToString("N")).ToArray()) };
        File.WriteAllText(path, saved.ToJsonString());
        cache.LoadFromDisk();
        FlushTwice(cache);
    }

    /// <summary>
    /// After an upgrade a collection whose newest member is a film, which the older version's index names, follows
    /// its home videos too. The repair is done once: the next snapshot carries the whole index, under a name of its
    /// own, so the older version finds none in it and repairs its own way.
    /// </summary>
    [Fact]
    public void AfterAnUpgradeACollectionFollowsItsOlderHomeVideoToo()
    {
        var now = new DateTime(2026, 10, 30, 12, 0, 0, DateTimeKind.Utc);
        var library = new Library();
        var film = new Movie { Id = Guid.NewGuid(), Name = "Film", DateCreated = now.AddDays(-9), Sources = Tracks("eng") };
        var clip = new Video { Id = Guid.NewGuid(), Name = "Clip", DateCreated = now.AddYears(-1) };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = film.Id }, new LinkedChild { ItemId = clip.Id }] };
        library.Items.AddRange(new BaseItem[] { film, clip, box });
        WithCache(library, cache =>
        {
            LoadAsOlderVersionSaved(cache, box, film);
            clip.DateCreated = now;
            cache.EnqueueUpdate(clip.Id);
            FlushTwice(cache);
            Assert.True(cache.TryGetEntry(box.Id, out var entry));
            Assert.Equal(clip.Id.ToString("N"), entry.LatestEpisodeId);

            cache.SaveToDisk();
            var path = (string)typeof(TagCacheService).GetProperty("CacheFilePath", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache)!;
            var saved = JsonNode.Parse(File.ReadAllText(path))!.AsObject();
            Assert.Equal(TagCacheService.SnapshotSchemaVersion, saved["SchemaVersion"]!.GetValue<int>());
            Assert.False(saved.ContainsKey("CollectionMembers"));
            Assert.Equal(new[] { film.Id.ToString("N"), clip.Id.ToString("N") }.Order(), saved["DatedCollectionMembers"]![box.Id.ToString("N")]!.AsArray().Select(id => id!.GetValue<string>()).Order());
        });
    }

    [Fact]
    public void AnEpisodeTrackChangeReachesACollectionOfItsSeries()
    {
        var library = new Library();
        var series = new Series { Id = Guid.NewGuid(), Name = "Show" };
        var season = new Season { Id = Guid.NewGuid(), Name = "Season 1", ParentId = series.Id, SeriesId = series.Id, IndexNumber = 1 };
        var episode = new Episode { Id = Guid.NewGuid(), Name = "Pilot", ParentId = season.Id, SeasonId = season.Id, SeriesId = series.Id, IndexNumber = 1, ParentIndexNumber = 1, Sources = Tracks("eng", "spa") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = series.Id }] };
        library.Items.AddRange(new BaseItem[] { series, season, episode, box });

        WithCache(library, cache =>
        {
            Assert.Equal(new[] { "eng", "spa" }, Audio(cache, box));

            // The monitor queues an episode with its season and series.
            episode.Sources = Tracks("eng");
            cache.EnqueueUpdate(episode.Id);
            cache.EnqueueUpdate(season.Id);
            cache.EnqueueUpdate(series.Id);
            FlushTwice(cache);

            Assert.Equal(new[] { "eng" }, Audio(cache, series));
            Assert.Equal(new[] { "eng" }, Audio(cache, box));
        });
    }

    [Fact]
    public void ADeletedMemberLeavesItsCollection()
    {
        var library = new Library();
        var gone = new Movie { Id = Guid.NewGuid(), Name = "Gone", Sources = Tracks("ita") };
        var kept = new Movie { Id = Guid.NewGuid(), Name = "Kept", Sources = Tracks("eng") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = gone.Id }, new LinkedChild { ItemId = kept.Id }] };
        library.Items.AddRange(new BaseItem[] { gone, kept, box });

        WithCache(library, cache =>
        {
            Assert.Equal(new[] { "eng", "ita" }, Audio(cache, box));

            // The collection still names the deleted id; Jellyfin reports only the removal.
            library.Items.Remove(gone);
            cache.EnqueueRemoval(gone.Id);
            FlushTwice(cache);

            Assert.False(cache.TryGetEntry(gone.Id, out _));
            Assert.Equal(new[] { "eng" }, Audio(cache, box));
        });
    }

    [Fact]
    public void ADeletedMemberWhoseLinkWasAlreadyClearedLeavesItsCollection()
    {
        var library = new Library();
        var gone = new Movie { Id = Guid.NewGuid(), Name = "Gone", Sources = Tracks("ita") };
        var kept = new Movie { Id = Guid.NewGuid(), Name = "Kept", Sources = Tracks("eng") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = gone.Id }, new LinkedChild { ItemId = kept.Id }] };
        library.Items.AddRange(new BaseItem[] { gone, kept, box });

        WithCache(library, cache =>
        {
            library.Items.Remove(gone);
            // Something resolved the collection's links first: Jellyfin cleared the dead one.
            Assert.Equal(new[] { kept.Id }, box.GetLinkedChildren().Select(child => child.Id));
            Assert.Equal(Guid.Empty, box.LinkedChildren[0].ItemId);

            cache.EnqueueRemoval(gone.Id);
            FlushTwice(cache);
            Assert.Equal(new[] { "eng" }, Audio(cache, box));
        });
    }

    [Fact]
    public void AChangeThatKeepsTheLanguagesQueuesNoCollection()
    {
        var library = new Library();
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Movie", Sources = Tracks("eng") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = movie.Id }] };
        library.Items.AddRange(new BaseItem[] { movie, box });

        WithCache(library, cache =>
        {
            var boxLookups = 0;
            library.Mock.Setup(l => l.GetItemById<BaseItem>(box.Id)).Returns(() => { boxLookups++; return box; });

            // A rating edit changes the movie's entry but not its languages: the
            // collection is neither checked nor rebuilt.
            movie.CommunityRating = 7.5f;
            cache.EnqueueUpdate(movie.Id);
            FlushTwice(cache);
            Assert.Equal(7.5f, cache.TryGetEntry(movie.Id, out var entry) ? entry.CommunityRating : null);
            Assert.Equal(0, boxLookups);

            // The same hook sees a language change reach the collection.
            movie.Sources = Tracks("eng", "kor");
            cache.EnqueueUpdate(movie.Id);
            FlushTwice(cache);
            Assert.True(boxLookups > 0);
            Assert.Equal(new[] { "eng", "kor" }, Audio(cache, box));
        });
    }

    [Fact]
    public void AMemberJellyfinDeletedAndUnlinkedLeavesItsCollection()
    {
        var library = new Library();
        var gone = new Movie { Id = Guid.NewGuid(), Name = "Gone", Sources = Tracks("ita") };
        var kept = new Movie { Id = Guid.NewGuid(), Name = "Kept", Sources = Tracks("eng") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = gone.Id }, new LinkedChild { ItemId = kept.Id }] };
        library.Items.AddRange(new BaseItem[] { gone, kept, box });

        WithCache(library, cache =>
        {
            // Jellyfin 12 deletes the item's link rows with it: the collection, reloaded,
            // no longer names the deleted member at all.
            library.Items.Remove(gone);
            box.LinkedChildren = [new LinkedChild { ItemId = kept.Id }];
            cache.EnqueueRemoval(gone.Id);
            FlushTwice(cache);
            Assert.Equal(new[] { "eng" }, Audio(cache, box));
        });
    }

    [Fact]
    public void AMemberInAnExcludedLibraryStillReachesItsCollection()
    {
        var library = new Library();
        var excludedLibrary = new Folder { Id = Guid.NewGuid(), Name = "Excluded" };
        var shown = new Movie { Id = Guid.NewGuid(), Name = "Shown", Sources = Tracks("eng") };
        var hidden = new Movie { Id = Guid.NewGuid(), Name = "Excluded member", Sources = Tracks("spa") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = shown.Id }, new LinkedChild { ItemId = hidden.Id }] };
        library.Items.AddRange(new BaseItem[] { shown, hidden, box });
        library.Mock.Setup(l => l.GetCollectionFolders(It.IsAny<BaseItem>())).Returns((BaseItem item) =>
            item.Id == hidden.Id ? new List<Folder> { excludedLibrary } : new List<Folder>());

        WithCache(library, cache =>
        {
            Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced.Instance!.Configuration.TagCacheExcludeLibraries = true;
            Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced.Instance.Configuration.TagCacheExcludedLibraryIds = excludedLibrary.Id.ToString();
            // The excluded member has no entry of its own.
            cache.EnqueueUpdate(hidden.Id);
            FlushTwice(cache);
            Assert.False(cache.TryGetEntry(hidden.Id, out _));
            Assert.Equal(new[] { "eng", "spa" }, Audio(cache, box));

            // Its collection still takes its languages, so a track change reaches it.
            hidden.Sources = Tracks("spa", "por");
            cache.EnqueueUpdate(hidden.Id);
            FlushTwice(cache);
            Assert.Equal(new[] { "eng", "por", "spa" }, Audio(cache, box));
        });
    }

    [Fact]
    public void ExcludingOneLibraryKeepsTheOthersInTheFullBuildAndTheReconcileSweep()
    {
        // The setting and GetVirtualFolders name a library by its collection folder; an item's stored
        // top parent is the library's physical folder, a different id.
        var library = new Library { TopParents = new() };
        var movies = new CollectionFolder { Id = Guid.NewGuid(), Name = "Movies", PhysicalFolderIds = [Guid.NewGuid()] };
        var excluded = new CollectionFolder { Id = Guid.NewGuid(), Name = "Excluded", PhysicalFolderIds = [Guid.NewGuid()] };
        var shown = new Movie { Id = Guid.NewGuid(), Name = "Shown", Sources = Tracks("eng") };
        var hidden = new Movie { Id = Guid.NewGuid(), Name = "Hidden", Sources = Tracks("spa") };
        library.Items.AddRange(new BaseItem[] { movies, excluded, shown, hidden });
        library.TopParents[shown.Id] = movies.PhysicalFolderIds[0];
        library.TopParents[hidden.Id] = excluded.PhysicalFolderIds[0];
        library.Mock.Setup(l => l.GetCollectionFolders(It.IsAny<BaseItem>())).Returns((BaseItem item) =>
            new List<Folder> { item.Id == hidden.Id ? excluded : movies });
        library.Mock.Setup(l => l.GetVirtualFolders()).Returns(new List<VirtualFolderInfo>
        {
            new() { ItemId = movies.Id.ToString("N"), Name = "Movies" },
            new() { ItemId = excluded.Id.ToString("N"), Name = "Excluded" },
        });

        WithCache(library, cache =>
        {
            Assert.True(cache.TryGetEntry(shown.Id, out _));
            Assert.True(cache.TryGetEntry(hidden.Id, out _));
            Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced.Instance!.Configuration.TagCacheExcludeLibraries = true;
            Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced.Instance.Configuration.TagCacheExcludedLibraryIds = excluded.Id.ToString();

            cache.BuildFullCache(null, CancellationToken.None);
            Assert.True(cache.TryGetEntry(shown.Id, out _), "the included library is still built");
            Assert.False(cache.TryGetEntry(hidden.Id, out _), "the excluded library is not");

            cache.ReconcileCache(null, CancellationToken.None);
            Assert.True(cache.TryGetEntry(shown.Id, out _), "the reconcile does not sweep the included library");
        });
    }

    /// <summary>A collection of an included movie and one in an excluded library, the latter without an entry.</summary>
    private static (Library Library, Movie Shown, Movie Hidden, BoxSet Box, Folder Excluded) WithExcludedMember()
    {
        var library = new Library();
        var excluded = new Folder { Id = Guid.NewGuid(), Name = "Excluded" };
        var shown = new Movie { Id = Guid.NewGuid(), Name = "Shown", Sources = Tracks("eng") };
        var hidden = new Movie { Id = Guid.NewGuid(), Name = "Excluded member", Sources = Tracks("spa") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = shown.Id }, new LinkedChild { ItemId = hidden.Id }] };
        library.Items.AddRange(new BaseItem[] { shown, hidden, box });
        library.Mock.Setup(l => l.GetCollectionFolders(It.IsAny<BaseItem>())).Returns((BaseItem item) =>
            item.Id == hidden.Id ? new List<Folder> { excluded } : new List<Folder>());
        // The reconciliation reads only the libraries left after the exclusion.
        library.Mock.Setup(l => l.GetVirtualFolders()).Returns(new List<VirtualFolderInfo>
        {
            new() { ItemId = excluded.Id.ToString("N"), Name = "Excluded" },
            new() { ItemId = Guid.NewGuid().ToString("N"), Name = "Movies" },
        });
        return (library, shown, hidden, box, excluded);
    }

    /// <summary>Excludes <paramref name="excluded"/> and drops the entry its member had from the full build.</summary>
    private static void Exclude(TagCacheService cache, Folder excluded, BaseItem member)
    {
        Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced.Instance!.Configuration.TagCacheExcludeLibraries = true;
        Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced.Instance.Configuration.TagCacheExcludedLibraryIds = excluded.Id.ToString();
        cache.EnqueueUpdate(member.Id);
        FlushTwice(cache);
        Assert.False(cache.TryGetEntry(member.Id, out _));
    }

    [Fact]
    public void ADeletedMemberInAnExcludedLibraryLeavesItsCollection()
    {
        var (library, _, hidden, box, excluded) = WithExcludedMember();
        WithCache(library, cache =>
        {
            Exclude(cache, excluded, hidden);
            Assert.Equal(new[] { "eng", "spa" }, Audio(cache, box));

            // Deleted and unlinked by Jellyfin 12; the member never had an entry to remove.
            library.Items.Remove(hidden);
            box.LinkedChildren = [box.LinkedChildren[0]];
            cache.EnqueueRemoval(hidden.Id);
            FlushTwice(cache);
            Assert.Equal(new[] { "eng" }, Audio(cache, box));
        });
    }

    [Fact]
    public void AReconciliationCatchesAnExcludedMemberChangedWhileNothingListened()
    {
        var (library, _, hidden, box, excluded) = WithExcludedMember();
        WithCache(library, cache =>
        {
            Exclude(cache, excluded, hidden);
            // The reconciliation only reads items of included libraries, and nothing was saved.
            hidden.Sources = Tracks("spa", "por");
            library.ReportSavedItems = false;
            cache.ReconcileCache(null, CancellationToken.None);
            Flush(cache);
            Assert.Equal(new[] { "eng", "por", "spa" }, Audio(cache, box));
        });
    }

    /// <summary>A film was put into a folder inside a collection that is a folder, while nothing listened; Jellyfin saves only the film.</summary>
    [Fact]
    public void AReconciliationQueuesTheCollectionANewFilmLiesIn()
    {
        var library = new Library();
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Movie", Sources = Tracks("eng") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", RealChildren = [movie] };
        library.Items.AddRange(new BaseItem[] { movie, box });
        // Enough others that one new film is no reason to build everything again.
        for (var i = 0; i < 40; i++) library.Items.Add(new Movie { Id = Guid.NewGuid(), Name = $"Other {i}", Sources = Tracks("eng") });
        WithCache(library, cache =>
        {
            var group = new Folder { Id = Guid.NewGuid(), Name = "Phase 1", ParentId = box.Id };
            var late = new Movie { Id = Guid.NewGuid(), Name = "Late", ParentId = group.Id, Sources = Tracks("jpn") };
            (group.Children, box.RealChildren) = ([late], [movie, group]);
            library.Items.AddRange(new BaseItem[] { group, late });
            library.ReportSavedItems = false;
            cache.ReconcileCache(null, CancellationToken.None);
            Flush(cache);
            Assert.Equal(new[] { "eng", "jpn" }, Audio(cache, box));
        });
    }

    [Fact]
    public void AnExcludedMemberResavedWithTheSameLanguagesQueuesNoCollection()
    {
        var (library, _, hidden, box, excluded) = WithExcludedMember();
        WithCache(library, cache =>
        {
            Exclude(cache, excluded, hidden);
            var boxLookups = 0;
            library.Mock.Setup(l => l.GetItemById<BaseItem>(box.Id)).Returns(() => { boxLookups++; return box; });

            // A library scan or chapter task re-saves the item without changing its tracks.
            hidden.CommunityRating = 6f;
            cache.EnqueueUpdate(hidden.Id);
            FlushTwice(cache);
            Assert.Equal(0, boxLookups);

            hidden.Sources = Tracks("spa", "jpn");
            cache.EnqueueUpdate(hidden.Id);
            FlushTwice(cache);
            Assert.True(boxLookups > 0);
            Assert.Equal(new[] { "eng", "jpn", "spa" }, Audio(cache, box));
        });
    }

    [Fact]
    public void AMemberChangedJustBeforeShutdownReachesItsCollectionAfterRestart()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var library = new Library();
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Movie", Sources = Tracks("eng", "fre") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = movie.Id }] };
        library.Items.AddRange(new BaseItem[] { movie, box });
        var previous = BaseItem.LibraryManager;
        var previousLogger = BaseItem.Logger;
        BaseItem.LibraryManager = library.Mock.Object;
        BaseItem.Logger = NullLogger<BaseItem>.Instance;
        try
        {
            TagCacheService Create() => new(library.Mock.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
            using (var before = Create())
            {
                before.BuildFullCache(null, CancellationToken.None);
                // The change is still queued when the server stops: shutdown applies the
                // movie but leaves its collection to the next start.
                movie.Sources = Tracks("eng");
                before.EnqueueUpdate(movie.Id);
            }

            using var cache = Create();
            cache.LoadFromDisk();
            Assert.Equal(new[] { "eng" }, Audio(cache, movie));
            Assert.Equal(new[] { "eng", "fre" }, Audio(cache, box));
            Flush(cache);
            Assert.Equal(new[] { "eng" }, Audio(cache, box));
        }
        finally
        {
            BaseItem.LibraryManager = previous;
            BaseItem.Logger = previousLogger;
        }
    }

    /// <summary>
    /// What a collection was built from is saved when it changed, and only then: after a restart a film added to it
    /// since the last whole snapshot still brings it along. That film's own entry names no collection.
    /// </summary>
    [Fact]
    public void AMemberAddedSinceTheLastWholeSnapshotStillReachesItsCollectionAfterARestart()
    {
        var library = new Library();
        var (first, added) = (new Movie { Id = Guid.NewGuid(), Name = "First", Sources = Tracks("eng") }, new Movie { Id = Guid.NewGuid(), Name = "Added", Sources = Tracks("fre") });
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = first.Id }] };
        library.Items.AddRange(new BaseItem[] { first, added, box });
        library.Items.AddRange(Enumerable.Range(0, 60).Select(i => new Movie { Id = Guid.NewGuid(), Name = "Other " + i, Sources = Tracks("eng") }));
        WithCache(library, cache =>
        {
            var path = (string)typeof(TagCacheService).GetProperty("CacheFilePath", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache)!;
            string[] Saves() => File.ReadAllLines(Path.Combine(Path.GetDirectoryName(path)!, "tag-cache-changes.jsonl"));
            void Save(BaseItem item)
            {
                cache.EnqueueUpdate(item.Id);
                FlushTwice(cache);
                cache.SaveToDisk();
            }

            var whole = File.ReadAllBytes(path);
            box.LinkedChildren = [new LinkedChild { ItemId = first.Id }, new LinkedChild { ItemId = added.Id }];
            Save(box);
            Assert.Contains(added.Id.ToString("N"), Assert.Single(Saves()));
            library.Items[^1].Name = "Renamed";
            Save(library.Items[^1]);
            Assert.False(JsonNode.Parse(Saves()[1])!.AsObject().ContainsKey("DatedCollectionMembers"));
            Assert.Equal(whole, File.ReadAllBytes(path));

            cache.OnServerModeDisabled(); // the memory is gone, as after a stop
            cache.LoadFromDisk();
            added.Sources = Tracks("ita");
            cache.EnqueueUpdate(added.Id);
            FlushTwice(cache);
            Assert.Equal(new[] { "eng", "ita" }, Audio(cache, box));
        });
    }

    /// <summary>The excluded-member fixture with a second collection sharing that member.</summary>
    private static (Library Library, Movie Hidden, BoxSet Box, BoxSet Other, Folder Excluded) WithSharedExcludedMember()
    {
        var (library, _, hidden, box, excluded) = WithExcludedMember();
        var otherMovie = new Movie { Id = Guid.NewGuid(), Name = "Other", Sources = Tracks("jpn") };
        var other = new BoxSet { Id = Guid.NewGuid(), Name = "Box 2", LinkedChildren = [new LinkedChild { ItemId = otherMovie.Id }, new LinkedChild { ItemId = hidden.Id }] };
        library.Items.AddRange(new BaseItem[] { otherMovie, other });
        return (library, hidden, box, other, excluded);
    }

    [Fact]
    public void AnExcludedMemberSharedByTwoCollectionsReachesBothWhenOneRebuildsFirst()
    {
        var (library, hidden, box, other, excluded) = WithSharedExcludedMember();
        WithCache(library, cache =>
        {
            Exclude(cache, excluded, hidden);
            Assert.Equal(new[] { "eng", "spa" }, Audio(cache, box));
            Assert.Equal(new[] { "jpn", "spa" }, Audio(cache, other));

            // The member's file changes, and one of its collections is rebuilt (renamed,
            // edited, another member changed) before the member's own event is applied.
            hidden.Sources = Tracks("por");
            cache.EnqueueUpdate(box.Id);
            Flush(cache);
            Assert.Equal(new[] { "eng", "por" }, Audio(cache, box));
            cache.EnqueueUpdate(hidden.Id);
            FlushTwice(cache);
            Assert.Equal(new[] { "jpn", "por" }, Audio(cache, other));
        });
    }

    [Fact]
    public void AnExcludedMemberSharedByTwoCollectionsReachesBothInOneBatch()
    {
        // The batch order follows a hash, so repeat with fresh ids.
        for (var attempt = 0; attempt < 16; attempt++)
        {
            var (library, hidden, box, other, excluded) = WithSharedExcludedMember();
            WithCache(library, cache =>
            {
                Exclude(cache, excluded, hidden);
                hidden.Sources = Tracks("por");
                cache.EnqueueUpdate(box.Id);
                cache.EnqueueUpdate(hidden.Id);
                FlushTwice(cache);
                Assert.Equal(new[] { "jpn", "por" }, Audio(cache, other));
            });
        }
    }

    [Fact]
    public void ANativePosterBuildOfACollectionLeavesItsMemberRecordAlone()
    {
        var (library, _, hidden, box, excluded) = WithExcludedMember();
        WithCache(library, cache =>
        {
            Exclude(cache, excluded, hidden);
            // The excluded member's file changes; a native poster of its collection is
            // drawn (an on-demand build) before the member's own event is applied.
            hidden.Sources = Tracks("por");
            Assert.Equal(new[] { "eng", "por" }, cache.BuildEntryOnDemand(box)!.AudioLanguages!.Order(StringComparer.Ordinal).ToArray());
            Assert.Equal(new[] { "eng", "spa" }, Audio(cache, box));
            cache.EnqueueUpdate(hidden.Id);
            FlushTwice(cache);
            Assert.Equal(new[] { "eng", "por" }, Audio(cache, box));
        });
    }

    [Fact]
    public void AManualRebuildForgetsACollectionDeletedMeanwhile()
    {
        var library = new Library();
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Movie", Sources = Tracks("eng") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = movie.Id }] };
        library.Items.AddRange(new BaseItem[] { movie, box });
        WithCache(library, cache =>
        {
            var index = (System.Collections.IDictionary)typeof(TagCacheService).GetField("_collectionMembers", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache)!;
            Assert.True(index.Contains(box.Id.ToString("N")));
            // Deleted while nothing listened; an admin rebuilds before any sweep.
            library.Items.Remove(box);
            cache.BuildFullCache(null, CancellationToken.None);
            Assert.False(index.Contains(box.Id.ToString("N")));
        });
    }

    [Fact]
    public void AManualRebuildReadsTheSeriesItBuilds()
    {
        var library = new Library();
        var series = new Series { Id = Guid.NewGuid(), Name = "Show" };
        var season = new Season { Id = Guid.NewGuid(), Name = "Season 1", ParentId = series.Id, SeriesId = series.Id, IndexNumber = 1 };
        var episode = new Episode { Id = Guid.NewGuid(), Name = "Pilot", ParentId = season.Id, SeasonId = season.Id, SeriesId = series.Id, IndexNumber = 1, ParentIndexNumber = 1, Sources = Tracks("eng", "spa") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = series.Id }] };
        library.Items.AddRange(new BaseItem[] { series, season, episode, box });
        WithCache(library, cache =>
        {
            // The episode changed and no event arrived; an admin rebuilds the cache.
            episode.Sources = Tracks("eng");
            cache.BuildFullCache(null, CancellationToken.None);
            Assert.Equal(new[] { "eng" }, Audio(cache, box));
        });
    }

    [Fact]
    public void TurningTheCacheOffKeepsAQueuedCollectionRebuild()
    {
        var library = new Library();
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Movie", Sources = Tracks("eng", "fre") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = movie.Id }] };
        library.Items.AddRange(new BaseItem[] { movie, box });
        WithCache(library, cache =>
        {
            // The movie's change is applied and its collection queued, then the cache is
            // turned off before the next flush and on again later.
            movie.Sources = Tracks("eng");
            cache.EnqueueUpdate(movie.Id);
            Flush(cache);
            Assert.Equal(new[] { "eng", "fre" }, Audio(cache, box));
            var config = Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced.Instance!.Configuration;
            config.TagCacheServerMode = false;
            cache.OnServerModeDisabled();
            config.TagCacheServerMode = true;
            library.ReportSavedItems = false;
            cache.OnServerModeEnabled();
            Flush(cache);
            Assert.Equal(new[] { "eng" }, Audio(cache, box));
        });
    }

    [Fact]
    public void AMemberLinkedByPathReachesItsCollection()
    {
        var library = new Library();
        const string path = "/movies/Pathed (2020)/Pathed (2020).mkv";
        var pathed = new Movie { Id = Guid.NewGuid(), Name = "Pathed", Path = path, Sources = Tracks("eng", "fre") };
        // A manual collection link can be stored by path only.
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { Path = path }] };
        library.Items.AddRange(new BaseItem[] { pathed, box });
        library.Mock.Setup(l => l.FindByPath(path, It.IsAny<bool?>())).Returns(pathed);
        var previousFileSystem = BaseItem.FileSystem;
        var fileSystem = new Mock<IFileSystem>();
        fileSystem.Setup(f => f.MakeAbsolutePath(It.IsAny<string>(), It.IsAny<string>())).Returns((string _, string file) => file);
        BaseItem.FileSystem = fileSystem.Object;
        try
        {
            WithCache(library, cache =>
            {
                Assert.Equal(new[] { "eng", "fre" }, Audio(cache, box));
                pathed.Sources = Tracks("eng");
                cache.EnqueueUpdate(pathed.Id);
                FlushTwice(cache);
                Assert.Equal(new[] { "eng" }, Audio(cache, box));
            });
        }
        finally
        {
            BaseItem.FileSystem = previousFileSystem;
        }
    }

    [Fact]
    public void AReconciliationCatchesAMemberChangedWhileNothingListened()
    {
        var library = new Library();
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Movie", Sources = Tracks("eng", "fre") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = movie.Id }] };
        library.Items.AddRange(new BaseItem[] { movie, box });

        WithCache(library, cache =>
        {
            // Jellyfin re-probed and saved the movie while no event reached the cache.
            movie.Sources = Tracks("eng");
            cache.ReconcileCache(null, CancellationToken.None);
            Assert.Equal(new[] { "eng" }, Audio(cache, movie));
            Flush(cache);
            Assert.Equal(new[] { "eng" }, Audio(cache, box));
        });
    }

    [Fact]
    public void AnUnchangedCollectionRebuiltAfterLoadingAnOldSnapshotStillSavesItsMembers()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var library = new Library();
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Movie", Sources = Tracks("eng") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = movie.Id }] };
        library.Items.AddRange(new BaseItem[] { movie, box });
        var previous = BaseItem.LibraryManager;
        var previousLogger = BaseItem.Logger;
        BaseItem.LibraryManager = library.Mock.Object;
        BaseItem.Logger = NullLogger<BaseItem>.Instance;
        try
        {
            TagCacheService Create() => new(library.Mock.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
            string file;
            using (var before = Create())
            {
                before.BuildFullCache(null, CancellationToken.None);
                before.SaveToDisk();
                file = (string)typeof(TagCacheService).GetProperty("CacheFilePath", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(before)!;
            }

            var json = JsonNode.Parse(File.ReadAllText(file))!.AsObject();
            Assert.True(json.Remove("DatedCollectionMembers"));
            File.WriteAllText(file, json.ToJsonString());

            using var cache = Create();
            cache.LoadFromDisk();
            var dirty = typeof(TagCacheService).GetField("_dirty", BindingFlags.Instance | BindingFlags.NonPublic)!;
            Assert.False((bool)dirty.GetValue(cache)!);
            Flush(cache);
            Assert.Equal(new[] { "eng" }, Audio(cache, box));
            Assert.True((bool)dirty.GetValue(cache)!, "the member index is saved although no entry changed");
        }
        finally
        {
            BaseItem.LibraryManager = previous;
            BaseItem.Logger = previousLogger;
        }
    }

    [Fact]
    public void ACollectionDeletedDuringTheUpgradeRepairDoesNotHoldBackTheIndex()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var library = new Library();
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Movie", Sources = Tracks("eng") };
        var kept = new BoxSet { Id = Guid.NewGuid(), Name = "Kept", LinkedChildren = [new LinkedChild { ItemId = movie.Id }] };
        var gone = new BoxSet { Id = Guid.NewGuid(), Name = "Gone", LinkedChildren = [new LinkedChild { ItemId = movie.Id }] };
        library.Items.AddRange(new BaseItem[] { movie, kept, gone });
        var previous = BaseItem.LibraryManager;
        var previousLogger = BaseItem.Logger;
        BaseItem.LibraryManager = library.Mock.Object;
        BaseItem.Logger = NullLogger<BaseItem>.Instance;
        try
        {
            TagCacheService Create() => new(library.Mock.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
            string file;
            using (var before = Create())
            {
                before.BuildFullCache(null, CancellationToken.None);
                before.SaveToDisk();
                file = (string)typeof(TagCacheService).GetProperty("CacheFilePath", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(before)!;
            }

            var json = JsonNode.Parse(File.ReadAllText(file))!.AsObject();
            Assert.True(json.Remove("DatedCollectionMembers"));
            File.WriteAllText(file, json.ToJsonString());

            using var cache = Create();
            cache.LoadFromDisk();
            // One collection is deleted, and an admin rebuilds before the one-time repair runs.
            library.Items.Remove(gone);
            cache.BuildFullCache(null, CancellationToken.None);
            cache.RemoveEntry(gone.Id);
            FlushTwice(cache);
            cache.SaveToDisk();
            var saved = JsonNode.Parse(File.ReadAllText(file))!.AsObject();
            Assert.True(saved.ContainsKey("DatedCollectionMembers"));
            Assert.NotNull(saved["DatedCollectionMembers"]![kept.Id.ToString("N")]);
        }
        finally
        {
            BaseItem.LibraryManager = previous;
            BaseItem.Logger = previousLogger;
        }
    }

    [Fact]
    public void ASnapshotFromBeforeCollectionsFollowedTheirMembersRebuildsThemOnLoad()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var library = new Library();
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Movie", Sources = Tracks("eng", "fre") };
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = movie.Id }] };
        library.Items.AddRange(new BaseItem[] { movie, box });
        var previous = BaseItem.LibraryManager;
        var previousLogger = BaseItem.Logger;
        BaseItem.LibraryManager = library.Mock.Object;
        BaseItem.Logger = NullLogger<BaseItem>.Instance;
        try
        {
            TagCacheService Create() => new(library.Mock.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
            string file;
            using (var before = Create())
            {
                before.BuildFullCache(null, CancellationToken.None);
                before.SaveToDisk();
                file = (string)typeof(TagCacheService).GetProperty("CacheFilePath", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(before)!;
            }

            // A snapshot an earlier version wrote: no member index. Meanwhile the movie
            // lost its French track and its own entry followed, but the collection did not.
            var json = JsonNode.Parse(File.ReadAllText(file))!.AsObject();
            Assert.True(json.Remove("DatedCollectionMembers"));
            var movieKey = movie.Id.ToString("N");
            json["Items"]![movieKey]!["AudioLanguages"] = new JsonArray("eng");
            File.WriteAllText(file, json.ToJsonString());
            movie.Sources = Tracks("eng");

            using var cache = Create();
            cache.LoadFromDisk();
            Assert.Equal(new[] { "eng", "fre" }, Audio(cache, box));
            // Saved before the repair ran (a crash now must not skip it): still no index.
            cache.SaveToDisk();
            Assert.False(JsonNode.Parse(File.ReadAllText(file))!.AsObject().ContainsKey("DatedCollectionMembers"));
            Flush(cache);
            Assert.Equal(new[] { "eng" }, Audio(cache, box));

            // The next snapshot carries the index, so a restart does not rebuild them again.
            cache.SaveToDisk();
            var saved = JsonNode.Parse(File.ReadAllText(file))!.AsObject();
            Assert.Equal(movieKey, saved["DatedCollectionMembers"]![box.Id.ToString("N")]![0]!.GetValue<string>());
        }
        finally
        {
            BaseItem.LibraryManager = previous;
            BaseItem.Logger = previousLogger;
        }
    }

    /// <summary>
    /// A library is left out of the index. What its titles add to a collection's languages is only known as one sum, and a
    /// viewer from whom an episode or a further file of them is hidden still got the whole sum. They are told of the ones
    /// they may open where the poster itself is asked for, and nothing where a list of posters waits.
    /// </summary>
    [Theory]
    [InlineData("an episode")]
    [InlineData("a further file")]
    public void ACollectionDoesNotNameTheLanguageOfWhatIsHiddenInATitleOutsideTheIndex(string what)
    {
        var library = new Library();
        var excluded = new Folder { Id = Guid.NewGuid(), Name = "Excluded" };
        var (seen, late) = (Guid.NewGuid(), Guid.NewGuid());
        BaseItem title;
        if (what == "an episode")
        {
            title = new Series { Id = Guid.NewGuid(), Name = "Show" };
            Episode Make(Guid id, int number, string audio) => new() { Id = id, SeriesId = title.Id, ParentId = title.Id, ParentIndexNumber = 1, IndexNumber = number, Sources = Tracks(audio) };
            library.Items.AddRange(new BaseItem[] { Make(seen, 1, "jpn"), Make(late, 2, "kor") });
        }
        else
        {
            MediaSourceInfo File(Guid id, string audio) => new() { Id = id.ToString("N"), MediaStreams = Tracks(audio)[0].MediaStreams };
            title = new Movie { Id = seen, Name = "Film", Sources = [File(seen, "jpn"), File(late, "kor")] };
            library.Items.Add(new Movie { Id = late, Name = "Film, further file", Sources = Tracks("kor") });
        }

        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new() { ItemId = title.Id }] };
        library.Items.AddRange(new BaseItem[] { title, box });
        library.Mock.Setup(l => l.GetCollectionFolders(It.IsAny<BaseItem>())).Returns((BaseItem item) => item.Id == box.Id ? new List<Folder>() : new List<Folder> { excluded });
        library.Mock.Setup(l => l.GetVirtualFolders()).Returns(new List<VirtualFolderInfo> { new() { ItemId = excluded.Id.ToString("N"), Name = "Excluded" }, new() { ItemId = Guid.NewGuid().ToString("N"), Name = "Collections" } });
        Jellyfin.Database.Implementations.Entities.User Limited(string name) => new(name, "default", "default") { Id = Guid.NewGuid(), MaxParentalRatingScore = 10 };
        var (adult, child) = (Limited("adult"), Limited("child")); // nothing here is above the limit of the first
        IEnumerable<BaseItem> Open() => library.Items.Where(item => item.Id != late);
        library.Mock.Setup(l => l.GetItemIds(It.Is<InternalItemsQuery>(q => q.User == child))).Returns((InternalItemsQuery q) => Open().Select(item => item.Id).Where(id => q.ItemIds.Length == 0 || q.ItemIds.Contains(id)).ToArray());
        library.Mock.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.User == child))).Returns((InternalItemsQuery q) => Open().OfType<Episode>().Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue).ToArray());
        library.Mock.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), adult)).Returns((Guid id, Jellyfin.Database.Implementations.Entities.User _) => library.Items.SingleOrDefault(item => item.Id == id));
        library.Mock.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), child)).Returns((Guid id, Jellyfin.Database.Implementations.Entities.User _) => library.Items.SingleOrDefault(item => item.Id == id && id != late));

        WithCache(library, cache =>
        {
            foreach (var item in library.Items.Where(item => item != box).ToList()) Exclude(cache, excluded, item);
            Assert.Equal(new[] { "jpn", "kor" }, Audio(cache, box));
            var id = box.Id.ToString("N");
            string Said(Jellyfin.Database.Implementations.Entities.User user)
            {
                string Of(string way, IEnumerable<string>? languages) => way + " " + string.Join("+", (languages ?? []).Order(StringComparer.Ordinal));
                return string.Join(", ",
                    Of("page:", cache.GetEntriesForUser(user, [id], out _)[id].AudioLanguages),
                    Of("whole list:", cache.GetCacheForUser(user, out _, out _)[id].AudioLanguages),
                    Of("title by title:", cache.GetContainerTagsForUser(box, user)!.AudioLanguages),
                    Of("poster:", cache.TryGetEntry(box.Id, out var held) ? cache.FilterForUser(held, box.Id, user, box).AudioLanguages : null));
            }

            Assert.Equal("page: jpn+kor, whole list: jpn+kor, title by title: jpn+kor, poster: jpn+kor", Said(adult));
            Assert.Equal("page: , whole list: , title by title: jpn, poster: jpn", Said(child));

            // The episode arrives again as another file, in the same language: it is not taken for a hidden one.
            if (library.Items.FirstOrDefault(item => item.Id == seen) is not Episode old) return;
            library.Items.Remove(old);
            library.Items.Add(new Episode { Id = Guid.NewGuid(), SeriesId = title.Id, ParentId = title.Id, ParentIndexNumber = 1, IndexNumber = 1, Sources = Tracks("jpn") });
            cache.EnqueueUpdate(title.Id);
            FlushTwice(cache);
            cache.InvalidateUserAccess();
            Assert.Equal("page: jpn+kor, whole list: jpn+kor, title by title: jpn+kor, poster: jpn+kor", Said(adult));
        });
    }

    /// <summary>
    /// Viewers who may see the same titles are sent one finished whole list. Two of them may see the same of the index and
    /// not the same of a library left out of it: then the list of the one names languages the other is not told of.
    /// </summary>
    [Theory]
    [InlineData("a film")]
    [InlineData("the title of a further file")]
    public void AFinishedWholeListIsNotHandedToSomebodyWhoSeesLessOfWhatIsOutsideTheIndex(string what)
    {
        var (library, shown, outside, box, excluded) = WithExcludedMember();
        if (what != "a film")
        {
            shown.PrimaryVersionId = outside.Id; // whoever sees its title finds this file behind it, and not in the list
            box.LinkedChildren = [box.LinkedChildren[0]];
        }

        Jellyfin.Database.Implementations.Entities.User Viewer(string name) => new(name, "default", "default") { Id = Guid.NewGuid(), MaxParentalRatingScore = 10 };
        var (adult, child) = (Viewer("adult"), Viewer("child"));
        library.Mock.Setup(l => l.GetItemIds(It.Is<InternalItemsQuery>(q => q.User == child)))
            .Returns((InternalItemsQuery q) => library.Items.Select(item => item.Id).Where(id => id != outside.Id && (q.ItemIds.Length == 0 || q.ItemIds.Contains(id))).ToArray());

        WithCache(library, cache =>
        {
            Exclude(cache, excluded, outside);
            var users = new Mock<IUserManager>();
            foreach (var user in new[] { adult, child }) users.Setup(u => u.GetUserById(user.Id)).Returns(user);
            var services = new Microsoft.Extensions.DependencyInjection.ServiceCollection();
            Microsoft.Extensions.DependencyInjection.LoggingServiceCollectionExtensions.AddLogging(services);
            // Jellyfin's settings: the plugin keeps those of its first answer for as long as the process runs.
            var json = Microsoft.Extensions.DependencyInjection.MvcServiceCollectionExtensions.AddControllers(services);
            Microsoft.Extensions.DependencyInjection.MvcCoreMvcBuilderExtensions.AddJsonOptions(json, options =>
                (options.JsonSerializerOptions.PropertyNamingPolicy, options.JsonSerializerOptions.DefaultIgnoreCondition) = (null, System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull));
            using var provider = Microsoft.Extensions.DependencyInjection.ServiceCollectionContainerBuilderExtensions.BuildServiceProvider(services);
            string Read(Jellyfin.Database.Implementations.Entities.User user, int? limit = null)
            {
                var controller = ApiAssetTests.Controller(new CoreFixture(), users.Object, library.Mock.Object, cache);
                controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(user.Id, false);
                using var stream = new MemoryStream();
                controller.HttpContext.RequestServices = provider;
                controller.HttpContext.Response.Body = stream;
                var result = ApiAssetTests.SiblingOf<Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.JeMediaTagsController>(controller).GetTagCache(user.Id, limit: limit).GetAwaiter().GetResult();
                result.ExecuteResultAsync(new Microsoft.AspNetCore.Mvc.ActionContext(controller.HttpContext, new Microsoft.AspNetCore.Routing.RouteData(), new Microsoft.AspNetCore.Mvc.Abstractions.ActionDescriptor())).GetAwaiter().GetResult();
                var items = JsonNode.Parse(System.Text.Encoding.UTF8.GetString(stream.ToArray()))!["items"]!.AsObject();
                var languages = items[box.Id.ToString("N")]!["AudioLanguages"]!;
                return items.Count + " titles, " + string.Join("+", languages.AsArray().Select(language => (string)language!).Order(StringComparer.Ordinal));
            }

            var (first, alone) = (Read(adult), Read(child, 100)); // a page of the list is made for whoever asks
            Assert.NotEqual(first, alone);
            Assert.Equal(alone, Read(child));
            Assert.Equal(first, Read(adult));
        });
    }
}
