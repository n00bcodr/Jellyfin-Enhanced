using System;
using System.Collections.Generic;
using System.Linq;
using MediaBrowser.Controller.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Library
{
    /// <summary>Library lookups shared by several features (restructure S2.0b, moved verbatim from JellyfinEnhancedController).</summary>
    public sealed class LibraryItemLookup
    {
        private readonly ILibraryManager _libraryManager;
        private readonly Logger _logger;

        public LibraryItemLookup(ILibraryManager libraryManager, Logger logger)
        {
            _libraryManager = libraryManager;
            _logger = logger;
        }

        // Returns the library item matching the TMDB id + media type, filtered by
        // the user's access (null when not found/accessible). Uses HasAnyProviderId
        // so the DB does the matching (indexed) rather than scanning client-side.
        public MediaBrowser.Controller.Entities.BaseItem? FindLibraryItemByTmdb(
            Jellyfin.Database.Implementations.Entities.User user,
            string mediaType,
            string tmdbId)
            => Find(user, [mediaType == "movie" ? Jellyfin.Data.Enums.BaseItemKind.Movie : Jellyfin.Data.Enums.BaseItemKind.Series], tmdbId, "Tmdb");

        /// <summary>The film or series the user can open that the AniList metadata provider gave this id, or null.</summary>
        public MediaBrowser.Controller.Entities.BaseItem? FindLibraryItemByAnilist(Jellyfin.Database.Implementations.Entities.User user, int anilistId)
            => Find(user, [Jellyfin.Data.Enums.BaseItemKind.Movie, Jellyfin.Data.Enums.BaseItemKind.Series], anilistId.ToString(System.Globalization.CultureInfo.InvariantCulture), "AniList", "Anilist");

        private MediaBrowser.Controller.Entities.BaseItem? Find(
            Jellyfin.Database.Implementations.Entities.User user,
            Jellyfin.Data.Enums.BaseItemKind[] kinds,
            string id,
            params string[] providers)
        {
            try
            {
                var query = new MediaBrowser.Controller.Entities.InternalItemsQuery(user)
                {
                    IncludeItemTypes = kinds,
                    HasAnyProviderId = providers.ToDictionary(provider => provider, _ => id),
                    Recursive = true,
                    Limit = 1,
                };
                var items = _libraryManager.GetItemList(query);
                if (items != null && items.Count > 0)
                {
                    return items[0];
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"[Library] Looking for {providers[0]} {id} in the library threw {ex.GetType().Name}: {ex.Message}");
            }
            return null;
        }
    }
}
