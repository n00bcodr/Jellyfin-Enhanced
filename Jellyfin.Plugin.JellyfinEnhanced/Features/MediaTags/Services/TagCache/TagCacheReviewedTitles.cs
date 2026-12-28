using System.Collections.Concurrent;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Reviews;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Model.Entities;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// Which reviewed titles a user has in their libraries. The averages of the poster review chips travel for all titles
    /// at once, and an average names its title: one the user cannot see is not told, or a child learns from the
    /// household's reviews what is in the library that is closed to them. The same goes for a season or an episode that
    /// Jellyfin hides from them in a series that is open: of that they get their own rating only, as of one that is not here.
    /// </summary>
    public partial class TagCacheService
    {
        private readonly ConcurrentDictionary<Guid, ReviewedTitles> _reviewedTitles = new();

        /// <summary>Which items the reviews <see cref="Asked"/> are about, the same for everybody: the titles (item id to title), and the seasons and episodes by review.</summary>
        private sealed record ReviewedItems(HashSet<string> Asked, Dictionary<string, string> TitleOf, ILookup<string, Guid> Parts, long AccessGeneration, DateTime At);

        private volatile ReviewedItems? _reviewedItems;
        private int _readingReviewedItems;

        /// <summary>The last read of <see cref="_reviewedItems"/>, which no answer waits for (tests do).</summary>
        internal Task ReviewedItemsRead { get; private set; } = Task.CompletedTask;

        /// <summary>Which of the reviews <see cref="Asked"/> are about something one user was found to have, by <see cref="Items"/> and under the access they had then.</summary>
        private sealed record ReviewedTitles(HashSet<string> Asked, (IReadOnlySet<string> Visible, IReadOnlySet<string> Closed) Found, ReviewedItems Items, string UserFingerprint, DateTime At)
        {
            /// <summary>The newest version of the user record known to have this access.</summary>
            public uint UserVersion { get; set; }
        }

        /// <summary>
        /// Those of the reviews <paramref name="keys"/> ("movie:603", "tv:1399", "tv:1399:s1:e2") that are about a film, a
        /// series or a part of one the user can see; an episode that is not in the library goes by its season, and a season by its series. It costs
        /// nothing without reviews, and otherwise one question about exactly these titles while the user's access, the
        /// library and the reviewed titles stay as they are, for a minute at most (<see cref="AccessSetTtl"/>).
        /// Null while the cache is not in service, which then says nothing about the library, and while it is not known
        /// which items the titles are: posters wait for this answer, so that is read beside it, and the next one has it.
        /// </summary>
        /// <param name="user">The viewer.</param>
        /// <param name="keys">The reviews.</param>
        /// <returns>The visible ones, and those about a part of a visible series that is closed to them; or null.</returns>
        public (IReadOnlySet<string> Visible, IReadOnlySet<string> Closed)? VisibleReviewedTitles(JUser user, IEnumerable<string> keys)
        {
            var asked = keys.ToHashSet(StringComparer.Ordinal);
            if (asked.Count == 0) return (asked, asked);
            var accessGeneration = Interlocked.Read(ref _userAccessGeneration);
            var generation = CaptureGeneration(out var live);
            if (!live || generation.Cache.IsEmpty || _database == null) return null;

            // After a minute they are read again in case Jellyfin did not tell of a change. Those here serve until then: they
            // only say which item a title is, and what the user may open is looked up below.
            var items = _reviewedItems;
            var known = items != null && items.AccessGeneration == accessGeneration && asked.IsSubsetOf(items.Asked);
            if (!known || DateTime.UtcNow - items!.At >= AccessSetTtl) ReadReviewedItems(asked);
            if (!known) return null;

            string? fingerprint = null;
            if (_reviewedTitles.TryGetValue(user.Id, out var earlier) && ReferenceEquals(earlier.Items, items) && DateTime.UtcNow - earlier.At < AccessSetTtl
                && (earlier.UserVersion == user.RowVersion || earlier.UserFingerprint == (fingerprint = AccessFingerprint(user)))
                && earlier.Asked.SetEquals(asked))
            {
                earlier.UserVersion = user.RowVersion;
                return earlier.Found;
            }

            var titles = asked.Select(TitleOf).ToHashSet(StringComparer.Ordinal);
            var own = items!.TitleOf.Where(item => titles.Contains(item.Value)).ToList();
            var access = AccessForScreen(user, VisibleItems.SeesEverything(_libraryManager, user), own.Select(item => item.Key).ToHashSet(StringComparer.Ordinal), generation.Cache);
            titles.IntersectWith(own.Where(item => access.Contains(item.Key)).Select(item => item.Value));
            var visible = asked.Where(key => titles.Contains(TitleOf(key))).ToHashSet(StringComparer.Ordinal);
            var closed = ReviewAccess.ClosedParts(_libraryManager, user, visible.SelectMany(key => items.Parts[key], (key, id) => (key, id)).ToLookup(part => part.key, part => part.id));
            visible.ExceptWith(closed);
            _reviewedTitles[user.Id] = new(asked, (visible, closed), items, fingerprint ?? AccessFingerprint(user), DateTime.UtcNow) { UserVersion = user.RowVersion };
            foreach (var other in _reviewedTitles)
            {
                if (DateTime.UtcNow - other.Value.At >= AccessSetIdleLimit) _reviewedTitles.TryRemove(other);
            }

            return (visible, closed);
        }

        /// <summary>Read which items the titles are, beside the answers and one read at a time.</summary>
        private void ReadReviewedItems(HashSet<string> asked)
        {
            if (_disposed || Interlocked.Exchange(ref _readingReviewedItems, 1) != 0) return;
            ReviewedItemsRead = Task.Run(() =>
            {
                try
                {
                    // Looked up before the read: a change of the library meanwhile makes the next answer read again.
                    var accessGeneration = Interlocked.Read(ref _userAccessGeneration);
                    // With the reviews asked about before: people read different ones, and one read then serves them all.
                    HashSet<string> all = _reviewedItems is { } earlier ? [.. asked, .. earlier.Asked] : asked;
                    var items = LibraryItemsOf([.. all.Select(TitleOf)]);
                    var copies = items.ToLookup(item => item.Value, item => Guid.ParseExact(item.Key, "N"));
                    _reviewedItems = new(all, items, ReviewAccess.PartsOf(_database!, all, key => [.. copies[TitleOf(key)]]), accessGeneration, DateTime.UtcNow);
                }
                catch (Exception ex)
                {
                    // The page asks for the averages of the posters it shows, and the next answer tries again.
                    _logger.Warning($"[TagCache] Which items the reviewed titles are could not be read: {ex.Message}");
                }
                finally
                {
                    Volatile.Write(ref _readingReviewedItems, 0);
                }
            });
        }

        // The film or series of a review key: a season's or episode's key names the series first ("tv:1399:s1:e2").
        private static string TitleOf(string reviewKey) => string.Join(':', reviewKey.Split(':').Take(2));

        /// <summary>
        /// The films and series of the library that are one of these titles: which title each item is. Asked of the database,
        /// not of the cache, which can lack one (its library is left out, or it could not be read yet). Jellyfin has no index
        /// that finds a number, so this reads every TMDB number of the library: once for all users (<see cref="ReviewedItems"/>).
        /// </summary>
        private Dictionary<string, string> LibraryItemsOf(HashSet<string> titles)
        {
            const string provider = nameof(MetadataProvider.Tmdb);
            var numbers = titles.Select(title => title[(title.IndexOf(':', StringComparison.Ordinal) + 1)..]).Distinct().ToList();
            string? film = typeof(Movie).FullName, series = typeof(Series).FullName;
            using var db = _database!.CreateDbContext();
            return (from id in db.BaseItemProviders
                    where id.ProviderId == provider && numbers.Contains(id.ProviderValue)
                    join item in db.BaseItems on id.ItemId equals item.Id
                    where item.Type == film || item.Type == series
                    select new { item.Id, item.Type, id.ProviderValue }).AsEnumerable()
                .Select(item => (item.Id, Title: (item.Type == film ? "movie:" : "tv:") + item.ProviderValue))
                .Where(item => titles.Contains(item.Title)).ToDictionary(item => item.Id.ToString("N"), item => item.Title);
        }
    }
}
