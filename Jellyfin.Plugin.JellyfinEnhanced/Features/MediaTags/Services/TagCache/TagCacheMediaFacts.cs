using MediaBrowser.Controller.Entities;
using MediaBrowser.Model.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// The media facts of an entry: its versions' streams, sources, languages and naming labels, read from Jellyfin's
    /// media sources.
    /// </summary>
    public partial class TagCacheService
    {
        /// <summary>
        /// Stream data for an entry, from the given item's extracted streams/sources.
        /// ItemPath is only kept when it names a file none of the sources already
        /// name: qualitytags.js reads both into the same signal list, so a
        /// duplicate adds bytes (a file name per item, on every full download)
        /// and nothing else.
        /// </summary>
        private static TagStreamData BuildStreamData(BaseItem item, List<TagMediaStream> streams, List<TagMediaSource> sources)
        {
            var itemPath = string.IsNullOrEmpty(item.Path) ? null : MediaNamingTags.FileName(item.Path);
            if (itemPath != null && sources.Exists(source => string.Equals(source.Path, itemPath, StringComparison.Ordinal)))
            {
                itemPath = null;
            }

            return new TagStreamData
            {
                Streams = streams,
                DistinctQualities = Shared.MediaTags.PosterTags.Resolution.QualityTagRules.DetectDistinct(streams),
                Sources = sources,
                ItemName = item.Name,
                RunTimeTicks = item.RunTimeTicks,
                ItemPath = itemPath
            };
        }

        /// <summary>What the entry of a series or season says of the episode that stands for it: its streams, sources, naming labels and genres.</summary>
        /// <param name="container">Series or Season.</param>
        /// <param name="seriesId">The season's series (N format); null for a series, or when the season does not name it yet.</param>
        /// <param name="episode">The episode.</param>
        /// <param name="user">The viewer, who is told only of the files they may open.</param>
        /// <param name="knownSource">A media source already bulk-read for <paramref name="episode"/>, when available.</param>
        internal TagCacheEntry BuildFirstEpisodeFacts(Jellyfin.Data.Enums.BaseItemKind container, string? seriesId, BaseItem episode, JUser user, MediaBrowser.Model.Dto.MediaSourceInfo? knownSource = null)
        {
            var (streams, sources, _, namingTags, _) = ExtractMediaData(episode, null, knownSource, user);
            return new TagCacheEntry
            {
                Type = container.ToString(),
                SeriesId = seriesId,
                Genres = episode.Genres,
                StreamData = BuildStreamData(episode, streams, sources),
                Source = namingTags.Source,
                Edition = namingTags.Edition,
            };
        }

        /// <summary>
        /// <see cref="TagMediaSource.Revision"/>: 12 hex characters of a SHA-256 over the version's identity and every
        /// stream fact a device profile condition (<c>ProfileConditionValue</c>), codec or container check, or the
        /// Dolby Vision range decision can read, so a replaced or re-encoded file changes it even with the same id,
        /// path, codec and size. It is a hash of Jellyfin's metadata, not of the file's bytes; stream titles and
        /// other display-only fields are left out.
        /// </summary>
        internal static string MediaRevision(MediaBrowser.Model.Dto.MediaSourceInfo source)
        {
            var text = _revisionText ??= new System.Text.StringBuilder();
            text.Clear();
            for (var i = 0; i < SourceFacts.Length; i++)
            {
                if (i > 0) text.Append('|');
                SourceFacts[i](text, source);
            }

            foreach (var s in source.MediaStreams ?? [])
            {
                text.Append('\n');
                for (var i = 0; i < StreamFacts.Length; i++)
                {
                    if (i > 0) text.Append('|');
                    StreamFacts[i](text, s);
                }
            }

            var chars = System.Buffers.ArrayPool<char>.Shared.Rent(text.Length);
            var bytes = System.Buffers.ArrayPool<byte>.Shared.Rent(System.Text.Encoding.UTF8.GetMaxByteCount(text.Length));
            text.CopyTo(0, chars, text.Length);
            Span<byte> hash = stackalloc byte[System.Security.Cryptography.SHA256.HashSizeInBytes];
            System.Security.Cryptography.SHA256.HashData(bytes.AsSpan(0, System.Text.Encoding.UTF8.GetBytes(chars, 0, text.Length, bytes, 0)), hash);
            System.Buffers.ArrayPool<char>.Shared.Return(chars);
            System.Buffers.ArrayPool<byte>.Shared.Return(bytes);
            return Convert.ToHexStringLower(hash[..6]);
        }

        // One text per thread, written over for each version: a full build hashes tens of thousands.
        [ThreadStatic]
        private static System.Text.StringBuilder? _revisionText;

        /// <summary>
        /// The version facts <see cref="MediaRevision"/> hashes, in order: every one a device profile, container or
        /// codec check can read. The web client fingerprints a card without a Revision from the same list
        /// (js/tags/tag-direct-play.js INPUTS); tests/fixtures/direct-play-inputs.json holds both sides to it.
        /// </summary>
        internal static readonly string[] DirectPlaySourceFields =
        [
            "Id", "Path", "Container", "Size", "Bitrate", "RunTimeTicks", "Video3DFormat", "Protocol", "Timestamp", "DefaultAudioStreamIndex",
        ];

        /// <summary>The stream facts <see cref="MediaRevision"/> hashes for each stream of a version, in order (see <see cref="DirectPlaySourceFields"/>).</summary>
        internal static readonly string[] DirectPlayStreamFields =
        [
            "Index", "Type", "Codec", "CodecTag", "Profile", "Level", "BitDepth", "BitRate", "Width", "Height", "IsInterlaced",
            "RealFrameRate", "AverageFrameRate", "Channels", "ChannelLayout", "SampleRate", "VideoRangeType", "ColorTransfer", "PixelFormat",
            "Language", "IsDefault", "IsForced", "IsExternal", "IsAnamorphic", "RefFrames", "PacketLength", "IsAVC", "Rotation", "NalLengthSize",
            "DvProfile", "DvLevel", "DvBlSignalCompatibilityId", "BlPresentFlag", "ElPresentFlag", "RpuPresentFlag", "Hdr10PlusPresentFlag",
            "ColorPrimaries", "ColorSpace", "ColorRange", "IsHearingImpaired", "Path",
        ];

        private static readonly Action<System.Text.StringBuilder, MediaBrowser.Model.Dto.MediaSourceInfo>[] SourceFacts = Facts<MediaBrowser.Model.Dto.MediaSourceInfo>(DirectPlaySourceFields);
        private static readonly Action<System.Text.StringBuilder, MediaStream>[] StreamFacts = Facts<MediaStream>(DirectPlayStreamFields);

        /// <summary>
        /// Compiled writers for <paramref name="names"/>, which put a value's text down without an object for the value
        /// or its text. A property this Jellyfin version lacks writes nothing, the same as an unset one.
        /// </summary>
        private static Action<System.Text.StringBuilder, T>[] Facts<T>(string[] names) => names.Select(name =>
        {
            var property = typeof(T).GetProperty(name, System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance);
            if (property == null) return (_, _) => { };
            var text = System.Linq.Expressions.Expression.Parameter(typeof(System.Text.StringBuilder));
            var target = System.Linq.Expressions.Expression.Parameter(typeof(T));
            var set = Nullable.GetUnderlyingType(property.PropertyType);
            var append = System.Linq.Expressions.Expression.Call(
                typeof(TagCacheService), set == null ? nameof(AppendFact) : nameof(AppendSetFact), [set ?? property.PropertyType], text, System.Linq.Expressions.Expression.Property(target, property));
            return System.Linq.Expressions.Expression.Lambda<Action<System.Text.StringBuilder, T>>(append, text, target).Compile();
        }).ToArray();

        private static void AppendFact<T>(System.Text.StringBuilder text, T value)
            => text.Append(System.Globalization.CultureInfo.InvariantCulture, $"{value}");

        private static void AppendSetFact<T>(System.Text.StringBuilder text, T? value)
            where T : struct
        {
            if (value is { } known) AppendFact(text, known);
        }

        /// <summary>
        /// An item's streams, sources, audio languages, naming tags and subtitle languages. A read that fails
        /// throws: empty facts would replace the good ones an entry holds, and take the item's audio language
        /// tags with them (see <see cref="SyncAudioLanguageTags"/>). A file header that cannot be read does not: the
        /// languages are then the ones known without it, and <paramref name="pass"/> notes the item
        /// (<see cref="EpisodeScanMemo.LanguagesUnread"/>). With <paramref name="user"/>, of the files that user may open.
        /// </summary>
        private (List<TagMediaStream>, List<TagMediaSource>, string[], MediaNamingTags, string[]) ExtractMediaData(BaseItem item, EpisodeScanMemo? pass, MediaBrowser.Model.Dto.MediaSourceInfo? knownSource = null, JUser? user = null)
        {
            var streams = new List<TagMediaStream>();
            var sources = new List<TagMediaSource>();
            var languages = new HashSet<string>();
            var subtitles = new HashSet<string>();

            var mediaSources = (knownSource ?? pass?.Media.GetValueOrDefault(item.Id)) is { } known ? [known] : _libraryManager.FilesFor(item, user);
            var namingTags = MediaNamingTags.Detect(item.Path, mediaSources, item.Name, item.OriginalTitle);
            foreach (var source in mediaSources)
            {
                // A source's Name is normally its file name without the extension. qualitytags.js only ever
                // reads Name and Path into the same word-boundary regex signals, so a Name the Path already
                // contains is dropped; one that says more (a version label) is kept.
                var sourceName = MediaNamingTags.FileName(source.Name);
                if (!string.IsNullOrEmpty(source.Path)
                    && string.Equals(sourceName, Path.GetFileNameWithoutExtension(MediaNamingTags.FileName(source.Path)), StringComparison.Ordinal))
                {
                    sourceName = null;
                }

                var versionNaming = mediaSources.Count == 1 ? namingTags : MediaNamingTags.Detect(item.Path, new[] { source }, item.Name, item.OriginalTitle);
                sources.Add(new TagMediaSource
                {
                    Id = source.Id,
                    Source = versionNaming.Source,
                    Edition = versionNaming.Edition,
                    RunTimeTicks = source.RunTimeTicks,
                    Path = string.IsNullOrEmpty(source.Path) ? null : MediaNamingTags.FileName(source.Path),
                    Name = sourceName,
                    Is3D = source.Video3DFormat != null ? true : null,
                    Bitrate = source.Bitrate,
                    Revision = MediaRevision(source),
                });

                var resolvedStreams = MediaStreamLanguageResolver.Resolve(source, item.Path, _languageCache, out var unread);
                if (unread && pass != null && (string.IsNullOrWhiteSpace(source.Path) ? item.Path : source.Path) is { } file)
                    pass.LanguagesUnread.AddOrUpdate(item.Id, [file], (_, known) => known.Contains(file) ? known : [.. known, file]);
                foreach (var resolved in resolvedStreams)
                {
                    var s = resolved.Stream;
                    var effectiveLanguage = resolved.Language;

                    // Subtitle tracks only feed SubtitleLanguages: one entry per
                    // language however many SDH tracks carry it. A forced track
                    // (signs, foreign dialogue) is not a subtitle option for the title.
                    if (s.Type == MediaStreamType.Subtitle)
                    {
                        if (!s.IsForced && NormalizeAudioLanguage(effectiveLanguage) is { } subtitle) subtitles.Add(subtitle);
                    }

                    if (s.Type != MediaStreamType.Subtitle && s.Type != MediaStreamType.Video && s.Type != MediaStreamType.Audio)
                        continue;

                    // A forced track is kept out of the subtitle facts entirely, so it cannot
                    // mark a full subtitle of its language SDH either.
                    if (s.Type == MediaStreamType.Subtitle && s.IsForced) continue;

                    // Only a video stream's range is read (for the HDR /
                    // Dolby Vision tag); an audio stream's is always
                    // "Unknown", which the client treats like no value.
                    var videoRangeType = s.Type == MediaStreamType.Video ? s.VideoRangeType.ToString() : null;
                    if (string.Equals(videoRangeType, "Unknown", StringComparison.Ordinal))
                    {
                        videoRangeType = null;
                    }

                    // Jellyfin puts it together from the stream's facts every time it is read.
                    var displayTitle = s.DisplayTitle;
                    streams.Add(new TagMediaStream
                    {
                        Type = s.Type.ToString(),
                        SourceId = source.Id,
                        Language = effectiveLanguage,
                        Codec = s.Codec,
                        CodecTag = s.CodecTag,
                        Profile = s.Profile,
                        Height = s.Height,
                        Width = s.Width,
                        AspectRatio = s.AspectRatio,
                        RealFrameRate = s.RealFrameRate,
                        AverageFrameRate = s.AverageFrameRate,
                        IsInterlaced = s.IsInterlaced,
                        IsHearingImpaired = s.IsHearingImpaired,
                        Title = s.Title,
                        Channels = s.Channels,
                        ChannelLayout = s.ChannelLayout,
                        VideoRangeType = videoRangeType,
                        VideoRange = s.Type == MediaStreamType.Video ? Shared.MediaTags.PosterTags.Resolution.QualityTagRules.CoarseRange(videoRangeType, s.VideoRange.ToString()) : null,
                        DisplayTitle = displayTitle
                    });

                    // A commentary or audio-description track is not a dub.
                    if (s.Type == MediaStreamType.Audio && !Shared.Media.TrackRoles.IsSecondaryAudio(s.Title, displayTitle)
                        && NormalizeAudioLanguage(effectiveLanguage) is { } lang)
                    {
                        languages.Add(lang);
                    }
                }
            }

            return (streams, sources, languages.ToArray(), namingTags, subtitles.ToArray());
        }

        /// <summary>The versions among <paramref name="sources"/> beside the title's own file (<see cref="TagCacheEntry.OtherFileIds"/>), or null.</summary>
        private static string[]? OtherFiles(Guid itemId, List<TagMediaSource>? sources)
        {
            if (sources is not { Count: > 1 }) return null;
            var others = sources.Select(source => Guid.TryParse(source?.Id, out var id) && id != itemId ? id.ToString("N") : null).OfType<string>().ToArray();
            return others.Length == 0 ? null : others;
        }

        /// <summary>
        /// The entry of a film or episode for somebody who may not open every file of it: the facts of the files they may
        /// open, worked out as <see cref="ExtractMediaData"/> does.
        /// </summary>
        private static TagCacheEntry WithoutHiddenFiles(TagCacheEntry entry, ItemAccess access)
        {
            var hidden = entry.OtherFileIds!.Where(id => !access.Contains(id)).ToHashSet(StringComparer.Ordinal);
            var all = entry.StreamData;
            var streams = all?.Streams?.Where(stream => stream?.SourceId is not { } id || !hidden.Contains(id)).ToList();
            var sources = all?.Sources?.Where(source => source?.Id is not { } id || !hidden.Contains(id)).ToList();
            string[] Languages(string type) => (streams ?? new()).Where(stream => stream?.Type == type && (type != "Audio" || !Shared.Media.TrackRoles.IsSecondaryAudio(stream)))
                .Select(stream => NormalizeStreamLanguage(stream.Language)).OfType<string>().Distinct(StringComparer.Ordinal).ToArray();
            var filtered = entry.Clone();
            filtered.StreamData = all == null ? null : new TagStreamData
            {
                Streams = streams,
                DistinctQualities = all.DistinctQualities?.Where(quality => quality?.SourceId is not { } id || !hidden.Contains(id)).ToList(),
                Sources = sources,
                ItemName = all.ItemName,
                ItemPath = all.ItemPath,
                RunTimeTicks = all.RunTimeTicks,
            };
            filtered.AudioLanguages = Languages("Audio");
            filtered.SubtitleLanguages = Languages("Subtitle");
            filtered.SdhSubtitleLanguages = SubtitleAccessibility.Languages(streams);
            (filtered.Source, filtered.Edition) = MediaNamingTags.Best(sources, streams);
            filtered.OtherFileIds = Array.FindAll(entry.OtherFileIds!, access.Contains);
            return filtered;
        }

        /// <summary>The one media source of each plain file among <paramref name="items"/> (<see cref="BulkMediaReader"/>); any other item is asked itself.</summary>
        internal IReadOnlyDictionary<Guid, MediaBrowser.Model.Dto.MediaSourceInfo> ReadMedia(IReadOnlyList<BaseItem> items)
            => _mediaReader?.Read(items) ?? new Dictionary<Guid, MediaBrowser.Model.Dto.MediaSourceInfo>();

        /// <summary>
        /// The languages of an item's audio tracks in track order, as tag-data gives them, for its details page: by the
        /// id of the version they are in, and of all versions under the empty name. A series or season has those of the
        /// episode tag-data names as its first. Null when there is no such episode, or when <paramref name="mayShow"/>
        /// turns down an item that would be read: tag-data then answers, with what it leaves out.
        /// </summary>
        internal IReadOnlyDictionary<string, string[]>? GetAudioLanguages(BaseItem item, JUser user, Func<BaseItem, bool> mayShow)
        {
            if (!mayShow(item)) return null;
            if (item is MediaBrowser.Controller.Entities.TV.Series or MediaBrowser.Controller.Entities.TV.Season)
            {
                if (TagEpisodeSelector.GetFirstEpisode(_libraryManager, item, user) is not { } first || !mayShow(first)) return null;
                return new Dictionary<string, string[]> { [string.Empty] = GetAudioLanguages(first, user, _ => true)![string.Empty] };
            }

            var bySource = _libraryManager.FilesFor(item, user).Select(source => (source.Id, Languages: MediaStreamLanguageResolver.Resolve(source, item.Path, _languageCache)
                .Where(track => track.Stream.Type == MediaStreamType.Audio).Select(track => track.Language).OfType<string>().Distinct(StringComparer.Ordinal).ToArray())).ToList();
            var result = bySource.Where(source => source.Id != null).GroupBy(source => source.Id).ToDictionary(group => group.Key, group => group.First().Languages);
            result[string.Empty] = bySource.SelectMany(source => source.Languages).Distinct(StringComparer.Ordinal).ToArray();
            return result;
        }

        /// <summary>
        /// Lower-cases a stream language for the tag cache, or returns null when
        /// the track carries no usable language (see <see cref="NormalizeStreamLanguage"/>).
        /// </summary>
        private static string? NormalizeAudioLanguage(string? language) => NormalizeStreamLanguage(language);

        /// <summary>
        /// Lower-cases an audio or subtitle stream language as the tag cache and
        /// the tag-data batch store it, or returns null when the track carries no
        /// usable language: empty, "und" (undetermined), "root", "mul" (several
        /// languages), "mis" (uncoded) or ISO 639-2's local-use range "qaa"–"qtz"
        /// (DVB's "original version" track is "qaa"), with or without a region.
        /// </summary>
        internal static string? NormalizeStreamLanguage(string? language)
        {
            if (string.IsNullOrEmpty(language)) return null;
            var lang = language.ToLowerInvariant();
            var end = lang.IndexOfAny(['-', '_']);
            var code = end < 0 ? lang : lang[..end];
            return code is "und" or "root" or "mul" or "mis" || (code.Length == 3 && code[0] == 'q' && code[1] is >= 'a' and <= 't' && code[2] is >= 'a' and <= 'z') ? null : lang;
        }
    }
}
