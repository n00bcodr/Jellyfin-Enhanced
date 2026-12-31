using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Threading;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Model.Entities;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

/// <summary>
/// Finds out for which new titles of the library a choice counts that a user made for one that went. Jellyfin makes a title's id
/// from the path of its file or folder: a film Radarr has upgraded is a new title and the old one is removed, in either order,
/// and what is kept under the old id is lost unless somebody moves it. The choice counts for every title with the number of the
/// old one that came after it (<see cref="Change.Covers"/>), however many there are. While a number is not known, the place
/// decides. Whoever keeps something hands one of these the library's events. They arrive on the scan's thread, so it asks
/// neither the library nor the disk: it remembers what went and what came for a day.
/// </summary>
/// <param name="changed">Told in order, under the lock, so it only takes note.</param>
/// <param name="clock">The clock (tests have their own).</param>
internal sealed class ReplacedFiles(Action<ReplacedFiles.Change> changed, TimeProvider? clock = null)
{
    /// <summary>How long before or after one title another can come that its choices count for.</summary>
    internal static readonly TimeSpan KeepFor = TimeSpan.FromDays(1);

    /// <summary>How many titles are remembered each way: series and films, and for hidden content seasons and episodes too.</summary>
    internal const int Most = 20_000;

    /// <summary>
    /// How many titles with one number are remembered each way. So many have it only by a mistake in the library's data, and
    /// what was chosen for one of them counts for all that come.
    /// </summary>
    internal const int MostAlike = 300;

    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    private readonly Lock _gate = new();
    private readonly Titles _gone = new(clock);
    private readonly Titles _come = new(clock);
    private long _version;

    /// <summary>A title that went or came.</summary>
    /// <param name="Id">Jellyfin's id.</param>
    /// <param name="Place">Where only one title at a time can be: a film's or series' own folder, or a season's or an episode's number in its series.</param>
    /// <param name="Numbers">Its number (<see cref="ArrivingTitles.KeyOf"/>), which copies share; while that is not known, those of the titles that lay where it lies.</param>
    /// <param name="IsKnown">Whether that is its own number.</param>
    /// <param name="At">When it went or came.</param>
    internal sealed record Title(Guid Id, string? Place, IReadOnlyList<string> Numbers, bool IsKnown, DateTimeOffset At)
    {
        internal string Key => Id.ToString("N");

        /// <summary>For one that came: those that went whose choices count for it, as was told.</summary>
        internal IReadOnlyList<Guid> For { get; init; } = [];

