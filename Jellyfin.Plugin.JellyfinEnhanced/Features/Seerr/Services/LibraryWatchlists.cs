using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Microsoft.EntityFrameworkCore;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;

/// <summary>
/// The library's movies and series with a TMDB id, and which of them each user has on their Jellyfin watchlist (Likes).
/// Read a page of titles at a time for all users together, keeping only what the watchlist tasks compare.
/// </summary>
internal sealed class LibraryWatchlists
{
    private readonly Dictionary<Guid, List<Title>> _ofUser = new();

    private LibraryWatchlists()
    {
    }

    /// <summary>A movie or series of the library. Versions of one film are titles with the same key.</summary>
    internal sealed record Title(Guid Id, string MediaType, int TmdbId, string Name)
    {
        internal string Key => WatchlistSyncPlanner.Key(MediaType, TmdbId);
    }

    internal List<Title> Titles { get; } = new();

    /// <summary>The titles on a user's watchlist, or null when they could not be read, which is not the same as none.</summary>
    internal IReadOnlyList<Title>? Of(User user) => _ofUser.GetValueOrDefault(user.Id);

    internal static LibraryWatchlists Read(ILibraryManager library, IUserDataManager userData, IDbContextFactory<JellyfinDbContext> databases, IEnumerable<User> users, Action<User, Exception> unreadable, CancellationToken cancellationToken)
    {
        var result = new LibraryWatchlists();
        var asked = users.ToList();
        foreach (var user in asked) result._ofUser[user.Id] = new List<Title>();
        // Most people like little or nothing: asking about every title for each of them was a read per person and page.
        // What somebody may like is collected over the pages, so that it is one read for a person.
        var likes = databases.GetItemsWithALike();
        var waiting = asked.Where(user => likes.ContainsKey(user.Id)).ToDictionary(user => user.Id, _ => new List<(BaseItem Item, Title Title)>());
        void Ask(User user, List<(BaseItem Item, Title Title)> perhaps)
        {
            try
            {
                var states = userData.WatchStates(user, perhaps.Select(pair => pair.Item));
                result._ofUser[user.Id].AddRange(perhaps.Where(pair => states.GetValueOrDefault(pair.Item.Id)?.Likes == true).Select(pair => pair.Title));
                perhaps.Clear();
            }
            catch (Exception ex)
            {
                result._ofUser.Remove(user.Id);
                waiting.Remove(user.Id);
                unreadable(user, ex);
            }
        }

        var ids = library.GetItemIds(new InternalItemsQuery
        {
            IncludeItemTypes = new[] { BaseItemKind.Movie, BaseItemKind.Series },
            HasTmdbId = true,
            Recursive = true
        });
        foreach (var page in library.ReadPages(ids, cancellationToken))
        {
            var titles = new List<(BaseItem Item, Title Title)>(page.Count);
            foreach (var item in page)
            {
                if (item.ProviderIds == null || !item.ProviderIds.TryGetValue("Tmdb", out var value)
                    || !int.TryParse(value, out var tmdbId) || tmdbId <= 0) continue;
                titles.Add((item, new Title(item.Id, item.GetBaseItemKind() == BaseItemKind.Movie ? "movie" : "tv", tmdbId, item.Name ?? string.Empty)));
            }

            result.Titles.AddRange(titles.Select(pair => pair.Title));
            foreach (var user in asked)
            {
                if (!waiting.TryGetValue(user.Id, out var perhaps)) continue;
                perhaps.AddRange(titles.Where(pair => likes[user.Id].Contains(pair.Item.Id)));
                // Somebody who likes everything must not keep the whole library in memory.
                if (perhaps.Count >= LibraryReads.PageSize) Ask(user, perhaps);
            }
        }

        foreach (var user in asked)
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (waiting.TryGetValue(user.Id, out var perhaps)) Ask(user, perhaps);
        }

        return result;
    }
}
