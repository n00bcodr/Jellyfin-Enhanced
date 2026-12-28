using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags.Resolution;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags.Rendering;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using SkiaSharp;

namespace JE.Tests.Features.MediaTags;

public class TechnicalChipsTests
{
    private sealed record Fixture(string Name, long? Ticks, TagMediaStream Video, string[] Labels, string[] Compact);
    [Fact]
    public void SharedTechnicalFixturesHaveNativeFullAndCompactParity()
    {
        using var data = typeof(TechnicalChipsTests).Assembly.GetManifestResourceStream("TechnicalQuality.json")!;
        var fixtures = JsonSerializer.Deserialize<Fixture[]>(data, new JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;
        foreach (var row in fixtures)
        {
            var entry = new TagCacheEntry { Type = "Movie", StreamData = new() { RunTimeTicks = row.Ticks, Streams = [row.Video] } };
            foreach (var compact in new[] { false, true })
            {
                var settings = PosterTagSettings.FromSettingsJson(JsonSerializer.Serialize(new {
                    QualityTagsEnabled = true, ShowRuntimeTag = true, ShowAspectRatioTag = true, ShowFrameRateTag = true,
                    ShowResolutionTag = false, ShowVideoCodecTag = false, TagLayoutSettingsVersion = 1,
                    TagLayout = "bands", TagLabelDensity = compact ? "compact" : "full", TagGroupCaps = new { Quality = 0 },
                }), new PluginConfiguration());
                var layout = PosterTagResolver.Resolve(entry, settings, new("Movie", false, null, null, null), false);
                var tags = layout?.Groups.SelectMany(g => g.Tags).OfType<QualityTag>().Select(t => t.DisplayText ?? t.Label).ToArray() ?? [];
                Assert.Equal(compact ? row.Compact : row.Labels, tags);
            }
        }
    }

    [Fact]
    public void TechnicalDefaultsAreOffAndPageOrderValuesAreValidated()
    {
        var config = new PluginConfiguration();
        Assert.False(config.ShowRuntimeTag || config.ShowAspectRatioTag || config.ShowFrameRateTag || config.ShowBitrateTag || config.StatusTagsScenes);
        foreach (var field in new[] { "RuntimeTagOrder", "AspectRatioTagOrder", "FrameRateTagOrder", "BitrateTagOrder" })
        {
            Assert.True(MediaTagsPageFields.TryNormalize(field, 10, out _, out _));
            Assert.False(MediaTagsPageFields.TryNormalize(field, 0, out _, out _));
            Assert.False(MediaTagsPageFields.TryNormalize(field, 100, out _, out _));
        }
    }

    [Theory]
    [InlineData(12345678, "12.3 Mbps")]
    [InlineData(1000000, "1.0 Mbps")]
    [InlineData(640000, "640 kbps")]
    [InlineData(999, null)]
    [InlineData(0, null)]
    [InlineData(null, null)]
    public void BitrateChipShowsTheShownVersionsTotalBitrateAndNeverOnSeries(int? bitrate, string? expected)
    {
        var streamData = new TagStreamData
        {
            Streams = [new() { Type = "Video", SourceId = "first", Height = 1080, Codec = "h264" }],
            Sources = [new() { Id = "first", Bitrate = bitrate }, new() { Id = "second", Bitrate = 78000000 }],
        };
        string[] Chips(string type, bool shown)
        {
            var settings = PosterTagSettings.FromSettingsJson(JsonSerializer.Serialize(new { QualityTagsEnabled = true, ShowBitrateTag = shown }), new PluginConfiguration());
            var layout = PosterTagResolver.Resolve(new TagCacheEntry { Type = type, StreamData = streamData }, settings, new(type, false, null, null, null), false);
            return layout?.Groups.SelectMany(g => g.Tags).OfType<QualityTag>().Where(t => t.Category == "bitrate").Select(t => t.Label).ToArray() ?? [];
        }

        Assert.Equal(expected == null ? [] : new[] { expected }, Chips("Movie", true));
        Assert.Empty(Chips("Movie", false));
        Assert.Empty(Chips("Series", true));
    }

    // On the web every technical chip is white on dark grey (quality-data.ts, [data-je-quality-category]).
    [Fact]
    public void EveryTechnicalChipCanBeReadOnAWhitePoster()
    {
        var entry = new TagCacheEntry { Type = "Movie", StreamData = new()
        {
            RunTimeTicks = TimeSpan.FromMinutes(100).Ticks,
            Streams = [new() { Type = "Video", SourceId = "first", Codec = "h264", Width = 1920, Height = 1080, AspectRatio = "16:9", RealFrameRate = 24, AverageFrameRate = 24 }],
            Sources = [new() { Id = "first", Bitrate = 12345678 }, new() { Id = "second", Bitrate = 78000000 }],
        } };
        var settings = PosterTagSettings.FromSettingsJson(JsonSerializer.Serialize(new {
            QualityTagsEnabled = true, ShowRuntimeTag = true, ShowAspectRatioTag = true, ShowFrameRateTag = true, ShowVersionsTag = true, ShowBitrateTag = true,
            ShowResolutionTag = false, ShowVideoCodecTag = false, TagLayoutSettingsVersion = 1, TagGroupCaps = new { Quality = 0 },
        }), new PluginConfiguration());
        var layout = PosterTagResolver.Resolve(entry, settings, new("Movie", false, null, null, null), false)!;
        using var white = new SKBitmap(360, 540);
        white.Erase(SKColors.White);
        using var renderer = new PosterTagRenderer();
        using var poster = renderer.Render(white, layout)!;
        var plan = renderer.Plan(360, 540, layout);
        var group = Assert.Single(plan.Groups);
        var bare = new List<string>();
        foreach (var chip in group.Items)
        {
            // Above the letters, in the middle: rgba(55, 71, 79, 0.95) on white.
            var pixel = poster.GetPixel((int)((chip.X + (chip.Width / 2)) * plan.Scale), (int)((chip.Y + 2) * plan.Scale));
            if (Math.Abs(pixel.Red - 65) > 6 || Math.Abs(pixel.Green - 80) > 6 || Math.Abs(pixel.Blue - 88) > 6) bare.Add($"{chip.Text}: {pixel}");
        }

        Assert.Equal(["aspectRatio", "bitrate", "frameRate", "runtime", "versions"], group.Items.Select(i => ((QualityTag)i.Tag).Category).Order());
        Assert.Empty(bare);
    }

    [Theory]
    [InlineData(true, null, true)]
    [InlineData(false, "English SDH", true)]
    [InlineData(false, "English [CC]", true)]
    [InlineData(false, "CCCP", false)]
    public void HearingImpairedFlagOrWholeTitleTokenDetectsSdh(bool flag, string? title, bool expected) =>
        Assert.Equal(expected, SubtitleAccessibility.IsSdh(flag, title, null));

    [Fact]
    public void NativeSdhCodesAndFlagsDrawTheMarker()
    {
        foreach (var style in new[] { "flags", "codes" })
        {
            var entry = new TagCacheEntry { Type = "Movie", SubtitleLanguages = ["eng"], SdhSubtitleLanguages = ["en"] };
            var settings = PosterTagSettings.FromSettingsJson(JsonSerializer.Serialize(new { LanguageTagsEnabled = true, LanguageTagsShowSubtitles = true, LanguageTagsStyle = style }), new());
            var layout = PosterTagResolver.Resolve(entry, settings, new("Movie", false, null, null, null), false)!;
            Assert.True(Assert.IsType<LanguageTag>(Assert.Single(layout.Groups.Single().Tags)).Sdh);
            using var renderer = new PosterTagRenderer();
            Assert.StartsWith("SDH ", renderer.Plan(240, 360, layout).Groups.Single().Items.Single().Text);
        }
    }

    [Fact]
    public void NewFactsParticipateInCacheCloningAndEquality()
    {
        var entry = new TagCacheEntry { Scenes = new(true, false), SdhSubtitleLanguages = ["en"], StreamData = new() { RunTimeTicks = 1, Streams = [new() { Width = 1920, AspectRatio = "16:9", RealFrameRate = 24, AverageFrameRate = 24, IsInterlaced = false, IsHearingImpaired = true, Title = "SDH" }] } };
        Assert.True(TagCacheEntry.ContentEquals(entry, entry.Clone()));
        var clone = entry.Clone(); clone.Scenes = new(false, true); Assert.False(TagCacheEntry.ContentEquals(entry, clone));
        clone = entry.Clone(); clone.SdhSubtitleLanguages = ["fr"]; Assert.False(TagCacheEntry.ContentEquals(entry, clone));
        Assert.False(TagStreamData.ContentEquals(entry.StreamData, new() { RunTimeTicks = 2, Streams = entry.StreamData.Streams }));
        var stream = entry.StreamData.Streams[0];
        foreach (var property in new[] { "Width", "AspectRatio", "RealFrameRate", "AverageFrameRate", "IsInterlaced", "IsHearingImpaired", "Title" })
        {
            var copy = JsonSerializer.Deserialize<TagMediaStream>(JsonSerializer.Serialize(stream))!;
            typeof(TagMediaStream).GetProperty(property)!.SetValue(copy, null);
            Assert.False(TagMediaStream.ContentEquals(stream, copy));
        }
    }

    [Fact]
    public void KeywordMappingIsExactAndScenesRespectPriorityAndOptIn()
    {
        var facts = StatusTagsScenesService.Map("{\"keywords\":[{\"name\":\"aftercreditsstinger\"},{\"name\":\"duringcreditsstinger\"},{\"name\":\"unrelated\"}]}");
        Assert.Equal(new TagScenes(true, true), facts);
        Assert.Equal(new TagScenes(false, false), StatusTagsScenesService.Map("{\"keywords\":[{\"name\":\"notaftercreditsstinger\"}]}"));
        var entry = new TagCacheEntry { Type = "Movie", Scenes = facts };
        var context = new PosterStatusContext(DateTimeOffset.UtcNow);
        PosterTagSettings Settings(bool scenes) => PosterTagSettings.FromSettingsJson(JsonSerializer.Serialize(new { StatusTagsEnabled = true, StatusTagsScenes = scenes }), new());
        Assert.Null(StatusRules.Resolve(entry, Settings(false), context));
        Assert.Equal("post_credits", StatusRules.Resolve(entry, Settings(true), context)!.Key);
        entry.Scenes = new(false, true);
        Assert.Equal("mid_credits", StatusRules.Resolve(entry, Settings(true), context)!.Key);
        entry.DateCreated = context.Now.ToUnixTimeMilliseconds();
        Assert.Equal("just_added", StatusRules.Resolve(entry, Settings(true), context)!.Key);
    }
}
