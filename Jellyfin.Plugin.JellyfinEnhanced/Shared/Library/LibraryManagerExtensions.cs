using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;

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

    /// <summary>
    /// The files of a title that <paramref name="user"/> may open, as Jellyfin lists them for that user: a further version can
    /// be in a library closed to them. All of them without a user. Only a title of several files asks anything.
    /// </summary>
    internal static IReadOnlyList<MediaSourceInfo> FilesFor(this ILibraryManager library, BaseItem item, User? user)
    {
        var sources = item.GetMediaSources(false);
        if (user == null || sources.Count < 2) return sources;
        return sources.Where(source => !Guid.TryParse(source.Id, out var id) || id == item.Id || library.FindItem(id, user) != null).ToList();
    }
}
