using System;
using System.Globalization;
using SkiaSharp;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags.Rendering
{
    /// <summary>
    /// The web tags' CSS, evaluated for one logical card. Every length is in CSS px of a card
    /// <see cref="CardWidth"/> px wide (the container-query rules in tag-pipeline.js, ageratingtags.js and logotags.js);
    /// the renderer scales them to the image afterwards.
    /// </summary>
    internal readonly struct PosterTagCss
    {
        /// <summary>Logical card width of a portrait poster, in CSS px.</summary>
        public const float PortraitCardWidth = 180f;

        /// <summary>
        /// Logical card height of a landscape (thumb, episode still) card, in CSS px: a portrait poster's (2:3). Native
        /// apps show wide cards and posters in rows of one height, so equal logical heights give tags one physical size
        /// on both. The wide card is as wide as its aspect makes it (480 for 16:9); tags are still sized as on a poster
        /// (<see cref="PortraitCardWidth"/>).
        /// </summary>
        public const float LandscapeCardHeight = PortraitCardWidth * 1.5f;

        /// <summary>Gap the corner stacking leaves between containers sharing a corner (CORNER_STACK_GAP).</summary>
        public const float CornerStackGap = 4f;

        /// <summary>
        /// <c>margin-top: clamp(20px, 3vw, 30px)</c> for top-right containers when the card shows a played or count
        /// indicator; 30 at every desktop/TV viewport.
        /// </summary>
        public const float TopRightIndicatorOffset = 30f;

        /// <summary>Fixed size of the user-review <c>person_heart</c> icon (<c>font-size: 14px !important</c>).</summary>
        public const float UserReviewIconSize = 14f;

        /// <summary>customtags.js: the container's gap between Custom chips (px).</summary>
        public const float CustomGap = 3f;

        /// <summary>customtags.js: the icon's font size (em of the chip font).</summary>
        public const float CustomIconScale = 1.2f;

        /// <summary>customtags.js: the gap between icon and label (em of the chip font).</summary>
        public const float CustomIconGapEm = 0.3f;

        /// <summary>customtags.js: the chip's line height.</summary>
        public const float CustomLineHeight = 1.15f;

        /// <summary>Synthesised small caps: lowercase letters drawn as capitals at this fraction of the font size (rounded).</summary>
        public const float SmallCapsScale = 0.7f;

        // .je-tag-more scales with the host's tag scale, independently of responsive chip clamps.
        public float OverflowFontSize => 11f * Scale;
        public float OverflowPaddingV => 2f * Scale;
        public float OverflowPaddingH => 5f * Scale;
        public const float OverflowRadius = 3f;
        public float OverflowLineHeight => Lu(OverflowFontSize * 1.15f);

        public PosterTagCss(float cardWidth, string tagScale = "default", string tagGap = "default", float? sizingWidth = null)
            : this(cardWidth, sizingWidth ?? cardWidth, TagLayoutRules.ScaleFactor(tagScale), TagLayoutRules.GapFactor(tagGap))
        {
        }

        private PosterTagCss(float cardWidth, float sizingWidth, float scale, float gap)
        {
            CardWidth = cardWidth;
            SizingWidth = sizingWidth;
            Scale = scale;
            Gap = gap;
            StackGap = CornerStackGap * Scale * Gap;
            IndicatorOffset = TopRightIndicatorOffset * Scale;
            float cqw = SizingWidth / 100f;

            QualityFontSize = Clamp(9f, 6.6f * cqw, 13.6f) * Scale;
            QualityPaddingV = Clamp(0f, 0.6f * cqw, 2f) * Scale;
            QualityPaddingH = Clamp(4f, 4.2f * cqw, 10f) * Scale;
            LanguageCodePaddingH = Clamp(2f, 1.5f * cqw, 4f) * Scale;
            QualityRadius = Clamp(2f, 2.4f * cqw, 5f) * Scale;
            QualityGap = Clamp(1f, 1.8f * cqw, 4f) * Scale * Gap;

            GenreSize = Clamp(18f, 15f * cqw, 30f) * Scale;
            GenreGlyphSize = Clamp(11f, 9.5f * cqw, 20f) * Scale;
            GenreGap = Clamp(2f, 1.8f * cqw, 4f) * Scale * Gap;

            FlagWidth = Clamp(16f, 15f * cqw, 32f) * Scale;
            LanguageGap = Clamp(1f, 1.8f * cqw, 3f) * Scale * Gap;

            RatingGap = Clamp(2f, 1.8f * cqw, 3f) * Scale * Gap;
            ChipFontSize = Clamp(9f, 6.8f * cqw, 13f) * Scale;
            ChipPaddingV = Clamp(2f, 2f * cqw, 4f) * Scale;
            ChipPaddingH = Clamp(4f, 4.5f * cqw, 8f) * Scale;
            RatingInnerGap = Clamp(2f, 2.2f * cqw, 4f) * Scale;
            RatingIconSize = Clamp(9f, 7f * cqw, 14f) * Scale;

            LogoHeight = Clamp(18f, 13f * cqw, 28f) * Scale;
            LogoFontSize = Clamp(9f, 6.4f * cqw, 12f) * Scale;
        }

        /// <summary>These metrics with the size multiplied by <paramref name="factor"/> (a tag kind's own size); spacing unchanged.</summary>
        public PosterTagCss WithScale(float factor) => new PosterTagCss(CardWidth, SizingWidth, Scale * factor, Gap);

        public float CardWidth { get; }

        /// <summary>The card width that sizes the tags themselves (the web's container-query unit).</summary>
        public float SizingWidth { get; }

        public float Scale { get; }
        public float Gap { get; }
        public float StackGap { get; }
        public float IndicatorOffset { get; }

        public float QualityFontSize { get; }

        public float QualityPaddingV { get; }

        public float QualityPaddingH { get; }

        /// <summary>Tight padding for a two/three-letter audio language code.</summary>
        public float LanguageCodePaddingH { get; }

        /// <summary>Code-only chips keep the quality font with less horizontal padding.</summary>
        public float LanguagePaddingH(LanguageTag tag) => tag.Code is not null && tag.CountBadge is null && !tag.Subtitle ? LanguageCodePaddingH : QualityPaddingH;

        public float QualityRadius { get; }

        public float QualityGap { get; }

        /// <summary>Genre circle content size (border-box adds the 1px border on each side).</summary>
        public float GenreSize { get; }

        public float GenreGlyphSize { get; }

        public float GenreGap { get; }

        public float FlagWidth { get; }

        public float LanguageGap { get; }

        public float RatingGap { get; }

        /// <summary>Font size of rating chips and the age badge.</summary>
        public float ChipFontSize { get; }

        /// <summary>Vertical padding of rating chips and the age badge.</summary>
        public float ChipPaddingV { get; }

        /// <summary>Horizontal padding of rating chips and the age badge.</summary>
        public float ChipPaddingH { get; }

        public float RatingInnerGap { get; }

        /// <summary>Star glyph size and tomato box size.</summary>
        public float RatingIconSize { get; }

        /// <summary>Border-box height of a Logos chip (logotags.js <c>height: clamp(18px, 13cqw, 28px)</c>).</summary>
        public float LogoHeight { get; }

        /// <summary>Font size of a Logos name chip.</summary>
        public float LogoFontSize { get; }

        /// <summary>Gap between Logos chips (<c>gap: 4px</c>).</summary>
        public const float LogoGap = 4f;

        /// <summary>Widest logo image (<c>max-width: 72px</c>).</summary>
        public const float LogoMaxImageWidth = 72f;

        /// <summary>Vertical / horizontal padding of a Logos chip; provider logos use 2px all round.</summary>
        public const float LogoPaddingV = 3f;

        public const float LogoPaddingH = 6f;

        public const float LogoProviderPadding = 2f;

        private static float Clamp(float min, float value, float max) => Math.Max(min, Math.Min(max, value));

        /// <summary>
        /// Blink's LayoutUnit: lengths are truncated to 1/64 px when they enter layout. Matching it keeps chip boxes
        /// identical to the web's (e.g. 1.08px padding lays out as 1.078125px).
        /// </summary>
        public static float Lu(float value) => (float)(Math.Floor((value * 64.0) + 1e-6) / 64.0);

        /// <summary>Text runs enter layout rounded up to the next LayoutUnit.</summary>
        public static float LuCeil(float value) => (float)(Math.Ceiling((value * 64.0) - 1e-6) / 64.0);

        /// <summary>Skia's SkScalarRoundToInt (floor(x + 0.5)), used by Blink for hinted advances and metrics.</summary>
        public static float RoundHalfUp(float value) => MathF.Floor(value + 0.5f);
    }

    /// <summary>Parses the CSS colour syntax used by the tag styles (rgb[a](), #rgb[a], #rrggbb[aa], a few names).</summary>
    internal static class CssColor
    {
        /// <summary>Parses <paramref name="value"/>; returns <paramref name="fallback"/> when it is empty or unknown.</summary>
        public static SKColor Parse(string? value, SKColor fallback)
        {
            return TryParse(value, out var color) ? color : fallback;
        }

        public static bool TryParse(string? value, out SKColor color)
        {
            color = SKColors.Transparent;
            if (string.IsNullOrWhiteSpace(value))
            {
                return false;
            }

            var s = value.Trim().ToLowerInvariant();
            if (s.StartsWith('#'))
            {
                var hex = s.Substring(1);
                if (hex.Length is 3 or 4)
                {
                    hex = ExpandShortHex(hex);
                }

                if (hex.Length is not (6 or 8) || !uint.TryParse(hex, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var v))
                {
                    return false;
                }

                color = hex.Length == 6
                    ? new SKColor((byte)(v >> 16), (byte)(v >> 8), (byte)v)
                    : new SKColor((byte)(v >> 24), (byte)(v >> 16), (byte)(v >> 8), (byte)v);
                return true;
            }

            if (s.StartsWith("rgb", StringComparison.Ordinal))
            {
                int open = s.IndexOf('(');
                int close = s.LastIndexOf(')');
                if (open < 0 || close <= open)
                {
                    return false;
                }

                var parts = s.Substring(open + 1, close - open - 1).Split(new[] { ',', ' ', '/' }, StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length is not (3 or 4))
                {
                    return false;
                }

                Span<byte> c = stackalloc byte[3];
                for (int i = 0; i < 3; i++)
                {
                    if (!float.TryParse(parts[i], NumberStyles.Float, CultureInfo.InvariantCulture, out var f))
                    {
                        return false;
                    }

                    c[i] = (byte)Math.Clamp(MathF.Round(f), 0f, 255f);
                }

                float a = 1f;
                if (parts.Length == 4)
                {
                    var p = parts[3];
                    bool percent = p.EndsWith('%');
                    if (!float.TryParse(percent ? p.TrimEnd('%') : p, NumberStyles.Float, CultureInfo.InvariantCulture, out a))
                    {
                        return false;
                    }

                    if (percent)
                    {
                        a /= 100f;
                    }
                }

                color = new SKColor(c[0], c[1], c[2], AlphaByte(a));
                return true;
            }

            switch (s)
            {
                case "red": color = new SKColor(0xFF, 0x00, 0x00); return true;
                case "white": color = SKColors.White; return true;
                case "black": color = SKColors.Black; return true;
                case "transparent": color = SKColors.Transparent; return true;
                default: return false;
            }
        }

        /// <summary>CSS opacity / alpha (0..1) to an 8-bit alpha, rounding like Skia's float-to-byte conversion.</summary>
        public static byte AlphaByte(float alpha) => (byte)Math.Clamp(MathF.Round(Math.Clamp(alpha, 0f, 1f) * 255f), 0f, 255f);

        private static string ExpandShortHex(string hex)
        {
            Span<char> chars = stackalloc char[hex.Length * 2];
            for (int i = 0; i < hex.Length; i++)
            {
                chars[2 * i] = hex[i];
                chars[(2 * i) + 1] = hex[i];
            }

            return new string(chars);
        }
    }
}
