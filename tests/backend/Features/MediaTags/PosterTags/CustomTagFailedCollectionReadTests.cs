using System.Reflection;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Media;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Globalization;
using Moq;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// A failed read of the collections is not "no collection has members": the Custom tags they give stay on the
/// cached entries, and the collections are read again.
/// </summary>
[Collection("Plugin singleton")]
public class CustomTagFailedCollectionReadTests
{
    private sealed class Server : IDisposable
    {
        private readonly ApiPluginFixture _fixture = new();
        private readonly ILibraryManager _previous = BaseItem.LibraryManager;
        private readonly Mock<ILibraryManager> _library = new();
        public readonly TagCacheSubtitleLanguagesTests.Movie Member = new() { Id = Guid.NewGuid(), Name = "Member" };
        public readonly TagCacheSubtitleLanguagesTests.Movie Later = new() { Id = Guid.NewGuid(), Name = "Later" };
        public readonly BoxSet Box = new() { Id = Guid.NewGuid(), Name = "Box" };

        /// <summary>How many of the next reads of the collections throw.</summary>
        public int Failures;
        public int CollectionReads;

        public Server()
        {
            _fixture.Plugin.Configuration.TagCacheServerMode = true;
            Directory.CreateDirectory(_fixture.Core.ConfigRoot);
            Use("Box");
            Box.LinkedChildren = [new LinkedChild { ItemId = Member.Id }];
            BaseItem[] items = [Member, Later, Box];
            BaseItem[] Select(InternalItemsQuery q) => items
                .Where(i => q.ItemIds is not { Length: > 0 } ids || ids.Contains(i.Id))
                .Where(i => q.IncludeItemTypes is not { Length: > 0 } kinds || kinds.Contains(i.GetBaseItemKind()))
                .Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue).ToArray();
            _library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).Select(i => i.Id).ToArray());
            _library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
            {
                if (q.IncludeItemTypes is [BaseItemKind.BoxSet])
                {
                    CollectionReads++;
                    if (Failures > 0)
                    {
                        Failures--;
                        throw new InvalidOperationException("database is locked");
                    }
                }

                return Select(q);
            });
            _library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => items.SingleOrDefault(i => i.Id == id));
            _library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => items.SingleOrDefault(i => i.Id == id));
            BaseItem.LibraryManager = _library.Object;
            Cache = Create();
            Cache.BuildFullCache(null, CancellationToken.None);
        }

        public TagCacheService Cache { get; private set; }

        private TagCacheService Create() => new(_library.Object, _fixture.Core.Paths.Object, Mock.Of<ILocalizationManager>(), _fixture.Core.Logger, new MatroskaLanguageCache(_fixture.Core.Paths.Object, _fixture.Core.Logger));

        public void Use(params string[] collections) => _fixture.Plugin.Configuration.CustomTagRules = CustomTagRuleSet.Normalize(
            collections.Select(name => new CustomTagRule { Match = "collection", Value = name, Label = name + " films" }));

        /// <summary>Restart from the snapshot on disk.</summary>
        public void Restart()
        {
            Cache.SaveToDisk();
            Cache.Dispose();
            Cache = Create();
            Cache.LoadFromDisk();
        }

        public void Call(string method) => typeof(TagCacheService).GetMethod(method, BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(Cache, null);

        public void Flush() => Call("FlushPending");

        public int Tags(BaseItem item) => Cache.TryGetEntry(item.Id, out var entry) ? entry.CustomTags?.Length ?? 0 : -1;

        public void Dispose()
        {
            Cache.Dispose();
            BaseItem.LibraryManager = _previous;
            _fixture.Dispose();
        }
    }

    [Theory]
    [InlineData("flush")]
    [InlineData("flush after a restart")]
    [InlineData("reconcile")]
    [InlineData("build")]
    public void TheTagsStayAndTheNextFlushReadsTheCollectionsAgain(string pass)
    {
        using var server = new Server();
        if (pass == "flush after a restart") server.Restart();
        Assert.Equal((1, 0), (server.Tags(server.Member), server.Tags(server.Later)));

        // A film joins the collection, and the read that would find it fails.
        server.Box.LinkedChildren = [new LinkedChild { ItemId = server.Member.Id }, new LinkedChild { ItemId = server.Later.Id }];
        server.Failures = 1;
        switch (pass)
        {
            case "reconcile":
                server.Cache.ReconcileCache(null, CancellationToken.None);
                break;
            case "build":
                server.Cache.BuildFullCache(null, CancellationToken.None);
                break;
            default:
                server.Cache.EnqueueUpdate(server.Box.Id);
                server.Cache.EnqueueUpdate(server.Member.Id);
                server.Flush();
                break;
        }

        Assert.Equal(1, server.Tags(server.Member));
        Assert.Equal(0, server.Failures);

        // Nothing else changes: the next flush reads the collections again.
        server.Flush();
        Assert.Equal((1, 1), (server.Tags(server.Member), server.Tags(server.Later)));
        var reads = server.CollectionReads;
        server.Flush();
        Assert.Equal(reads, server.CollectionReads);
    }

    [Fact]
    public void ARuleChangeWaitsForTheCollectionsInsteadOfDroppingTheirTags()
    {
        using var server = new Server();
        server.Failures = 1;
        server.Use("Box", "Other");
        server.Call("RefreshAllCustomTags");
        Assert.Equal(1, server.Tags(server.Member));

        // The old rule is gone after the change that could not be applied.
        server.Use("Other");
        server.Flush();
        Assert.Equal(0, server.Tags(server.Member));
    }

    [Fact]
    public void CollectionsThatNeverReadAreAskedOncePerFlush()
    {
        using var server = new Server();
        server.Restart();
        server.Failures = int.MaxValue;
        server.CollectionReads = 0;
        server.Cache.EnqueueUpdate(server.Box.Id);
        server.Cache.EnqueueUpdate(server.Member.Id);
        server.Cache.EnqueueUpdate(server.Later.Id);
        for (var flush = 1; flush <= 3; flush++)
        {
            server.Flush();
            Assert.InRange(server.CollectionReads, flush, flush + 1); // the first flush reads for the entries, then for the change
        }

        Assert.Equal(1, server.Tags(server.Member));
    }
}
