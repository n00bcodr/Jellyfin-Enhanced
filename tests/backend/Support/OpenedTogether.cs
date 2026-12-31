using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Moq;

namespace JE.Tests;

/// <summary>For a library of which a test says item by item who may open what.</summary>
internal static class OpenedTogether
{
    /// <summary>
    /// Asked about several items at once the library lists those it opens for the user one by one. The question must keep other
    /// versions of a title, which can be opened as well.
    /// </summary>
    public static Mock<ILibraryManager> ListsWhatItOpens(this Mock<ILibraryManager> library)
    {
        PlacedLibrary.OneForAll(library);
        library.Setup(l => l.GetItemIds(It.Is<InternalItemsQuery>(query => query.ItemIds.Length > 0 && query.IncludeOwnedItems && !query.GroupByPresentationUniqueKey)))
            .Returns((InternalItemsQuery query) => [.. query.ItemIds.Where(id => library.Object.GetItemById<BaseItem>(id, query.User) != null)]);
        return library;
    }
}
