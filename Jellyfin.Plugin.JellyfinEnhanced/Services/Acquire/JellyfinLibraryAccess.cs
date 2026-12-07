using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Emby.Naming.Common;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Helpers;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Providers;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Querying;
using MediaBrowser.Model.IO;
using MediaBrowser.Model.Tasks;
using Microsoft.Extensions.Caching.Memory;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services.Acquire
{
    /// <summary>A Jellyfin library: name, type and folders (Jellyfin's view of the disk).</summary>
    public sealed class JfLibraryRoot
    {
        /// <summary>The library's (collection folder's) item id.</summary>
        public string Id { get; init; } = string.Empty;

        /// <summary>Display name.</summary>
        public string Name { get; init; } = string.Empty;

        /// <summary>movies, tvshows, mixed, … (null when not set).</summary>
        public string? CollectionType { get; init; }

        /// <summary>Its folders.</summary>
        public IReadOnlyList<string> Locations { get; init; } = Array.Empty<string>();

        /// <summary>The library has real-time monitoring on (Jellyfin then reacts to changed paths itself).</summary>
        public bool RealtimeMonitor { get; init; }
    }

    /// <summary>The Jellyfin item at a path.</summary>
    public sealed class JfPathItem
    {
        /// <summary>Item id.</summary>
        public Guid Id { get; init; }

        /// <summary>movie, episode, series, season, folder or other.</summary>
        public string Kind { get; init; } = "other";

        /// <summary>A folder (can be refreshed).</summary>
        public bool IsFolder { get; init; }
    }

    /// <summary>
    /// What the bridge reads back from one Jellyfin item to tell whether its metadata is usable: the title as Jellyfin shows
    /// it, whether it has an overview, artwork and provider ids, the media info of a video, an episode's numbers and binding.
    /// </summary>
    public sealed class JfItemFacts
    {
        /// <summary>Item id.</summary>
        public Guid Id { get; init; }

        /// <summary>movie, episode, series, season, folder or other.</summary>
        public string Kind { get; init; } = "other";

        /// <summary>The item's file or folder (bridge form, '/').</summary>
        public string? Path { get; init; }

        /// <summary>The title Jellyfin shows.</summary>
        public string? Name { get; init; }

        /// <summary>It has an overview.</summary>
        public bool HasOverview { get; init; }

        /// <summary>It has a primary image (a poster, an episode still).</summary>
        public bool HasPrimary { get; init; }

        /// <summary>It has a backdrop.</summary>
        public bool HasBackdrop { get; init; }

        /// <summary>It has a TMDB, TVDB or IMDb id.</summary>
        public bool HasProviderIds { get; init; }

        /// <summary>A movie or episode whose file Jellyfin has read (runtime or video dimensions known).</summary>
        public bool Probed { get; init; }

        /// <summary>Stamp from the last Jellyfin read of the item.</summary>
        public (long Size, DateTime ModifiedUtc)? Stamp { get; init; }

        /// <summary>Season number (episodes).</summary>
        public int? Season { get; init; }

        /// <summary>Episode number (episodes).</summary>
        public int? Episode { get; init; }

        /// <summary>The series item (episodes, seasons).</summary>
        public Guid SeriesId { get; init; }

        /// <summary>The season item (episodes).</summary>
        public Guid SeasonId { get; init; }

        /// <summary>When Jellyfin last finished refreshing it without a failure (UTC), or null when it never has.</summary>
        public DateTime? LastRefreshed { get; init; }

        /// <summary>An administrator locked its metadata or its title: JE never asks for it to be replaced.</summary>
        public bool NameLocked { get; init; }

        /// <summary>An episode's series, as the same facts (null otherwise).</summary>
        public JfItemFacts? Series { get; init; }
    }

    /// <summary>
    /// What the Jellyfin bridge needs from Jellyfin's library: the libraries and their folders, the
    /// item at a path, which titles exist by provider id, and the targeted refresh itself. One seam
    /// so the path rules can be tested without a Jellyfin server.
    /// </summary>
    public interface IJellyfinLibraryAccess
    {
        /// <summary>Every library with its folders.</summary>
        IReadOnlyList<JfLibraryRoot> Libraries();

        /// <summary>The item Jellyfin has at exactly this path, or null.</summary>
        JfPathItem? FindByPath(string path);

        /// <summary>Invalidates any cached path lookups after validating a folder's children.</summary>
        void InvalidatePathLookup(Guid folderId);

        /// <summary>Known physical copies of a provider title.</summary>
        IReadOnlyList<string> TitlePaths(bool movie, int providerId);

        /// <summary>True while Jellyfin's "Scan media library" task runs.</summary>
        bool LibraryScanRunning { get; }

        /// <summary>Validates one folder's children, non-recursively, looking only at <paramref name="refreshPaths"/>.</summary>
        Task RefreshFolderAsync(Guid folderId, IReadOnlyList<string> refreshPaths, CancellationToken cancellationToken);

        /// <summary>
        /// Queues a refresh of one movie or episode whose file changed in place (an upgrade imported at the same
        /// path): Jellyfin reads the file and its versions again (media info, dimensions). False when the item isn't a video.
        /// </summary>
        bool QueueFileRefresh(Guid itemId);

        /// <summary>
        /// The video files directly inside a folder, as Jellyfin's process sees them (empty when unreadable): the
        /// files a folder validation may add as movies or episodes.
        /// </summary>
        IReadOnlyList<string> MediaFiles(string folder);

        /// <summary>Removes pathless virtual twins for the indexed files, grouped by physical series.</summary>
        void RemoveMissingTwins(IReadOnlyList<Guid> itemIds);

        /// <summary>
        /// True when the physical series already has a playable (non-virtual, pathed) episode for every number from
        /// <paramref name="first"/> to <paramref name="last"/> of the season: an import there upgrades existing episodes.
        /// </summary>
        bool HasPlayableEpisodes(Guid seriesId, int season, int first, int last);

        /// <summary>A file's size and last write (UTC) as Jellyfin's process sees them, or null when it can't see a file there.</summary>
        (long Size, DateTime ModifiedUtc)? FileStamp(string path);

        /// <summary>The facts the bridge judges an item's metadata by (<see cref="JfItemFacts"/>), or null when there is no such item.</summary>
        JfItemFacts? ReadFacts(Guid itemId);

        /// <summary>Queues metadata for an imported movie or episode. Only a new item gets a full replacement.</summary>
        bool QueueHydration(Guid itemId, bool created);
    }

    /// <summary><see cref="IJellyfinLibraryAccess"/> over the real library, provider and task managers.</summary>
    public sealed class JellyfinLibraryAccess : IJellyfinLibraryAccess, IDisposable
    {
        private const string LibraryScanTaskKey = "RefreshLibrary";
        private static readonly NamingOptions Naming = new();
        private readonly ILibraryManager _libraryManager;
        private readonly IProviderManager _providerManager;
        private readonly IFileSystem _fileSystem;
        private readonly ITaskManager _taskManager;
        private readonly char _separator;
        private readonly MemoryCache _windowsChildren = new(new MemoryCacheOptions { SizeLimit = 64 });

        /// <summary>Creates the access (DI).</summary>
        public JellyfinLibraryAccess(ILibraryManager libraryManager, IProviderManager providerManager, IFileSystem fileSystem, ITaskManager taskManager)
            : this(libraryManager, providerManager, fileSystem, taskManager, Path.DirectorySeparatorChar)
        {
        }

        /// <summary>Creates the access for a server whose paths use <paramref name="separator"/> (tests: a Windows server).</summary>
        internal JellyfinLibraryAccess(ILibraryManager libraryManager, IProviderManager providerManager, IFileSystem fileSystem, ITaskManager taskManager, char separator)
        {
            _libraryManager = libraryManager;
            _providerManager = providerManager;
            _fileSystem = fileSystem;
            _taskManager = taskManager;
            _separator = separator;
        }

        /// <summary>
        /// A bridge path (always '/', see <see cref="BridgePaths.Norm"/>) in the server's own form.
        /// Jellyfin stores item paths with the OS separator and matches them exactly (FindByPath,
        /// RefreshPaths), so on Windows "D:/TV/Show" must become "D:\TV\Show" again.
        /// </summary>
        internal static string ToNative(string path, char separator)
            => separator == '/' ? path : path.Replace('/', separator);

        private string Native(string path) => ToNative(path, _separator);

        /// <inheritdoc />
        public IReadOnlyList<JfLibraryRoot> Libraries()
            => ReadLibraries(_libraryManager);

        /// <summary>The library locations used by path and access decisions.</summary>
        internal static IReadOnlyList<JfLibraryRoot> ReadLibraries(ILibraryManager libraryManager)
            => libraryManager.GetVirtualFolders()
                .Select(v => new JfLibraryRoot
                {
                    Id = v.ItemId ?? string.Empty,
                    Name = v.Name ?? string.Empty,
                    CollectionType = v.CollectionType?.ToString().ToLowerInvariant(),
                    Locations = v.Locations ?? Array.Empty<string>(),
                    RealtimeMonitor = v.LibraryOptions?.EnableRealtimeMonitor == true,
                })
                .ToList();

        /// <inheritdoc />
        public JfPathItem? FindByPath(string path)
        {
            var item = _libraryManager.FindByPath(Native(path), null);
            if (item == null && BridgePaths.IsWindows(path)) item = FindWindowsPath(path);
            if (item == null) return null;
            return new JfPathItem
            {
                Id = item.Id,
                IsFolder = item.IsFolder,
                Kind = KindOf(item),
            };
        }

        private BaseItem? FindWindowsPath(string path)
        {
            Folder? folder = null;
            for (var parent = BridgePaths.Parent(path); parent != null; parent = BridgePaths.Parent(parent))
            {
                folder = _libraryManager.FindByPath(Native(parent), null) as Folder;
                if (folder != null) break;
            }

            // A movie can be a direct child of the library even when its path has an extra folder.
            // Reuse child listings across a batch of pickups and across ticks during validation backoff.
            while (folder != null)
            {
                var children = WindowsChildren(folder.Id);
                var key = BridgePaths.PathKey(path);
                if (children.TryGetValue(key, out var match)) return match;

                var folderKey = BridgePaths.PathKey(folder.Path);
                folder = null;
                for (var parent = BridgePaths.Parent(key); parent != null && parent != folderKey; parent = BridgePaths.Parent(parent))
                {
                    if (children.GetValueOrDefault(parent) is not Folder child) continue;
                    folder = child;
                    break;
                }
            }

            return null;
        }

        /// <inheritdoc />
        public void InvalidatePathLookup(Guid folderId) => _windowsChildren.Remove(folderId);

        /// <inheritdoc />
        public void Dispose() => _windowsChildren.Dispose();

        private Dictionary<string, BaseItem> WindowsChildren(Guid id)
        {
            if (_windowsChildren.TryGetValue<Dictionary<string, BaseItem>>(id, out var cached) && cached != null)
                return cached;

            var children = new Dictionary<string, BaseItem>(StringComparer.Ordinal);
            foreach (var item in _libraryManager.GetItemList(new InternalItemsQuery
            {
                ParentId = id,
                Recursive = false,
                GroupByPresentationUniqueKey = false,
                IsVirtualItem = false,
                DtoOptions = new DtoOptions(false),
            }))
            {
                if (item.Path is { Length: > 0 } path) children.TryAdd(BridgePaths.PathKey(path), item);
            }
            _windowsChildren.Set(id, children, new MemoryCacheEntryOptions
            {
                Size = 1,
                AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(2),
            });
            return children;
        }

        private static string KindOf(BaseItem item) => item switch
        {
            Movie => "movie",
            Episode => "episode",
            Series => "series",
            Season => "season",
            Folder => "folder",
            _ => "other",
        };

        /// <inheritdoc />
        public IReadOnlyList<string> TitlePaths(bool movie, int providerId)
            => _libraryManager.GetItemList(new InternalItemsQuery
            {
                IncludeItemTypes = [movie ? BaseItemKind.Movie : BaseItemKind.Series],
                HasAnyProviderId = new Dictionary<string, string>
                {
                    [movie ? "Tmdb" : "Tvdb"] = providerId.ToString(System.Globalization.CultureInfo.InvariantCulture),
                },
                Recursive = true,
                IsVirtualItem = false,
                DtoOptions = new DtoOptions(false),
            }).Where(item => !string.IsNullOrWhiteSpace(item.Path)).Select(item => item.Path).ToArray();

        /// <inheritdoc />
        public bool LibraryScanRunning
            => _taskManager.ScheduledTasks.Any(t => string.Equals(t.ScheduledTask.Key, LibraryScanTaskKey, StringComparison.Ordinal) && t.State == TaskState.Running);

        /// <inheritdoc />
        public async Task RefreshFolderAsync(Guid folderId, IReadOnlyList<string> refreshPaths, CancellationToken cancellationToken)
        {
            if (folderId == Guid.Empty || refreshPaths.Count == 0 || _libraryManager.GetItemById(folderId) is not Folder folder) return;
            var options = new MetadataRefreshOptions(new DirectoryService(_fileSystem))
            {
                RefreshPaths = refreshPaths.Select(Native).ToArray(),
            };
            await folder.ValidateChildren(new Progress<double>(), options, recursive: false, allowRemoveRoot: false, cancellationToken).ConfigureAwait(false);
        }

        /// <inheritdoc />
        public IReadOnlyList<string> MediaFiles(string folder)
        {
            try
            {
                return Directory.EnumerateFiles(Native(folder)).Take(2000)
                    .Where(path => !Path.GetFileName(path).StartsWith('.')
                        && Naming.VideoFileExtensions.Contains(Path.GetExtension(path), StringComparer.OrdinalIgnoreCase))
                    .Select(path => path.Replace('\\', '/')).ToList();
            }
            catch (Exception)
            {
                return Array.Empty<string>();
            }
        }

        /// <inheritdoc />
        public bool QueueFileRefresh(Guid itemId)
        {
            if (itemId == Guid.Empty || _libraryManager.GetItemById(itemId) is not Video) return false;
            // The default mode re-runs the providers whose file changed (the media probe), and the item's versions with it.
            _providerManager.QueueRefresh(
                itemId,
                new MetadataRefreshOptions(new DirectoryService(_fileSystem))
                {
                    EnableRemoteContentProbe = true,
                    MetadataRefreshMode = MetadataRefreshMode.Default,
                    ImageRefreshMode = MetadataRefreshMode.Default,
                },
                RefreshPriority.High);
            return true;
        }

        /// <inheritdoc />
        public (long Size, DateTime ModifiedUtc)? FileStamp(string path)
        {
            try
            {
                var info = new FileInfo(Native(path));
                // A fresh look every time (no cached file system entry): an arr still copying keeps changing both.
                info.Refresh();
                return info.Exists ? (info.Length, info.LastWriteTimeUtc) : null;
            }
            catch (Exception)
            {
                return null;
            }
        }

        /// <inheritdoc />
        public JfItemFacts? ReadFacts(Guid itemId)
        {
            if (itemId == Guid.Empty || _libraryManager.GetItemById(itemId) is not { } item) return null;
            return FactsOf(item, item is Episode ? LibrarySeriesResolver.FindSeries(item, _libraryManager) : null);
        }

        /// <summary>The facts of one item (and of an episode's series).</summary>
        internal static JfItemFacts FactsOf(BaseItem item, Series? series)
        {
            var video = item as Video;
            var episode = item as Episode;
            return new JfItemFacts
            {
                Id = item.Id,
                Kind = KindOf(item),
                Path = string.IsNullOrEmpty(item.Path) ? null : item.Path.Replace('\\', '/'),
                Name = item.Name,
                HasOverview = !string.IsNullOrWhiteSpace(item.Overview),
                HasPrimary = item.HasImage(ImageType.Primary, 0),
                HasBackdrop = item.HasImage(ImageType.Backdrop, 0),
                HasProviderIds = new[] { MetadataProvider.Tmdb, MetadataProvider.Tvdb, MetadataProvider.Imdb }.Any(p => !string.IsNullOrWhiteSpace(item.GetProviderId(p))),
                Probed = video != null && OwnMediaRead(video, video.GetMediaSources(false)),
                Stamp = item.Size is long size ? (size, item.DateModified) : null,
                Season = episode?.ParentIndexNumber ?? (item as Season)?.IndexNumber,
                Episode = episode?.IndexNumber,
                SeriesId = series?.Id ?? episode?.SeriesId ?? (item as Season)?.SeriesId ?? Guid.Empty,
                SeasonId = episode?.SeasonId ?? Guid.Empty,
                LastRefreshed = item.DateLastRefreshed.Year < 1900 ? null : item.DateLastRefreshed,
                NameLocked = item.IsLocked || (item.LockedFields ?? Array.Empty<MetadataField>()).Contains(MetadataField.Name),
                Series = series == null ? null : FactsOf(series, null),
            };
        }

        /// <summary>
        /// Whether Jellyfin has read the media of this item's own file, not only of another version of it. A .strm
        /// item's source carries the address inside the file instead of the file's path, so it is told by its id.
        /// </summary>
        internal static bool OwnMediaRead(BaseItem item, IEnumerable<MediaSourceInfo> sources)
            => sources.Any(source => source.MediaStreams?.Count > 0 && !string.IsNullOrEmpty(source.Path)
                && !string.IsNullOrEmpty(item.Path)
                && (BridgePaths.SamePath(source.Path, item.Path)
                    || (item.IsShortcut && Guid.TryParse(source.Id, out var id) && id.Equals(item.Id))));

        /// <inheritdoc />
        public bool QueueHydration(Guid itemId, bool created)
        {
            if (itemId == Guid.Empty || _libraryManager.GetItemById(itemId) is not (Movie or Episode)) return false;
            _providerManager.QueueRefresh(itemId, HydrationOptions(new DirectoryService(_fileSystem), created), RefreshPriority.High);
            return true;
        }

        /// <summary>A full metadata read for new items, with existing artwork preserved.</summary>
        internal static MetadataRefreshOptions HydrationOptions(IDirectoryService directoryService, bool created)
            => new(directoryService)
            {
                EnableRemoteContentProbe = true,
                MetadataRefreshMode = created ? MetadataRefreshMode.FullRefresh : MetadataRefreshMode.Default,
                ImageRefreshMode = created ? MetadataRefreshMode.FullRefresh : MetadataRefreshMode.Default,
                ReplaceAllMetadata = created,
            };

        /// <inheritdoc />
        public bool HasPlayableEpisodes(Guid seriesId, int season, int first, int last)
        {
            if (seriesId == Guid.Empty || last < first) return false;
            var episodes = _libraryManager.GetItemList(new InternalItemsQuery
            {
                IncludeItemTypes = [BaseItemKind.Episode],
                AncestorIds = [seriesId],
                ParentIndexNumber = season,
                Recursive = true,
                IsVirtualItem = false,
                GroupByPresentationUniqueKey = false,
                DtoOptions = new DtoOptions(false) { EnableImages = false, EnableUserData = false },
            }).OfType<Episode>().Where(episode => !episode.IsVirtualItem && !string.IsNullOrEmpty(episode.Path)
                && episode.ParentIndexNumber == season && episode.IndexNumber.HasValue)
                .OrderBy(episode => episode.IndexNumber);
            long next = first;
            foreach (var episode in episodes)
            {
                var number = episode.IndexNumber!.Value;
                if (number > next) break;
                next = Math.Max(next, (long)(episode.IndexNumberEnd ?? number) + 1);
                if (next > last) return true;
            }
            return false;
        }

        /// <inheritdoc />
        public void RemoveMissingTwins(IReadOnlyList<Guid> itemIds)
        {
            var physical = itemIds.Where(id => id != Guid.Empty).Distinct().Select(id => _libraryManager.GetItemById(id))
                .OfType<Episode>().Where(episode => !episode.IsVirtualItem && !episode.IsMissingEpisode
                    && !string.IsNullOrEmpty(episode.Path) && episode.IndexNumber.HasValue
                    && episode.ParentIndexNumber.HasValue && episode.SeriesId != Guid.Empty);
            foreach (var group in physical.GroupBy(episode => episode.SeriesId))
            {
                if (_libraryManager.GetItemById(group.Key) is not Series series) continue;
                var bySeason = group.ToLookup(episode => episode.ParentIndexNumber);
                var twins = series.GetRecursiveChildren(item => item is Episode candidate &&
                    bySeason[candidate.ParentIndexNumber].Any(file => IsMissingTwin(file, group.Key, candidate))).ToList();
                foreach (var twin in twins)
                    _libraryManager.DeleteItem(twin, new DeleteOptions { DeleteFileLocation = false }, false);
            }
        }

        /// <summary>
        /// Jellyfin's own rule for a missing episode a file now fills (its series refresh,
        /// <c>SeriesMetadataService.RemoveObsoleteEpisodes</c>): a virtual or missing episode of the same season whose
        /// number the file's episode contains (<see cref="Episode.ContainsEpisodeNumber"/>, so an S01E04-E05 file fills
        /// E04 and E05). Narrower than Jellyfin's on purpose: the same series item, numbered, and never an item with a
        /// path (an episode with a file is never removed). <paramref name="seriesId"/> is the file's series item (its
        /// own folder's: with automatic series grouping another folder of the series is another series item, whose
        /// missing episodes stay).
        /// </summary>
        internal static bool IsMissingTwin(Episode file, Guid seriesId, BaseItem candidate)
            => candidate is Episode e
                && e.Id != file.Id
                && string.IsNullOrEmpty(e.Path)
                && (e.IsVirtualItem || e.IsMissingEpisode)
                && !string.IsNullOrEmpty(file.Path)
                && !seriesId.Equals(Guid.Empty)
                && file.SeriesId.Equals(seriesId)
                && e.SeriesId.Equals(seriesId)
                && e.ParentIndexNumber is int season && season == file.ParentIndexNumber
                && e.IndexNumber is int number && file.ContainsEpisodeNumber(number);
    }
}
