using System.Text.Json;
using System.Text.Json.Nodes;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Model.Dto;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Moq;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// "One version" beside a film. Reclaimerr goes by files, so it says "version" of a film's only file too. The page says it only when
/// it is known which file goes and which one stays, for the account that looks.
/// </summary>
public sealed partial class IntegrationReclaimerrRoutesTests
{
    /// <summary>A film in a library the user may not open.</summary>
    private sealed class PrivateMovie : Movie
    {
        public override bool IsVisibleStandalone(User user) => false;
        public override string GetClientTypeName() => nameof(Movie);
    }

    /// <summary>A file of a film: whether the account can open it, whether it is a hidden version of the first file's entry, and in how many days it goes. (Gone: only Reclaimerr still has it.)</summary>
    private sealed record Copy(bool Open = true, bool Merged = false, int? Leaves = null, string State = "scheduled", bool Elsewhere = false, bool Same = false, bool Unlisted = false, bool Gone = false);

    private static readonly DateTimeOffset Today = new(DateTime.UtcNow.Date, TimeSpan.Zero);

    private static int Number(int film, int file) => (film * 10) + file;

    /// <summary>Puts the files of a film into the library, and gives their items.</summary>
    private Guid[] Shelve(int film, params Copy[] files)
    {
        var items = new List<Guid>();
        foreach (var (file, i) in files.Select((file, i) => (file, i)))
        {
            if (file.Elsewhere || file.Same || file.Gone) { items.Add(file.Same ? items[0] : file.Gone ? Guid.NewGuid() : Guid.Empty); continue; }
            Movie item = file.Open ? new OpenMovie() : new PrivateMovie();
            (item.Id, item.Name, item.Size) = (Guid.NewGuid(), $"{film}/{i + 1}", 1_000 * (i + 1));
            if (file.Merged) item.PrimaryVersionId = items[0];
            _items.Add(item);
            items.Add(item.Id);
        }

        return items.ToArray();
    }

    /// <summary>Reclaimerr's own answer about a film: its files, each with its number and its item on its media server.</summary>
    private static string FilmOf(int film, Guid[] items, params Copy[] files)
        => $"{{\"id\":{film},\"media_type\":\"movie\",\"title\":\"Film\",\"tmdb_id\":1,\"versions\":["
            + string.Join(",", items.Select((item, i) => (item, i)).Where(f => f.i >= files.Length || !files[f.i].Unlisted)
                .Select(f => $"{{\"id\":{Number(film, f.i + 1)},\"path\":null,\"service_item_id\":\"x\",\"service_media_id\":\"{(f.item == Guid.Empty ? "123" : f.item.ToString("N"))}\",\"size_bytes\":1}}")) + "]}";

    private static string Leaves(int owner, int film, int? file, Guid card, Guid item, int days, long? size, string state = "scheduled")
        => $"{{\"source\":\"manual\",\"scheduled_deletion_id\":{owner},\"media_type\":\"movie\",\"scope\":\"{(file == null ? "movie" : "version")}\",\"media_id\":{film},\"movie_version_id\":{file?.ToString() ?? "null"},"
            + $"\"media_server_items\":[{{\"source_service\":\"jellyfin\",\"source_item_id\":\"{card:N}\",\"source_media_id\":\"{item:N}\"}}],\"size_bytes\":{size?.ToString() ?? "null"},\"delete_at\":\"{Today.AddDays(days):yyyy-MM-ddTHH:mm:ssZ}\",\"state\":\"{state}\"}}";

    private static string[] Titles(JsonElement list) => list.GetProperty("items").EnumerateArray().Select(i =>
        $"{i.GetProperty("name").GetString()} in {(i.GetProperty("deleteAt").GetInt64() - Today.ToUnixTimeMilliseconds()) / 86_400_000}, {i.GetProperty("size")}{(i.GetProperty("versionOnly").GetBoolean() ? ", one version" : string.Empty)}").ToArray();

