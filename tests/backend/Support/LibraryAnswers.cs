using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Moq;

namespace JE.Tests;

/// <summary>Lets mocked Jellyfin services answer every way JE asks for the same titles and watch states.</summary>
internal static class LibraryAnswers
{
    /// <summary>The library has these titles, asked for by kind, by id, or by ids first and pages after.</summary>
    internal static void Holds(this Mock<ILibraryManager> library, IEnumerable<BaseItem> titles)
    {
        // Jellyfin works a title's kind out when it is first asked for; two threads asking then can get the wrong one.
        foreach (var title in titles) title.GetBaseItemKind();
        IEnumerable<BaseItem> Matching(InternalItemsQuery query) => titles.Where(title => query.ItemIds.Length > 0
            ? query.ItemIds.Contains(title.Id)
            : query.IncludeItemTypes.Length == 0 || query.IncludeItemTypes.Contains(title.GetBaseItemKind()));
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) => Matching(query).Select(title => title.Id).ToArray());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) => Matching(query).ToArray());
        library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => titles.FirstOrDefault(title => title.Id == id));
    }

    /// <summary>A batch of watch states is what the mock says for each title.</summary>
    internal static void AnswersBatches(this Mock<IUserDataManager> userData)
        => userData.Setup(d => d.GetUserDataBatch(It.IsAny<IReadOnlyList<BaseItem>>(), It.IsAny<User>())).Returns((IReadOnlyList<BaseItem> titles, User user) =>
            titles.Select(title => (title.Id, State: userData.Object.GetUserData(user, title))).Where(pair => pair.State != null).ToDictionary(pair => pair.Id, pair => pair.State!));
}
