using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Newtonsoft.Json;

namespace JE.Tests;

public class CoreSharedStoresTests
{
    [Fact]
    public void ReviewUpdatesPreserveCreationAndIsolateUserAndMediaKeys()
    {
        using var f = new CoreFixture();
        var events = 0;
        f.Manager.ReviewsChanged += () => events++;
        Assert.Null(f.Manager.UpsertReview("a", "movie", "1", "first", 4, "2020"));
        f.Manager.UpsertReview("b", "movie", "1", "other user", 2, "2020");
        f.Manager.UpsertReview("a", "tv", "1", "other media", 3, "2020");
        Assert.Equal(4, f.Manager.UpsertReview("a", "movie", "1", "edited", 5, "2021"));
        var reviews = f.Manager.GetAllReviews().Reviews;
        Assert.Equal(3, reviews.Count);
        Assert.Equal("2020", reviews["a:movie:1"].CreatedAt);
        Assert.Equal("2021", reviews["a:movie:1"].UpdatedAt);
        Assert.Equal("edited", reviews["a:movie:1"].Content);
        Assert.True(f.Manager.DeleteReview("a", "movie", "1", out var removed));
        Assert.Equal(5, removed);
        Assert.False(f.Manager.DeleteReview("a", "movie", "1", out _));
        Assert.Equal(5, events);
        Assert.Equal(2, f.Manager.GetAllReviews().Reviews.Count);
    }

    [Theory]
    [InlineData("")][InlineData("null")][InlineData("garbage")][InlineData("{}")][InlineData("{\"Reviews\":null}")][InlineData("{\"Reviews\":{\"a\":null}}")][InlineData("{\"Reviews\":{}} garbage")]
    public void CorruptReviewsCannotBeOverwritten(string content)
    {
        using var f = new CoreFixture();
        var path = Path.Combine(f.ConfigRoot, "reviews.json");
        File.WriteAllText(path, content);
        // Not "no reviews": the reader has to say that they could not be read.
        Assert.ThrowsAny<Exception>(() => f.Manager.GetAllReviews());
        Assert.ThrowsAny<Exception>(() => f.Manager.UpsertReview("a", "movie", "1", "new", 4, "2021"));
        Assert.ThrowsAny<Exception>(() => f.Manager.DeleteReview("a", "movie", "1", out _));
        Assert.Equal(content, File.ReadAllText(path));
        Assert.Equal(content, File.ReadAllText(Assert.Single(Directory.GetFiles(f.ConfigRoot, "reviews.json.corrupt-*"))));
    }

    [Fact]
    public void RepeatedWritesToOneCorruptStoreKeepOneCopyAndANewCorruptionGetsItsOwn()
    {
        using var f = new CoreFixture();
        var path = Path.Combine(f.ConfigRoot, "reviews.json");
        File.WriteAllText(path, "garbage");
        // The copy an attempt left before a restart.
        File.WriteAllText(path + ".corrupt-20200101000000", "garbage");
        Assert.ThrowsAny<Exception>(() => f.Manager.UpsertReview("a", "movie", "1", "new", 4, "2021"));
        Assert.Single(Directory.GetFiles(f.ConfigRoot, "reviews.json.corrupt-*"));
        // As long as the first one, but not the same.
        File.WriteAllText(path, "GARBAGE");
        Assert.ThrowsAny<Exception>(() => f.Manager.DeleteReview("a", "movie", "1", out _));
        Assert.Equal(["GARBAGE", "garbage"], Directory.GetFiles(f.ConfigRoot, "reviews.json.corrupt-*").Select(File.ReadAllText).Order(StringComparer.Ordinal));
    }

