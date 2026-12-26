using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    /// <summary>
    /// The videos Jellyfin keeps beside a title: the further files of a film or episode split into several ("part2", "cd2")
    /// and its extras (a trailer, a deleted scene). Each is an item of its own, with a description and its file's name, and
    /// only its owner says which title it belongs to.
    /// </summary>
    internal static class StackedParts
    {
        /// <summary>The name of a part whose place is not known.</summary>
        public const string UnknownName = "Part";

        /// <summary>
        /// The film or episode <paramref name="item"/> is a further file of, the film, episode, season or series it is an
        /// extra of, or the item itself.
        /// </summary>
        /// <param name="libraryManager">The library.</param>
        /// <param name="item">Any item.</param>
        /// <returns>The title whose guard and watched mark count for the item.</returns>
        public static BaseItem TitleOf(ILibraryManager libraryManager, BaseItem item)
        {
            var extra = IsExtra(item);
            if (!extra && (item.GetType() != typeof(Video) || item.ExtraType != null || item.OwnerId == Guid.Empty)) return item;
            return libraryManager.GetItemById(item.OwnerId) is { } owner && (owner is Movie or Episode || (extra && owner is Season or Series))
                ? owner
                : item;
        }

        /// <summary>
        /// Whether the item is an extra that shows something of a title. Theme music and theme videos, which play behind the
        /// title's own page, do not.
        /// </summary>
        /// <param name="item">Any item.</param>
        /// <returns>True for a trailer, a deleted scene and the like.</returns>
        public static bool IsExtra(BaseItem item)
            => item.ExtraType is not (null or ExtraType.ThemeSong or ExtraType.ThemeVideo) && item.OwnerId != Guid.Empty;

        /// <summary>
        /// Whether the title's watched mark can show what is kept beside it. A season and a series have none that says all of
        /// it was seen, so their extras stay hidden while they are guarded.
        /// </summary>
        /// <param name="title">The title.</param>
        /// <returns>True for a film and an episode.</returns>
        public static bool HasWatchedMark(BaseItem title) => title is Movie or Episode;

        /// <summary>
        /// A name that gives nothing of the file's name away: a part's place among the title's files, an extra's kind.
        /// </summary>
        /// <param name="title">The title it belongs to.</param>
        /// <param name="part">The part or extra.</param>
        /// <returns>"Part 2" for the second file, "Deleted Scene" for one.</returns>
        public static string NameOf(BaseItem title, BaseItem part)
        {
            if (IsExtra(part)) return NameOf(part.ExtraType);
            var index = title is Video video ? Array.IndexOf(video.AdditionalParts ?? [], part.Path) : -1;
            return index < 0 ? UnknownName : NameAt(index);
        }

        /// <summary>The name of the part at <paramref name="index"/> in the title's list of further files.</summary>
        /// <param name="index">Its index; the first further file is part 2.</param>
        /// <returns>The name.</returns>
        public static string NameAt(int index) => $"Part {index + 2}";

        /// <summary>Whether <paramref name="name"/> is one that <see cref="NameOf(BaseItem, BaseItem)"/> gives.</summary>
        /// <param name="name">The name.</param>
        /// <returns>True when it is.</returns>
        public static bool IsGivenName(string? name) => name != null && (_partName.IsMatch(name) || _extraNames.Contains(name));

        private static readonly Regex _partName = new(@"^Part( \d+)?\z", RegexOptions.Compiled | RegexOptions.CultureInvariant);

        private static readonly HashSet<string> _extraNames = [.. Enum.GetValues<ExtraType>().Select(kind => NameOf(kind))];

        private static string NameOf(ExtraType? kind) => kind switch
        {
            ExtraType.Trailer => "Trailer",
            ExtraType.BehindTheScenes => "Behind the Scenes",
            ExtraType.DeletedScene => "Deleted Scene",
            ExtraType.Interview => "Interview",
            ExtraType.Scene => "Scene",
            ExtraType.Sample => "Sample",
            ExtraType.Clip => "Clip",
            ExtraType.Featurette => "Featurette",
            ExtraType.Short => "Short",
            _ => "Extra",
        };
    }
}
