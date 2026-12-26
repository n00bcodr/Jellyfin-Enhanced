using System;
using System.Collections.Generic;
using System.Linq;
using NextUnwatchedBoundary = Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard.SpoilerNextUnwatchedService.NextUnwatchedBoundary;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    /// <summary>
    /// One response's questions about the series it shows. The first question about any of them is asked for all, so a
    /// page costs one read however many series and seasons it lists. What could not be read stays unknown, and so
    /// hidden, for the whole response. Rows built side by side may share one.
    /// </summary>
    internal sealed class SeriesPage
    {
        private readonly HashSet<Guid> _series = new();
        private readonly Dictionary<Guid, IReadOnlySet<Guid>> _started = new();
        private readonly Dictionary<Guid, NextUnwatchedBoundary?> _next = new();

        /// <summary>Names a series the response may ask about.</summary>
        public void Add(Guid seriesId)
        {
            lock (_series) _series.Add(seriesId);
        }

        /// <summary>Whether the user has watched an episode of the season. Throws, once per response, when that cannot be read.</summary>
        public bool IsStarted(Guid seriesId, Guid seasonId, Func<IReadOnlyCollection<Guid>, IReadOnlyDictionary<Guid, IReadOnlySet<Guid>>> read)
            => Ask(_started, seriesId, read)?.Contains(seasonId) == true;

        /// <summary>The user's next episode of the series, when it has one.</summary>
        public NextUnwatchedBoundary? NextOf(Guid seriesId, Func<IReadOnlyCollection<Guid>, IReadOnlyDictionary<Guid, NextUnwatchedBoundary?>> read)
            => Ask(_next, seriesId, read);

        private T? Ask<T>(Dictionary<Guid, T> answers, Guid seriesId, Func<IReadOnlyCollection<Guid>, IReadOnlyDictionary<Guid, T>> read)
        {
            lock (_series)
            {
                if (answers.TryGetValue(seriesId, out var known)) return known;
                _series.Add(seriesId);
                var open = _series.Where(id => !answers.ContainsKey(id)).ToList();
                // Unknown until the read says otherwise: it is not repeated for every item of the page when it fails.
                foreach (var id in open) answers[id] = default!;
                foreach (var (id, answer) in read(open)) answers[id] = answer;
                return answers[seriesId];
            }
        }
    }
}
