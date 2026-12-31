using Jellyfin.Plugin.JellyfinEnhanced.Features.Bookmarks;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Bookmarks.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Transport;
using Microsoft.AspNetCore.Mvc;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;

namespace JE.Tests.Features.Bookmarks;

[Collection("Plugin singleton")]
public class BookmarkDocumentTests
{
    private const string User = "abcdefabcdefabcdefabcdefabcdefab";
    private static string PathFor(CoreFixture f) => Path.Combine(f.ConfigRoot, User, "bookmark.json");
    private static void Write(CoreFixture f, string json) { Directory.CreateDirectory(Path.GetDirectoryName(PathFor(f))!); File.WriteAllText(PathFor(f), json); }
    private static BookmarkOperation Op(string kind, string? id = null, string? fields = null, string? source = null, double? offset = null) => new()
    { Kind = kind, Id = id, SourceId = source, Offset = offset, Fields = fields == null ? null : JsonSerializer.Deserialize<JsonElement>(fields) };
    private static BookmarkMutationRequest Request(string revision, params BookmarkOperation[] operations) => new() { Revision = revision, Operations = operations };

    [Theory]
    [InlineData("1e400")]
    [InlineData("1e-400")]
    [InlineData("0.123456789012345678901234567890123456789")]
    [InlineData("900719925474099312345678901234567890")]
    public void EditsAndCopiesPreserveRawProvenance(string number)
    {
        using var f = new CoreFixture();
        Write(f, "{\"future\":" + number + ",\"Bookmarks\":{\"Bm_A\":{\"ItemId\":\"old\",\"Timestamp\":12.5,\"Label\":\"keep\",\"CreatedAt\":\"creation\",\"future\":" + number + "},\"invalid\":17}}");
        var service = new BookmarkDocumentService(f.Manager);
        var snapshot = service.Read(User);
        Assert.True(service.TryMutate(User, Request(snapshot.Revision, Op("edit", "Bm_A", "{\"label\":\"edited\"}")), out var edited));
        Assert.True(service.TryMutate(User, Request(edited!.Revision, Op("copy", "Bm_B", "{\"itemId\":\"new\",\"seasonNumber\":2,\"episodeNumber\":4}", "Bm_A", 2.25)), out var copied));
        Assert.True(service.TryMutate(User, Request(copied!.Revision, Op("replace", "Bm_C", "{\"itemId\":\"third\"}", "Bm_B", -100)), out _));
        using var json = JsonDocument.Parse(File.ReadAllText(PathFor(f)));
        Assert.Equal(number, json.RootElement.GetProperty("future").GetRawText());
        var records = json.RootElement.GetProperty("Bookmarks");
        Assert.False(records.TryGetProperty("Bm_B", out _));
        Assert.Equal(17, records.GetProperty("invalid").GetInt32());
        foreach (var id in new[] { "Bm_A", "Bm_C" })
        {
            var record = records.GetProperty(id);
            Assert.Equal(number, record.GetProperty("future").GetRawText());
            Assert.Equal("edited", record.GetProperty("Label").GetString());
            Assert.Equal("creation", record.GetProperty("CreatedAt").GetString());
        }
        Assert.Equal(0, records.GetProperty("Bm_C").GetProperty("Timestamp").GetDouble());
        Assert.Equal(4, records.GetProperty("Bm_C").GetProperty("episodeNumber").GetInt32());
    }
    // Jellyfin runs a request in the language of the browser, and half of Europe writes 12,5.
    [Theory]
    [InlineData("de-DE")]
    [InlineData("fr")]
    [InlineData("sv")]
    [InlineData("fa")]
    public void ABookmarkIsCopiedMovedAndReplacedInEveryLanguageOfTheBrowser(string language)
    {
        using var f = new CoreFixture();
        Write(f, "{\"bookmarks\":{\"a\":{\"itemId\":\"old\",\"timestamp\":1234.56},\"b\":{\"itemId\":\"old\",\"timestamp\":3}}}");
        var service = new BookmarkDocumentService(f.Manager);
        using (new InCulture(language))
        {
            Assert.True(service.TryMutate(User, Request(service.Read(User).Revision,
                Op("copy", "copy", "{\"itemId\":\"new\"}", "a"), Op("offset", "a", offset: -0.5), Op("replace", "moved", null, "b", 2.25)), out _));
        }

        using var json = JsonDocument.Parse(File.ReadAllText(PathFor(f)));
        var times = json.RootElement.GetProperty("bookmarks").EnumerateObject().ToDictionary(b => b.Name, b => Math.Round(b.Value.GetProperty("timestamp").GetDouble(), 6));
        Assert.Equal(new() { ["a"] = 1234.06, ["copy"] = 1234.56, ["moved"] = 5.25 }, times);
    }
    // Something that is no list of bookmarks counts as an empty one. It refused every read and every save; now it stays in
    // the file until a save replaces it, and the file as it was is kept then.
    [Theory]
    [InlineData("[]", "")]
    [InlineData("{\"bookmarks\":[],\"future\":1e400}", "")]
    [InlineData("{\"Bookmarks\":[],\"Bookmarks\":{\"a\":{\"Timestamp\":1}}}", "a ")]
    [InlineData("{\"Bookmarks\":\"bad\",\"Bookmarks\":{\"a\":{\"Timestamp\":1}}}", "a ")]
    public void AListThatIsNoneCountsAsEmptyAndTheFileIsKeptBeforeASave(string raw, string ids)
    {
        using var f = new CoreFixture(); Write(f, raw);
        var service = new BookmarkDocumentService(f.Manager);
        string Ids(JsonElement root) => string.Concat(root.EnumerateObject().Single(p => p.Name.Equals("bookmarks", StringComparison.OrdinalIgnoreCase)).Value.EnumerateObject().Select(b => b.Name + " "));
        var loaded = service.Read(User);
        Assert.Equal(ids, Ids(JsonDocument.Parse(loaded.Document).RootElement));
        Assert.NotEqual("missing", loaded.Revision);
        Assert.Equal(raw, File.ReadAllText(Assert.Single(Directory.GetFiles(Path.GetDirectoryName(PathFor(f))!))));

        Assert.True(service.TryMutate(User, Request(loaded.Revision, Op("create", "new", "{\"itemId\":\"i\"}")), out _));
        using var saved = JsonDocument.Parse(File.ReadAllText(PathFor(f)));
        Assert.Equal(ids + "new ", Ids(saved.RootElement));
        if (raw.Contains("future", StringComparison.Ordinal)) Assert.Equal("1e400", saved.RootElement.GetProperty("future").GetRawText());
        Assert.Equal(raw, File.ReadAllText(Assert.Single(Directory.GetFiles(Path.GetDirectoryName(PathFor(f))!, "*.corrupt-*"))));
    }
    // Up to 12.19 the server read each bookmark into its type, so the page got a number for a number written as text.
    [Theory]
    [InlineData("\"Timestamp\":\"12.5\",\"TmdbId\":603,\"SeasonNumber\":\"2\"", "\"Timestamp\":12.5,\"TmdbId\":\"603\",\"SeasonNumber\":2")]
    [InlineData("\"timestamp\":\"\",\"label\":null", "\"timestamp\":0.0,\"label\":null")]
    [InlineData("\"Timestamp\":null,\"Future\":\"9\"", "\"Timestamp\":0.0,\"Future\":\"9\"")]
    [InlineData("\"Timestamp\":3,\"Timestamp\":4", "\"Timestamp\":4")]
    [InlineData("\"Timestamp\":3,\"timestamp\":\"4\",\"label\":\"l\",\"Label\":null,\"Future\":1,\"future\":2", "\"Timestamp\":4.0,\"label\":\"l\",\"Future\":1,\"future\":2")]
    [InlineData("\"Timestamp\":3,\"timestamp\":\"abc\"", "\"Timestamp\":3,\"timestamp\":\"abc\"")]
    [InlineData("\"SeasonNumber\":2,\"Label\":\"l\"},\"edited\":{\"ItemId\":\"i\",\"SeasonNumber\":null", "\"SeasonNumber\":null")]
    [InlineData("\"Timestamp\":\"abc\",\"SeasonNumber\":\"2\"", "\"Timestamp\":\"abc\",\"SeasonNumber\":\"2\"")]
    [InlineData("\"Timestamp\":\"NaN\"", "\"Timestamp\":\"NaN\"")]
    public void ABookmarkEditedByHandReadsAsIn1219AndASaveKeepsItSo(string edited, string read)
    {
        using var f = new CoreFixture();
        var stored = "{\"Bookmarks\":{\"other\":{\"ItemId\":\"i\",\"Timestamp\":2},\"edited\":{\"ItemId\":\"i\"," + edited + "}}}";
        Write(f, stored);
        var service = new BookmarkDocumentService(f.Manager);
        string Edited(string json) { using var document = JsonDocument.Parse(json); return JsonSerializer.Serialize(document.RootElement.GetProperty("Bookmarks").GetProperty("edited")); }
        var loaded = service.Read(User);
        Assert.Equal("{\"ItemId\":\"i\"," + read + "}", Edited(loaded.Document));
        Assert.Equal(stored, File.ReadAllText(PathFor(f)));
        Assert.True(service.TryMutate(User, Request(loaded.Revision, Op("delete", "other")), out _));
        Assert.Equal("{\"ItemId\":\"i\"," + read + "}", Edited(File.ReadAllText(PathFor(f))));
    }
    // One label that is no text took the whole bookmark off JE's page, though the TV app still showed it (#5698).
    [Theory]
    [InlineData("\"Timestamp\":3,\"Label\":{}", "\"Timestamp\":3,\"Label\":\"\"")]
    [InlineData("\"Timestamp\":\"12.5\",\"SeasonNumber\":\"abc\",\"EpisodeNumber\":\"4\"", "\"Timestamp\":12.5,\"SeasonNumber\":null,\"EpisodeNumber\":4")]
    [InlineData("\"Timestamp\":3,\"Name\":[1],\"name\":\"n\"", "\"Timestamp\":3,\"Name\":\"n\"")]
    public void OneFieldThatDoesNotFitGetsItsDefaultAndTheFileIsKeptBeforeASave(string edited, string read)
    {
        using var f = new CoreFixture();
        var stored = "{\"Bookmarks\":{\"other\":{\"ItemId\":\"i\",\"Timestamp\":2},\"edited\":{\"ItemId\":\"i\"," + edited + "}}}";
        Write(f, stored);
        var service = new BookmarkDocumentService(f.Manager);
        string Edited(string json) { using var document = JsonDocument.Parse(json); return JsonSerializer.Serialize(document.RootElement.GetProperty("Bookmarks").GetProperty("edited")); }
        var loaded = service.Read(User);
        Assert.Equal("{\"ItemId\":\"i\"," + read + "}", Edited(loaded.Document));
        Assert.Equal(stored, File.ReadAllText(Assert.Single(Directory.GetFiles(Path.GetDirectoryName(PathFor(f))!))));
        Assert.True(service.TryMutate(User, Request(loaded.Revision, Op("delete", "other")), out _));
        Assert.Equal("{\"ItemId\":\"i\"," + read + "}", Edited(File.ReadAllText(PathFor(f))));
        Assert.Equal(stored, File.ReadAllText(Assert.Single(Directory.GetFiles(Path.GetDirectoryName(PathFor(f))!, "*.corrupt-*"))));
    }
    // Once stored, the next change through the older address kept a copy of the whole list to put it right, again and again (#5698).
    [Theory]
    [InlineData("{\"seasonNumber\":\"abc\"}")]
    [InlineData("{\"episodeNumber\":9.5}")]
    [InlineData("{\"SEASONNUMBER\":99999999999}")]
    [InlineData("{\"label\":{}}")]
    [InlineData("{\"Name\":[\"n\"]}")]
    public void AKnownFieldThatCannotBeReadIsNotStored(string fields)
    {
        using var f = new CoreFixture(); Write(f, "{\"bookmarks\":{\"a\":{\"itemId\":\"i\",\"timestamp\":2}}}");
        var service = new BookmarkDocumentService(f.Manager); var bytes = File.ReadAllBytes(PathFor(f));
        foreach (var operation in new[] { Op("edit", "a", fields), Op("create", "b", fields), Op("copy", "b", fields, "a"), Op("replace", "b", fields, "a"), Op("backfill", "a", fields) })
            Assert.Throws<ArgumentException>(() => service.TryMutate(User, Request(service.Read(User).Revision, operation), out _));
        Assert.Equal(bytes, File.ReadAllBytes(Assert.Single(Directory.GetFiles(Path.GetDirectoryName(PathFor(f))!))));
    }
    // What the typed reader makes something of is still stored as it was sent, and so is every field JE does not know.
    [Theory]
    [InlineData("{\"seasonNumber\":\"2\"}")]
    [InlineData("{\"tmdbId\":603}")]
    [InlineData("{\"label\":null,\"seasonNumber\":null}")]
    [InlineData("{\"episodeNumber\":\"\"}")]
    [InlineData("{\"future\":{\"seasonNumber\":\"abc\"}}")]
    public void AFieldThatCanBeReadIsStoredAsBefore(string fields)
    {
        using var f = new CoreFixture(); Write(f, "{\"bookmarks\":{\"a\":{\"itemId\":\"i\",\"timestamp\":2}}}");
        var service = new BookmarkDocumentService(f.Manager);
        Assert.True(service.TryMutate(User, Request(service.Read(User).Revision, Op("edit", "a", fields)), out _));
        using var saved = JsonDocument.Parse(File.ReadAllText(PathFor(f)));
        using var sent = JsonDocument.Parse(fields);
        foreach (var field in sent.RootElement.EnumerateObject())
            Assert.Equal(field.Value.GetRawText(), JsonSerializer.Serialize(saved.RootElement.GetProperty("bookmarks").GetProperty("a").GetProperty(field.Name)));
    }
    // The page changes a field by its name: with two of that name in the record it could change neither.
    [Fact]
    public void AFieldInTwoCasingsIsOneThatCanBeChanged()
    {
        using var f = new CoreFixture(); Write(f, "{\"Bookmarks\":{\"a\":{\"ItemId\":\"i\",\"Timestamp\":3,\"timestamp\":\"4\",\"Label\":\"old\",\"label\":\"l\"}}}");
        var service = new BookmarkDocumentService(f.Manager);
        Assert.True(service.TryMutate(User, Request(service.Read(User).Revision, Op("offset", "a", offset: 1), Op("edit", "a", "{\"label\":\"new\"}")), out _));
        using var saved = JsonDocument.Parse(File.ReadAllText(PathFor(f)));
        var record = saved.RootElement.GetProperty("Bookmarks").GetProperty("a");
        Assert.Equal(["ItemId", "Timestamp", "Label", "syncedFrom", "updatedAt"], record.EnumerateObject().Select(p => p.Name));
        Assert.Equal((5, "new"), (record.GetProperty("Timestamp").GetDouble(), record.GetProperty("Label").GetString()));
    }
    [Theory]
    [InlineData("{\"Bookmarks\":null}", "")]
    [InlineData("{\"Bookmarks\":{\"a\":{}},\"Bookmarks\":{\"b\":{}}}", "a b")]
    [InlineData("{\"Bookmarks\":{\"a\":{}},\"bookmarks\":{\"b\":{}}}", "a b")]
    public void TwoListsOfBookmarksAreOneAndNullIsAnEmptyOneAsIn1219(string stored, string ids)
    {
        using var f = new CoreFixture(); Write(f, stored);
        var service = new BookmarkDocumentService(f.Manager);
        var loaded = service.Read(User);
        using (var document = JsonDocument.Parse(loaded.Document))
            Assert.Equal(ids, string.Join(' ', Assert.Single(document.RootElement.EnumerateObject()).Value.EnumerateObject().Select(b => b.Name)));
        Assert.True(service.TryMutate(User, Request(loaded.Revision, Op("create", "new", "{\"itemId\":\"i\",\"timestamp\":1}")), out _));
        using var saved = JsonDocument.Parse(File.ReadAllText(PathFor(f)));
        Assert.Equal((ids + " new").Trim(), string.Join(' ', Assert.Single(saved.RootElement.EnumerateObject()).Value.EnumerateObject().Select(b => b.Name)));
    }
    [Fact]
    public void ThreeBookmarkListsInMixedCasingKeepTheLastEntryInFileOrder()
    {
        using var f = new CoreFixture();
        const string stored = "{\"Bookmarks\":{\"a\":{\"ItemId\":\"i\",\"Timestamp\":1}},\"bookmarks\":{\"a\":{\"ItemId\":\"i\",\"Timestamp\":2}},\"Bookmarks\":{\"a\":{\"ItemId\":\"i\",\"Timestamp\":3}}}";
        Write(f, stored);
        var service = new BookmarkDocumentService(f.Manager);
        var loaded = service.Read(User);
        Assert.Equal(stored, File.ReadAllText(PathFor(f)));
        using (var document = JsonDocument.Parse(loaded.Document))
            Assert.Equal(3, document.RootElement.GetProperty("Bookmarks").GetProperty("a").GetProperty("Timestamp").GetDouble());
        Assert.True(service.TryMutate(User, Request(loaded.Revision, Op("create", "b", "{\"itemId\":\"i\",\"timestamp\":9}")), out _));
        using var saved = JsonDocument.Parse(File.ReadAllText(PathFor(f)));
        Assert.Equal(3, saved.RootElement.GetProperty("Bookmarks").GetProperty("a").GetProperty("Timestamp").GetDouble());
    }
    [Fact]
    public void MissingCreatesWithCasAndLegacyWritesInvalidateRevision()
    {
        using var f = new CoreFixture(); var service = new BookmarkDocumentService(f.Manager);
        Assert.Equal("missing", service.Read(User).Revision); Assert.False(File.Exists(PathFor(f)));
        Assert.True(service.TryMutate(User, Request("missing", Op("create", "new", "{\"itemId\":\"item\",\"timestamp\":1.25}")), out var saved));
        Assert.False(service.TryMutate(User, Request("missing", Op("delete-all")), out _));
        f.Manager.SaveUserConfiguration(User, "bookmark.json", new { bookmarks = new { legacy = new { timestamp = 2 } } });
        var bytes = File.ReadAllBytes(PathFor(f));
        Assert.False(service.TryMutate(User, Request(saved!.Revision, Op("delete-all")), out _));
        Assert.Equal(bytes, File.ReadAllBytes(PathFor(f)));
    }
    [Fact]
    public void InvalidBatchIsAtomicAndRetargetedSourceCannotBeCopied()
    {
        using var f = new CoreFixture(); Write(f, "{\"bookmarks\":{\"a\":{\"itemId\":\"i\",\"timestamp\":2}}}");
        var service = new BookmarkDocumentService(f.Manager); var read = service.Read(User); var bytes = File.ReadAllBytes(PathFor(f));
        Assert.Throws<ArgumentException>(() => service.TryMutate(User, Request(read.Revision, Op("offset", "a", offset: 3), Op("delete", "missing")), out _));
        Assert.Equal(bytes, File.ReadAllBytes(PathFor(f)));
        Assert.Throws<ArgumentException>(() => service.TryMutate(User, Request(read.Revision, new BookmarkOperation { Kind = "copy", Id = "b", SourceId = "a", ExpectedItemId = "other" }), out _));
        Assert.Equal(bytes, File.ReadAllBytes(PathFor(f)));
    }
    [Fact]
    public void BackfillDeleteAndClearRetainDocumentExtensions()
    {
        using var f = new CoreFixture(); Write(f, "{\"future\":1e400,\"bookmarks\":{\"a\":{\"itemId\":\"i\",\"timestamp\":2},\"b\":{\"episodeNumber\":8}}}");
        var service = new BookmarkDocumentService(f.Manager); var read = service.Read(User);
        Assert.True(service.TryMutate(User, Request(read.Revision, Op("backfill", "a", "{\"episodeNumber\":3,\"tvdbId\":\"episode\"}"), Op("backfill", "b", "{\"episodeNumber\":1}")), out var saved));
        using (var doc = JsonDocument.Parse(service.Read(User).Document)) Assert.Equal(8, doc.RootElement.GetProperty("bookmarks").GetProperty("b").GetProperty("episodeNumber").GetInt32());
        Assert.True(service.TryMutate(User, Request(saved!.Revision, Op("delete", "a"), Op("delete-all")), out _));
        using var final = JsonDocument.Parse(service.Read(User).Document);
        Assert.Empty(final.RootElement.GetProperty("bookmarks").EnumerateObject()); Assert.Equal("1e400", final.RootElement.GetProperty("future").GetRawText());
    }
    [Fact]
    public async Task ControllerAuthorizationConflictAndSerializedContract()
    {
        using var fixture = new ApiPluginFixture(); var user = Guid.NewGuid();
        var maintenance = new MaintenanceModeService(Moq.Mock.Of<MediaBrowser.Controller.Library.IUserManager>(), Moq.Mock.Of<MediaBrowser.Controller.Session.ISessionManager>(), fixture.Core.Paths.Object, fixture.Core.Logger);
        var controller = (JeBookmarksController)ApiAssetTests.Controller(typeof(JeBookmarksController), fixture.Core, maintenance, fixture.Core.Manager);
        controller.HttpContext.User = new System.Security.Claims.ClaimsPrincipal();
        controller.Request.Headers.Cookie = "je-admin=true; userId=" + user.ToString("N");
        controller.Request.Headers["X-JE-Admin"] = "true";
        controller.HttpContext.Connection.RemoteIpAddress = System.Net.IPAddress.Loopback;
        Assert.IsType<ForbidResult>(controller.GetBookmarkDocument(user.ToString("N")));
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(user, false);
        Assert.IsType<ForbidResult>(controller.GetBookmarkDocument(Guid.NewGuid().ToString("N")));
        Assert.IsType<ForbidResult>(controller.MutateBookmarkDocument(Guid.NewGuid().ToString("N"), Request("missing", Op("delete-all"))));
        var directory = Path.Combine(fixture.Core.ConfigRoot, user.ToString("N")); Directory.CreateDirectory(directory);
        File.WriteAllText(Path.Combine(directory, "bookmark.json"), "{\"future\":1e400,\"bookmarks\":{\"Bm_UPPER\":{\"itemId\":\"old\",\"timestamp\":2.5,\"future\":1e-400}}}");
        var result = Assert.IsType<JsonResult>(controller.GetBookmarkDocument(user.ToString("N")));
        var loaded = Assert.IsType<BookmarkDocumentResponse>(result.Value);
        await NodeScenarios.Run("tests/frontend/contracts/check-wire.mjs", ["bookmarks"], JsonSerializer.Serialize(loaded, Assert.IsType<JsonSerializerOptions>(result.SerializerSettings)));
        var request = Request(loaded.Revision, Op("create", "new", "{\"itemId\":\"i\",\"timestamp\":2}"));
        var receipt = Assert.IsType<BookmarkSaveReceipt>(Assert.IsType<JsonResult>(controller.MutateBookmarkDocument(user.ToString("N"), request)).Value);
        Assert.IsType<ConflictObjectResult>(controller.MutateBookmarkDocument(user.ToString("N"), request));
        Assert.Equal(receipt.Revision, fixture.Core.Manager.ReadUserConfigurationDocument(user.ToString("N"), "bookmark.json").Revision);
        Assert.IsType<OkObjectResult>(controller.SaveUserBookmark(user.ToString("N"), new Jellyfin.Plugin.JellyfinEnhanced.Configuration.UserBookmark()));
        Assert.IsType<ConflictObjectResult>(controller.MutateBookmarkDocument(user.ToString("N"), Request(receipt.Revision, Op("delete-all"))));
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), true);
        Assert.IsType<JsonResult>(controller.GetBookmarkDocument(user.ToString("N")));
    }
    [Fact]
    public async Task CompetingWritersCommitExactlyOneBatch()
    {
        using var f = new CoreFixture(); var service = new BookmarkDocumentService(f.Manager);
        var revision = service.Read(User).Revision;
        var results = await Task.WhenAll(Enumerable.Range(0, 2).Select(i => Task.Run(() => service.TryMutate(User, Request(revision, Op("create", "id" + i, "{\"timestamp\":3}")), out _))));
        Assert.Single(results, saved => saved);
        using var document = JsonDocument.Parse(service.Read(User).Document);
        Assert.Single(document.RootElement.GetProperty("bookmarks").EnumerateObject());
    }

    [Theory]
    [InlineData("\"bad\"")]
    [InlineData("-1")]
    [InlineData("1e400")]
    public void InvalidTimestampEditsLeaveStoredBytesUntouched(string timestamp)
    {
        using var f = new CoreFixture(); Write(f, "{\"bookmarks\":{\"a\":{\"timestamp\":2}}}");
        var service = new BookmarkDocumentService(f.Manager); var snapshot = service.Read(User); var bytes = File.ReadAllBytes(PathFor(f));
        Assert.Throws<ArgumentException>(() => service.TryMutate(User, Request(snapshot.Revision, Op("edit", "a", "{\"timestamp\":" + timestamp + "}")), out _));
        Assert.Equal(bytes, File.ReadAllBytes(PathFor(f)));
    }

    [Theory]
    [InlineData("2026-11-07T10:20:30.000Z")]
    [InlineData("2026-11-07T10:20:30+02:00")]
    [InlineData("2026-11-07T10:20:30.1234567Z")]
    public void DeliberateStringEditsRetainExactTextOnCreateEditAndReload(string label)
    {
        using var f = new CoreFixture(); var service = new BookmarkDocumentService(f.Manager);
        var fields = JsonSerializer.Serialize(new { itemId = "item", timestamp = 1.25, label,
            extension = new { nested = new[] { label, "plain text" } } });
        Assert.True(service.TryMutate(User, Request("missing", Op("create", "a", fields)), out var created));
        foreach (var kind in new[] { "read-created", "edit" })
        {
            if (kind == "edit") Assert.True(service.TryMutate(User, Request(created!.Revision,
                Op("edit", "a", fields)), out _));
            using var disk = JsonDocument.Parse(File.ReadAllText(PathFor(f)));
            using var wire = JsonDocument.Parse(service.Read(User).Document);
            foreach (var document in new[] { disk, wire })
            {
                var record = document.RootElement.GetProperty("bookmarks").GetProperty("a");
                Assert.Equal(label, record.GetProperty("label").GetString());
                Assert.Equal(label, record.GetProperty("extension").GetProperty("nested")[0].GetString());
            }
        }
    }
    [Theory]
    [InlineData("1e400")]
    [InlineData("1e-400")]
    [InlineData("0.123456789012345678901234567890123456789")]
    [InlineData("900719925474099312345678901234567890")]
    public void DeliberateExtensionEditsRetainExactNumbers(string literal)
    {
        using var f = new CoreFixture(); var service = new BookmarkDocumentService(f.Manager);
        Assert.True(service.TryMutate(User, Request("missing", Op("create", "a", "{\"timestamp\":1}")), out var created));
        var fields = "{\"extension\":{\"nested\":[" + literal + "]}}";
        Assert.True(service.TryMutate(User, Request(created!.Revision, Op("edit", "a", fields)), out _));
        using var wire = JsonDocument.Parse(service.Read(User).Document);
        Assert.Equal(literal, wire.RootElement.GetProperty("bookmarks").GetProperty("a")
            .GetProperty("extension").GetProperty("nested")[0].GetRawText());
    }


    // One short request can copy a bookmark thousands of times; the file is read with every page load.
    [Fact]
    public void ManyCopiesOfALargeBookmarkAreRefusedAndNothingIsSaved()
    {
        using var f = new CoreFixture();
        Write(f, JsonSerializer.Serialize(new { bookmarks = new Dictionary<string, object> { ["a"] = new { itemId = "i", timestamp = 1, label = new string('x', 15_000) } } }));
        var service = new BookmarkDocumentService(new Jellyfin.Plugin.JellyfinEnhanced.Configuration.UserConfigurationManager(f.Paths.Object, f.Logger) { DocumentLimit = 4_000_000 });
        var before = File.ReadAllBytes(PathFor(f));
        var copies = Enumerable.Range(0, 5000).Select(n => Op("copy", "c" + n, source: "a")).ToArray();
        Assert.Throws<Jellyfin.Plugin.JellyfinEnhanced.Configuration.UserDocumentTooLargeException>(() => service.TryMutate(User, Request(service.Read(User).Revision, copies), out _));
        Assert.Equal(before, File.ReadAllBytes(PathFor(f)));
        // As many of an ordinary size are a season's worth of marks and fit.
        Assert.True(service.TryMutate(User, Request(service.Read(User).Revision, copies.Take(100).ToArray()), out _));
    }

    [Fact]
    public void OneBookmarkHasALimitAndAnOverlongOneCanStillBeDeleted()
    {
        using var f = new CoreFixture();
        Write(f, JsonSerializer.Serialize(new { bookmarks = new Dictionary<string, object> { ["old"] = new { itemId = "i", timestamp = 1, label = new string('x', 2 * BookmarkDocumentService.MaxRecordChars) } } }));
        var service = new BookmarkDocumentService(f.Manager);
        var fields = JsonSerializer.Serialize(new { itemId = "i", timestamp = 1, label = new string('x', BookmarkDocumentService.MaxRecordChars) });
        Assert.Throws<ArgumentException>(() => service.TryMutate(User, Request(service.Read(User).Revision, Op("create", "new", fields)), out _));
        Assert.True(service.TryMutate(User, Request(service.Read(User).Revision, Op("delete", "old")), out _));
    }

    [Fact]
    public void AFileOverTheLimitCanBeMadeSmallerButNotLarger()
    {
        using var f = new CoreFixture();
        const int limit = 50_000;
        var manager = new Jellyfin.Plugin.JellyfinEnhanced.Configuration.UserConfigurationManager(f.Paths.Object, f.Logger) { DocumentLimit = limit };
        Write(f, JsonSerializer.Serialize(new { text = new string('a', limit + 1000) }));
        Assert.Throws<Jellyfin.Plugin.JellyfinEnhanced.Configuration.UserDocumentTooLargeException>(() => manager.SaveUserConfiguration(User, "bookmark.json", new { text = new string('a', limit + 2000) }));
        manager.SaveUserConfiguration(User, "bookmark.json", new { text = new string('a', limit + 10) });
        Assert.True(new FileInfo(PathFor(f)).Length < limit + 1000);
    }

    /// <summary>JE writes a line into it for every title of the library, so a large library needs more.</summary>
    [Fact]
    public void SpoilerGuardsFileHasNoSuchLimit()
    {
        using var f = new CoreFixture();
        const string Name = Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
        var manager = new Jellyfin.Plugin.JellyfinEnhanced.Configuration.UserConfigurationManager(f.Paths.Object, f.Logger) { DocumentLimit = 1000 };
        manager.SaveUserConfiguration(User, Name, new { text = new string('a', 1001) });
        Assert.True(f.Manager.UserConfigurationExists(User, Name));
    }

    [Fact]
    public async Task ASaveReadsTheBookmarkFileOnce()
    {
        using var f = new CoreFixture();
        const string stored = "{\"Bookmarks\":{\"a\":{\"ItemId\":\"i\",\"Timestamp\":1,\"Label\":\"before\"}}}";
        var revision = "sha256:" + Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(stored)));
        var service = new BookmarkDocumentService(f.Manager);
        using var held = new HeldRead(PathFor(f));
        var save = Until.OnThread(() => service.TryMutate(User, Request(revision, Op("edit", "a", "{\"label\":\"after\"}")), out _), out _);
        await held.Opened();
        // A second read of the file during the save hits this instead of using the snapshot already held under the lock.
        File.WriteAllText(PathFor(f), "{second read");
        held.Finish(stored);
        Assert.True(await save.WaitAsync(Until.Hang));
        using var saved = JsonDocument.Parse(File.ReadAllText(PathFor(f)));
        Assert.Equal("after", saved.RootElement.GetProperty("Bookmarks").GetProperty("a").GetProperty("Label").GetString());
    }
}
