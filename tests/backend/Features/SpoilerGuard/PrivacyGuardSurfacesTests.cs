using System.Security.Claims;
using System.Text.RegularExpressions;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Chapters;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.MediaInfo;
using MediaBrowser.Model.Search;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.AspNetCore.Routing;
using Moq;

namespace JE.Tests.Features.SpoilerGuard;

/// <summary>
/// One library, one viewer, every place that shows an item: whether each hides it. The places share the rules for which
/// guard an item falls under and whether it still hides, and where they differ it is on purpose, as listed here.
/// </summary>
[Collection("Plugin singleton")]
public class PrivacyGuardSurfacesTests
{
    // page, list: the item's own response, without and with the viewer's mark. files, play: its image files and its
    // playback answer. hint: a search result. image: its picture. stub, entry, cache: its card tags, by each way they are read.
    private const string Everywhere = "cache entry files hint image list page play stub";
    private const string Nowhere = "";

    // The image files and playback answer of a season are never worth a look at its episodes: they stay hidden.
    private const string AsAShownSeason = "cache entry hint image list page stub";

    [Theory]
    [InlineData("episode", Nowhere)]
    [InlineData("episode watched", Everywhere)]
    [InlineData("episode watched, unreadable", Nowhere)]
    [InlineData("episode of another series", Everywhere)]
    // Jellyfin has listed it and not read it in: it names no series yet, only the folder it lies in does.
    [InlineData("episode not read in", Nowhere)]
    [InlineData("season 2 not read in", Nowhere)]
    [InlineData("film", Nowhere)]
    [InlineData("film watched", Everywhere)]
    [InlineData("film watched, unreadable", Nowhere)]
    [InlineData("film of a guarded collection", Nowhere)]
    [InlineData("film of a guarded collection watched", Everywhere)]
    [InlineData("another film", Everywhere)]
    [InlineData("season 2", Nowhere)]
    [InlineData("season 2 started", AsAShownSeason)]
    [InlineData("season 2 started, unreadable", Nowhere)]
    [InlineData("season without a number", Nowhere)]
    [InlineData("season 1", AsAShownSeason)]
    [InlineData("season 0", AsAShownSeason)]
    [InlineData("season 2 of another series", Everywhere)]
    // A series is the way in: its name and pictures show, its description and tags do not.
    [InlineData("series", "files hint image play")]
    // A trailer, a deleted scene: no mark says that a series or a season was watched to its end, so theirs stay hidden. An
    // extra has no tag-cache entry, and Jellyfin does not search for it.
    [InlineData("extra of a series", "cache entry hint")]
    [InlineData("extra of a season 1", "cache entry hint")]
    [InlineData("extra of a season 2 started", "cache entry hint")]
    [InlineData("extra of an episode", "cache entry hint")]
    [InlineData("extra of a film", "cache entry hint")]
    [InlineData("extra of a film watched, unreadable", "cache entry hint")]
    [InlineData("extra of an episode watched", Everywhere)]
    [InlineData("extra of a film watched", Everywhere)]
    [InlineData("extra of another series", Everywhere)]
    [InlineData("extra of another film", Everywhere)]
    // The second file of a split title has no tag-cache entry, and Jellyfin does not search for it.
    [InlineData("part of an episode", "cache entry hint")]
    [InlineData("part of a film", "cache entry hint")]
    [InlineData("part of an episode watched", Everywhere)]
    [InlineData("part of a film watched", Everywhere)]
    // A collection's own page is the way to the films in it.
    [InlineData("collection", Everywhere)]
    public async Task EachPlaceShowsAnItemExactlyWhenItsGuardLetsIt(string item, string shownIn)
    {
        using var guard = new Guard(item);
        Assert.Equal(shownIn, string.Join(' ', await guard.ShownIn()));
    }

