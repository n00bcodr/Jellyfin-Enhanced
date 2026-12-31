using System.Globalization;
using JE.Tests.Features.SpoilerGuard;
using Jellyfin.Data;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Activity.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.HiddenContent.Events;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using Moq;

namespace JE.Tests.Shared.Library;

/// <summary>
/// A library whose films go and come, people who guard and hide some of them, bookmark them, fix the look of their tags and watch
/// them, and the services that keep that under a film's id. The first of the people is the administrator, whose look counts for
/// everybody. What waits under a film's number for one that comes days later is left out: only what is found out about replaced
/// files writes here.
/// </summary>
internal sealed class FilmLibrary : IAsyncDisposable
{
    private const string Guards = SpoilerBlurImageFilter.SpoilerBlurFileName;
    private const string Hidden = "hidden-content.json";
    private const string Bookmarks = "bookmark.json";
    private const string Settings = "settings.json";

    private static int _runs = 100_000;

    private readonly ApiPluginFixture _plugin = new();
    private readonly Mock<ILibraryManager> _library = new();
    private readonly Dictionary<Guid, BaseItem> _items = [];
    private readonly HashSet<string> _numbers = [];
    private readonly int _run = Interlocked.Increment(ref _runs);
    private readonly User[] _users;
    private readonly SpoilerUserResolver _resolver;
    private readonly SpoilerSeerrPendingPromoter _promoter;
    private readonly ContinueWatchingLibraryHook _hook;
    private char _marker = '\u0100';
    private bool _ended;

