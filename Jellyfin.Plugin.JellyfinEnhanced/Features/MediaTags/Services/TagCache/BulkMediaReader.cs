using System.Reflection;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Persistence;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.MediaInfo;
using Microsoft.EntityFrameworkCore;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;

/// <summary>
/// The media source of many items from two queries, where <see cref="BaseItem.GetMediaSources"/> asks the database six
/// times and more for each. It answers only for the plain case, one local video file without other versions, whose one
/// source Jellyfin copies from the item's own columns and stream rows; the caller asks the item itself for any other.
/// The rows go through Jellyfin's own mapping, so languages and display titles are Jellyfin's. Holds no answers.
/// </summary>
public sealed class BulkMediaReader
{
    private readonly IDbContextFactory<JellyfinDbContext> _database;
    private readonly ILibraryManager _library;
    private readonly Logger _logger;
    private readonly Func<MediaStreamInfo, MediaStream>? _map;
    // Whether this Jellyfin was seen to answer the same (see Agrees): 0 not looked at yet, 1 yes, -1 no.
    private int _agrees;

    /// <summary>Initializes a new instance of the <see cref="BulkMediaReader"/> class.</summary>
    /// <param name="database">Jellyfin's database.</param>
    /// <param name="streams">Jellyfin's stream rows, for its mapping of one.</param>
    /// <param name="library">Which items have other versions.</param>
    /// <param name="logger">The plugin's log.</param>
    public BulkMediaReader(IDbContextFactory<JellyfinDbContext> database, IMediaStreamRepository streams, ILibraryManager library, Logger logger)
    {
        _database = database;
        _library = library;
        _logger = logger;
        // Not part of Jellyfin's interface: without it every item is asked itself, as before.
        _map = streams.GetType().GetMethod("Map", BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public, [typeof(MediaStreamInfo)]) is { } map
            && map.ReturnType == typeof(MediaStream) ? map.CreateDelegate<Func<MediaStreamInfo, MediaStream>>(streams) : null;
    }

    /// <summary>The one media source of each plain video among <paramref name="items"/>, by item id; the others are left out.</summary>
    /// <param name="items">Items as Jellyfin loaded them.</param>
    /// <returns>What <c>GetMediaSources(false)</c> would list for them, without its attachments. Empty when the read failed.</returns>
    public IReadOnlyDictionary<Guid, MediaSourceInfo> Read(IReadOnlyList<BaseItem> items)
    {
        var sources = new Dictionary<Guid, MediaSourceInfo>();
        if (_map == null || _agrees < 0) return sources;
        try
        {
            var videos = items.Where(IsPlainFile).Cast<Video>().DistinctBy(video => video.Id).ToList();
            if (videos.Count == 0) return sources;
            var ids = videos.ConvertAll(video => video.Id);
            var versioned = _library.GetItemIdsWithAlternateVersions(ids);
            ILookup<Guid, MediaStream> streams;
            using (var db = _database.CreateDbContext())
            {
                streams = db.MediaStreamInfos.AsNoTracking().Where(row => ids.Contains(row.ItemId))
                    .OrderBy(row => row.ItemId).ThenBy(row => row.StreamIndex).AsEnumerable().ToLookup(row => row.ItemId, _map);
            }

            foreach (var video in videos)
            {
                if (!versioned.Contains(video.Id)) sources[video.Id] = SourceOf(video, streams[video.Id].ToArray());
            }

            return Agrees(videos, sources) ? sources : new Dictionary<Guid, MediaSourceInfo>();
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // A locked database, or rows this version stores otherwise: each item is then asked itself, and fails for itself.
            _logger.Warning($"[TagCache] Reading the media of {items.Count} items at once failed, reading them one by one: {ex.Message}");
            return new Dictionary<Guid, MediaSourceInfo>();
        }
    }

    /// <summary>One local video file that is nobody's other version (the item's own other versions are asked in bulk).</summary>
    private static bool IsPlainFile(BaseItem item)
        => (item.GetType() == typeof(Movie) || item.GetType() == typeof(MediaBrowser.Controller.Entities.TV.Episode) || item.GetType() == typeof(Video))
            && item is Video { VideoType: VideoType.VideoFile, Video3DFormat: null, IsShortcut: false, PrimaryVersionId: null } video
            && video.SourceType == SourceType.Library && !string.IsNullOrEmpty(video.Path) && video.PathProtocol == MediaProtocol.File;

    /// <summary>What <c>BaseItem.GetVersionInfo</c> fills in for such a file.</summary>
    private static MediaSourceInfo SourceOf(Video video, MediaStream[] streams)
    {
        var source = new MediaSourceInfo
        {
            Id = video.Id.ToString("N"),
            Protocol = MediaProtocol.File,
            MediaStreams = streams,
            Name = Path.GetFileNameWithoutExtension(video.Path),
            Path = video.Path,
            RunTimeTicks = video.RunTimeTicks,
            Container = string.IsNullOrEmpty(video.Container) ? Path.GetExtension(video.Path).TrimStart('.') : video.Container,
            Size = video.Size,
            IsoType = video.IsoType,
            VideoType = video.VideoType,
            Timestamp = video.Timestamp,
            Bitrate = video.TotalBitrate,
        };
        source.InferTotalBitrate();
        return source;
    }

    /// <summary>
    /// Compares one answer with Jellyfin's own, once in this process: a version that fills in a source otherwise is
    /// read item by item from then on.
    /// </summary>
    private bool Agrees(List<Video> videos, Dictionary<Guid, MediaSourceInfo> sources)
    {
        if (_agrees != 0) return _agrees > 0;
        var video = videos.Find(video => sources.TryGetValue(video.Id, out var source) && source.MediaStreams.Count > 0);
        if (video == null) return true;
        var agrees = video.GetMediaSources(false) is [var own] && Facts(own) == Facts(sources[video.Id]);
        Volatile.Write(ref _agrees, agrees ? 1 : -1);
        if (!agrees) _logger.Warning("[TagCache] This Jellyfin describes a video file in another way than expected; reading media one item at a time.");
        return agrees;
    }

    private static string Facts(MediaSourceInfo source) => string.Join('\n', source.MediaStreams.Select(stream => stream.Title + "|" + stream.DisplayTitle)
        .Prepend(TagCacheService.MediaRevision(source) + "|" + source.Name + "|" + source.VideoType + "|" + source.IsoType));
}
