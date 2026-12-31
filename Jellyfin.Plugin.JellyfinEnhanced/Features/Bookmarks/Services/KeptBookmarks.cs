using System;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Newtonsoft.Json.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Bookmarks.Services;

/// <summary>
/// The bookmarks of each user, which go with a title when its file is replaced. Each is on one of the new copies: the player shows
/// it for every other one, too, found by the title's number (client/src/features/bookmarks/state.ts), and the page would list a
/// copy for each. One with the time and label of another is the same, as for the search by hand.
/// </summary>
internal sealed class KeptBookmarks(UserConfigurationManager store, Func<Guid, Guid, TitleIs> isWhat)
    : KeptThings<KeptBookmarks.Bookmark>("bookmarks", isEverybodys: false, onEveryCopy: false, isWhat)
{
    internal sealed record Bookmark(string Id, JObject Record, string CreatedAt);

    // A player that is open on a file that was replaced goes on saving under the old id.
    public override string AddedLateTo => BookmarkDocumentService.FileName;

    protected override void Change(Guid owner, Func<Things, bool> change) => new BookmarkDocumentService(store).Move(owner.ToString("N"), change);

    protected override string? MadeAt(Bookmark thing) => thing.CreatedAt;

    // Another time or label is another bookmark.
    protected override bool IsSame(Bookmark now, Bookmark then) => true;
}