    private sealed class Guard : IDisposable
    {
        private readonly ApiPluginFixture _plugin = new();
        private readonly ILibraryManager? _previousLibrary = BaseItem.LibraryManager;
        private readonly MediaBrowser.Controller.Configuration.IServerConfigurationManager? _previousConfiguration = BaseItem.ConfigurationManager;
        private readonly Dictionary<Guid, BaseItem> _items = [];
        private readonly HashSet<Guid> _watched = [];
        private readonly User _viewer = new("viewer", "default", "default") { Id = Guid.NewGuid() };
        private readonly UserSpoilerBlur _state = new();
        private readonly BaseItem _item;
        private readonly bool _unreadable;
        private readonly Mock<ILibraryManager> _library = new();
        private readonly SpoilerUserResolver _resolver;
        private readonly SpoilerNextUnwatchedService _next;
        private readonly SpoilerFieldStripFilter _fields;
        private readonly SpoilerBlurImageFilter _images;
        private readonly SpoilerTagDataStripper _tags;

        public Guard(string description)
        {
            var config = _plugin.Plugin.Configuration;
            (config.SpoilerBlurEnabled, config.SpoilerKeepMoviePosters, config.SpoilerKeepSeasonPosters, config.SpoilerKeepEpisodeThumbnails) = (true, false, false, false);
            BaseItem.LibraryManager = _library.Object;
            BaseItem.ConfigurationManager = Mock.Of<MediaBrowser.Controller.Configuration.IServerConfigurationManager>(c => c.Configuration == new MediaBrowser.Model.Configuration.ServerConfiguration());
            _library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => _items.GetValueOrDefault(id));
            _library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => _items.GetValueOrDefault(id));
            // A collection asks for its films by id, a series for its seasons and episodes.
            _library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
                q.ItemIds.Length > 0 ? q.ItemIds.Where(_items.ContainsKey).Select(id => _items[id]).ToList() : _items.Values.Where(i => i is Season or Episode).ToList());
            _library.Setup(l => l.Sort(It.IsAny<IEnumerable<BaseItem>>(), It.IsAny<User>(), It.IsAny<IEnumerable<ItemSortBy>>(), It.IsAny<Jellyfin.Database.Implementations.Enums.SortOrder>()))
                .Returns((IEnumerable<BaseItem> items, User _, IEnumerable<ItemSortBy> _, Jellyfin.Database.Implementations.Enums.SortOrder _) => items);
            _library.Setup(l => l.GetItemIds(It.Is<InternalItemsQuery>(q => q.IsPlayed == true))).Returns((InternalItemsQuery q) =>
                _unreadable ? throw new IOException("fixture: marks cannot be read") : q.ItemIds.Where(_watched.Contains).ToArray());
            var marks = new Mock<IUserDataManager>();
            marks.Setup(d => d.GetUserData(_viewer, It.IsAny<BaseItem>())).Returns((User _, BaseItem item) =>
                _unreadable ? throw new IOException("fixture: marks cannot be read") : new UserItemData { Key = item.Id.ToString("N"), Played = _watched.Contains(item.Id) });
            var users = Mock.Of<IUserManager>(u => u.GetUserById(_viewer.Id) == _viewer);

            _unreadable = description.EndsWith(", unreadable", StringComparison.Ordinal);
            var guarded = !description.Contains("another", StringComparison.Ordinal);
            var series = Add(new Series { Id = Guid.NewGuid(), Name = "Show", PresentationUniqueKey = "show" });
            _state.Series[(guarded ? series.Id : Guid.NewGuid()).ToString("N")] = new();
            _item = Create(description, guarded, series);
            _plugin.Core.Manager.SaveUserConfiguration(_viewer.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, _state);

            var identities = new RequestIdentityService(Mock.Of<ISessionManager>(), users, new SpoilerIdentityService(users, _plugin.Core.Logger, _plugin.Core.Paths.Object), _plugin.Core.Logger);
            _resolver = new SpoilerUserResolver(_plugin.Core.Manager, _library.Object, _plugin.Core.Logger, identities);
            _next = SeriesProgressFake.Service(_library.Object, users, marks.Object, _plugin.Core.Logger);
            _fields = new SpoilerFieldStripFilter(_resolver, _library.Object, users, marks.Object, _next, new UserIdentityCache(users));
            _images = new SpoilerBlurImageFilter(_library.Object, marks.Object, Mock.Of<IChapterManager>(), _resolver, new ImageBlurService(_plugin.Core.Logger), _next, new UserIdentityCache(users), _plugin.Core.Logger);
            _tags = SeriesProgressFake.Stripper(_library.Object, marks.Object, _resolver);
        }

        private T Add<T>(T item) where T : BaseItem
        {
            _items[item.Id] = item;
            return item;
        }

        private BaseItem Create(string description, bool guarded, Series series)
        {
            var watched = description.Contains("watched", StringComparison.Ordinal);
            if (description == "series") return series;
            if (description == "collection")
            {
                var box = Add(new BoxSet { Id = Guid.NewGuid() });
                _state.Collections[box.Id.ToString("N")] = new();
                return box;
            }

            // Jellyfin says of an extra only which item owns it; its answers name no series.
            if (description.StartsWith("extra of ", StringComparison.Ordinal))
            {
                var kind = Regex.Match(description, "series|season.*|episode.*|film.*").Value;
                var owner = Create((guarded || kind == "series" ? string.Empty : "another ") + kind, guarded, series);
                return Add(owner is Series
                    ? new Trailer { Id = Guid.NewGuid(), OwnerId = owner.Id, ExtraType = MediaBrowser.Model.Entities.ExtraType.Trailer }
                    : new Video { Id = Guid.NewGuid(), OwnerId = owner.Id, ExtraType = MediaBrowser.Model.Entities.ExtraType.DeletedScene });
            }

            if (description.StartsWith("season", StringComparison.Ordinal))
            {
                int? number = description.Contains("without", StringComparison.Ordinal) ? null : description["season ".Length] - '0';
                var season = Add(new Season { Id = Guid.NewGuid(), SeriesId = Named(description, series), ParentId = series.Id, IndexNumber = number });
                var episode = Add(new Episode { Id = Guid.NewGuid(), SeriesId = series.Id, SeasonId = season.Id, ParentIndexNumber = number, IndexNumber = 1 });
                if (description.Contains("started", StringComparison.Ordinal)) _watched.Add(episode.Id);
                return season;
            }

            Video title;
            if (description.Contains("film", StringComparison.Ordinal))
            {
                title = Add(new Movie { Id = Guid.NewGuid() });
                if (description.Contains("collection", StringComparison.Ordinal))
                    _state.Collections[Add(new BoxSet { Id = Guid.NewGuid(), LinkedChildren = [new LinkedChild { ItemId = title.Id }] }).Id.ToString("N")] = new();
                else if (guarded) _state.Movies[title.Id.ToString("N")] = new();
            }
            else
            {
                title = Add(new Episode { Id = Guid.NewGuid(), SeriesId = Named(description, series), ParentId = series.Id, ParentIndexNumber = 2, IndexNumber = 3 });
            }

            if (watched) _watched.Add(title.Id);
            if (!description.StartsWith("part", StringComparison.Ordinal)) return title;
            var part = Add(new Video { Id = Guid.NewGuid(), OwnerId = title.Id, Path = "/media/Secret - part2.mkv" });
            title.AdditionalParts = [part.Path];
            return part;
        }

        private static Guid Named(string description, Series series) => description.EndsWith("not read in", StringComparison.Ordinal) ? Guid.Empty : series.Id;

        public async Task<List<string>> ShownIn()
        {
            var shown = new List<string>();
            var places = new (string Name, Func<Task<bool>> Shows)[]
            {
                ("cache", () => Task.FromResult(CacheShows())),
                ("entry", () => Task.FromResult(_tags.StripEntry(Policy, _viewer, _item, Entry(), out _).Genres is ["Secret"])),
                ("files", FilesShow),
                ("hint", HintShows),
                ("image", ImageShows),
                ("list", () => PageShows(withMark: true)),
                ("page", () => PageShows(withMark: false)),
                ("play", PlaybackShows),
                ("stub", () => Task.FromResult(_tags.GetTagDataStub(Policy, _viewer, _item) == SpoilerTagDataStub.None)),
            };
            foreach (var (name, shows) in places)
            {
                try
                {
                    if (await shows()) shown.Add(name);
                }
                catch (IOException) when (_unreadable && name is "image" or "stub")
                {
                    // The request fails as a whole, so nothing was sent.
                }
            }

            return shown;
        }

        private SpoilerTagStripPolicy Policy => SpoilerTagDataStripper.CreatePolicy(_plugin.Plugin.Configuration, _state)!;

        private Guid? SeriesOfDto => _item is IHasSeries { SeriesId: var id } && id != Guid.Empty ? id : null;

        private TagCacheEntry Entry() => new() { Type = _item.GetBaseItemKind().ToString(), SeriesId = SeriesOfDto?.ToString("N"), Genres = ["Secret"] };

        private bool CacheShows()
        {
            var cache = new Dictionary<string, TagCacheEntry> { [_item.Id.ToString("N")] = Entry() };
            _tags.StripTagCache(Policy, _viewer, cache);
            return cache.Values.Single().Genres is ["Secret"];
        }

        private async Task<bool> PageShows(bool withMark)
        {
            // Jellyfin never marks a part itself, and an item whose mark cannot be read has none in the list either.
            var played = !_unreadable && _watched.Contains(_item.Id);
            var dto = new BaseItemDto
            {
                Id = _item.Id, Type = _item.GetBaseItemKind(), SeriesId = SeriesOfDto, Overview = "Secret plot",
                IndexNumber = _item.IndexNumber, ParentIndexNumber = _item.ParentIndexNumber,
                UserData = withMark ? new UserItemDataDto { Key = "mark", Played = played } : null,
            };
            await Filter(_fields, "UserLibrary", "GetItem", new ObjectResult(dto));
            return dto.Overview == "Secret plot";
        }

        private async Task<bool> FilesShow()
        {
            var file = new MediaBrowser.Model.Dto.ImageInfo { Path = "/media/Secret.jpg" };
            await Filter(_fields, "Image", "GetItemImageInfos", new ObjectResult(new[] { file }));
            return file.Path != null;
        }

        private async Task<bool> PlaybackShows()
        {
            var source = new MediaSourceInfo { Path = "/media/Secret.mkv" };
            await Filter(_fields, "MediaInfo", "GetPlaybackInfo", new ObjectResult(new PlaybackInfoResponse { MediaSources = [source] }));
            return source.Path != null;
        }

        private async Task<bool> HintShows()
        {
            var hint = new SearchHint { Id = _item.Id, Type = _item.GetBaseItemKind(), Name = "Secret", MatchedTerm = "Secret", IndexNumber = _item.IndexNumber, ParentIndexNumber = _item.ParentIndexNumber };
            await Filter(_fields, "Search", "GetSearchHints", new ObjectResult(new SearchHintResult([hint], 1)));
            return hint.MatchedTerm != null;
        }

        private async Task<bool> ImageShows()
        {
            var original = new FileContentResult([1, 2, 3], "image/png");
            return ReferenceEquals(original, await Filter(_images, "Image", "GetItemImage", original));
        }

        private async Task<IActionResult?> Filter(IAsyncActionFilter filter, string controller, string action, IActionResult answer)
        {
            var http = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", _viewer.Id.ToString())], "Test")) };
            http.Request.RouteValues["itemId"] = _item.Id.ToString("N");
            var descriptor = new ActionDescriptor { RouteValues = new Dictionary<string, string?> { ["controller"] = controller, ["action"] = action } };
            var context = new ActionContext(http, new RouteData(), descriptor, new ModelStateDictionary());
            var executed = new ActionExecutedContext(context, [], this) { Result = answer };
            await filter.OnActionExecutionAsync(
                new ActionExecutingContext(context, [], new Dictionary<string, object?> { ["itemId"] = _item.Id, ["imageType"] = "Primary" }, this),
                () => Task.FromResult(executed));
            return executed.Result;
        }

        public void Dispose()
        {
            _next.Dispose();
            _resolver.Dispose();
            SpoilerUserResolver.InvalidateUser(_viewer.Id.ToString("N"));
            BaseItem.LibraryManager = _previousLibrary!;
            BaseItem.ConfigurationManager = _previousConfiguration!;
            _plugin.Dispose();
        }
    }
}
