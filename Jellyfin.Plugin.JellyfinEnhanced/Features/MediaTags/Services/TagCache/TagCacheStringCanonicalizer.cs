using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Threading;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// One pass that makes a tag cache graph hold a single instance of each repeated string before it is
    /// published. A snapshot read from disk gives every JSON value its own string, and a full build copies fresh
    /// strings from every hydrated media stream, so the same codec, language, display title, series id, library id
    /// and episode id were each held thousands of times for the life of the process.
    ///
    /// Values never change: strings are matched ordinally (no <see cref="string.Intern(string)"/>, so nothing
    /// outlives the cache), and only references are replaced, each with an equal value. Entries, stream data,
    /// streams and sources keep their identity and are updated in place; arrays, lists, records and quality
    /// summaries are replaced by new objects (equal arrays share one), and nothing existing is ever written into,
    /// because arrays such as <see cref="TagCacheEntry.Genres"/> can belong to Jellyfin's own items. Null stays
    /// null, empty stays empty and null elements are kept. Run only on a graph nothing else has published yet (see
    /// <c>TagCacheService.ShareRepeatedStrings</c>).
    /// </summary>
    internal sealed class TagCacheStringCanonicalizer
    {
        private readonly Dictionary<string, string> _strings = new(StringComparer.Ordinal);
        private readonly Dictionary<string[], string[]> _arrays = new(ContentComparer<string>.Instance);
        private readonly (string[]? From, string[]? To)[] _recent = new (string[]?, string[]?)[1 << 11];
        private readonly Dictionary<string[], string[]> _contributorLists = new(ReferenceEqualityComparer.Instance);
        private readonly Dictionary<TagLogo[], TagLogo[]> _logoArrays = new(ContentComparer<TagLogo>.Instance);
        private readonly Dictionary<TagStreamQuality, TagStreamQuality> _qualities = new();
        private readonly Dictionary<TagLogo, TagLogo> _logos = new();
        private readonly Dictionary<TagLeaving, TagLeaving> _leavings = new();
        private readonly HashSet<TagStreamData> _streamData = new(ReferenceEqualityComparer.Instance);
        private readonly Dictionary<TagQualitySummary, TagQualitySummary> _summaries = new(ReferenceEqualityComparer.Instance);
        private readonly Dictionary<TagQualityCategory, TagQualityCategory> _categories = new(ReferenceEqualityComparer.Instance);

        private TagCacheStringCanonicalizer()
        {
        }

        /// <summary>
        /// Share the repeated strings of every entry in <paramref name="items"/>, seeded with its keys so the ids
        /// that name other entries (series, versions, contributors) point at the key itself.
        /// </summary>
        /// <param name="items">An unpublished cache: a snapshot just read from disk or a full build's new dictionary.</param>
        /// <param name="cancellationToken">The build's token: a cancelled build stops here and publishes nothing.</param>
        /// <returns>The number of distinct strings the entries now hold, keys included.</returns>
        /// <exception cref="OperationCanceledException">The token was cancelled; the entries are part shared, all values equal.</exception>
        internal static int Canonicalize(IEnumerable<KeyValuePair<string, TagCacheEntry>> items, CancellationToken cancellationToken = default)
        {
            var pass = new TagCacheStringCanonicalizer();
            foreach (var (key, _) in items) pass.Str(key);
            foreach (var (_, entry) in items)
            {
                cancellationToken.ThrowIfCancellationRequested();
                if (entry != null) pass.Entry(entry);
            }

            return pass._strings.Count;
        }

        private void Entry(TagCacheEntry entry)
        {
            entry.Type = Str(entry.Type);
            entry.TmdbId = Str(entry.TmdbId);
            entry.SeriesTmdbId = Str(entry.SeriesTmdbId);
            entry.OfficialRating = Str(entry.OfficialRating);
            entry.Source = Str(entry.Source);
            entry.Edition = Str(entry.Edition);
            entry.LatestEpisodeId = Str(entry.LatestEpisodeId);
            entry.Status = Str(entry.Status);
            entry.SeriesId = Str(entry.SeriesId);
            entry.VersionOf = Str(entry.VersionOf);
            entry.LibraryId = Str(entry.LibraryId);
            entry.Genres = Strings(entry.Genres);
            entry.AudioLanguages = Strings(entry.AudioLanguages);
            entry.PartialAudioLanguages = Strings(entry.PartialAudioLanguages);
            entry.SubtitleLanguages = Strings(entry.SubtitleLanguages);
            entry.SdhSubtitleLanguages = Strings(entry.SdhSubtitleLanguages);
            // The full build gives a season's episodes one contributor array, and the load interns equal ones before
            // this pass (RestoreStatusLists); sharing by content keeps that, now with the key strings inside.
            entry.StatusEpisodeIds = ContributorList(entry.StatusEpisodeIds);
            entry.QualityEpisodeIds = Strings(entry.QualityEpisodeIds);
            entry.OtherFileIds = Strings(entry.OtherFileIds);
            entry.CustomTags = Strings(entry.CustomTags);
            entry.Logos = Logos(entry.Logos);
            if (entry.Leaving is { } leaving) entry.Leaving = Leaving(leaving);
            if (entry.QualitySummary is { } summary) entry.QualitySummary = Summary(summary);
            // Tracks still in their saved text have no strings yet.
            if (entry.BuiltStreamData is { } streamData) StreamData(streamData);
        }

        // ItemName and ItemPath, like a version's Path, Name and Revision, name one file: almost never repeated,
        // so they are left as they are rather than given a dictionary slot each.
        private void StreamData(TagStreamData data)
        {
            // A Series/Season shares its representative episode's stream data.
            if (!_streamData.Add(data)) return;
            if (data.Streams is { } streams)
            {
                foreach (var stream in streams)
                {
                    if (stream != null) Stream(stream);
                }
            }

            if (data.Sources is { } sources)
            {
                foreach (var source in sources)
                {
                    if (source == null) continue;
                    source.Id = Str(source.Id);
                    source.Source = Str(source.Source);
                    source.Edition = Str(source.Edition);
                }
            }

            if (data.DistinctQualities is { } qualities)
            {
                // A new list rather than writes into the old one.
                var shared = new List<TagStreamQuality>(qualities.Count);
                foreach (var quality in qualities) shared.Add(quality == null ? null! : Quality(quality));
                data.DistinctQualities = shared;
            }
        }

        private void Stream(TagMediaStream stream)
        {
            stream.Type = Str(stream.Type);
            stream.SourceId = Str(stream.SourceId);
            stream.Language = Str(stream.Language);
            stream.Codec = Str(stream.Codec);
            stream.CodecTag = Str(stream.CodecTag);
            stream.Profile = Str(stream.Profile);
            stream.AspectRatio = Str(stream.AspectRatio);
            stream.Title = Str(stream.Title);
            stream.ChannelLayout = Str(stream.ChannelLayout);
            stream.VideoRangeType = Str(stream.VideoRangeType);
            stream.VideoRange = Str(stream.VideoRange);
            stream.DisplayTitle = Str(stream.DisplayTitle);
            stream.Role = Str(stream.Role);
        }

        private TagStreamQuality Quality(TagStreamQuality quality)
        {
            if (_qualities.TryGetValue(quality, out var shared)) return shared;
            shared = quality with
            {
                Category = Str(quality.Category),
                Label = Str(quality.Label),
                Language = Str(quality.Language),
                SourceId = Str(quality.SourceId),
            };
            _qualities.Add(shared, shared);
            return shared;
        }

        private TagLogo[]? Logos(TagLogo[]? logos)
        {
            if (logos == null) return null;
            if (logos.Length == 0) return Array.Empty<TagLogo>();
            if (_logoArrays.TryGetValue(logos, out var shared)) return shared;
            shared = new TagLogo[logos.Length];
            for (var i = 0; i < logos.Length; i++) shared[i] = logos[i] is { } logo ? Logo(logo) : null!;
            _logoArrays.Add(shared, shared);
            return shared;
        }

        private TagLogo Logo(TagLogo logo)
        {
            if (_logos.TryGetValue(logo, out var shared)) return shared;
            shared = logo with { Kind = Str(logo.Kind), Name = Str(logo.Name), Logo = Str(logo.Logo) };
            _logos.Add(shared, shared);
            return shared;
        }

        private TagLeaving Leaving(TagLeaving leaving)
        {
            if (_leavings.TryGetValue(leaving, out var shared)) return shared;
            shared = leaving with { Collections = Str(leaving.Collections) };
            _leavings.Add(shared, shared);
            return shared;
        }

        /// <summary>
        /// A copy of <paramref name="summary"/> with shared strings. It copies every property: one left out here
        /// would vanish from every loaded or fully built Series/Season, so a test fails when either class gains one.
        /// A null the JSON put where a collection belongs stays null.
        /// </summary>
        private TagQualitySummary Summary(TagQualitySummary summary)
        {
            if (_summaries.TryGetValue(summary, out var shared)) return shared;
            shared = new TagQualitySummary
            {
                NextPremiere = summary.NextPremiere,
                EpisodeCount = summary.EpisodeCount,
                Categories = Categories(summary.Categories)!,
                AudioByLanguage = Categories(summary.AudioByLanguage)!,
                AudioRegionFallback = Categories(summary.AudioRegionFallback)!,
                LegacyAudio = Category(summary.LegacyAudio)!,
                LegacyAudioByLanguage = Categories(summary.LegacyAudioByLanguage)!,
                LegacyAudioRegionFallback = Categories(summary.LegacyAudioRegionFallback)!,
                LatestExtras = Strings(summary.LatestExtras)!,
            };
            _summaries.Add(summary, shared);
            return shared;
        }

        private Dictionary<string, TagQualityCategory>? Categories(Dictionary<string, TagQualityCategory>? categories)
        {
            if (categories == null) return null;
            // The same comparer and order (JSON writes a dictionary in enumeration order).
            var shared = new Dictionary<string, TagQualityCategory>(categories.Count, categories.Comparer);
            foreach (var (key, category) in categories) shared.Add(Str(key), Category(category)!);
            return shared;
        }

        private TagQualityCategory? Category(TagQualityCategory? category)
        {
            if (category == null) return null;
            if (_categories.TryGetValue(category, out var shared)) return shared;
            shared = new TagQualityCategory
            {
                Best = Str(category.Best),
                Latest = Str(category.Latest),
                Values = Strings(category.Values!)!,
                AllAgree = category.AllAgree,
                All = Strings(category.All)!,
                Shared = Strings(category.Shared)!,
                LatestAll = Strings(category.LatestAll)!,
                AllSetsAgree = category.AllSetsAgree,
            };
            _categories.Add(category, shared);
            return shared;
        }

        [return: NotNullIfNotNull(nameof(value))]
        private string? Str(string? value)
        {
            if (value == null) return null;
            ref var shared = ref CollectionsMarshal.GetValueRefOrAddDefault(_strings, value, out var exists);
            if (!exists) shared = value;
            return shared!;
        }

        /// <summary>
        /// The one array with this content (shared strings inside, null elements kept), created here and filled
        /// before it is shared: never an array that something else holds.
        /// </summary>
        [return: NotNullIfNotNull(nameof(values))]
        private string[]? Strings(string[]? values)
        {
            if (values == null) return null;
            if (values.Length == 0) return Array.Empty<string>();
            // A load gives every entry with the same list the same array: one of a few hundred, asked for again and again.
            ref var recent = ref _recent[RuntimeHelpers.GetHashCode(values) & (_recent.Length - 1)];
            if (ReferenceEquals(recent.From, values)) return recent.To!;
            if (!_arrays.TryGetValue(values, out var shared))
            {
                shared = new string[values.Length];
                for (var i = 0; i < values.Length; i++) shared[i] = Str(values[i]);
                _arrays.Add(shared, shared);
            }

            recent = (values, shared);
            return shared;
        }

        /// <summary>
        /// <see cref="Strings"/> for a contributor list, looked up by reference first. The full build gives every episode
        /// of a season the same array, and hashing and comparing it again for each episode made the pass quadratic in the
        /// season's length; this way a season costs one content lookup. A loaded snapshot's lists are interned before the
        /// pass, so they share arrays the same way.
        /// </summary>
        [return: NotNullIfNotNull(nameof(values))]
        private string[]? ContributorList(string[]? values)
        {
            if (values == null) return null;
            if (_contributorLists.TryGetValue(values, out var shared)) return shared;
            shared = Strings(values);
            _contributorLists.Add(values, shared);
            return shared;
        }

        /// <summary>Ordinal, order-sensitive content equality for arrays; null elements equal each other.</summary>
        private sealed class ContentComparer<T> : IEqualityComparer<T[]>
        {
            public static readonly ContentComparer<T> Instance = new();

            public bool Equals(T[]? a, T[]? b)
            {
                if (ReferenceEquals(a, b)) return true;
                if (a == null || b == null || a.Length != b.Length) return false;
                for (var i = 0; i < a.Length; i++)
                {
                    if (!EqualityComparer<T>.Default.Equals(a[i], b[i])) return false;
                }

                return true;
            }

            public int GetHashCode(T[] values)
            {
                var hash = new HashCode();
                hash.Add(values.Length);
                foreach (var value in values) hash.Add(value);
                return hash.ToHashCode();
            }
        }
    }
}
