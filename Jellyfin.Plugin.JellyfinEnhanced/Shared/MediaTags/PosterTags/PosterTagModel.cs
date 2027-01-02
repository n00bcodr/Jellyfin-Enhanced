using System.Collections.Generic;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags
{
    /// <summary>Card anchor for a tag group (four corners and five centre positions).</summary>
    public enum PosterTagCorner
    {
        TopLeft,
        TopRight,
        BottomLeft,
        BottomRight,
        TopCenter,
        BottomCenter,
        CenterLeft,
        CenterRight,
        Center,
    }

    /// <summary>
    /// Tag groups in the web's paint and stacking order: groups sharing a corner stack in this order,
    /// pushed away from the corner.
    /// </summary>
    public enum PosterTagGroup
    {
        Quality,
        Genre,
        Rating,
        AgeRating,
        Language,
        Awards,
        Status,
        Logos,
        Custom,
    }

    /// <summary>Rating chip source.</summary>
    public enum PosterRatingSource
    {
        /// <summary>Critic rating (Rotten Tomatoes style), value is a percentage.</summary>
        Critic,

        /// <summary>Community rating (TMDB/IMDb style star), value is out of 10.</summary>
        Community,

        /// <summary>Average of this server's user reviews (person_heart chip).</summary>
        UserReview,
        Imdb, Tmdb, RtCritic, RtAudience, Metacritic, Letterboxd, Trakt, MyAnimeList, MetacriticUser, RogerEbert, Mdblist,
    }

    /// <summary>One resolved tag. Carries meaning, not visuals; the renderer owns colours, icons and sizes.</summary>
    public abstract record PosterTag;

    /// <summary>
    /// A quality chip such as "4K", "HDR10", "Dolby Vision", "HEVC", "Atmos 7.1".
    /// <paramref name="Label"/> is the exact text the web shows; <paramref name="Category"/> is the web's
    /// quality category key (resolution, source, dynamicRange, specialFormat, videoCodec, audioInfo).
    /// <paramref name="Image"/> is the key (slug@version) of the administrator's image drawn instead of the text (#958).
    /// </summary>
    public sealed record QualityTag(string Label, string Category, string? DisplayText = null, string? Image = null) : PosterTag;

    /// <summary>A genre chip. <paramref name="Icon"/> is the Material Symbols glyph name the web uses.</summary>
    public sealed record GenreTag(string Genre, string Icon) : PosterTag;

    /// <summary>
    /// A language flag. <paramref name="FlagCode"/> is the flag-icons code (e.g. "gb", "es-ct") or
    /// "no-dialogue"; <paramref name="Partial"/> marks a language present on only some episodes.
    /// </summary>
    public sealed record LanguageTag(string FlagCode, string Language, bool Partial) : PosterTag
    {
        /// <summary>A subtitle chip, with a CC prefix.</summary>
        public bool Subtitle { get; init; }
        public bool Sdh { get; init; }
        /// <summary>Uppercase ISO code for Codes style; null for a flag.</summary>
        public string? Code { get; init; }
        /// <summary>Canonical displayed code for chip colour overrides; absent on flag images.</summary>
        [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
        public string? StyleLabel { get; init; }
        /// <summary>Dual/Multi audio count label (the style key), or null for a language chip.</summary>
        public string? CountBadge { get; init; }

        /// <summary>The count label as drawn, in the user's language (language_tags_dual / language_tags_multi).</summary>
        [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
        public string? CountBadgeText { get; init; }
    }

    /// <summary>
    /// A rating chip. <paramref name="Text"/> is the formatted value exactly as the web shows it
    /// ("83%", "7.5", "—"). <paramref name="Fresh"/> selects the fresh/rotten icon for critic ratings.
    /// </summary>
    public sealed record RatingTag(PosterRatingSource Source, string Text, bool Fresh, string? ScoreColor = null, bool Compact = false) : PosterTag
    {
        /// <summary>Stable source id, shared with web selectors and Tag Styles labels.</summary>
        public string SourceId => Source switch
        {
            PosterRatingSource.UserReview => "userReview", PosterRatingSource.RtCritic => "rtCritic",
            PosterRatingSource.RtAudience => "rtAudience", PosterRatingSource.MyAnimeList => "myAnimeList",
            PosterRatingSource.MetacriticUser => "metacriticUser",
            PosterRatingSource.RogerEbert => "rogerEbert", PosterRatingSource.Mdblist => "mdblist", _ => Source.ToString().ToLowerInvariant()
        };
        public bool IsSource => Source is not (PosterRatingSource.Community or PosterRatingSource.Critic or PosterRatingSource.UserReview);
    }

    /// <summary>An age rating badge. <paramref name="ColorKey"/> is the normalised key used by the web's rating colours.</summary>
    public sealed record AgeRatingTag(string Text, string ColorKey) : PosterTag;

    /// <summary>
    /// One chart/certification/winner chip, with a stable bundled logo id. <paramref name="Image"/> is the key of the
    /// administrator's image drawn instead of the logo and text.
    /// </summary>
    public sealed record AwardTag(string Id, string Text, string? Image = null) : PosterTag
    {
        /// <summary>The size of an image drawn large in the group's corner while there is room, in percent of the card's shorter side; 0 keeps it with the tags.</summary>
        public int Large { get; init; }
    }

    /// <summary>One localized status chip, styled with the web vocabulary's stable label key.</summary>
    public sealed record StatusTag(string Key, string Text, string StyleKey) : PosterTag;

    /// <summary>Renderer-generated omission count; uses the dedicated .je-tag-more style.</summary>
    internal sealed record OverflowTag(int Count) : PosterTag;
    /// <summary>
    /// A Logos chip: a streaming provider, network or studio. <paramref name="Logo"/> is the TMDB image
    /// path the logo proxy serves, or null for a name chip (which the renderer also draws when the
    /// image is not cached).
    /// </summary>
    public sealed record LogoTag(string Kind, string Name, string? Logo) : PosterTag
    {
        /// <summary>The Tag Styles label of the chip with its image: "provider" or "company".</summary>
        public string ImageStyle => Kind == "provider" ? "provider" : "company";
    }
    /// <summary>
    /// A Custom tag chip: the administrator's rule <paramref name="RuleId"/> drew <paramref name="Label"/>
    /// (also its Tag Styles label), with an optional genre-set <paramref name="Icon"/> before it.
    /// </summary>
    public sealed record CustomTag(string Label, string? Icon, string RuleId) : PosterTag;

    /// <summary>The tags of one group and where they go.</summary>
    public sealed record PosterTagGroupLayout(PosterTagGroup Group, PosterTagCorner Corner, IReadOnlyList<PosterTag> Tags);

    /// <summary>
    /// Everything the renderer needs to draw one poster's tags.
    /// <paramref name="TopRightOffset"/> mirrors the web rule that pushes top-right tags down when the card shows a
    /// played or unplayed-count indicator. <paramref name="Landscape"/> selects the landscape logical card width.
    /// </summary>
    public sealed record PosterTagLayout(IReadOnlyList<PosterTagGroupLayout> Groups, bool TopRightOffset, bool Landscape, TagStyleSet? Styles = null, bool Bands = false)
    {
        /// <summary>Validated size setting applied to the renderer's logical CSS metrics.</summary>
        public string TagScale { get; init; } = "default";

        /// <summary>Validated chip spacing applied to stacks and centre rows.</summary>
        public string TagGap { get; init; } = "default";

        /// <summary>
        /// Opacity and size per tag kind that differ from today's look (<c>PosterTagSettings.KindLooks</c>): a chip of
        /// such a kind is measured and drawn at that size and opacity; spacing follows <see cref="TagScale"/> and
        /// <see cref="TagGap"/>. Null or empty draws every chip as before.
        /// </summary>
        public IReadOnlyDictionary<string, Jellyfin.Plugin.JellyfinEnhanced.Configuration.TagKindLookValue>? KindLooks { get; init; }
        /// <summary>
        /// Distance (CSS px) of every anchor's chips from the card edges: the corners layout's edge spacing
        /// (6 by default, 3 tight, 0 flush; see <c>TagLayoutRules.EdgeSpacings</c>).
        /// </summary>
        public float EdgeInset { get; init; } = 6f;

        /// <summary>Whether several large award images stand side by side instead of one above the other.</summary>
        public bool AwardImageRow { get; init; }

        /// <summary>Known progress-bar height in logical CSS pixels; zero when the image caller has no overlay geometry.</summary>
        public float ProgressBarHeight { get; init; }

        /// <summary>True when nothing would be drawn.</summary>
        public bool IsEmpty
        {
            get
            {
                foreach (var group in Groups)
                {
                    if (group.Tags.Count > 0) return false;
                }

                return true;
            }
        }
    }
}
