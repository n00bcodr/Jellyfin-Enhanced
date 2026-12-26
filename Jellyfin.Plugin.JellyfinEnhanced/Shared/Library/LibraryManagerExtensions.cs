using System;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

/// <summary>
/// Library lookups by an id that can be empty: a season or episode outside any series, or an id a caller sent.
/// Jellyfin 12 throws for the empty id; no item has it, so here it is simply not found.
/// </summary>
internal static class LibraryManagerExtensions
{
    internal static BaseItem? FindItem(this ILibraryManager library, Guid id)
        => id == Guid.Empty ? null : library.GetItemById(id);

    /// <summary>The item when <paramref name="user"/> may see it.</summary>
    internal static BaseItem? FindItem(this ILibraryManager library, Guid id, User? user)
        => id == Guid.Empty ? null : library.GetItemById<BaseItem>(id, user);
}