    [Fact]
    public async Task A_film_leaves_as_one_version_only_where_the_account_keeps_another_file_of_it()
    {
        Copy stays = new(), goes = new(Leaves: 2), later = new(Leaves: 9);
        var cases = new (string Case, Copy[] Files, string[] Shown)[]
        {
            ("its only file goes", [goes], ["1/1 in 2, 1000"]),
            ("4K goes, HD stays", [stays, goes with { Merged = true }], ["2/1 in 2, 2000, one version"]),
            ("the same, they can open only the 4K file", [stays with { Open = false }, goes with { Merged = true }], ["3/2 in 2, 2000"]),
            ("the same, they can open only the HD file", [stays, goes with { Merged = true, Open = false }], []),
            ("both go", [later, goes with { Merged = true }], ["5/1 in 9, 3000"]),
            ("both go, they can open only the first", [later, goes with { Merged = true, Open = false }], ["6/1 in 9, 1000"]),
            ("both go, they can open only the second", [later with { Open = false }, goes with { Merged = true }], ["7/2 in 2, 2000"]),
            ("in two libraries, one goes", [stays, goes], ["8/2 in 2, 2000, one version"]),
            ("in two libraries, both go", [later, goes], ["9/2 in 2, 2000", "9/1 in 9, 1000"]),
            ("they can open none", [goes with { Open = false }], []),
            ("the other one's deletion is blocked", [new(Leaves: 1, State: "blocked"), goes with { Merged = true }], ["11/1 in 2, 2000"]),
            ("the other one is on another media server", [goes, new(Elsewhere: true)], ["12/1 in 2, 1000"]),
            ("the same file, read from two media servers", [goes, new(Same: true)], ["13/1 in 2, 1000"]),
            ("Reclaimerr's list does not have the file that goes", [stays, goes with { Merged = true, Unlisted = true }], ["14/1 in 2, 2000"]),
            ("both go, the first is gone already", [later, goes with { Merged = true, Gone = true }], ["15/1 in 9, 1000"]),
            ("one goes and is gone already", [stays, goes with { Merged = true, Gone = true }], []),
            ("two of three go", [stays, goes with { Merged = true }, later with { Merged = true }], ["17/1 in 2, 2000, one version"]),
        };
        using var server = new Reclaimerr();
        var feed = new List<string>();
        foreach (var (entry, n) in cases.Select((entry, i) => (entry, i + 1)))
        {
            var items = Shelve(n, entry.Files);
            server.Routes[$"GET /api/v1/movies/{n}"] = (200, FilmOf(n, items, entry.Files));
            feed.AddRange(entry.Files.Select((file, i) => (file, i)).Where(f => f.file.Leaves != null)
                .Select(f => Leaves(Number(n, f.i + 1), n, Number(n, f.i + 1), f.file.Merged ? items[0] : items[f.i], items[f.i], f.file.Leaves!.Value, 1_000 * (f.i + 1), f.file.State)));
        }

        // One that goes as a whole, and its 4K file before that: the film is gone on the day all of it goes.
        var whole = Shelve(50, stays, stays with { Merged = true });
        feed.Add(Leaves(500, 50, null, whole[0], whole[0], 5, 3_000));
        feed.Add(Leaves(501, 50, Number(50, 2), whole[0], whole[1], 2, 2_000));
        server.Routes["GET /api/v1/movies/50"] = (200, FilmOf(50, whole));
        // Reclaimerr does not know the film (any more), or gives no size: the file's own.
        var unknown = Shelve(51, stays, stays with { Merged = true });
        feed.Add(Leaves(510, 51, Number(51, 2), unknown[0], unknown[1], 3, null));
        server.Routes["GET /api/v1/movies/51"] = (404, "{\"detail\":\"Not found\"}");
        // Merged into another film after the last read: it is that copy that goes.
        var merged = Shelve(53, stays, stays with { Merged = true });
        feed.Add(Leaves(530, 53, null, merged[1], merged[1], 6, 2_000));
        // What is no film stands between them.
        var show = new Series { Id = Guid.NewGuid(), Name = "Show" };
        _items.Add(show);
        feed.Add(Leaves(520, 52, null, show.Id, show.Id, 4, 7_000).Replace("\"movie\"", "\"series\"", StringComparison.Ordinal));
        server.Routes[Feed] = (200, Page(feed.ToArray()));

        var (actions, leaving, cache) = Services(server);
        using (cache)
        {
            await ReadAsync(leaving);
            var (_, viewer, users) = People();
            var shown = Titles(Answer(await ControllerAs(viewer, false, users.Object, cache).GetLeavingSoonList(leaving, actions, CancellationToken.None)));
            foreach (var (entry, n) in cases.Select((entry, i) => (entry, i + 1))) Assert.Equal((entry.Case, string.Join(" | ", entry.Shown)), (entry.Case, string.Join(" | ", shown.Where(t => t.StartsWith($"{n}/", StringComparison.Ordinal)))));
            Assert.Equal(["51/1 in 3, 2000", "Show in 4, 7000", "50/1 in 5, 3000", "53/2 in 6, 2000"], shown.Where(t => t[0] is 'S' or '5' && t[1] is 'h' or '0' or '1' or '3'));
            var days = shown.Select(t => int.Parse(t.Split(" in ")[1].Split(',')[0])).ToArray();
            Assert.Equal(days.Order(), days);
            Assert.Null(leaving.Status(_f.Plugin.Configuration).LastError);
        }
    }

