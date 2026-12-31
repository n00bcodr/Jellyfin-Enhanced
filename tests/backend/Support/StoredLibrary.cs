using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Querying;
using Moq;

namespace JE.Tests;

/// <summary>
/// Films the way Jellyfin keeps them. A query answers with new objects, and images, provider ids, locked fields and watch
/// states are in them only when its options ask for those; a lookup by id gives the whole film, and the same object each
/// time, as it was when it was first looked up; and saving a film stores what the object holds, so anything it was read
/// without is gone.
/// </summary>
internal sealed class StoredLibrary
{
    private readonly Dictionary<Guid, Movie> _stored = new();
    private readonly Dictionary<Guid, Movie> _lookedUp = new();
    private readonly Dictionary<Guid, UserItemData> _kept = new();
    private readonly User? _viewer;

    public Mock<ILibraryManager> Manager { get; } = new();
    public Mock<IUserDataManager> WatchStates { get; } = new();

    /// <summary>What each query asked for and how many films it answered with.</summary>
    public List<(InternalItemsQuery Query, int Films)> Reads { get; } = [];
    public int Saves { get; private set; }

    /// <summary>Runs when a page of films is read: what somebody else does to the library meanwhile.</summary>
    public Action? Meanwhile { get; set; }

    /// <summary>Runs once, while the next save of a state waits for the database: what somebody else saves first. It gets the film that waits.</summary>
    public Action<Guid>? WhileASaveWaits { get; set; }

    /// <summary>Runs once, when the next save of a state is stored and Jellyfin has not said so yet.</summary>
    public Action? BeforeItIsSaid { get; set; }

    /// <summary>Runs once, when the next save of a state is through and its caller has not gone on yet.</summary>
    public Action? RightAfterASave { get; set; }
    public int StatesSaved { get; private set; }

