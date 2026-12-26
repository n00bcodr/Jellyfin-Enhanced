using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.HiddenContent
{
    /// <summary>
    /// The names in a hidden-content list, as its reader's Spoiler Guard allows. The file keeps the real ones: whether a
    /// title is hidden changes with what the reader watches, so it is decided on every read.
    /// </summary>
    internal static class HiddenContentNames
    {
        /// <summary>Replaces the names the reader's guards hide. The entries are changed: pass a copy read for this answer.</summary>
        /// <param name="entries">The entries about to be sent.</param>
        /// <param name="loadGuards">Loads the reader's guards, null when they guard nothing. Asked only once an entry can need them.</param>
        public static void HideGuarded(IEnumerable<HiddenContentItem?> entries, Func<SpoilerSeerrRedactor.GuardedRows?> loadGuards)
        {
            var guarded = entries.OfType<HiddenContentItem>().Where(entry => IsEpisode(entry) || IsVideo(entry)).ToList();
            if (guarded.Count == 0 || loadGuards() is not { } guards) return;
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
        /// Puts the stored name back on every entry that is saved under the one <see cref="HideGuarded"/> gave it: the
        /// client saves the whole list as it was sent it.
        /// </summary>
        /// <param name="saved">The list being saved.</param>
        /// <param name="stored">The list in the file.</param>
        public static void KeepStored(UserHiddenContent saved, UserHiddenContent stored)
        {
            if (saved.Items == null || stored.Items == null) return;
            foreach (var (key, entry) in saved.Items)
            {
                if (entry == null || !stored.Items.TryGetValue(key, out var known) || string.IsNullOrEmpty(known?.Name)) continue;
                if (IsEpisode(entry) ? entry.Name == EpisodeLabel(entry) : IsVideo(entry) && StackedParts.IsGivenName(entry.Name)) entry.Name = known.Name;
            }
        }

        private static Guid Id(string? value) => Guid.TryParse(value, out var id) ? id : Guid.Empty;

        private static bool IsEpisode(HiddenContentItem entry) => string.Equals(entry.Type, "Episode", StringComparison.OrdinalIgnoreCase);

        private static bool IsVideo(HiddenContentItem entry) => string.Equals(entry.Type, "Video", StringComparison.OrdinalIgnoreCase);

        // As every other list names it; without both numbers there is nothing to say.
        private static string EpisodeLabel(HiddenContentItem entry)
            => entry.SeasonNumber is { } season && entry.EpisodeNumber is { } number ? $"Season {season}, Episode {number}" : string.Empty;
    }
}