    // Films merged by hand can lie in two libraries. Whoever may open only one of them finds the film by the file they can play, on the
    // page, in the home row and in the item list, and does not find it when that file stays. A tag that is blocked for them is only on
    // the film, not on its second file: it hides both.
    [Theory]
    [InlineData(2, "calm", "1/2")]
    [InlineData(1, "calm", null)]
    [InlineData(2, "gore", null)]
    public async Task Every_list_goes_by_the_files_the_account_can_open(int leaves, string tag, string? expected)
    {
        Copy[] files = [new(Open: false), new(Merged: true)];
        var items = Shelve(1, files);
        _items.Single(i => i.Id == items[0]).Tags = [tag];
        _library.Setup(l => l.GetCollectionFolders(It.IsAny<BaseItem>())).Returns(new List<Folder>());
        using var server = new Reclaimerr();
        server.Routes[Feed] = (200, Page(Leaves(1, 1, Number(1, leaves), items[0], items[leaves - 1], 2, 1)));
        server.Routes["GET /api/v1/movies/1"] = (200, FilmOf(1, items));
        var (actions, leaving, cache) = Services(server);
        _f.Plugin.Configuration.LeavingSoonHomeRow = true;
        _f.Plugin.Configuration.ReclaimerrUserRequests = true;
        using (cache)
        {
            await ReadAsync(leaving);
            var (_, viewer, users) = People();
            viewer.Preferences.Add(new Preference(PreferenceKind.BlockedTags, "gore"));
            var dto = new Mock<IDtoService>();
            dto.Setup(d => d.GetBaseItemDtos(It.IsAny<IReadOnlyList<BaseItem>>(), It.IsAny<DtoOptions>(), It.IsAny<User?>(), It.IsAny<BaseItem?>()))
                .Returns(new InvocationFunc(call => ((IReadOnlyList<BaseItem>)call.Arguments[0]).Select(i => new BaseItemDto { Id = i.Id, Name = i.Name }).ToList()));
            var controller = ControllerAs(viewer, false, users.Object, cache);
            string[] names = expected == null ? [] : [expected];
            Assert.Equal(names, Answer(await controller.GetLeavingSoonList(leaving, actions, CancellationToken.None)).GetProperty("items").EnumerateArray().Select(i => i.GetProperty("name").GetString()!));
            Assert.Equal(names, controller.GetLeavingSoonItems(leaving, dto.Object, null, viewer.Id).Value!.Items.Select(i => i.Name!));
            Assert.Equal(names, new LeavingSoonSectionResults(_library.Object, users.Object, dto.Object, leaving).GetResults(new LeavingSoonSectionResults.Request { UserId = viewer.Id }).Items.Select(i => i.Name!));
            Assert.Equal(tag == "gore", controller.GetReclaimerrItemState(items[1], actions) is NotFoundResult);
        }
    }

    // The card of a film that goes completely says the last day. Change date moves the file that leaves first, and counts from its day.
    [Fact]
    public async Task An_administrator_is_told_the_day_that_change_date_moves_where_it_is_not_the_day_on_the_card()
    {
        using var server = new Reclaimerr();
        var both = Shelve(1, new Copy(), new Copy(Merged: true));
        var one = Shelve(2, new Copy(), new Copy(Merged: true));
        server.Routes["GET /api/v1/movies/1"] = (200, FilmOf(1, both));
        server.Routes["GET /api/v1/movies/2"] = (200, FilmOf(2, one));
        server.Routes[Feed] = (200, Page(Leaves(1, 1, Number(1, 1), both[0], both[0], 9, 1), Leaves(2, 1, Number(1, 2), both[0], both[1], 2, 1), Leaves(3, 2, Number(2, 2), one[0], one[1], 3, 1)));
        var (actions, leaving, cache) = Services(server);
        using (cache)
        {
            await ReadAsync(leaving);
            var (admin, viewer, users) = People();
            async Task<string[]> Days(User caller) => Answer(await ControllerAs(caller, caller == admin, users.Object, cache).GetLeavingSoonList(leaving, actions, CancellationToken.None)).GetProperty("items").EnumerateArray()
                .Select(i => $"{Day(i.GetProperty("deleteAt"))} {(i.GetProperty("movesFrom") is { ValueKind: JsonValueKind.Number } first ? Day(first).ToString() : "same")}").ToArray();
            static long Day(JsonElement at) => (at.GetInt64() - Today.ToUnixTimeMilliseconds()) / 86_400_000;
            Assert.Equal(["3 same", "9 2"], await Days(admin));
            Assert.Equal(["3 same", "9 same"], await Days(viewer));
            Assert.Equal(2, Day(JsonSerializer.SerializeToElement(actions.State(_items.Single(i => i.Id == both[0]), _f.Plugin.Configuration).DeleteAt)));
        }
    }

