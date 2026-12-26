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
    private readonly User? _viewer;

    public Mock<ILibraryManager> Manager { get; } = new();
    public Mock<IUserDataManager> WatchStates { get; } = new();

    /// <summary>What each query asked for and how many films it answered with.</summary>
    public List<(InternalItemsQuery Query, int Films)> Reads { get; } = [];
    public int Saves { get; private set; }

    /// <summary>Runs when a page of films is read: what somebody else does to the library meanwhile.</summary>
    public Action? Meanwhile { get; set; }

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
        // As Jellyfin's: one title's state is what was loaded with it; a batch reads the ones that were not. A save writes the
        // whole state, and only the object it was made with hears of it.
        UserItemData StateOf(BaseItem film, IEnumerable<UserData>? rows)
        {
            var row = rows?.FirstOrDefault(row => row.UserId == _viewer?.Id);
            return new()
            {
                Key = film.Id.ToString("N"), Rating = row?.Rating, IsFavorite = row?.IsFavorite == true,
                Played = row?.Played == true, PlayCount = row?.PlayCount ?? 0, PlaybackPositionTicks = row?.PlaybackPositionTicks ?? 0,
            };
        }
        WatchStates.Setup(d => d.GetUserData(It.IsAny<User>(), It.IsAny<BaseItem>())).Returns((User _, BaseItem film) => StateOf(film, film.UserData));
        WatchStates.Setup(d => d.GetUserDataBatch(It.IsAny<IReadOnlyList<BaseItem>>(), It.IsAny<User>())).Returns((IReadOnlyList<BaseItem> films, User _) =>
            films.ToDictionary(film => film.Id, film => StateOf(film, film.UserData is { Count: > 0 } loaded ? loaded : _stored[film.Id].UserData)));
        WatchStates.Setup(d => d.SaveUserData(It.IsAny<User>(), It.IsAny<BaseItem>(), It.IsAny<UserItemData>(), It.IsAny<UserDataSaveReason>(), It.IsAny<CancellationToken>()))
            .Callback((User _, BaseItem film, UserItemData state, UserDataSaveReason _, CancellationToken _) => film.UserData = _stored[film.Id].UserData =
                state is { Rating: null, IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } ? [] : [Row(film.Id, state)]);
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

    /// <summary>The viewer watches the film to its end. A player keeps an object of its own from when it started.</summary>
    public void Watch(Guid film)
    {
        var played = Copy(_stored[film], new());
        var state = WatchStates.Object.GetUserData(_viewer!, played)!;
        (state.Played, state.PlayCount) = (true, state.PlayCount + 1);
        WatchStates.Object.SaveUserData(_viewer!, played, state, UserDataSaveReason.PlaybackFinished, default);
    }

    /// <summary>A new object of the film, as Jellyfin's library scan makes it: it was read without anybody's state.</summary>
    public Movie WithoutStates(Guid film) => Copy(_stored[film], new() { EnableUserData = false });

    public IEnumerable<Guid> Ids => _stored.Keys;

    /// <summary>The film as it is stored now.</summary>
    public Movie this[Guid id] => _stored[id];

    private UserData Row(Guid film, UserItemData state) => new()
    {
        ItemId = film, UserId = _viewer!.Id, CustomDataKey = film.ToString("N"), Item = null, User = null,
        Rating = state.Rating, IsFavorite = state.IsFavorite, Played = state.Played, PlayCount = state.PlayCount, PlaybackPositionTicks = state.PlaybackPositionTicks,
    };

    private static Movie Copy(Movie film, MediaBrowser.Controller.Dto.DtoOptions asked) => new()
    {
        Id = film.Id,
        Name = film.Name,
        OwnerId = film.OwnerId,
        Tags = film.Tags,
        CommunityRating = film.CommunityRating,
        CriticRating = film.CriticRating,
        ProviderIds = asked.ContainsField(ItemFields.ProviderIds) ? new(film.ProviderIds) : [],
        LockedFields = asked.ContainsField(ItemFields.Settings) ? film.LockedFields : [],
        ImageInfos = asked.EnableImages ? film.ImageInfos : [],
        UserData = asked.EnableUserData ? film.UserData?.ToList() : null,
    };
}
