using System;
using System.Collections.Generic;
using System.Runtime.CompilerServices;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags.Resolution;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

/// <summary>Builds container summaries from streams already loaded by the episode walk; never queries the library.</summary>
internal static class SeriesQualityAggregation
{
    // Streams are immutable cache facts shared by Series and Season. A weak memo
    // avoids repeating detection in both containers and in restricted-user reads.
    private sealed class Detected
    {
        public Detected(TagStreamData streams)
        {
            Labels = QualityTagRules.DetectNonAudio(streams);
            var videos = streams.Streams?.Where(stream => stream?.Type == "Video").ToList();
            // One video that the first version already described needs nothing more; a lone video
            // from another version (the first one unprobed) still speaks for the container.
            if (videos is not { Count: > 0 } || (videos.Count == 1 && Labels.Any(label => QualityTagRules.CategoryOf(label)
                is QualityTagRules.Resolution or QualityTagRules.DynamicRange or QualityTagRules.VideoCodec))) return;
            // Media versions are already flattened in StreamData. Each category
            // can select a different version without opening any media again.
            var candidates = videos.SelectMany(video => QualityTagRules.DetectNonAudio(new TagStreamData { Streams = new() { video } })).ToList();
            foreach (var key in new[] { QualityTagRules.Resolution, QualityTagRules.DynamicRange, QualityTagRules.VideoCodec })
            {
                Labels.RemoveAll(label => QualityTagRules.CategoryOf(label) == key);
                var best = candidates.Where(label => QualityTagRules.CategoryOf(label) == key).OrderBy(label => QualityTagRules.AggregationRank(label, key)).FirstOrDefault();
                if (best != null) Labels.Add(best);
            }
        }
        public List<string> Labels { get; }
    }
    private static readonly ConditionalWeakTable<TagStreamData, Detected> Detection = new();
    private static List<string> Labels(TagStreamData? streams) => streams == null ? new() : Detection.GetValue(streams, data => new(data)).Labels;

    /// <summary>The sound of one episode, in one vocabulary, and of every other one with the same tracks (<see cref="AudioKey"/>).</summary>
    private sealed class EpisodeAudio(TagStreamData? streams, bool legacy)
    {
        private readonly List<TagStreamQuality> _facts = QualityTagRules.DistinctFacts(streams, legacy);

        public (string? Best, List<string> All) For(string? language)
            => (streams == null ? null : QualityTagRules.DetectAggregationAudio(streams, language, legacy),
                QualityTagRules.DistinctValues(streams, _facts, QualityTagRules.AudioInfo, language));
    }

    /// <summary>
    /// Everything <see cref="EpisodeAudio"/> reads, compared by value. A season is mostly one release, so its episodes'
    /// sound is read once in each language instead of once per episode.
    /// </summary>
    private readonly struct AudioKey : IEquatable<AudioKey>
    {
        private readonly List<object?> _facts = new();
        private readonly int _hash;

        public AudioKey(TagStreamData? streams)
        {
            // Versions are told apart, but their ids are each file's own.
            var versions = new List<string?>();
            int Version(string? id)
            {
                var at = versions.IndexOf(id);
                if (at < 0) versions.Add(id);
                return at < 0 ? versions.Count - 1 : at;
            }

            foreach (var stream in streams?.Streams ?? new List<TagMediaStream>())
            {
                if (stream?.Type != "Audio") continue;
                _facts.AddRange([Version(stream.SourceId), stream.Language, stream.Codec, stream.Profile, stream.Title, stream.DisplayTitle, stream.ChannelLayout, stream.Channels, stream.Role]);
            }

            foreach (var quality in streams?.DistinctQualities ?? new List<TagStreamQuality>())
            {
                if (quality.Category == QualityTagRules.AudioInfo) _facts.AddRange([Version(quality.SourceId), quality.Label, quality.Language]);
            }

            _facts.Add(streams?.DistinctQualities == null);
            var hash = default(HashCode);
            foreach (var fact in _facts) hash.Add(fact);
            _hash = hash.ToHashCode();
        }

        public bool Equals(AudioKey other) => _hash == other._hash && _facts.SequenceEqual(other._facts);
        public override bool Equals(object? obj) => obj is AudioKey other && Equals(other);
        public override int GetHashCode() => _hash;
    }

    internal sealed record Episode(string Id, long? Aired, TagStreamData? Streams, string? Source = null, string? Edition = null);
    // Source is summarised across episodes too: Sonarr upgrades a season piecemeal (WEB, then BluRay, then REMUX).
    // Edition and special formats stay with the representative (or latest) episode.
    private static readonly string[] Categories = { QualityTagRules.Resolution, QualityTagRules.Source, QualityTagRules.DynamicRange, QualityTagRules.VideoCodec, QualityTagRules.AudioInfo };

    /// <summary>Normalize fixed policy values at settings and rendering boundaries.</summary>
    public static string Normalize(string? policy) => policy is "latest" or "best" or "shared" or "mixed" ? policy : "representative";