    [Fact]
    public async Task A_film_that_Reclaimerr_cannot_answer_for_does_not_keep_the_others_from_being_read()
    {
        using var server = new Reclaimerr();
        var films = Enumerable.Range(1, 4).Select(n => (Number: n, Items: Shelve(n, new Copy(), new Copy(Merged: true)))).ToArray();
        server.Routes[Feed] = (200, Page(films.Select(f => Leaves(f.Number, f.Number, Number(f.Number, 2), f.Items[0], f.Items[1], f.Number, 1)).ToArray()));
        server.Routes["GET /api/v1/movies/1"] = (500, "{\"detail\":\"Internal error\"}");
        server.Routes["GET /api/v1/movies/2"] = (200, FilmOf(2, films[1].Items));
        server.Routes["GET /api/v1/movies/3"] = (200, "{\"id\":3}");
        server.Routes["GET /api/v1/movies/4"] = (200, FilmOf(4, films[3].Items));
        var (_, leaving, cache) = Services(server);
        using (cache)
        {
            await ReadAsync(leaving);
            Assert.Equal(new[] { false, true, false, true }, leaving.Listed(_f.Plugin.Configuration, _ => true).Select(t => t.OneVersion));
        }
    }

    [Fact]
    public async Task What_was_known_of_the_files_is_kept_while_Reclaimerr_fails_and_after_a_restart_but_not_when_its_key_may_not_read_films()
    {
        var items = Shelve(1, new Copy(), new Copy(Merged: true));
        using var server = new Reclaimerr();
        server.Routes[Feed] = (200, Page(Leaves(1, 1, Number(1, 2), items[0], items[1], 2, 2_000)));
        server.Routes["GET /api/v1/movies/1"] = (200, FilmOf(1, items));
        var (_, leaving, cache) = Services(server);
        using (cache)
        {
            var config = _f.Plugin.Configuration;
            var time = DateTimeOffset.UtcNow;
            async Task<bool> OneVersion(LeavingSoonService service, bool refresh = true)
            {
                if (refresh)
                {
                    // Not a moment ago: then nothing is asked again.
                    time = time.AddHours(1);
                    service.Now = () => time;
                    await ReadAsync(service);
                }

                Assert.Null(service.Status(config).LastError);
                return Assert.Single(service.Listed(config, _ => true)).OneVersion;
            }

            Assert.True(await OneVersion(leaving));
            var asked = server.All.Count(hit => hit.Path == "/api/v1/movies/1");
            await ReadAsync(leaving);
            Assert.Equal(asked, server.All.Count(hit => hit.Path == "/api/v1/movies/1"));
            server.Routes["GET /api/v1/movies/1"] = (500, "{}");
            Assert.True(await OneVersion(leaving));

            var clients = new ServiceCollection();
            LeavingSoonService.AddHttpClient(clients);
            var http = clients.BuildServiceProvider().GetRequiredService<IHttpClientFactory>();
            var kept = Directory.GetFiles(_f.Core.Root, "leaving-soon-*.json").Single();
            var again = new LeavingSoonService(http, kept, _library.Object, _f.Core.Logger) { Timeout = Until.Hang };
            Assert.True(await OneVersion(again, refresh: false));
            Assert.True(await OneVersion(again), "Reclaimerr still fails: what was read before the restart counts");
            server.Routes["GET /api/v1/movies/1"] = (403, "{\"detail\":\"API token requires the media:read scope\"}");
            Assert.False(await OneVersion(again));

            // A list written by an earlier version of JE has no files of films. It is shown, without the words, and read again at once.
            var old = JsonNode.Parse(File.ReadAllText(kept))!.AsObject();
            Assert.True(old.Remove("Films"));
            File.WriteAllText(kept, old.ToJsonString());
            server.Routes["GET /api/v1/movies/1"] = (200, FilmOf(1, items));
            var updated = new LeavingSoonService(http, kept, _library.Object, _f.Core.Logger) { Timeout = Until.Hang };
            Assert.False(await OneVersion(updated, refresh: false));
            await ReadAsync(updated, force: false);
            Assert.True(await OneVersion(updated, refresh: false));
        }
    }