    public StoredLibrary(User? viewer = null)
    {
        _viewer = viewer;
        bool Asked(InternalItemsQuery query, Guid film) => (query.IncludeOwnedItems || _stored[film].OwnerId == Guid.Empty) && (query.ItemIds.Length > 0
            ? query.ItemIds.Contains(film)
            : query.IncludeItemTypes.Length == 0 || query.IncludeItemTypes.Contains(BaseItemKind.Movie));
        Manager.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) => _stored.Keys.Where(film => Asked(query, film)).ToArray());
        Manager.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) =>
        {
            var films = _stored.Values.Where(film => Asked(query, film.Id)).Select(film => (BaseItem)Copy(film, query.DtoOptions)).ToArray();
            Reads.Add((query, films.Length));
            Meanwhile?.Invoke();
            return films;
        });
        Manager.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => !_stored.TryGetValue(id, out var film) ? null
            : _lookedUp.TryGetValue(id, out var kept) ? kept : _lookedUp[id] = Copy(film, new()));
        Manager.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User>())).Returns((Guid id, User _) => Manager.Object.GetItemById(id));
        Manager.Setup(l => l.UpdateItemAsync(It.IsAny<BaseItem>(), It.IsAny<BaseItem>(), It.IsAny<ItemUpdateType>(), It.IsAny<CancellationToken>()))
            .Callback((BaseItem film, BaseItem _, ItemUpdateType _, CancellationToken _) => { Saves++; _stored[film.Id] = Copy((Movie)film, new()); })
            .Returns(Task.CompletedTask);
        // As Jellyfin 12's UserDataManager: one title's state is a new object each time, from what was loaded with the title. A batch
        // answers with the object it keeps, and reads the ones it has none of. A save waits for the database, writes the whole
        // state, and keeps the very object it was given; of the title's objects only the one it was made with hears of it.
        UserItemData StateOf(BaseItem film, IEnumerable<UserData>? rows)
        {
            var row = rows?.FirstOrDefault(row => row.UserId == _viewer?.Id);
            return new()
            {
                Key = film.Id.ToString("N"), Rating = row?.Rating, IsFavorite = row?.IsFavorite == true, LastPlayedDate = row?.LastPlayedDate,
                Played = row?.Played == true, PlayCount = row?.PlayCount ?? 0, PlaybackPositionTicks = row?.PlaybackPositionTicks ?? 0,
                AudioStreamIndex = row?.AudioStreamIndex, SubtitleStreamIndex = row?.SubtitleStreamIndex,
            };
        }
        WatchStates.Setup(d => d.GetUserData(It.IsAny<User>(), It.IsAny<BaseItem>())).Returns((User _, BaseItem film) => StateOf(film, film.UserData));
        WatchStates.Setup(d => d.GetUserDataBatch(It.IsAny<IReadOnlyList<BaseItem>>(), It.IsAny<User>())).Returns((IReadOnlyList<BaseItem> films, User _) =>
            films.ToDictionary(film => film.Id, film => _kept.TryGetValue(film.Id, out var kept) ? kept
                : _kept[film.Id] = StateOf(film, film.UserData is { Count: > 0 } loaded ? loaded : _stored[film.Id].UserData)));
        WatchStates.Setup(d => d.SaveUserData(It.IsAny<User>(), It.IsAny<BaseItem>(), It.IsAny<UserItemData>(), It.IsAny<UserDataSaveReason>(), It.IsAny<CancellationToken>()))
            .Callback((User user, BaseItem film, UserItemData state, UserDataSaveReason reason, CancellationToken _) =>
            {
                StatesSaved++;
                var first = WhileASaveWaits;
                WhileASaveWaits = null;
                first?.Invoke(film.Id);
                film.UserData = _stored[film.Id].UserData = state is { Rating: null, IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } ? [] : [Row(film.Id, state)];
                _kept[film.Id] = state;
                var untold = BeforeItIsSaid;
                BeforeItIsSaid = null;
                untold?.Invoke();
                WatchStates.Raise(d => d.UserDataSaved += null, new UserDataSaveEventArgs { UserId = user.Id, Item = film, UserData = state, SaveReason = reason, Keys = [state.Key] });
                var then = RightAfterASave;
                RightAfterASave = null;
                then?.Invoke();
            });
    }

    /// <summary>A film with an English audio track. Jellyfin reads an item's kind from the name of its class.</summary>
    public sealed class Movie : MediaBrowser.Controller.Entities.Movies.Movie
    {
        public override List<MediaBrowser.Model.Dto.MediaSourceInfo> GetMediaSources(bool enablePathSubstitution)
            => [new() { MediaStreams = [new() { Type = MediaStreamType.Audio, Language = "eng" }] }];
    }

    /// <summary>A film with everything Jellyfin keeps of one.</summary>
    public Guid Add(string tmdb, bool liked = false, params string[] tags)
    {
        var id = Guid.NewGuid();
        _stored[id] = new Movie
        {
            Id = id,
            Name = "Film " + tmdb,
            Tags = tags,
            ProviderIds = new() { ["Tmdb"] = tmdb, ["Imdb"] = "tt" + tmdb },
            ImageInfos = [new ItemImageInfo { Path = "/poster.jpg", Type = ImageType.Primary }, new ItemImageInfo { Path = "/backdrop.jpg", Type = ImageType.Backdrop }],
            LockedFields = [MetadataField.Name],
            UserData = liked ? [Row(id, new() { Key = id.ToString("N"), Likes = true })] : [],
        };
        return id;
    }

    /// <summary>The day on which <see cref="Watch"/> says a film was seen.</summary>
    public static readonly DateTime Seen = new(2026, 1, 2, 20, 15, 0, DateTimeKind.Utc);

    /// <summary>The viewer watches the film to its end. A player keeps an object of its own from when it started.</summary>
    public void Watch(Guid film) => Ending(film)();

    /// <summary>The film is over and Jellyfin has read its state. It saves it, with "watched", when this is called.</summary>
    public Action Ending(Guid film) => Saving(film, UserDataSaveReason.PlaybackFinished, state => (state.Played, state.PlayCount, state.LastPlayedDate) = (true, state.PlayCount + 1, Seen));

    /// <summary>The viewer gives the film a mark, or none, on its page or in another app.</summary>
    public void Rate(Guid film, double? mark) => Saving(film, UserDataSaveReason.UpdateUserRating, state => state.Rating = mark)();

    /// <summary>Somebody reads the viewer's state of the film now, changes it, and saves all of it when this is called.</summary>
    public Action Saving(Guid film, UserDataSaveReason why, Action<UserItemData> change)
    {
        var own = Copy(_stored[film], new());
        var state = WatchStates.Object.GetUserData(_viewer!, own)!;
        change(state);
        return () => WatchStates.Object.SaveUserData(_viewer!, own, state, why, default);
    }

    /// <summary>Jellyfin forgets which track the viewer chose. It says so to nobody, and changes the object it keeps in place.</summary>
    public void ForgetTracks(Guid film)
    {
        foreach (var row in _stored[film].UserData!) row.AudioStreamIndex = row.SubtitleStreamIndex = null;
        if (_kept.TryGetValue(film, out var kept)) kept.AudioStreamIndex = kept.SubtitleStreamIndex = null;
    }

    /// <summary>
    /// The film was deleted and is back, and Jellyfin stores what the viewer had of it. It says so to nobody: what it remembers,
    /// and the object it keeps of the film, are from before.
    /// </summary>
    public void GiveBack(Guid film, UserItemData state) => _stored[film].UserData = [Row(film, state)];

    /// <summary>The library scan reads the film anew: from now on a lookup by its id gives another object.</summary>
    public void Scan(Guid film) => _lookedUp[film] = Copy(_stored[film], new());

    /// <summary>The viewer's state of the film as Jellyfin keeps it for whoever asks next.</summary>
    public UserItemData Kept(Guid film) => WatchStates.Object.GetUserDataBatch([_stored[film]], _viewer!)[film];

    /// <summary>A new object of the film, as Jellyfin's library scan makes it: it was read without anybody's state.</summary>
    public Movie WithoutStates(Guid film) => Copy(_stored[film], new() { EnableUserData = false });

    public IEnumerable<Guid> Ids => _stored.Keys;

    /// <summary>The film as it is stored now.</summary>
    public Movie this[Guid id] => _stored[id];

    private UserData Row(Guid film, UserItemData state) => new()
    {
        ItemId = film, UserId = _viewer!.Id, CustomDataKey = film.ToString("N"), Item = null, User = null,
        Rating = state.Rating, IsFavorite = state.IsFavorite, Played = state.Played, PlayCount = state.PlayCount, PlaybackPositionTicks = state.PlaybackPositionTicks,
        LastPlayedDate = state.LastPlayedDate, AudioStreamIndex = state.AudioStreamIndex, SubtitleStreamIndex = state.SubtitleStreamIndex,
    };

    private static Movie Copy(Movie film, MediaBrowser.Controller.Dto.DtoOptions asked) => new()
    {
        Id = film.Id,
        Name = film.Name,
        OwnerId = film.OwnerId,
        Tags = film.Tags,
        CommunityRating = film.CommunityRating,
        CriticRating = film.CriticRating,
        DateLastSaved = film.DateLastSaved,
        DateLastRefreshed = film.DateLastRefreshed,
        ProviderIds = asked.ContainsField(ItemFields.ProviderIds) ? new(film.ProviderIds) : [],
        LockedFields = asked.ContainsField(ItemFields.Settings) ? film.LockedFields : [],
        ImageInfos = asked.EnableImages ? film.ImageInfos : [],
        UserData = asked.EnableUserData ? film.UserData?.ToList() : null,
    };
}