    /// <param name="people">How many users decide something.</param>
    /// <param name="limited">The one of them who may not see films without an age rating, which Jellyfin knows once it has read a film in.</param>
    public FilmLibrary(int people, int? limited = null)
    {
        _plugin.Plugin.Configuration.SpoilerBlurEnabled = true;
        // One more, for WriteAsync.
        _users = [.. Enumerable.Range(0, people + 1).Select(i => new User("user" + i, "default", "default") { Id = Guid.NewGuid() })];
        foreach (var user in _users) user.SetPermission(PermissionKind.EnableAllFolders, true);
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(It.IsAny<Guid>())).Returns((Guid id) => _users.FirstOrDefault(user => user.Id == id));
        users.Setup(u => u.GetUsersIds()).Returns(_users.Select(user => user.Id));
        _library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => Item(id));
        _library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User>())).Returns((Guid id, User user) => Item(id) is { } item && (limited is not { } one || user != _users[one] || item.DateLastRefreshed != default) ? item : null);
        _library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => [.. Items(q).Select(item => item.Id)]);
        _library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => [.. Items(q)
            .Where(item => q.HasTmdbId == false ? !item.ProviderIds.ContainsKey("Tmdb") : item.ProviderIds.TryGetValue("Tmdb", out var id) && q.HasAnyProviderIds?["Tmdb"].Contains(id) == true)]);
        _resolver = new SpoilerUserResolver(_plugin.Core.Manager, _library.Object, _plugin.Core.Logger, null!);
        _promoter = PrivacyAutoEnableTests.Build<SpoilerSeerrPendingPromoter>(_library.Object, users.Object, _plugin.Core.Manager, _plugin.Core.Paths.Object, _plugin.Core.Logger, _resolver);
        _promoter.SweepSettleDelay = TimeSpan.FromDays(1);
        _promoter.ReadAgainAfter = TimeSpan.FromMilliseconds(1);
        _hook = new ContinueWatchingLibraryHook(_library.Object, _plugin.Core.Manager, users.Object, _plugin.Core.Logger) { TryAgainAfter = TimeSpan.FromMilliseconds(1) };
        _promoter.StartAsync(CancellationToken.None).Wait(Until.Hang);
        _hook.StartAsync(CancellationToken.None).Wait(Until.Hang);
    }

    private BaseItem? Item(Guid id)
    {
        lock (_items) return _items.GetValueOrDefault(id);
    }

    private List<BaseItem> Items(InternalItemsQuery query)
    {
        lock (_items) return [.. _items.Values.Where(item => query.IncludeItemTypes.Contains(item.GetBaseItemKind()))];
    }

    /// <summary>The number of a film, which its copies share.</summary>
    public string Number(char number)
    {
        var tmdb = $"{number}{_run}";
        _numbers.Add("movie:" + tmdb);
        return tmdb;
    }

    /// <summary>A film that has been there for long.</summary>
    public Movie Old(string path, char number)
    {
        var film = new Movie { Id = Guid.NewGuid(), Name = "Film", Path = path, DateLastRefreshed = DateTime.UtcNow, ProviderIds = { ["Tmdb"] = Number(number) } };
        lock (_items) _items[film.Id] = film;
        return film;
    }

    /// <summary>
    /// A film comes, its number known at once or not. One that is back is a new object for Jellyfin, with nothing read in. It is in
    /// the library, and can be asked for, a while before Jellyfin reports it.
    /// </summary>
    public Movie Comes(string path, char? number, Guid? id = null, Action<Movie>? beforeItIsReported = null)
    {
        var film = new Movie { Id = id ?? Guid.NewGuid(), Name = "Film", Path = path };
        if (number is { } known) film.ProviderIds["Tmdb"] = Number(known);
        lock (_items) _items[film.Id] = film;
        beforeItIsReported?.Invoke(film);
        Comes(film);
        return film;
    }

    /// <summary>Something comes that Jellyfin knows all about.</summary>
    public void Comes(BaseItem item)
    {
        lock (_items) _items[item.Id] = item;
        _library.Raise(l => l.ItemAdded += null, _library.Object, new ItemChangeEventArgs { Item = item });
    }

    /// <summary>Jellyfin has read a film in; without a number it knows none.</summary>
    public void IsRead(Movie film, char? number)
    {
        film.DateLastRefreshed = DateTime.UtcNow;
        if (number is { } known) film.ProviderIds["Tmdb"] = Number(known);
        _library.Raise(l => l.ItemUpdated += null, _library.Object, new ItemChangeEventArgs { Item = film });
    }

    public void Goes(BaseItem film)
    {
        lock (_items) _items.Remove(film.Id);
        _library.Raise(l => l.ItemRemoved += null, _library.Object, new ItemChangeEventArgs { Item = film });
    }

    public bool Has(Movie film) => Item(film.Id) != null;

    /// <summary>A user guards and hides a film.</summary>
    public void Choose(int user, Movie film, string at)
    {
        var key = film.Id.ToString("N");
        Change<UserSpoilerBlur>(user, Guards, state => state.Movies[key] = new() { MovieId = key, MovieName = film.Name, EnabledAt = at });
        Change<UserHiddenContent>(user, Hidden, hidden => hidden.Items[key] = new() { ItemId = key, Name = film.Name, Type = "Movie", HideScope = "global", HiddenAt = at });
        Keep(user, film, at);
    }

    /// <summary>A user bookmarks a film, fixes the look of its tags and watches it.</summary>
    public void Keep(int user, Movie film, string at)
    {
        var key = film.Id.ToString("N");
        var lockedAt = DateTimeOffset.Parse(at, CultureInfo.InvariantCulture).ToUnixTimeMilliseconds();
        Change<UserBookmark>(user, Bookmarks, stored => stored.Bookmarks["bm_" + Guid.NewGuid().ToString("N")] = new() { ItemId = key, TmdbId = film.ProviderIds.GetValueOrDefault("Tmdb") ?? "", MediaType = "movie", Name = film.Name, Timestamp = 61.5, Label = "Song", CreatedAt = at });
        Change<JellyfinEnhancedUserSettings>(user, Settings, settings => (settings.TagLayoutLocks ??= [])[key] = new() { Layout = "bands", LockedAt = lockedAt });
        Files.RecordActivity(UserKey(user), key, ActivityService.ActivityTypeWatched, at, completed: true, progress: 1);
        if (user == 0) ChangeLooksForEverybody(looks => [.. looks.Where(look => look.ItemId != key), new() { ItemId = key, Layout = "summary", LockedAt = lockedAt }]);
    }

    private void Drop(int user, Movie film)
    {
        var key = film.Id.ToString("N");
        Change<UserBookmark>(user, Bookmarks, stored => stored.Bookmarks = stored.Bookmarks.Where(one => one.Value.ItemId != key).ToDictionary());
        Change<JellyfinEnhancedUserSettings>(user, Settings, settings => settings.TagLayoutLocks?.Remove(key));
        Files.RemoveActivity(UserKey(user), key, ActivityService.ActivityTypeWatched);
        if (user == 0) ChangeLooksForEverybody(looks => [.. looks.Where(look => look.ItemId != key)]);
    }

    private void ChangeLooksForEverybody(Func<List<TagLookItemOverride>, List<TagLookItemOverride>> change)
        => _plugin.Plugin.UpdateConfiguration(config =>
        {
            config.TagLookItemOverrides = change(config.TagLookItemOverrides ?? []);
            return config;
        });

    public string UserKey(int user) => _users[user].Id.ToString("N");

    /// <summary>The files of the users.</summary>
    public UserConfigurationManager Files => _plugin.Core.Manager;

    /// <summary>The folder the files of a user are in.</summary>
    public string FolderOf(int user) => Path.Combine(_plugin.Core.ConfigRoot, UserKey(user));

    /// <summary>How long the pause between two passes is, and how long until what could not be written is tried again.</summary>
    public TimeSpan Pause { set => _hook.TryAgainAfter = value; }

    /// <summary>The look the administrator gave each title.</summary>
    public List<TagLookItemOverride> LooksForEverybody
    {
        get => _plugin.Plugin.Configuration.TagLookItemOverrides ?? [];
        set => ChangeLooksForEverybody(_ => value);
    }

    /// <summary>A user switches the guard of a film off, as DELETE spoiler-blur/movies/{id} does, and shows it again.</summary>
    public void Undo(int user, Movie film)
    {
        var key = film.Id.ToString("N");
        Change<UserSpoilerBlur>(user, Guards, state => MovieGuardEntries.Remove(state, [film.Id], _resolver.LibraryHasItem));
        Change<UserHiddenContent>(user, Hidden, hidden => hidden.Items = hidden.Items.Where(entry => entry.Value.ItemId != key).ToDictionary());
        Drop(user, film);
    }

    private void Change<T>(int user, string file, Action<T> change)
        where T : class, new()
    {
        var id = _users[user].Id.ToString("N");
        _plugin.Core.Manager.RmwUserConfiguration<T>(id, file, stored =>
        {
            change(stored);
            return 1;
        });
        if (file == Guards) SpoilerUserResolver.InvalidateUser(id);
    }

    /// <summary>What has happened so far is written: both services write in order, and the user listed last goes last.</summary>
    public async Task WriteAsync()
    {
        var last = Old("/films/Last/Last.mkv", '9');
        Choose(_users.Length - 1, last, "2026-01-02T03:04:05Z");
        Goes(last);
        await Until.True(() => !Hides(_users.Length - 1, last) && GuardsOf(_users.Length - 1).PendingTmdb.ContainsKey("movie:" + Number('9')), "what has happened to be written");
        Change<UserSpoilerBlur>(_users.Length - 1, Guards, state => state.PendingTmdb.Clear());
        Undo(_users.Length - 1, last);
        // What else is kept is only written once there is a film for it, and the rows of the activity page after all of it.
        var (number, name) = (_marker, "Marker " + (int)_marker);
        _marker++;
        var old = Old($"/films/{name}/1.mkv", number);
        Files.RecordActivity(UserKey(_users.Length - 1), old.Id.ToString("N"), ActivityService.ActivityTypeWatched, "2026-01-02T03:04:05Z");
        Goes(old);
        var marker = Comes($"/films/{name}/2.mkv", number);
        await Until.True(() => WasWatched(_users.Length - 1, marker), "what is kept under a film's id to follow it");
        Files.RemoveActivity(UserKey(_users.Length - 1), marker.Id.ToString("N"), ActivityService.ActivityTypeWatched);
        Goes(marker);
    }

    public async Task EndAsync()
    {
        if (_ended) return;
        _ended = true;
        await _hook.StopAsync(CancellationToken.None).WaitAsync(Until.Hang);
        await _promoter.StopAsync(CancellationToken.None).WaitAsync(Until.Hang);
        // What was read before the last pass ended counts for half a minute, and guards rather more.
        foreach (var user in _users) SpoilerUserResolver.ExpireUserStateForTest(user.Id.ToString("N"));
    }

    public bool IsGuarded(int user, Movie film) => _resolver.IsGuarded(_resolver.LoadUserState(_users[user].Id), film);

    public bool Hides(int user, Movie film) => HiddenOf(user).Items.Values.Any(entry => Guid.Parse(entry.ItemId) == film.Id);

    public bool HasLook(int user, Movie film) => Files.GetUserConfiguration<JellyfinEnhancedUserSettings>(UserKey(user), Settings).TagLayoutLocks?.ContainsKey(film.Id.ToString("N")) == true;

    public bool IsLookForEverybody(Movie film) => LooksForEverybody.Exists(look => look.ItemId == film.Id.ToString("N"));

    /// <summary>The films a user has a bookmark on, once for each bookmark, also those that are gone.</summary>
    public List<Guid> BookmarksOf(int user) => [.. Files.GetUserConfiguration<UserBookmark>(UserKey(user), Bookmarks).Bookmarks.Values.Select(one => Guid.Parse(one.ItemId))];

    public bool HasBookmark(int user, Movie film) => BookmarksOf(user).Contains(film.Id);

    /// <summary>The films the activity page has a row for that says a user watched them.</summary>
    public List<Guid> RowsOf(int user) => [.. Files.GetAllActivity().Entries.Values.Where(row => row.UserId == UserKey(user)).Select(row => Guid.Parse(row.ItemId))];

    public bool WasWatched(int user, Movie film) => RowsOf(user).Contains(film.Id);

    public UserSpoilerBlur GuardsOf(int user) => _plugin.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(_users[user].Id.ToString("N"), Guards);

    public UserHiddenContent HiddenOf(int user) => _plugin.Core.Manager.GetUserConfiguration<UserHiddenContent>(_users[user].Id.ToString("N"), Hidden);

    public async ValueTask DisposeAsync()
    {
        await EndAsync();
        foreach (var user in _users)
        {
            foreach (var number in _numbers) SpoilerSeerrPendingPromoter.UnregisterPending(number, user.Id);
            SpoilerUserResolver.InvalidateUser(user.Id.ToString("N"));
        }

        _resolver.Dispose();
        _plugin.Dispose();
    }
}
