using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Configuration;
using Moq;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// The library option "Automatically merge series that are spread across multiple folders" for a test's shows: Jellyfin's own
/// <see cref="Series"/> makes the key that says which entries it shows as one, from the show's numbers and its library.
/// </summary>
internal sealed class SeriesMerging : IDisposable
{
    private readonly Mock<ILibraryManager> _library;
    private readonly ILibraryManager? _before = BaseItem.LibraryManager;
    private readonly Dictionary<Series, Guid> _shows = new();
    private readonly Guid _one;

    public SeriesMerging(Mock<ILibraryManager> library, string one, params BaseItem[] shows)
    {
        (_library, _one) = (library, Guid.ParseExact(one, "N"));
        BaseItem.LibraryManager = library.Object;
        library.Setup(l => l.GetLibraryOptions(It.IsAny<BaseItem>())).Returns(() => new LibraryOptions { EnableAutomaticSeriesGrouping = Merges, PreferredMetadataLanguage = "en" });
        foreach (var show in shows) Add(show, _one);
        Scan();
    }

    public bool Merges { get; set; } = true;

    public void Add(BaseItem show, Guid library) => _shows.Add((Series)show, library);

    public void Library(BaseItem show, Guid library) => _shows[(Series)show] = library;

    /// <summary>All of them in one library again, and merged.</summary>
    public void Reset()
    {
        Merges = true;
        foreach (var show in _shows.Keys.ToList()) _shows[show] = _one;
    }

    /// <summary>What a scan of the library stores.</summary>
    public void Scan()
    {
        foreach (var (show, library) in _shows)
        {
            _library.Setup(l => l.GetCollectionFolders(show)).Returns([new CollectionFolder { Id = library }]);
        }

        foreach (var show in _shows.Keys) show.PresentationUniqueKey = show.CreatePresentationUniqueKey();
    }

    public void Dispose() => BaseItem.LibraryManager = _before!;
}
