using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>One file as Jellyfin or another service names it. The size is null when it is not known.</summary>
    internal readonly record struct CopyFile(string? Path, long? Size);

    /// <summary>Which copy of a title somebody else holds.</summary>
    internal enum HeldCopy
    {
        /// <summary>That cannot be told for sure.</summary>
        Unknown,

        /// <summary>The one in question.</summary>
        This,

        /// <summary>Another one that Jellyfin has.</summary>
        Another,
    }

    /// <summary>
    /// The one rule that tells the copies of a title apart (a film or show in HD and in 4K), for every removal tool. The tools, Radarr and
    /// Sonarr know both by one number and may see them under other folders than Jellyfin, also under the other one's name: a copy is
    /// known by its files, by name and size. Where a size is not known the exact path is as good, or a name that no other copy's file has.
    /// </summary>
    internal static class RemovalCopies
    {
        /// <summary>
        /// Whether the files a service holds are those of a copy (<paramref name="mine"/>) or of the <paramref name="others"/>. At least one has
        /// to be, and none of the other side's. A file that fits both as well says nothing.
        /// </summary>
        internal static HeldCopy Tell(IEnumerable<CopyFile> held, IEnumerable<CopyFile> mine, IEnumerable<CopyFile> others)
        {
            ILookup<string, CopyFile> own = ByName(mine), rest = ByName(others);
            bool here = false, there = false;
            foreach (var file in held.Where(file => NameOf(file.Path).Length > 0))
            {
                int a = own[NameOf(file.Path)].Select(other => Likeness(file, other)).DefaultIfEmpty().Max(), b = rest[NameOf(file.Path)].Select(other => Likeness(file, other)).DefaultIfEmpty().Max();
                here |= a > b;
                there |= b > a;
            }

            return here == there ? HeldCopy.Unknown : here ? HeldCopy.This : HeldCopy.Another;
        }

        /// <summary>
        /// How alike two files of one name are: 2 for the same size, or the same path where a size is not known; 1 where there is only the
        /// name to go by; 0 for two sizes.
        /// </summary>
        private static int Likeness(CopyFile a, CopyFile b)
            => a.Size is > 0 && b.Size is > 0 ? (a.Size == b.Size ? 2 : 0) : SamePath(a.Path, b.Path) ? 2 : 1;

        /// <summary>Whether two paths are one, letter by letter (any separator).</summary>
        internal static bool SamePath(string? a, string? b) => Names(a) is { Length: > 0 } names && names.SequenceEqual(Names(b), StringComparer.Ordinal);

        /// <summary>
        /// How many names two paths have in common, counted from the end (capitals aside). Enough to pick among a service's copies of a title that
        /// Jellyfin has once, never to tell two of Jellyfin's apart.
        /// </summary>
        internal static int SameEnd(string? path, string? other)
            => Names(path).Reverse().Zip(Names(other).Reverse()).TakeWhile(pair => string.Equals(pair.First, pair.Second, StringComparison.OrdinalIgnoreCase)).Count();

        /// <summary>What a path has that the others have not, without the names they all begin and end with: "tv4k" of /media/tv4k/Show beside /media/tv/Show.</summary>
        internal static string Difference(string path, IEnumerable<string?> others)
        {
            var own = Names(path);
            var rest = others.Select(Names).ToList();
            var first = own.TakeWhile((name, i) => rest.All(other => i < other.Length && other[i] == name)).Count();
            var last = own.Skip(first).Reverse().TakeWhile((name, i) => rest.All(other => i < other.Length - first && other[^(i + 1)] == name)).Count();
            return string.Join('/', own[first..^last]) is { Length: > 0 } difference ? difference : path;
        }

        private static ILookup<string, CopyFile> ByName(IEnumerable<CopyFile> files) => files.ToLookup(file => NameOf(file.Path), StringComparer.OrdinalIgnoreCase);

        private static string NameOf(string? path) => Names(path).LastOrDefault() ?? string.Empty;

        private static string[] Names(string? path) => (path ?? string.Empty).Split(['/', '\\'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
    }

    /// <summary>
    /// The title a removal is about (of a season: its show) with every copy Jellyfin has of it: the versions of a film that is one entry, and the
    /// other entries that are the same film or show. The entries of a show that Jellyfin shows as one are one copy (<see cref="ShownAs"/>).
    /// Made for one press, and read as far as it is asked for.
    /// </summary>
    internal sealed class TitleCopies
    {
        private readonly ILibraryManager? _library;
        private readonly Logger _logger;
        private readonly Lazy<IReadOnlyList<MediaSourceInfo>> _versions;
        private readonly Lazy<IReadOnlyList<IReadOnlyList<BaseItem>>?> _copies;
        private readonly Lazy<ILookup<Guid, CopyFile>?> _files;

        /// <summary>The copies of <paramref name="item"/>, seen from the version <paramref name="picked"/> when there is one.</summary>
        public TitleCopies(BaseItem item, MediaSourceInfo? picked, ILibraryManager? library, Logger logger)
        {
            (Title, Picked, _library, _logger) = ((item as Season)?.Series ?? item, picked, library, logger);
            _versions = new(() => VersionsOf(Title));
            _copies = new(ReadCopies);
            _files = new(ReadFiles);
        }

        /// <summary>The film, or the show.</summary>
        public BaseItem Title { get; }

        /// <summary>The version this is about, or null for the whole entry.</summary>
        public MediaSourceInfo? Picked { get; }

        /// <summary>The versions of the entry itself (none for a show).</summary>
        public IReadOnlyList<MediaSourceInfo> Versions => _versions.Value;

        /// <summary>The other copies that are entries of their own, by one entry of each. Null when they cannot be read: a removal must not reach a copy nobody named.</summary>
        public IReadOnlyList<BaseItem>? Twins => _copies.Value?.Skip(1).Select(copy => copy[0]).ToList();

        /// <summary>Whether this copy is a show of several entries. Which of them somebody opened then says nothing about which files are meant.</summary>
        public bool InParts => _copies.Value is [{ Count: > 1 }, ..];

        /// <summary>Whether there is, or may be, more than one copy. With one there is no question which it is.</summary>
        public bool Several => Versions.Count > 1 || Twins is not { Count: 0 };

        /// <summary>Whether this is about one of several versions of the entry.</summary>
        public bool OneVersion => Picked != null && Versions.Count > 1;

        /// <summary>Which copy these files are, seen from <paramref name="title"/>: this one, or one of its twins.</summary>
        public HeldCopy Tell(IEnumerable<CopyFile> held, BaseItem? title = null)
        {
            if (_files.Value is not { } files) return HeldCopy.Unknown;
            var entry = (title ?? Title).Id;
            var others = files.Where(copy => copy.Key != entry).SelectMany(copy => copy);
            return !OneVersion || entry != Title.Id ? RemovalCopies.Tell(held, files[entry], others)
                : RemovalCopies.Tell(held, [FileOf(Picked!)], others.Concat(Versions.Where(version => version.Id != Picked!.Id).Select(FileOf)));
        }

        /// <summary>Whether a copy (<see cref="Title"/> or one of the <see cref="Twins"/>) has an entry with this very folder.</summary>
        public bool LiesIn(BaseItem copy, string? folder) => _copies.Value?.FirstOrDefault(entries => entries[0].Id == copy.Id)?.Any(entry => RemovalCopies.SamePath(folder, entry.Path)) == true;

        /// <summary>What the versions are called that these files are, or null when the entry has one.</summary>
        public string? NameOf(IReadOnlyCollection<CopyFile> held)
        {
            if (Versions.Count < 2) return null;
            var names = Versions.Where(version => held.Any(file => RemovalCopies.Tell([file], [FileOf(version)], Versions.Where(other => other != version).Select(FileOf)) == HeldCopy.This)).Select(version => version.Name).ToList();
            return names.Count == 0 ? null : string.Join(", ", names);
        }

        /// <summary>What this copy's folder has that the folders of its twins have not, for a person to tell them apart; null without a twin.</summary>
        public string? Folder()
        {
            if (Twins is not { Count: > 0 } twins || string.IsNullOrEmpty(Title.Path)) return null;
            // A film's path is its file; two that lie in one folder go by the files.
            static string? Above(string? path) => path?[..Math.Max(path.LastIndexOfAny(['/', '\\']), 0)];
            var others = twins.Select(twin => twin.Path).ToList();
            var own = Above(Title.Path)!;
            return Title is Movie && !others.Any(path => RemovalCopies.SamePath(Above(path), own)) ? RemovalCopies.Difference(own, others.Select(Above)) : RemovalCopies.Difference(Title.Path, others);
        }

        private static CopyFile FileOf(MediaSourceInfo version) => new(version.Path, version.Size);

        private static IReadOnlyList<MediaSourceInfo> VersionsOf(BaseItem title)
        {
            try { return title is Movie movie ? movie.GetMediaSources(false) ?? [] : []; }
            catch (Exception ex) when (ex is not OperationCanceledException) { return []; }
        }

        /// <summary>The entries of each copy, those of this one first and of that <see cref="Title"/>.</summary>
        private IReadOnlyList<IReadOnlyList<BaseItem>>? ReadCopies()
        {
            if (ReadOthers() is not { } others) return null;
            if (others.Count == 0) return [[Title]];
            var shown = ShownAs(Title);
            return others.GroupBy(ShownAs).Where(copy => copy.Key != shown).Select(copy => (IReadOnlyList<BaseItem>)copy.ToList())
                .Prepend([Title, .. others.Where(other => ShownAs(other) == shown)]).ToList();
        }

        /// <summary>
        /// What Jellyfin shows an entry as. A show whose seasons lie in several folders of a library has an entry for each folder, and Jellyfin gives
        /// them one key (library option "Automatically merge series that are spread across multiple folders") and shows one show: to
        /// whoever marks it, that is one copy. In two libraries, or with the option off, each is a show of its own.
        /// </summary>
        private string ShownAs(BaseItem entry)
            => entry is Series { PresentationUniqueKey: { Length: > 0 } key } && ItemLibraryResolver.Resolve(_library!, entry) is { } library ? $"{library} {key}" : entry.Id.ToString("N");

        /// <summary>The other entries that are this film or show; null when they cannot be read.</summary>
        private IReadOnlyList<BaseItem>? ReadOthers()
        {
            if (_library == null || Title is not (Movie or Series)) return [];
            // The numbers that the tools, Radarr and Sonarr go by, with the names as Jellyfin stores them: its database compares them letter by letter.
            var numbers = new[] { nameof(MetadataProvider.Tmdb), nameof(MetadataProvider.Tvdb), nameof(MetadataProvider.Imdb) }
                .Select(provider => (Provider: provider, Number: Title.GetProviderId(provider))).Where(id => !string.IsNullOrWhiteSpace(id.Number)).ToDictionary(id => id.Provider, id => new[] { id.Number! });
            if (numbers.Count == 0) return [];
            try
            {
                var found = _library.GetItemList(new InternalItemsQuery
                {
                    IncludeItemTypes = [Title is Movie ? BaseItemKind.Movie : BaseItemKind.Series],
                    HasAnyProviderIds = numbers,
                    Recursive = true,
                    // Two copies in one library count as two, whatever Jellyfin shows as one.
                    GroupByPresentationUniqueKey = false,
                    DtoOptions = LibraryReads.WithProviderIds,
                }).Where(other => other.Id != Title.Id).ToList();
                // Opened by one of its other versions, a film finds its own entry here.
                return found.Count == 0 ? found : found.Where(other => !Versions.Any(version => Guid.TryParse(version.Id, out var id) && id == other.Id)).ToList();
            }
            catch (Exception ex)
            {
                _logger.Warning($"Leaving soon: other copies of '{Title.Name}' could not be looked up: {ex.Message}");
                return null;
            }
        }

        /// <summary>The files of every copy, by its first entry; null when they cannot be read.</summary>
        private ILookup<Guid, CopyFile>? ReadFiles()
        {
            if (Twins is not { } twins) return null;
            try
            {
                if (Title is not Series)
                {
                    IEnumerable<CopyFile> Of(BaseItem film, IReadOnlyList<MediaSourceInfo> versions) => versions.Count > 0 ? versions.Select(FileOf) : [new(film.Path, film.Size)];
                    return twins.Select(twin => _library!.FindItem(twin.Id) ?? twin).Select(twin => (twin.Id, Files: Of(twin, VersionsOf(twin)))).Append((Title.Id, Of(Title, Versions)))
                        .SelectMany(copy => copy.Item2.Select(file => (copy.Id, file))).ToLookup(copy => copy.Id, copy => copy.file);
                }

                var copyOf = _copies.Value!.SelectMany(copy => copy.Select(entry => (entry.Id, Copy: copy[0].Id))).ToDictionary(entry => entry.Id, entry => entry.Copy);
                return _library!.GetItemList(new InternalItemsQuery
                {
                    AncestorIds = [.. copyOf.Keys],
                    IncludeItemTypes = [BaseItemKind.Episode],
                    Recursive = true,
                    IsVirtualItem = false,
                    GroupByPresentationUniqueKey = false,
                    DtoOptions = LibraryReads.StoredColumns,
                }).OfType<Episode>().ToLookup(episode => copyOf.GetValueOrDefault(episode.SeriesId), episode => new CopyFile(episode.Path, episode.Size));
            }
            catch (Exception ex)
            {
                _logger.Warning($"Leaving soon: the files of '{Title.Name}' could not be looked up: {ex.Message}");
                return null;
            }
        }
    }
}