    [Fact]
    public void ReviewWritesReplaceTheStoreInsteadOfRewritingItInPlace()
    {
        using var f = new CoreFixture();
        f.Manager.UpsertReview("a", "movie", "1", "first", 4, "2020");
        var path = Path.Combine(f.ConfigRoot, "reviews.json");
        var before = File.ReadAllBytes(path);
        // The store as a reader opened it before the writes. Rewriting the file in place truncates
        // these bytes first, which is what a crash or a full disk leaves behind; a replacement keeps them.
        using (var held = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        {
            f.Manager.UpsertReview("b", "movie", "1", "second", 3, "2021");
            Assert.True(f.Manager.DeleteReview("a", "movie", "1", out _));
            using var seen = new MemoryStream();
            held.CopyTo(seen);
            Assert.Equal(before, seen.ToArray());
        }
        Assert.Equal(["b:movie:1"], f.Manager.GetAllReviews().Reviews.Keys);
        Assert.Equal(["reviews.json"], Directory.GetFiles(f.ConfigRoot, "reviews.json*").Select(Path.GetFileName));
    }

    /// <summary>
    /// Every screen of posters reads the reviews, and every rating and finished playback the activity: from memory, until the
    /// file is another. What somebody already holds never changes under them.
    /// </summary>
    [Fact]
    public void ASharedStoreIsReadAgainOnlyWhenItsFileIsAnother()
    {
        using var f = new CoreFixture();
        var path = Path.Combine(f.ConfigRoot, "reviews.json");
        void Edit(string text, DateTime written)
        {
            File.WriteAllText(path, text);
            File.SetLastWriteTimeUtc(path, written);
        }

        f.Manager.UpsertReview("a", "movie", "1", "first", 4, "2020");
        var first = f.Manager.GetAllReviews();
        Assert.Same(first, f.Manager.GetAllReviews());
        f.Manager.UpsertReview("a", "movie", "1", "other", 5, "2021");
        var second = f.Manager.GetAllReviews();
        Assert.Equal(("first", "other"), (first.Reviews["a:movie:1"].Content, second.Reviews["a:movie:1"].Content));
        Assert.Same(second, f.Manager.GetAllReviews());
        Assert.False(f.Manager.DeleteReview("nobody", "movie", "1", out _));
        Assert.Same(second, f.Manager.GetAllReviews());

        // Somebody edits the file, puts back a copy with an old date, damages it, repairs it, and takes it away.
        var text = File.ReadAllText(path);
        Edit(text.Replace("other", "third"), DateTime.UtcNow.AddMinutes(-1));
        var third = f.Manager.GetAllReviews();
        Assert.Equal("third", third.Reviews["a:movie:1"].Content);
        Assert.Same(third, f.Manager.GetAllReviews());
        Edit(text.Replace("other", "older"), DateTime.UtcNow.AddYears(-1));
        Assert.Equal("older", f.Manager.GetAllReviews().Reviews["a:movie:1"].Content);
        Edit("garbage", DateTime.UtcNow.AddMinutes(-2));
        Assert.ThrowsAny<Exception>(() => f.Manager.GetAllReviews());
        Assert.ThrowsAny<Exception>(() => f.Manager.GetAllReviews());
        Edit(text, DateTime.UtcNow.AddMinutes(-3));
        Assert.Equal("other", f.Manager.GetAllReviews().Reviews["a:movie:1"].Content);
        File.Delete(path);
        Assert.Empty(f.Manager.GetAllReviews().Reviews);

        // Written just now, it can be written once more without looking any different.
        // (A minute ahead, or a machine that stands still for two seconds here makes it an old file.)
        var now = DateTime.UtcNow.AddMinutes(1);
        Edit(text, now);
        Assert.Equal("other", f.Manager.GetAllReviews().Reviews["a:movie:1"].Content);
        Edit(text.Replace("other", "again"), now);
        Assert.Equal("again", f.Manager.GetAllReviews().Reviews["a:movie:1"].Content);

        f.Manager.RecordActivity("u", "i", "Watched", "2020", true, 1);
        var activity = f.Manager.GetAllActivity();
        f.Manager.RemoveActivity("u", "never a favorite", "Favorited");
        Assert.Same(activity, f.Manager.GetAllActivity());
        f.Manager.RecordActivity("u", "j", "Watched", "2021");
        Assert.Single(activity.Entries);
        Assert.Equal(2, f.Manager.GetAllActivity().Entries.Count);
    }

    [Fact]
    public void ConcurrentReviewWritesPreserveEveryUser()
    {
        using var f = new CoreFixture();
        Parallel.For(0, 40, i => f.Manager.UpsertReview(i.ToString(), "movie", "1", "review", 4, "2020"));
        Assert.Equal(40, f.Manager.GetAllReviews().Reviews.Count);
    }

    [Fact]
    public void WatchedActivityNeverDowngradesWhileFavoritesKeepOriginalTimestamp()
    {
        using var f = new CoreFixture();
        f.Manager.RecordActivity("u", "i", "Watched", "2020", true, 1);
        f.Manager.RecordActivity("u", "i", "Watched", "2021", false, .2);
        var watched = f.Manager.GetAllActivity().Entries["u:i:Watched"];
        Assert.True(watched.Completed);
        Assert.Equal(1, watched.Progress);
        Assert.Equal("2021", watched.OccurredAt);
        f.Manager.RecordActivity("u", "i", "Favorited", "2020");
        f.Manager.RecordActivity("u", "i", "Favorited", "2021");
        Assert.Equal("2020", f.Manager.GetAllActivity().Entries["u:i:Favorited"].OccurredAt);
        f.Manager.RemoveActivity("u", "i", "Favorited");
        f.Manager.RecordActivity("u", "i", "Favorited", "2022");
        Assert.Equal("2022", f.Manager.GetAllActivity().Entries["u:i:Favorited"].OccurredAt);
        Assert.Equal(2, f.Manager.GetAllActivity().Entries.Count);
    }

    [Theory]
    [InlineData("")][InlineData("null")][InlineData("{}")][InlineData("{\"Entries\":null}")]
    [InlineData("{\"Entries\":{\"a\":null}}")][InlineData("{\"Entries\":{}} garbage")]
    public void CorruptActivityReadIsLenientButMutationsPreserveOriginal(string content)
    {
        using var f = new CoreFixture();
        var path = Path.Combine(f.ConfigRoot, "activity.json");
        File.WriteAllText(path, content);
        Assert.Empty(f.Manager.GetAllActivity().Entries);
        Assert.ThrowsAny<Exception>(() => f.Manager.RecordActivity("u", "i", "Watched", "2020"));
        Assert.ThrowsAny<Exception>(() => f.Manager.RemoveActivity("u", "i", "Watched"));
        Assert.Equal(content, File.ReadAllText(path));
    }

    [Fact]
    public void ActivityRetentionDropsOldestAt500AndLeavesNoTemporaryFiles()
    {
        using var f = new CoreFixture();
        var store = new AllActivityStore();
        for (var i = 0; i < 499; i++) store.Entries[$"u:{i}:Watched"] = new ActivityEntry { OccurredAt = $"{i + 1:D5}" };
        // The oldest entry has the key that sorts last and is inserted last, so only its timestamp marks it as oldest.
        store.Entries["u:zzz:Watched"] = new ActivityEntry { OccurredAt = "00000" };
        File.WriteAllText(Path.Combine(f.ConfigRoot, "activity.json"), JsonConvert.SerializeObject(store));
        f.Manager.RecordActivity("u", "new", "Watched", "99999");
        var result = f.Manager.GetAllActivity().Entries;
        Assert.Equal(500, result.Count);
        Assert.False(result.ContainsKey("u:zzz:Watched"));
        Assert.True(result.ContainsKey("u:0:Watched"));
        Assert.True(result.ContainsKey("u:new:Watched"));
        Assert.Empty(Directory.GetFiles(f.ConfigRoot, "*.tmp"));
    }

    [Fact]
    public void ProcessedWatchlistCleanupPersistsOnlyRecentRecordsAndIsUserIsolated()
    {
        using var f = new CoreFixture();
        var id = Guid.NewGuid();
        f.Manager.SaveUserConfiguration(id.ToString(), "processed-watchlist-items.json", new ProcessedWatchlistItems { Items = [
            new() { TmdbId = 1, ProcessedAt = DateTime.UtcNow.AddDays(-400) },
            new() { TmdbId = 2, ProcessedAt = DateTime.UtcNow.AddDays(-1) }
        ] });
        f.Manager.CleanupOldProcessedWatchlistItems(id);
        Assert.Equal(2, Assert.Single(f.Manager.GetProcessedWatchlistItems(id).Items).TmdbId);
        Assert.Empty(f.Manager.GetProcessedWatchlistItems(Guid.NewGuid()).Items);
    }
}