    /// <summary>Summarize all non-virtual members, including specials and unknown/unprobed values.</summary>
    public static TagQualitySummary Build(IReadOnlyList<Episode> episodes, long? now = null)
    {
        var boundary = now ?? DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        // Stable ties use scan order; a future premiere or missing air date is never "latest". An episode that has
        // not been probed describes nothing, so the newest probed aired episode is latest when there is one.
        var latest = -1;
        var latestProbed = -1;
        for (var i = 0; i < episodes.Count; i++)
        {
            if (episodes[i].Aired is not { } aired || aired > boundary) continue;
            if (latest < 0 || aired > episodes[latest].Aired) latest = i;
            if (episodes[i].Streams?.Streams?.Any(s => s?.Type is "Video" or "Audio") == true
                && (latestProbed < 0 || aired > episodes[latestProbed].Aired)) latestProbed = i;
        }
        if (latestProbed >= 0) latest = latestProbed;
        var labels = episodes.Select(e => Labels(e.Streams)).ToArray();
        // One per distinct sound, in the order they first appear: every fact below is the same as over all episodes.
        var sounds = episodes.GroupBy(e => new AudioKey(e.Streams)).Select(alike => alike.ToList()).ToList();
        var latestSound = latest < 0 ? -1 : sounds.FindIndex(alike => alike.Exists(episode => ReferenceEquals(episode, episodes[latest])));
        var audio = sounds.Select(alike => new EpisodeAudio(alike[0].Streams, legacy: false)).ToArray();
        var legacyAudio = sounds.Select(alike => new EpisodeAudio(alike[0].Streams, legacy: true)).ToArray();
        TagQualityCategory AudioFacts(EpisodeAudio[] tracks, string? language)
        {
            var heard = tracks.Select(track => track.For(language)).ToArray();
            return Summarize(heard.Select(sound => sound.Best).ToArray(), QualityTagRules.AudioInfo, latestSound, heard.Select(sound => sound.All).ToArray());
        }

        // An episode's sources: every version's naming fact (its best copy is its value), else the detected or
        // item-level one.
        var sourceSets = episodes.Select((e, i) =>
        {
            var versions = e.Streams?.Sources?.Select(source => source?.Source).OfType<string>().Distinct(StringComparer.Ordinal).ToList();
            if (versions is not { Count: > 0 } && (labels[i].FirstOrDefault(label => QualityTagRules.CategoryOf(label) == QualityTagRules.Source) ?? e.Source) is { } single)
                versions = new List<string> { single };
            return (versions ?? new List<string>()).OrderBy(source => QualityTagRules.AggregationRank(source, QualityTagRules.Source)).ThenBy(source => source, StringComparer.Ordinal).ToList();
        }).ToArray();
        var sources = sourceSets.Select(set => set.FirstOrDefault()).ToArray();
        var categories = Categories.ToDictionary(key => key, key => key == QualityTagRules.Source
            ? Summarize(sources, key, latest, sourceSets)
            : key == QualityTagRules.AudioInfo ? AudioFacts(audio, null)
            : Summarize(labels.Select(list => list.FirstOrDefault(label => QualityTagRules.CategoryOf(label) == key)).ToArray(), key, latest,
                episodes.Select(e => QualityTagRules.DistinctValues(e.Streams, key, null, allSources: true)).ToArray()));
        var languages = new HashSet<string>(StringComparer.Ordinal);
        foreach (var alike in sounds)
        {
            foreach (var stream in alike[0].Streams?.Streams ?? new List<TagMediaStream>())
            {
                if (stream?.Type != "Audio" || !LanguageFlagRules.Parse(stream.Language, out var parsed) || parsed.Base == null) continue;
                var code = LanguageFlagRules.CanonicalBase(parsed.Base)!;
                languages.Add(parsed.Region == null ? code : code + "-" + (parsed.Region == "uk" ? "gb" : parsed.Region));
                languages.Add(code);
            }
        }
        var legacyByLanguage = languages.OrderBy(l => l, StringComparer.Ordinal).ToDictionary(l => l, l => AudioFacts(legacyAudio, l), StringComparer.Ordinal);
        var legacyRegionFallback = new Dictionary<string, TagQualityCategory>(StringComparer.Ordinal);
        var audioByLanguage = languages.OrderBy(l => l, StringComparer.Ordinal).ToDictionary(l => l, l => AudioFacts(audio, l), StringComparer.Ordinal);
        var regionFallback = new Dictionary<string, TagQualityCategory>(StringComparer.Ordinal);
        foreach (var language in languages.Where(code => !code.Contains('-') && languages.Any(variant => variant.StartsWith(code + "-", StringComparison.Ordinal))).OrderBy(code => code, StringComparer.Ordinal))
        {
            regionFallback[language] = AudioFacts(audio, language + "-ZZ");
            legacyRegionFallback[language] = AudioFacts(legacyAudio, language + "-ZZ");
        }
        return new TagQualitySummary
        {
            NextPremiere = episodes.Select(e => e.Aired).Where(date => date > boundary).Min(),
            EpisodeCount = episodes.Count, Categories = categories, AudioByLanguage = audioByLanguage, AudioRegionFallback = regionFallback,
            LegacyAudio = AudioFacts(legacyAudio, null), LegacyAudioByLanguage = legacyByLanguage, LegacyAudioRegionFallback = legacyRegionFallback,
            // A version count describes the latest episode, never the series or season.
            LatestExtras = latest < 0 ? Array.Empty<string>() : QualityTagRules.Detect(episodes[latest].Streams, null, episodes[latest].Source, episodes[latest].Edition)
                .Where(label => !Categories.Contains(QualityTagRules.CategoryOf(label)) && !QualityTagRules.IsSingleItemFact(label)).ToArray(),
        };
    }

