using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using Jellyfin.Data.Enums;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    /// <summary>
    /// Which movies are versions of one film. In Jellyfin 12 every version (1080p, 4K, extended) is a movie of its own
    /// whose <see cref="Video.PrimaryVersionId"/> names the primary one, and only the primary is in lists and collections.
    /// Read from the library once, when a guard first needs it, and kept current from the library's own events, so a
    /// response with thousands of movies costs no lookup per movie.
    /// </summary>
    internal sealed class MovieVersionIndex : IDisposable
    {
        // How long a failed read stands before the next request tries again: a page asks once, not once per movie.
        private static readonly TimeSpan RetryAfter = TimeSpan.FromSeconds(5);

        private readonly ILibraryManager _libraryManager;
        private readonly Func<TimeProvider> _clock;
        private readonly Action<Exception> _readFailed;

        // Held while the library is read. Library events never wait for it, only for _gate.
        private readonly Lock _readGate = new();
        private readonly Lock _gate = new();

        // Both guarded by _gate: other version -> the primary it names, and that primary -> the versions that name it.
        private readonly Dictionary<Guid, Guid> _primaryOf = new();
        private readonly Dictionary<Guid, List<Guid>> _versionsOf = new();

        // Changes reported while the library is being read, applied on top of what the read found.
        private List<Action>? _duringRead;
        private volatile bool _ready;
        private long? _failedAt;

        public MovieVersionIndex(ILibraryManager libraryManager, Func<TimeProvider> clock, Action<Exception> readFailed)
        {
            _libraryManager = libraryManager;
            _clock = clock;
            _readFailed = readFailed;
            _libraryManager.ItemAdded += OnItemSaved;
            _libraryManager.ItemUpdated += OnItemSaved;
            _libraryManager.ItemRemoved += OnItemRemoved;
        }

        /// <summary>Stops listening for library changes.</summary>
        public void Dispose()
        {
            _libraryManager.ItemAdded -= OnItemSaved;
            _libraryManager.ItemUpdated -= OnItemSaved;
            _libraryManager.ItemRemoved -= OnItemRemoved;
        }

        /// <summary>The versions of the film a movie belongs to, the primary first and the movie included.</summary>
        /// <param name="movieId">Any version of the film.</param>
        /// <param name="versions">Its versions; empty for a film with only one.</param>
        /// <returns>False when the library could not be read, so the answer is unknown.</returns>
        public bool TryGetVersions(Guid movieId, out IReadOnlyList<Guid> versions)
        {
            versions = Array.Empty<Guid>();
            if (!_ready && !Read()) return false;
            lock (_gate)
            {
                if (_primaryOf.ContainsKey(movieId) || _versionsOf.ContainsKey(movieId)) versions = Group(movieId);
            }

            return true;
        }

        /// <summary>
        /// The versions Jellyfin shares a watched mark with when it is set on <paramref name="movieId"/>: its own primary, the
        /// versions with the same primary, and those that name it. In a film joined in two steps these are not all of its versions.
        /// </summary>
        /// <param name="movieId">Any version of the film.</param>
        /// <returns>Those versions without the movie; empty when there are none or the library could not be read.</returns>
        public IReadOnlyList<Guid> SharingWatchedMark(Guid movieId)
        {
            if (!_ready && !Read()) return [];
            lock (_gate)
            {
                var near = new HashSet<Guid>();
                if (_primaryOf.TryGetValue(movieId, out var primary))
                {
                    near.Add(primary);
                    if (_versionsOf.TryGetValue(primary, out var siblings)) near.UnionWith(siblings);
                }

                if (_versionsOf.TryGetValue(movieId, out var own)) near.UnionWith(own);
                near.Remove(movieId);
                return near.Count == 0 ? [] : near.ToArray();
            }
        }

        // Joining film B to film A in Jellyfin names A as B's primary, while B's own other files go on naming B: the
        // film is everything below the topmost primary.
        private List<Guid> Group(Guid movieId)
        {
            var known = new HashSet<Guid>();
            var top = movieId;
            while (known.Add(top) && _primaryOf.TryGetValue(top, out var primary)) top = primary;
            known.Clear();
            known.Add(top);
            var group = new List<Guid> { top };
            for (var i = 0; i < group.Count; i++)
            {
                if (_versionsOf.TryGetValue(group[i], out var versions)) group.AddRange(versions.Where(known.Add));
            }

            return group;
        }

        private bool Read()
        {
            lock (_readGate)
            {
                if (_ready) return true;
                var clock = _clock();
                if (_failedAt is { } failedAt && clock.GetElapsedTime(failedAt) < RetryAfter) return false;
                lock (_gate) _duringRead = new List<Action>();
                try
                {
                    var links = ReadLinks();
                    lock (_gate)
                    {
                        foreach (var (version, primary) in links) Link(version, primary);
                        foreach (var change in _duringRead) change();
                        _duringRead = null;
                        _ready = true;
                    }

                    return true;
                }
                catch (Exception ex)
                {
                    lock (_gate) _duringRead = null;
                    _failedAt = clock.GetTimestamp();
                    _readFailed(ex);
                    return false;
                }
            }
        }

        // Ids only, except for the films that do have other versions.
        private List<(Guid Version, Guid Primary)> ReadLinks()
        {
            var links = new List<(Guid Version, Guid Primary)>();
            var movies = _libraryManager.GetItemIds(new InternalItemsQuery
            {
                IncludeItemTypes = [BaseItemKind.Movie],
                Recursive = true,
                GroupByPresentationUniqueKey = false,
                // Without it Jellyfin leaves out a version that shares its primary's library, and with it that version's own.
                IncludeOwnedItems = true,
            });
            if (movies is not { Count: > 0 } || _libraryManager.GetItemIdsWithAlternateVersions(movies) is not { Count: > 0 } primaries) return links;
            foreach (var id in primaries)
            {
                if (_libraryManager.GetItemById(id) is not Video primary) continue;
                foreach (var version in _libraryManager.GetLocalAlternateVersionIds(primary) ?? []) links.Add((version, id));
                foreach (var version in _libraryManager.GetLinkedAlternateVersions(primary) ?? []) links.Add((version.Id, id));
            }

            return links;
        }

        // Library events fire on the scan thread: constant work here. Jellyfin reports every change of the primary
        // version as an update (or the adding) of the version it changed on.
        private void OnItemSaved(object? sender, ItemChangeEventArgs e) => Note(e?.Item);

        /// <summary>Takes over which film a movie is a version of, as it says itself.</summary>
        /// <param name="item">The movie; anything else says nothing.</param>
        public void Note(BaseItem? item)
        {
            if (item is not Movie movie) return;
            var (id, primary) = (movie.Id, movie.PrimaryVersionId);
            Change(() =>
            {
                if (primary is { } to && to != Guid.Empty) Link(id, to);
                else Unlink(id);
            });
        }

        private void OnItemRemoved(object? sender, ItemChangeEventArgs e)
        {
            if (e?.Item is not Movie movie) return;
            var id = movie.Id;
            Change(() =>
            {
                Unlink(id);
                if (!_versionsOf.Remove(id, out var versions)) return;
                foreach (var version in versions) _primaryOf.Remove(version);
            });
        }

        private void Change(Action change)
        {
            lock (_gate)
            {
                if (_ready) change();
                else _duringRead?.Add(change);
            }
        }

        private void Link(Guid version, Guid primary)
        {
            if (version == primary || (_primaryOf.TryGetValue(version, out var known) && known == primary)) return;
            Unlink(version);
            _primaryOf[version] = primary;
            if (!_versionsOf.TryGetValue(primary, out var versions)) _versionsOf[primary] = versions = new List<Guid>();
            versions.Add(version);
        }

        // Says nothing about a primary: its other versions name it, and each reports its own change.
        private void Unlink(Guid version)
        {
            if (!_primaryOf.Remove(version, out var primary) || !_versionsOf.TryGetValue(primary, out var versions)) return;
            versions.Remove(version);
            if (versions.Count == 0) _versionsOf.Remove(primary);
        }
    }
}
