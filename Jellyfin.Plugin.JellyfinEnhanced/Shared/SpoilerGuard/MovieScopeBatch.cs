using System;
using System.Collections.Generic;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Entities;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    /// <summary>
    /// One request's movie collection-scope lookups for one Spoiler Guard state. A caller that resolves many
    /// movies for the same state in one response (a tag-cache walk, a tag-data batch, a DTO list) creates one
    /// and passes it to every lookup on <see cref="SpoilerUserResolver"/>. A memo miss reads the opted
    /// collections in the state's key order only as far as that movie needs, continuing where the previous
    /// miss stopped, and the first collection read that holds a movie answers it, which is what the per-movie
    /// walk answers. The first movie scans the collections it reads like that walk; a second movie indexes the
    /// members read so far. Reads are dropped once a TTL old or once the library reports a collection or
    /// movie change, and an answer given after such a change is not memoised. Lookups still read and write
    /// the shared memo first, so every filter keeps agreeing. Used by one request, one lookup at a time.
    /// </summary>
    public sealed class MovieScopeBatch
    {
        private const string ContextKey = "__JE_SpoilerBlur_MovieScope";

        // Collections read (in key order) before the members were indexed, with their linked children.
        private readonly List<(Guid Collection, IReadOnlyList<Guid> Members)> _unindexed = new();

        private bool _keySuffixReady;
        private string? _keySuffix;

        // The first movie looked up since the batch (re)started, and its answer once it has one.
        private Guid? _firstMovie;
        private bool _firstFound;
        private Guid? _firstAnswer;

        /// <summary>Creates a batch for <paramref name="state"/>; lookups with another state ignore it.</summary>
        /// <param name="state">The Spoiler Guard state this request resolves movies for.</param>
        public MovieScopeBatch(UserSpoilerBlur state)
        {
            State = state;
        }

        /// <summary>
        /// The request's batch for <paramref name="state"/>, shared by every response filter that resolves its
        /// movies (a native client's movie list goes through the field strip and the native poster stamper,
        /// which run one after the other), so past 64 opted collections, where nothing is memoised, the request
        /// still reads each collection at most once. A request for another state instance gets a new batch.
        /// </summary>
        /// <param name="httpContext">The request.</param>
        /// <param name="state">The state the request's filters loaded (one instance per user per request).</param>
        /// <returns>The shared batch.</returns>
        internal static MovieScopeBatch ForRequest(Microsoft.AspNetCore.Http.HttpContext httpContext, UserSpoilerBlur state)
        {
            if (httpContext.Items.TryGetValue(ContextKey, out var cached)
                && cached is MovieScopeBatch hit
                && ReferenceEquals(hit.State, state))
            {
                return hit;
            }

            var batch = new MovieScopeBatch(state);
            httpContext.Items[ContextKey] = batch;
            return batch;
        }

        /// <summary>Gets the state instance this batch describes.</summary>
        internal UserSpoilerBlur State { get; }

        /// <summary>Gets or sets the opted collection keys in the state's order, taken at the first read; null before it.</summary>
        internal string[]? Keys { get; set; }

        /// <summary>Gets or sets how many of <see cref="Keys"/> have been read, in order.</summary>
        internal int KeysRead { get; set; }

        /// <summary>
        /// Gets each member of the collections read so far, mapped to the first of them that holds it. Empty until a
        /// second movie misses: one movie's lookup scans the collections it reads like the per-movie walk.
        /// </summary>
        internal Dictionary<Guid, Guid> Members { get; } = new();

        /// <summary>Gets or sets when the first collection was read: the oldest library read an answer depends on.</summary>
        internal DateTime ReadSince { get; set; }

        /// <summary>Gets or sets the resolver's membership revision noted before the first read.</summary>
        internal long Revision { get; set; }

        /// <summary>Gets what this request asks about the series it shows.</summary>
        internal SeriesPage Series { get; } = new();

        /// <summary>Gets or sets whether a read threw, so every later miss walks per movie.</summary>
        internal bool Failed { get; set; }

        /// <summary>Forgets every collection read so far, so the next miss reads them again.</summary>
        internal void Restart()
        {
            Keys = null;
            KeysRead = 0;
            Members.Clear();
            _unindexed.Clear();
            _firstMovie = null;
            _firstFound = false;
            _firstAnswer = null;
        }

        /// <summary>
        /// Answers <paramref name="movieId"/> from the collections read so far, when one of them holds it or the movie was
        /// already answered. The first movie looked up is found by scanning the reads; the next one indexes them all.
        /// </summary>
        /// <param name="movieId">The movie.</param>
        /// <param name="collection">The first collection read that holds it, or null when it was answered as in none.</param>
        /// <returns>False when the collections read so far don't answer it.</returns>
        internal bool TryFindRead(Guid movieId, out Guid? collection)
        {
            collection = null;
            if (_firstMovie == movieId)
            {
                collection = _firstAnswer;
                return _firstFound;
            }
            if (_firstMovie != null && _unindexed.Count > 0)
            {
                // A second movie: index what was read so far, which costs less than reading it again.
                for (var i = 0; i < _unindexed.Count; i++) Index(_unindexed[i].Collection, _unindexed[i].Members);
                _unindexed.Clear();
            }
            _firstMovie ??= movieId;
            if (Members.TryGetValue(movieId, out var known))
            {
                collection = known;
                return true;
            }
            return false;
        }

        /// <summary>Records the next opted collection read, in key order.</summary>
        /// <param name="read">The collection.</param>
        /// <param name="members">The titles it holds.</param>
        /// <param name="movieId">The movie being looked up.</param>
        /// <returns>Whether the collection holds the movie.</returns>
        internal bool AddRead(Guid read, IReadOnlyList<Guid> members, Guid movieId)
        {
            if (_firstMovie == movieId && Members.Count == 0)
            {
                // The first movie's lookup: keep the read, scan it only as far as the movie.
                _unindexed.Add((read, members));
                return members.Contains(movieId);
            }
            Index(read, members);
            return Members.TryGetValue(movieId, out var holder) && holder == read;
        }

        /// <summary>Records the answer of a lookup that read as far as it needed.</summary>
        /// <param name="movieId">The movie.</param>
        /// <param name="collection">The first opted collection that holds it, or null.</param>
        internal void Found(Guid movieId, Guid? collection)
        {
            if (_firstMovie != movieId) return;
            _firstFound = true;
            _firstAnswer = collection;
        }

        private void Index(Guid read, IReadOnlyList<Guid> members)
        {
            for (var i = 0; i < members.Count; i++) Members.TryAdd(members[i], read);
        }

        /// <summary>
        /// The shared memo key for <paramref name="movieId"/> under this state (the same string the resolver
        /// builds without a batch), with the movie-independent tail computed once; null when not memoised.
        /// </summary>
        /// <param name="movieId">The movie.</param>
        /// <returns>The memo key, or null.</returns>
        internal string? CollectionScopeKey(Guid movieId)
        {
            if (!_keySuffixReady)
            {
                _keySuffix = SpoilerUserResolver.CollectionScopeKeySuffix(State);
                _keySuffixReady = true;
            }
            return _keySuffix == null ? null : movieId.ToString("N") + _keySuffix;
        }
    }
}