    [Fact]
    public async Task The_files_of_many_films_are_read_from_the_list_of_all_films_and_not_one_by_one()
    {
        using var server = new Reclaimerr();
        var films = Enumerable.Range(1, 60).Select(n => (Number: n, Items: Shelve(n, new Copy(), new Copy(Merged: true)))).ToArray();
        server.Routes[Feed] = (200, Page(films.Select(f => Leaves(f.Number, f.Number, Number(f.Number, 2), f.Items[0], f.Items[1], 2, 1)).ToArray()));
        string List(IEnumerable<(int Number, Guid[] Items)> some) => "{\"items\":[" + string.Join(",", some.Select(f => FilmOf(f.Number, f.Items))) + "],\"total_pages\":2}";
        server.Routes["GET /api/v1/movies?per_page=200&page=1"] = (200, List(films.Take(30)));
        server.Routes["GET /api/v1/movies?per_page=200&page=2"] = (200, List(films.Skip(30)));
        var (_, leaving, cache) = Services(server);
        using (cache)
        {
            await ReadAsync(leaving);
            Assert.Equal(60, leaving.Listed(_f.Plugin.Configuration, _ => true).Count(t => t.OneVersion));
            Assert.Equal(2, server.All.Count(hit => hit.Path.StartsWith("/api/v1/movies", StringComparison.Ordinal)));
            // Whoever wants the first few does not make JE look at all of them.
            var looked = 0;
            Assert.Equal(3, leaving.Listed(_f.Plugin.Configuration, _ => ++looked > 0).Take(3).Count());
            Assert.InRange(looked, 1, 60);
        }
    }

    // Reclaimerr's list of all films can be a hundred pages long. An action, the page and its lists are there without it.
    [Fact]
    public async Task Nobody_waits_while_the_files_of_many_films_are_read()
    {
        using var server = new Reclaimerr();
        var films = Enumerable.Range(1, 60).Select(n => (Number: n, Items: Shelve(n, new Copy(), new Copy(Merged: true)))).ToArray();
        server.Routes[Feed] = (200, Page(films.Select(f => Leaves(f.Number, f.Number, Number(f.Number, 2), f.Items[0], f.Items[1], 2, 1)).ToArray()));
        server.Routes["GET /api/v1/movies?per_page=200&page=1"] = (200, "{\"items\":[" + string.Join(",", films.Select(f => FilmOf(f.Number, f.Items))) + "],\"total_pages\":1}");
        server.Routes[Pending] = (200, Page($"{{\"id\":1,\"media_id\":1,\"media_type\":\"movie\",\"target_scope\":\"movie_version\",\"movie_version_id\":{Number(1, 2)},\"media_title\":\"T\",\"status\":\"pending\",\"created_at\":\"2026-11-10T00:00:00Z\"}}"));
        server.Routes["GET /api/v1/candidates?auto_delete_state=blocked&per_page=200&page=1"] = (200, Page($"{{\"id\":1,\"media_type\":\"movie\",\"scope\":\"version\",\"media_id\":1,\"movie_version_id\":{Number(1, 2)},\"title\":\"T\",\"auto_delete_state\":\"blocked\"}}"));
        var read = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        server.Before = hit => hit.Path.StartsWith("/api/v1/movies", StringComparison.Ordinal) ? read.Task : Task.CompletedTask;
        var (actions, leaving, cache) = Services(server);
        leaving.Films.Patience = TimeSpan.FromMilliseconds(20);
        using (cache)
        {
            var config = _f.Plugin.Configuration;
            var (admin, _, users) = People();
            var clients = new ServiceCollection();
            LeavingSoonService.AddHttpClient(clients);
            var overview = new ReclaimerrOverview(clients.BuildServiceProvider().GetRequiredService<IHttpClientFactory>(), leaving, _f.Core.Logger) { Timeout = Until.Hang };
            async Task<(int Films, int Requests, string Held)> Shown()
            {
                var list = Answer(await ControllerAs(admin, true, users.Object, cache).GetLeavingSoonList(leaving, actions, CancellationToken.None));
                Assert.Equal(60, list.GetProperty("items").GetArrayLength());
                Assert.False(list.GetProperty("requestsUnavailable").GetBoolean());
                var held = Answer(await ControllerAs(admin, true, users.Object, cache).GetReclaimerrOverview(false, overview, CancellationToken.None)).GetProperty("held");
                return (Titles(list).Count(t => t.EndsWith("one version", StringComparison.Ordinal)), list.GetProperty("requests").GetArrayLength(), Assert.Single(held.EnumerateArray()).GetProperty("scope").GetString()!);
            }

            // (Twice, as after an action.)
            await leaving.RefreshAsync(config, force: true, CancellationToken.None);
            await leaving.RefreshAsync(config, force: true, CancellationToken.None);
            Assert.Equal((0, 1, "movie"), await Shown());
            Assert.False(leaving.FilmsRead.IsCompleted);

            read.SetResult();
            await leaving.FilmsRead;
            Assert.Equal((60, 1, "version"), await Shown());
            // Everybody asked, and Reclaimerr was asked once.
            Assert.Equal(1, server.All.Count(hit => hit.Path.StartsWith("/api/v1/movies", StringComparison.Ordinal)));
            // What came after the list was saved with it.
            var again = new LeavingSoonService(clients.BuildServiceProvider().GetRequiredService<IHttpClientFactory>(), Directory.GetFiles(_f.Core.Root, "leaving-soon-*.json").Single(), _library.Object, _f.Core.Logger);
            Assert.Equal(60, again.Listed(config, _ => true).Count(t => t.OneVersion));
        }
    }