        internal bool LiesWhere(Title other) => !string.IsNullOrEmpty(Place) && string.Equals(Place, other.Place, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>What happened. Each is told once: what a user decides after it is not undone.</summary>
    /// <param name="Gone">A title that went.</param>
    /// <param name="By">One for which its choices count now; null when it has only just gone.</param>
    /// <param name="Wrong">They do not count for that one any more: only the place spoke for it, and it has another number.</param>
    internal readonly record struct Change(Title Gone, Title? By = null, bool Wrong = false)
    {
        /// <summary>
        /// Whether it is about a choice made at this time. A copy that was there by then is one the user knew about, and left
        /// as it is, unless it lies where the old one lay.
        /// </summary>
        internal bool Covers(string? chosenAt) => By == null || By.At >= Gone.At || By.LiesWhere(Gone) || !IsLater(chosenAt, By.At);
    }

    /// <summary>Whether a user made a choice after something happened; not when it is unknown when that was.</summary>
    internal static bool IsLater(string? chosenAt, DateTimeOffset than)
        => DateTimeOffset.TryParse(chosenAt, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at) && at > than;

    /// <summary>Changes when <see cref="Misses"/> can answer otherwise.</summary>
    internal long Version => Interlocked.Read(ref _version);

    /// <summary>Whether a title went, and any that comes can be the same one until its number is known.</summary>
    /// <param name="key">Its <see cref="Title.Key"/>.</param>
    internal bool Misses(string key) => Guid.TryParse(key, out var id) && _gone[id] is { Numbers.Count: > 0 };

    /// <summary>
    /// Whose choices count for which titles now, all of which was told: for what a user has chosen for one since it went, as in a
    /// player that is still open on it.
    /// </summary>
    internal IReadOnlyList<Change> Standing()
    {
        lock (_gate) return [.. _come.All().OrderBy(by => by.At).SelectMany(by => by.For.Select(id => _gone[id]).OfType<Title>().Select(gone => new Change(gone, by)))];
    }

    /// <summary>Notes an item that left the library.</summary>
    public void Removed(BaseItem item)
    {
        lock (_gate)
        {
            if (_gone[item.Id] != null) return;
            var gone = Of(item);
            if (!gone.IsKnown && _come[item.Id] is { } known) gone = gone with { Numbers = known.Numbers };
            _come.Forget(item.Id);
            changed(new Change(gone));
            if (item is not (Movie or Series or Season or Episode)) return;
            _gone.Remember(gone);
            Interlocked.Increment(ref _version);
            // It can have gone before and come back, with other choices since.
            foreach (var by in _come.With(gone).ToList()) Find(by with { For = [.. by.For.Where(id => id != gone.Id)] });
        }
    }

    /// <summary>Notes an item that came, or that Jellyfin has read more about: its number can be known only then.</summary>
    public void Saved(BaseItem item, bool added)
    {
        if (item is not (Movie or Series or Season or Episode)) return;
        lock (_gate)
        {
            var known = _come[item.Id];
            if (known == null && !added) return;
            var title = Of(item);
            if (known != null)
            {
                title = title with { At = known.At, For = known.For };
                if (!title.IsKnown) title = title with { Numbers = known.Numbers, IsKnown = known.IsKnown };
                if (title.IsKnown == known.IsKnown && title.Place == known.Place && title.Numbers.SequenceEqual(known.Numbers)) return;
                // Only the first number says that it is another title. One that is changed later is somebody's correction.
                var wrong = known.IsKnown ? [] : known.For.Select(id => _gone[id]).OfType<Title>().Where(gone => !Counts(gone, title)).ToList();
                foreach (var gone in wrong) changed(new Change(gone, title, Wrong: true));
                if (wrong.Count > 0) title = title with { For = [] };
            }

            Find(title);
            // It is back.
            if (_gone.Forget(title.Id)) Interlocked.Increment(ref _version);
        }
    }

    // Tells whose choices count for a title that came, as far as that has not been told: its own first, when it is back.
    private void Find(Title title)
    {
        if (!title.IsKnown) title = title with { Numbers = [.. _gone.With(title).Where(title.LiesWhere).SelectMany(gone => gone.Numbers).Union(title.Numbers)] };
        var found = _gone.With(title).Where(gone => Counts(gone, title) && !title.For.Contains(gone.Id)).OrderBy(gone => gone.Id != title.Id).ThenBy(gone => gone.At).ToList();
        title = title with { For = [.. title.For, .. found.Select(gone => gone.Id)] };
        _come.Remember(title);
        foreach (var gone in found) changed(new Change(gone, title));
    }

    private static bool Counts(Title gone, Title title)
        => gone.Id == title.Id || gone.Numbers.Intersect(title.Numbers).Any() || (title.LiesWhere(gone) && (gone.Numbers.Count == 0 || title.Numbers.Count == 0));

    private Title Of(BaseItem item)
    {
        var place = item switch
        {
            Series => item.Path,
            // Not for one that lies among others, as in the library's own folder.
            Movie { IsInMixedFolder: false } film => film.VideoType is VideoType.Dvd or VideoType.BluRay ? film.Path : Path.GetDirectoryName(film.Path),
            Season { IndexNumber: not null } season when season.SeriesId != Guid.Empty => $"{season.SeriesId:N}:{season.IndexNumber}",
            Episode { ParentIndexNumber: not null, IndexNumber: not null } episode when episode.SeriesId != Guid.Empty => $"{episode.SeriesId:N}:{episode.ParentIndexNumber}:{episode.IndexNumber}",
            _ => null,
        };
        var number = ArrivingTitles.KeyOf(item);
        return new Title(item.Id, place, number == null ? [] : [number], number != null, _clock.GetUtcNow());
    }

    /// <summary>Titles, found by what they have in common.</summary>
    private sealed class Titles(TimeProvider? clock)
    {
        private readonly BoundedMap<Guid, Title> _titles = new(Most, KeepFor, clock: clock);
        private readonly BoundedMap<string, Guid[]> _byMark = new(3 * Most, KeepFor, StringComparer.OrdinalIgnoreCase, clock);

        public Title? this[Guid id] => _titles.TryGetValue(id, out var title) ? title : null;

        public IEnumerable<Title> With(Title title)
            => MarksOf(title).SelectMany(mark => _byMark.TryGetValue(mark, out var ids) ? ids : []).Distinct().Select(id => this[id]).OfType<Title>();

        public void Remember(Title title)
        {
            _titles[title.Id] = title;
            foreach (var mark in MarksOf(title)) _byMark.Update(mark, ids => [.. (ids ?? []).Where(id => id != title.Id && this[id] != null).TakeLast(MostAlike - 1), title.Id]);
        }

        public IEnumerable<Title> All() => _titles.ToList().Select(title => title.Value);

        public bool Forget(Guid id) => _titles.Remove(id);

        private static IEnumerable<string> MarksOf(Title title) => title.Numbers.Append(title.Key).Append(title.Place ?? string.Empty).Where(mark => mark.Length > 0);
    }
}
