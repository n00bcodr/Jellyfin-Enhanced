using System.Collections.Concurrent;
using System.Text;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Bookmarks;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Calendar;
using Jellyfin.Plugin.JellyfinEnhanced.Features.HiddenContent;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using JE.Tests.Features.Calendar;
using JE.Tests.Features.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Xunit.Abstractions;

namespace JE.Tests.Api;

/// <summary>
/// What the most asked routes may cost: how often one answer asks Jellyfin (its users, its library, its watch states, its
/// database, or a title for what the title has to ask the server for) and how many bytes it is. Each route answers for 20 films and
/// for 100, so what grows with the titles shows: a question for each title is what makes a page of posters slow on a real
/// server, and no other test sees it. They do not cost the same: Jellyfin answers "may the user open it" and a title by its
/// id mostly from memory, while "the tracks" of one title are six questions and more to its database, and "a user" is
/// read from it each time with all rights and preferences, some 300 rows.
/// <para>A route over its budget: ask for all titles at once, or send less. A budget only goes down; when a new field is
/// worth its bytes, say so in the commit that raises it.</para>
/// </summary>
[Collection("Plugin singleton")]
public class RouteBudgetTests(ITestOutputHelper output)
{
    private const int Few = 20, Many = 100;

    //           route                          questions  more for each title  bytes  more for each title
    [Theory]
    [InlineData("live",                                 0, 0, 100, 0)]
    [InlineData("bootstrap",                            4, 1, 36_000, 1_220)] // the one a title: only for titles that have a look of their own
    [InlineData("hidden-content.json",                  0, 0, 500, 210)]
    [InlineData("bookmark-document",                    0, 0, 200, 490)]
    [InlineData("tag-cache",                            2, 0, 300, 1_050)]
    [InlineData("tag-cache?ids",                        4, 0, 200, 1_050)]
    [InlineData("tag-data",                             1, 3, 100, 1_030)] // for films: with the tag index off a series costs the tracks of each episode
    [InlineData("arr/calendar/user-data",               3, 1, 50, 80)]
    public async Task AnAnswerStaysWithinItsBudget(string route, int questions, int questionsATitle, int bytes, int bytesATitle)
    {
        var few = await Ask(route, Few);
        var many = await Ask(route, Many);
        var (moreQuestions, moreBytes) = ((many.Questions - few.Questions) / (double)(Many - Few), (many.Bytes - few.Bytes) / (double)(Many - Few));
        var said = $"{route}: {few.Questions} questions for {Few} titles, {many.Questions} for {Many} ({moreQuestions:0.##} a title); {few.Bytes} and {many.Bytes} bytes ({moreBytes:0.#} a title)\n{string.Join("\n", many.Asked)}";
        output.WriteLine(said);
        Assert.True(moreQuestions <= questionsATitle && many.Questions <= questions + (questionsATitle * Many), $"Too many questions. {said}");
        Assert.True(moreBytes <= bytesATitle && many.Bytes <= bytes + (bytesATitle * Many), $"Too many bytes. {said}");
        Assert.True(many.Found >= Many && moreBytes >= bytesATitle / 2, $"The titles are not in the answer, so this row measures nothing (or its ceiling can go down by half). {said}");
    }

    /// <summary>What only a title that the library has leaves in the answer, for the routes whose bytes do not show that it was found.</summary>
    private static string? OfAFoundTitle(string route) => route switch
    {
        "bootstrap" => "\"Layout\":\"bands\"", // the look; most of the bytes a title come from the user's own files
        "arr/calendar/user-data" => "\"isWatched\":true", // a title that was not found has a row too, but not watched
        _ => null,
    };

    private sealed record Cost(int Questions, long Bytes, int Found, string[] Asked);