    // An action while the film is being read: the answer can be from before it.
    [Fact]
    public async Task What_was_asked_before_a_film_changed_is_not_taken_for_what_it_is_now()
    {
        var items = Shelve(1, new Copy(), new Copy());
        using var server = new Reclaimerr();
        server.Routes["GET /api/v1/movies/1"] = (200, FilmOf(1, items));
        var asked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var answer = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        server.Before = _ => { asked.TrySetResult(); return answer.Task; };
        var (_, leaving, cache) = Services(server);
        using (cache)
        {
            var (config, now) = (_f.Plugin.Configuration, DateTimeOffset.UtcNow);
            var reading = leaving.Films.ReadAsync(config, [new(1)], now, Until.Hang);
            await asked.Task;
            leaving.Films.Forget(config, 1, now.AddSeconds(1));
            answer.SetResult();
            await reading;
            Assert.Null(leaving.Films.Last(config, new(1), now.AddSeconds(2)).Files);
            await leaving.Films.ReadAsync(config, [new(1)], now.AddSeconds(2), Until.Hang);
            Assert.Equal(2, leaving.Films.Last(config, new(1), now.AddSeconds(2)).Files!.Count);
        }
    }

    /// <summary>Reads the removal list, and what is read behind it.</summary>
    private async Task ReadAsync(LeavingSoonService leaving, bool force = true)
    {
        await leaving.RefreshAsync(_f.Plugin.Configuration, force, CancellationToken.None);
        await leaving.FilmsRead;
    }

