using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.HiddenContent
{
    /// <summary>
    /// The names and posters in a hidden-content list, as its reader's Spoiler Guard allows. The file keeps the real ones:
    /// whether a title is hidden changes with what the reader watches, so it is decided on every read.
    /// </summary>
    internal static class HiddenContentNames
    {
        // The number is the library's, which the entry may not know.
        private static readonly Regex SeasonLabel = new(@"^Season [0-9]+\z", RegexOptions.CultureInvariant);

        /// <summary>Replaces the names the reader's guards hide, and takes out the posters. The entries are changed: pass a copy read for this answer.</summary>
        /// <param name="entries">The entries about to be sent.</param>
        /// <param name="loadGuards">Loads the reader's guards, null when they guard nothing. Asked only once an entry can need them.</param>
        public static void HideGuarded(IEnumerable<HiddenContentItem?> entries, Func<SpoilerSeerrRedactor.GuardedRows?> loadGuards)
        {
            var listed = entries.OfType<HiddenContentItem>().ToList();
            var guarded = listed.Where(entry => IsEpisode(entry) || IsVideo(entry)).ToList();
            var seasons = listed.Where(IsSeason).ToList();
            var posters = listed.Where(entry => !string.IsNullOrEmpty(entry.PosterPath) && MayBeFilm(entry)).ToList();
            if (guarded.Count + seasons.Count + posters.Count == 0 || loadGuards() is not { } guards) return;
            if (guards.HideFilmPosters)
            {
                foreach (var entry in posters.Where(entry => guards.ForTitle(false, entry.TmdbId, null, entry.ItemId) != null)) entry.PosterPath = string.Empty;
            }

            // Its page and its card give a season's number as an episode's.
            var seasonNames = guards.HiddenSeasonNames(seasons.Select(entry => (Id(entry.ItemId), Id(entry.SeriesId), entry.SeasonNumber ?? entry.EpisodeNumber)));
            foreach (var entry in seasons)
            {
                if (seasonNames.TryGetValue(Id(entry.ItemId), out var name)) entry.Name = name;
            }

            guards.LookUpTogether(
                guarded.Where(IsEpisode).Select(entry => (Id(entry.ItemId), Id(entry.SeriesId))),
                guarded.Where(IsVideo).Select(entry => Id(entry.ItemId)));
            foreach (var entry in guarded)
            {
                Guid? itemId = Guid.TryParse(entry.ItemId, out var item) ? item : null;
                if (IsEpisode(entry))
                {
                    Guid? seriesId = Guid.TryParse(entry.SeriesId, out var series) ? series : null;
                    if (guards.HidesEpisodeTitle(null, null, null, itemId, null, seriesId)) entry.Name = EpisodeLabel(entry);
                }
                else if (itemId is { } id && guards.HiddenPartName(id) is { } name)
                {
                    entry.Name = name;
                }
            }
        }

        /// <summary>
        /// Keeps what the file calls a title in a list that is saved: the client saves the whole list, and says of a title what
        /// its reader was told, on the list or on the page that hides it anew. So this asks once more what of the stored entry
        /// is held back from the reader, and where something is, or where nothing came back, the stored value stays. A value they
        /// may see is replaced by the one they send. What is stored of one title is never given to an entry for another.
        /// </summary>
        /// <param name="saved">The list being saved.</param>
        /// <param name="stored">The list in the file.</param>
        /// <param name="holdBack">Takes out of entries what the reader may not see, as when the list is read.</param>
        /// <param name="config">The plugin's settings, which say what a hidden title is called.</param>
        public static void KeepStored(UserHiddenContent saved, UserHiddenContent stored, Action<IReadOnlyCollection<HiddenContentItem>> holdBack, PluginConfiguration? config)
        {
            if (saved.Items == null || stored.Items == null) return;
            var byItem = new Lazy<ILookup<Guid, HiddenContentItem>>(() => stored.Items.Values.OfType<HiddenContentItem>().ToLookup(entry => Id(entry.ItemId)));
            HiddenContentItem? StoredOf(string key, HiddenContentItem entry)
                => stored.Items.TryGetValue(key, out var known) && known != null && (IsSameTitle(entry, known) || (!SaysWhichTitle(entry) && !SaysWhichTitle(known))) ? known
                    : byItem.Value[Id(entry.ItemId)].FirstOrDefault(other => IsSameTitle(entry, other));

            // Each as the list has it, and as it is with what the page knows of it besides: it may have been stored without its type.
            var told = new List<(HiddenContentItem Entry, HiddenContentItem Known, HiddenContentItem Listed, HiddenContentItem Joined)>();
            foreach (var (key, entry) in saved.Items)
            {
                if (entry == null || StoredOf(key, entry) is not { } known) continue;
                if (entry.Name != known.Name || entry.SeriesName != known.SeriesName || entry.PosterPath != known.PosterPath) told.Add((entry, known, Titled(known, known), Titled(known, entry)));
            }

            if (told.Count == 0) return;
            holdBack([.. told.SelectMany(title => new[] { title.Listed, title.Joined })]);
            foreach (var (entry, known, listed, joined) in told)
            {
                bool Stays(Func<HiddenContentItem, string?> value) => value(known) is { Length: > 0 } real && value(entry) != real
                    && (string.IsNullOrEmpty(value(entry)) || value(listed) != real || value(joined) != real);
                var (name, series, poster) = (Stays(title => title.Name) || (!string.IsNullOrEmpty(known.Name) && IsGivenName(joined, entry.Name, config)), Stays(title => title.SeriesName), Stays(title => title.PosterPath));
                if (name) entry.Name = known.Name;
                if (series) entry.SeriesName = known.SeriesName;
                if (poster) entry.PosterPath = known.PosterPath;
                if (name || series || poster) (entry.Type, entry.TmdbId, entry.SeriesId) = (joined.Type, joined.TmdbId, joined.SeriesId);
            }
        }

        // A list from before the reader watched the title, or switched the guard off, has the name that was given instead of its own.
        private static bool IsGivenName(HiddenContentItem title, string? name, PluginConfiguration? config)
        {
            if (config != null && (IsEpisode(title) || IsSeason(title) || IsVideo(title)) && name == SpoilerFieldStripFilter.HiddenEpisodeName(null, null, config)) return true;
            return IsEpisode(title) ? name == EpisodeLabel(title)
                : IsSeason(title) ? name != null && SeasonLabel.IsMatch(name)
                : IsVideo(title) && StackedParts.IsGivenName(name);
        }

        // Jellyfin's item says which title it is; where neither has one, TMDB's number and whether it is a film's or a show's.
        private static bool IsSameTitle(HiddenContentItem saved, HiddenContentItem stored)
            => Id(stored.ItemId) is var id && id == Id(saved.ItemId)
                && (id != Guid.Empty || NumbersOf(saved).Intersect(NumbersOf(stored)).Any());

        // Without either, as in an episode that was stored without its item, only the entry's place in the list is left.
        private static bool SaysWhichTitle(HiddenContentItem entry) => Id(entry.ItemId) != Guid.Empty || NumbersOf(entry).Any();

        // TMDB numbers films and shows separately; with a type that does not say, it can be either.
        private static IEnumerable<(bool Film, string Number)> NumbersOf(HiddenContentItem entry)
        {
            if (string.IsNullOrEmpty(entry.TmdbId)) return [];
            return entry.Type?.ToLowerInvariant() switch
            {
                "movie" or "collection" => [(true, entry.TmdbId)],
                "series" or "tv" => [(false, entry.TmdbId)],
                "episode" or "season" => [],
                _ => [(true, entry.TmdbId), (false, entry.TmdbId)],
            };
        }

        /// <summary>A copy of <paramref name="known"/>, with what <paramref name="page"/> says of it where it says nothing itself.</summary>
        private static HiddenContentItem Titled(HiddenContentItem known, HiddenContentItem page)
        {
            static string Or(string? value, string? other) => string.IsNullOrEmpty(value) ? other ?? string.Empty : value;
            return new()
            {
                ItemId = Or(known.ItemId, page.ItemId), Type = Or(known.Type, page.Type), TmdbId = Or(known.TmdbId, page.TmdbId), SeriesId = Or(known.SeriesId, page.SeriesId),
                Name = known.Name ?? string.Empty, SeriesName = known.SeriesName ?? string.Empty, PosterPath = known.PosterPath ?? string.Empty,
                SeasonNumber = page.SeasonNumber ?? known.SeasonNumber, EpisodeNumber = page.EpisodeNumber ?? known.EpisodeNumber,
            };
        }

        private static Guid Id(string? value) => Guid.TryParse(value, out var id) ? id : Guid.Empty;

        private static bool IsEpisode(HiddenContentItem entry) => string.Equals(entry.Type, "Episode", StringComparison.OrdinalIgnoreCase);

        private static bool IsSeason(HiddenContentItem entry) => string.Equals(entry.Type, "Season", StringComparison.OrdinalIgnoreCase);

        private static bool IsVideo(HiddenContentItem entry) => string.Equals(entry.Type, "Video", StringComparison.OrdinalIgnoreCase);

        // With a type that does not say, it can be one.
        private static bool MayBeFilm(HiddenContentItem entry) => entry.Type?.ToLowerInvariant() is not ("series" or "tv" or "episode" or "season" or "person" or "video");

        // As every other list names it; without both numbers there is nothing to say.
        private static string EpisodeLabel(HiddenContentItem entry)
            => entry.SeasonNumber is { } season && entry.EpisodeNumber is { } number ? $"Season {season}, Episode {number}" : string.Empty;
    }
}