    private static TagQualityCategory Summarize(string?[] values, string category, int latest, List<string>[] sets) => new()
    {
        All = sets.SelectMany(set => set).Distinct(StringComparer.Ordinal).OrderBy(label => QualityTagRules.AggregationRank(label, category)).ThenBy(label => label, StringComparer.Ordinal).ToArray(),
        Shared = sets.Length == 0 ? Array.Empty<string>() : sets[0].Where(label => sets.All(set => set.Contains(label, StringComparer.Ordinal))).ToArray(),
        LatestAll = latest < 0 ? Array.Empty<string>() : sets[latest].ToArray(),
        AllSetsAgree = sets.Length > 0 && sets.All(set => set.SequenceEqual(sets[0])),
        Best = values.Where(value => value != null).OrderBy(value => QualityTagRules.AggregationRank(value!, category)).FirstOrDefault(),
        Latest = latest < 0 ? null : values[latest],
        Values = values.Distinct(StringComparer.Ordinal).Take(4).ToArray(),
        AllAgree = values.Length > 0 && values.All(value => value == values[0]),
    };

    /// <summary>Resolve the same category facts the web reads, with exact-region then base-language audio matching.</summary>
    public static IEnumerable<KeyValuePair<string, TagQualityCategory>> EffectiveCategories(TagQualitySummary summary, string? preferred, bool legacyAudio = false)
    {
        var byLanguage = legacyAudio ? summary.LegacyAudioByLanguage : summary.AudioByLanguage;
        var regionFallback = legacyAudio ? summary.LegacyAudioRegionFallback : summary.AudioRegionFallback;
        var audio = byLanguage.FirstOrDefault(pair => LanguageFlagRules.MatchesLanguage(pair.Key, preferred, true)).Value;
        if (audio == null && LanguageFlagRules.Parse(preferred, out var wanted) && wanted.Region != null)
            audio = regionFallback.FirstOrDefault(pair => LanguageFlagRules.MatchesLanguage(pair.Key, preferred, false)).Value;
        audio ??= byLanguage.FirstOrDefault(pair => LanguageFlagRules.MatchesLanguage(pair.Key, preferred, false)
            && LanguageFlagRules.Parse(pair.Key, out var tag) && tag.Region == null).Value;
        audio ??= legacyAudio ? summary.LegacyAudio : summary.Categories.GetValueOrDefault(QualityTagRules.AudioInfo);
        return summary.Categories.Select(pair => pair.Key == QualityTagRules.AudioInfo && audio != null ? new KeyValuePair<string, TagQualityCategory>(pair.Key, audio) : pair);
    }

    /// <summary>Apply a policy while retaining representative source/format tags, except latest uses its own.</summary>
    public static List<string> Resolve(TagCacheEntry entry, string policy, string? preferred, Func<string, bool>? shown = null, Func<string, bool>? all = null, bool legacyAudio = false)
    {
        var representative = QualityTagRules.ApplyDisplayModes(entry.StreamData, QualityTagRules.Detect(entry.StreamData, preferred, entry.Source, entry.Edition, legacyAudio), preferred, all, legacyAudio);
        // A version count would describe the representative episode, not the series or season.
        if (entry.Type is "Series" or "Season") representative.RemoveAll(QualityTagRules.IsSingleItemFact);
        if (entry.Type is not ("Series" or "Season") || entry.QualitySummary == null || Normalize(policy) == "representative") return representative;
        var summary = entry.QualitySummary;
        var result = policy == "latest" ? summary.LatestExtras.Where(label => !QualityTagRules.IsSingleItemFact(label)).ToList()
            : representative.Where(label => !Categories.Contains(QualityTagRules.CategoryOf(label))).ToList();
        var mixed = false;
        foreach (var pair in EffectiveCategories(summary, preferred, legacyAudio))
        {
            var category = pair.Value;
            if (all?.Invoke(pair.Key) == true)
            {
                result.AddRange(policy == "latest" ? category.LatestAll : policy == "shared" ? category.Shared : category.All);
                mixed |= !category.AllSetsAgree && (shown?.Invoke(pair.Key) ?? true);
                continue;
            }
            var value = policy == "latest" ? category.Latest : policy == "shared" && !category.AllAgree ? null : category.Best;
            if (value != null) result.Add(value);
            mixed |= !category.AllAgree && (shown?.Invoke(pair.Key) ?? true);
        }
        if (policy == "mixed" && summary.EpisodeCount > 1 && mixed) result.Add("Mixed");
        return result;
    }
}