    [Fact]
    public async Task On_hold_and_recently_removed_say_one_version_only_of_a_film_that_keeps_another_file()
    {
        var removedAt = new DateTimeOffset(2026, 11, 10, 0, 0, 0, TimeSpan.Zero);
        using var server = new Reclaimerr();
        // Each film with the files it has now.
        Guid[] Now(int film, params (int Number, int AddedDay)[] files)
        {
            var items = Shelve(film, files.Select(_ => new Copy()).ToArray());
            foreach (var (item, file) in items.Zip(files)) _items.Single(i => i.Id == item).DateCreated = new DateTime(2026, 11, file.AddedDay, 0, 0, 0, DateTimeKind.Utc);
            var now = $"{{\"id\":{film},\"tmdb_id\":{1000 + film},\"versions\":[" + string.Join(",", items.Zip(files).Select(f => $"{{\"id\":{f.Second.Number},\"service_item_id\":\"x\",\"service_media_id\":\"{f.First:N}\"}}")) + "]}";
            server.Routes[$"GET /api/v1/movies/{film}"] = (200, now);
            // Reclaimerr's lists leave out a film that is gone.
            server.Routes[$"GET /api/v1/movies?tmdb_id={1000 + film}&per_page=5"] = (200, $"{{\"items\":[{(files.Length > 0 ? now : string.Empty)}],\"total_pages\":1}}");
            return items;
        }

        static string Candidate(int film, int file) => $"{{\"id\":{film}{file},\"media_type\":\"movie\",\"scope\":\"version\",\"media_id\":{film},\"movie_version_id\":{file},\"title\":\"Film {film}\",\"auto_delete_state\":\"blocked\"}}";
        static string Schedule(int film, int file) => $"{{\"id\":{film}{file},\"state\":\"failed\",\"target\":{{\"media_type\":\"movie\",\"scope\":\"version\",\"media_id\":{film},\"movie_version_id\":{file},\"title\":\"Film {film}\",\"media_server_items\":[]}}}}";
        // As in Reclaimerr's CandidateFileEvent: without its number of the film.
        string Removal(int film, int file, string what = "deleted", int minutes = 0) => $"{{\"id\":\"{film}\",\"type\":\"candidate.{what}\",\"occurred_at\":\"{removedAt.AddMinutes((film * 60) + minutes):yyyy-MM-ddTHH:mm:ssZ}\",\"payload\":{{\"title\":\"Film {film}\",\"media_type\":\"movie\",\"tmdb_id\":{1000 + film},\"candidate_id\":5,\"movie_version_id\":{file}}}}}";

        Now(1, (15, 1), (16, 1));           // on hold, the film has another file
        Now(2, (25, 1));                    // on hold, its only file
        Now(3, (35, 1), (36, 1));           // both on hold
        Now(4, (44, 1));                    // 45 was removed, 44 was there before and still is
        Now(5);                             // the only file was removed
        Now(6, (66, 20));                   // the only file (65) was removed, the film came back later
        Now(7, (75, 20), (76, 21));         // the same, and Reclaimerr gave the number of the removed file out again
        Now(8, (84, 1));                    // moved out of the library, another one stayed
        Now(9, (95, 1));                    // moved inside the library, no other file
        Now(10, (104, 1));                  // two of three removed, a minute apart
        Now(11, (113, 20));                 // a lower number, but its file came after the removal
        server.Routes["GET /api/v1/candidates?auto_delete_state=blocked&per_page=200&page=1"] = (200, Page(Candidate(1, 15), Candidate(2, 25), Candidate(3, 35), Candidate(3, 36)));
        server.Routes["GET /api/v1/scheduled-deletions?per_page=200&page=1"] = (200, Page(Schedule(1, 15), Schedule(2, 25)));
        const string Events = "GET /api/v1/events?limit=200&event_type=candidate.";
        const string Since = "&occurred_after=2026-10-21T12%3A00%3A00Z";
        server.Routes[Events + "deleted" + Since] = (200, "{\"items\":[" + string.Join(",", Removal(4, 45), Removal(5, 55), Removal(6, 65), Removal(7, 75), Removal(10, 105), Removal(10, 106, minutes: 1), Removal(11, 115)) + "],\"has_more\":false}");
        server.Routes[Events + "moved" + Since] = (200, "{\"items\":[" + Removal(8, 85, "moved") + "," + Removal(9, 95, "moved") + "],\"has_more\":false}");
        var (_, leaving, cache) = Services(server);
        using (cache)
        {
            await ReadAsync(leaving);
            var services = new ServiceCollection();
            LeavingSoonService.AddHttpClient(services);
            var overview = new ReclaimerrOverview(services.BuildServiceProvider().GetRequiredService<IHttpClientFactory>(), leaving, _f.Core.Logger) { Timeout = Until.Hang, Now = () => new DateTimeOffset(2026, 11, 20, 12, 0, 0, TimeSpan.Zero) };
            var (admin, _, users) = People();
            var answer = Answer(await ControllerAs(admin, true, users.Object, cache).GetReclaimerrOverview(false, overview, CancellationToken.None));
            Assert.Empty(answer.GetProperty("problems").EnumerateArray());
            Assert.Equal(["Film 1 version", "Film 2 movie", "Film 3 movie", "Film 3 movie", "Film 1 version", "Film 2 movie"], answer.GetProperty("held").EnumerateArray().Select(h => $"{h.GetProperty("title").GetString()} {h.GetProperty("scope").GetString()}"));
            Assert.Equal(["11 False", "10 True", "10 True", "9 False", "8 True", "7 False", "6 False", "5 False", "4 True"], answer.GetProperty("removed").EnumerateArray().Select(r => $"{r.GetProperty("id").GetString()} {r.GetProperty("version").GetBoolean()}"));

            // Sixty films went with both files: fifty of them are listed, not fifty files. (So many films are looked up in the list of all.)
            var many = Enumerable.Range(1, 60).SelectMany(film => new[] { Removal(film, 1), Removal(film, 2, minutes: 1) });
            server.Routes[Events + "deleted" + Since] = (200, "{\"items\":[" + string.Join(",", many) + "],\"has_more\":false}");
            server.Routes[Events + "moved" + Since] = (200, "{\"items\":[],\"has_more\":false}");
            server.Routes["GET /api/v1/movies?per_page=200&page=1"] = (200, "{\"items\":[],\"total_pages\":1}");
            answer = Answer(await ControllerAs(admin, true, users.Object, cache).GetReclaimerrOverview(true, overview, CancellationToken.None));
            Assert.Equal(Enumerable.Range(11, 50).Reverse().Select(film => $"Film {film}"), answer.GetProperty("removed").EnumerateArray().Select(r => r.GetProperty("title").GetString()));
        }
    }