    // (Jellyfin reads a title's kind from the name of its class.)
    private sealed class Movie(ConcurrentQueue<string> asked) : MediaBrowser.Controller.Entities.Movies.Movie
    {
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution)
        {
            asked.Enqueue("the tracks of a title");
            return
            [
                new()
                {
                    Id = Id.ToString("N"), Path = Path,
                    MediaStreams =
                    [
                        new() { Type = MediaStreamType.Video, Codec = "hevc", Width = 3840, Height = 2160 },
                        new() { Type = MediaStreamType.Audio, Codec = "eac3", Language = "eng", Channels = 6 },
                        new() { Type = MediaStreamType.Subtitle, Codec = "srt", Language = "ger" },
                    ],
                },
            ];
        }

        public override bool IsVisibleStandalone(User user)
        {
            asked.Enqueue("may the user open a title");
            return true;
        }
    }

    /// <summary>The library's own database, counting how often it is opened.</summary>
    private sealed class Database : IDbContextFactory<JellyfinDbContext>
    {
        private readonly IntegrationCalendarTests.CalendarDatabase items = new();
        public int Opened;
        public JellyfinDbContext CreateDbContext() { Interlocked.Increment(ref Opened); return items.CreateDbContext(); }
    }

    /// <summary>One answer of <paramref name="route"/> to a user with this many titles, on a server that has just started.</summary>
    private static async Task<Cost> Ask(string route, int titles)
    {
        using var fixture = new ApiPluginFixture();
        fixture.Plugin.Configuration.TagCacheServerMode = true;
        fixture.Plugin.Configuration.CalendarPageEnabled = true;
        var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var user = viewer.Id.ToString("N");
        var ofTitles = new ConcurrentQueue<string>();
        var films = Enumerable.Range(0, titles).Select(i => new Movie(ofTitles) { Id = Guid.NewGuid(), Name = $"Film {i}", Path = $"/films/Film {i} (2020)/Film {i} (2020) Bluray-2160p.mkv", Genres = ["Drama", "Crime"], ProviderIds = new() { ["Tmdb"] = $"{1000 + i}" } }).ToArray();
        fixture.Core.Manager.SaveUserConfiguration(user, "bookmark.json", new UserBookmark { Bookmarks = films.ToDictionary(film => film.Id.ToString("N"), film => new BookmarkItem { ItemId = film.Id.ToString("N"), Name = film.Name, MediaType = "movie", Timestamp = 61.5, Label = "Scene" }) });
        fixture.Core.Manager.SaveUserConfiguration(user, "hidden-content.json", new UserHiddenContent { Items = films.ToDictionary(film => film.Id.ToString("N"), film => new HiddenContentItem { ItemId = film.Id.ToString("N"), Name = film.Name, Type = "Movie" }) });

        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(viewer.Id)).Returns(viewer);
        Mock<ILibraryManager> library = new();
        library.Holds(films);
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User?>())).Returns((Guid id, User? _) => films.FirstOrDefault(film => film.Id == id));
        Mock<IUserDataManager> states = new();
        states.Setup(s => s.GetUserData(It.IsAny<User>(), It.IsAny<BaseItem>())).Returns((User _, BaseItem film) => new UserItemData { Key = film.Id.ToString("N"), Played = true });
        states.Setup(s => s.GetUserDataBatch(It.IsAny<IReadOnlyList<BaseItem>>(), It.IsAny<User>())).Returns((IReadOnlyList<BaseItem> items, User _) => items.ToDictionary(film => film.Id, film => new UserItemData { Key = film.Id.ToString("N"), Played = true }));
        var database = new Database();
        using var cache = new TagCacheService(library.Object, fixture.Core.Paths.Object, Mock.Of<ILocalizationManager>(), fixture.Core.Logger, new MatroskaLanguageCache(fixture.Core.Paths.Object, fixture.Core.Logger));
        if (route.StartsWith("tag-cache", StringComparison.Ordinal) || route == "bootstrap") cache.BuildFullCache(null, CancellationToken.None);
        if (route == "bootstrap")
        {
            // Everything that makes the start-up answer dearer: a look of its own for each title, and a user whose tags are prepared.
            fixture.Plugin.Configuration.TagLookItemOverrides = [.. films.Select(film => new TagLookItemOverride { ItemId = film.Id.ToString("N"), Layout = "bands" })];
            cache.NoteTagCacheReader(viewer.Id);
        }

        var maintenance = new MaintenanceModeService(users.Object, Mock.Of<ISessionManager>(), fixture.Core.Paths.Object, fixture.Core.Logger);
        var resolver = new SpoilerUserResolver(fixture.Core.Manager, library.Object, fixture.Core.Logger, null!);

        using var provider = Services();
        using var body = new MemoryStream();
        var http = new DefaultHttpContext { RequestServices = provider, User = PrivacyPolicyTests.Principal(viewer.Id) };
        http.Response.Body = body;
        T On<T>() where T : ControllerBase
        {
            var controller = (T)ApiAssetTests.Controller(typeof(T), fixture.Core, users.Object, library.Object, states.Object, database, cache, maintenance, fixture.Core.Manager, resolver, SeriesProgressFake.Stripper(library.Object, states.Object, resolver));
            controller.ControllerContext = new() { HttpContext = http };
            return controller;
        }

        ofTitles.Clear();
        users.Invocations.Clear();
        library.Invocations.Clear();
        states.Invocations.Clear();
        database.Opened = 0;
        object said = route switch
        {
            "live" => On<JePlatformController>().GetLive(),
            "bootstrap" => On<JePlatformController>().GetBootstrap(),
            "hidden-content.json" => On<JeHiddenContentController>().GetUserHiddenContent(user),
            "bookmark-document" => On<JeBookmarksController>().GetBookmarkDocument(user),
            "tag-cache" => On<JeMediaTagsController>().GetTagCache(viewer.Id, lean: true),
            "tag-cache?ids" => On<JeMediaTagsController>().GetTagCache(viewer.Id, ids: string.Join(',', films.Select(film => film.Id.ToString("N")))),
            "tag-data" => On<JeMediaTagsController>().GetTagData(viewer.Id, [.. films.Select(film => film.Id.ToString("N"))]),
            "arr/calendar/user-data" => On<JeCalendarController>().GetCalendarUserDataForEvents(new() { Events = [.. films.Select(film => new JeCalendarController.CalendarEventInfo { Id = film.Id.ToString("N"), Type = "Movie", ItemId = film.Id })] }),
            _ => throw new ArgumentOutOfRangeException(nameof(route)),
        };
        if (said is Task later) // at once or later, as the route likes
        {
            await later;
            said = ((dynamic)later).Result;
        }

        var answer = (IActionResult)said;
        await answer.ExecuteResultAsync(new ActionContext(http, new RouteData(), new ActionDescriptor()));
        await cache.AccessWarmsIdle(); // what the start-up answer sets going in the background is part of its price
        Assert.Equal(200, http.Response.StatusCode);
        var asked = library.Invocations.Concat(states.Invocations).Select(call => call.Method.Name).Where(name => name.StartsWith("Get", StringComparison.Ordinal) || name.StartsWith("Query", StringComparison.Ordinal)).ToList();
        asked.AddRange(users.Invocations.Select(call => call.Method.Name == nameof(IUserManager.GetUserById) ? "a user" : call.Method.Name));
        asked.AddRange(Enumerable.Repeat("the database", database.Opened));
        asked.AddRange(ofTitles);
        var found = OfAFoundTitle(route) is { } mark ? Regex.Count(Encoding.UTF8.GetString(body.ToArray()), Regex.Escape(mark)) : titles;
        return new(asked.Count, body.Length, found, [.. asked.CountBy(name => name).Select(pair => $"  {pair.Key}: {pair.Value}")]);
    }

    /// <summary>What writes an answer, with Jellyfin's JSON settings.</summary>
    private static ServiceProvider Services()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddControllers().AddJsonOptions(options =>
        {
            options.JsonSerializerOptions.PropertyNamingPolicy = null;
            options.JsonSerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
        });
        return services.BuildServiceProvider();
    }
}