    // The first file of a film leaves in five days. The second one goes before that: somebody approved a request for it, or its own day came. It is
    // still in what JE read of the film a few minutes ago, and in Jellyfin until that looks for itself.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_file_that_was_approved_or_is_off_the_removal_list_does_not_count_as_one_that_stays(bool approved)
    {
        var items = Shelve(1, new Copy(), new Copy());
        using var server = new Reclaimerr();
        var (first, second) = (Leaves(1, 1, Number(1, 1), items[0], items[0], 5, 1), Leaves(2, 1, Number(1, 2), items[1], items[1], 1, 1));
        server.Routes["GET /api/v1/movies/1"] = (200, FilmOf(1, items));
        server.Routes[Feed] = (200, approved ? Page(first) : Page(first, second));
        server.Routes["POST /api/v1/delete-requests/2/approve"] = (200, "{\"id\":2,\"media_id\":1,\"media_type\":\"movie\",\"status\":\"approved\"}");
        var (actions, leaving, cache) = Services(server);
        using (cache)
        {
            await ReadAsync(leaving);
            bool Said() => leaving.Listed(_f.Plugin.Configuration, _ => true).Single(title => title.ItemId == items[0]).OneVersion;
            // (A request that waits is no deletion yet.)
            Assert.Equal(approved, Said());

            server.Routes["GET /api/v1/movies/1"] = (200, FilmOf(1, items[..1]));
            server.Routes[Feed] = (200, Page(first));
            if (approved) await actions.ReviewRequestAsync(2, true, null, "admin", _f.Plugin.Configuration, CancellationToken.None, ReclaimerrActions.ApprovalTiming.Now);
            else await ReadAsync(leaving);
            await leaving.FilmsRead;
            Assert.False(Said());
        }
    }

    // One page of Reclaimerr's list of all films fails. What came before it counts, and the page has the rest read when somebody looks, up to 40 at a time.
    [Fact]
    public async Task Films_that_could_not_be_read_are_asked_for_again_when_somebody_looks()
    {
        using var server = new Reclaimerr();
        var films = Enumerable.Range(1, 100).Select(n => (Number: n, Items: Shelve(n, new Copy(), new Copy(Merged: true)))).ToArray();
        server.Routes[Feed] = (200, Page(films.Select(f => Leaves(f.Number, f.Number, Number(f.Number, 2), f.Items[0], f.Items[1], 2, 1)).ToArray()));
        server.Routes["GET /api/v1/movies?per_page=200&page=1"] = (200, "{\"items\":[" + string.Join(",", films.Take(30).Select(f => FilmOf(f.Number, f.Items))) + "],\"total_pages\":2}");
        server.Routes["GET /api/v1/movies?per_page=200&page=2"] = (500, "{}");
        foreach (var film in films) server.Routes[$"GET /api/v1/movies/{film.Number}"] = (500, "{}");
        var (actions, leaving, cache) = Services(server);
        using (cache)
        {
            var time = DateTimeOffset.UtcNow;
            leaving.Now = () => time;
            await ReadAsync(leaving);
            var (admin, _, users) = People();
            async Task<(int Said, int Asked)> Look()
            {
                var before = server.All.Count(hit => hit.Path.StartsWith("/api/v1/movies/", StringComparison.Ordinal));
                var said = Titles(Answer(await ControllerAs(admin, true, users.Object, cache).GetLeavingSoonList(leaving, actions, CancellationToken.None))).Count(t => t.EndsWith("one version", StringComparison.Ordinal));
                await leaving.FilmsRead;
                return (said, server.All.Count(hit => hit.Path.StartsWith("/api/v1/movies/", StringComparison.Ordinal)) - before);
            }

            Assert.Equal((30, 40), await Look());
            // It still fails, and is not asked at every look.
            Assert.Equal((30, 0), await Look());
            foreach (var film in films) server.Routes[$"GET /api/v1/movies/{film.Number}"] = (200, FilmOf(film.Number, film.Items));
            time = time.AddMinutes(6);
            // (Nobody waits for them: how many of the 40 are there already when this look is answered is not said here.)
            Assert.Equal(40, (await Look()).Asked);
            Assert.Equal((70, 0), await Look());
            time = time.AddMinutes(6);
            Assert.Equal(30, (await Look()).Asked);
            Assert.Equal((100, 0), await Look());
        }
    }
}
