using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Serialization;

namespace Jellyfin.Plugin.JellyfinEnhanced.Configuration
{
    /// <summary>
    /// A document of one person that is read without what does not fit: a word where a number belongs gives that field its
    /// default, as if it were not there, and all the rest counts. An empty file is none. Without the mark one such value
    /// refuses the whole file, and that stays so where a default would show what somebody hid (Hidden Content, Spoiler
    /// Guard), would ask again for what they took off a list (the watchlist's memory), or would be a right or a limit.
    /// </summary>
    [AttributeUsage(AttributeTargets.Class)]
    internal sealed class KeepsWhatFitsAttribute : Attribute
    {
        internal static bool Marks(Type document) => IsDefined(document, typeof(KeepsWhatFitsAttribute), inherit: true);
    }

    /// <summary>
    /// A document that hides or guards. Moved aside like any other damaged file it would count as none, and everything would
    /// show: it stays where it is and is refused on every read, until it is repaired or its owner starts it anew.
    /// </summary>
    [AttributeUsage(AttributeTargets.Class)]
    internal sealed class StaysWhenDamagedAttribute : Attribute
    {
        internal static bool Marks(Type document) => IsDefined(document, typeof(StaysWhenDamagedAttribute), inherit: true);
    }

    [KeepsWhatFits]
    public class JellyfinEnhancedUserSettings
    {
        public bool AutoPauseEnabled { get; set; }
        public bool AutoResumeEnabled { get; set; }
        public bool AutoPipEnabled { get; set; }
        public bool LongPress2xEnabled { get; set; }
        public bool SubtitleSyncButtonEnabled { get; set; }
        public bool PipButtonEnabled { get; set; }
        public bool JumpBackButtonEnabled { get; set; }
        public bool PauseScreenEnabled { get; set; }
        public int PauseScreenDelaySeconds { get; set; } = 5;
        public bool AutoSkipIntro { get; set; }
        public bool AutoSkipOutro { get; set; }
        public bool AutoSkipRecap { get; set; }
        public bool AutoSkipPreview { get; set; }
        public bool AutoSkipCommercial { get; set; }
        public bool DisableCustomSubtitleStyles { get; set; }
        public int SelectedStylePresetIndex { get; set; }
        public int SelectedFontSizePresetIndex { get; set; }
        public int SelectedFontFamilyPresetIndex { get; set; }
        public int SelectedTextEffectPresetIndex { get; set; }
        public string CustomSubtitleTextColor { get; set; } = "#FFFFFFFF";
        public string CustomSubtitleBgColor { get; set; } = "#00000000";
        public bool UsingCustomColors { get; set; }
        public int SubtitleVerticalPosition { get; set; } = 85;
        public int SubtitleHorizontalPosition { get; set; } = 50;
        public bool RandomButtonEnabled { get; set; }
        public bool RandomUnwatchedOnly { get; set; }
        public bool RandomIncludeMovies { get; set; }
        public bool RandomIncludeShows { get; set; }
        public bool RandomScopeCurrentContainer { get; set; }
        public string RandomSourceId { get; set; } = "";
        public bool ShowWatchProgress { get; set; }
        public string WatchProgressMode { get; set; } = "percentage";
        public string WatchProgressTimeFormat { get; set; } = "hours";
        public bool ShowFileSizes { get; set; }
        public bool ShowItemBitrate { get; set; }
        /// <summary>Own request changes on the Requests tab, while the administrator offers the badge (#1182).</summary>
        public bool RequestsStatusBadgeEnabled { get; set; } = true;
        /// <summary>Which bitrate the details-page chip shows: "video" or "total".</summary>
        public string ItemBitrateMode { get; set; } = "video";
        public bool ShowAudioLanguages { get; set; }
        /// <summary>Native poster tags preference; null (never chosen) and true are on, false is off.</summary>
        public bool? UseNativePosterTags { get; set; }
        public bool QualityTagsEnabled { get; set; }
        public bool ShowResolutionTag { get; set; } = true;
        public bool ShowSourceTag { get; set; } = true;

        // Source and edition preferences.
        /// <summary>Show the edition quality category; absent values inherit the admin default.</summary>
        public bool? ShowEditionTag { get; set; }
        public bool? ShowRuntimeTag { get; set; }
        public bool? ShowVersionsTag { get; set; }
        public bool? ShowBitrateTag { get; set; }
        public bool? ShowAspectRatioTag { get; set; }
        public bool? ShowFrameRateTag { get; set; }
        /// <summary>Edition stack position after the six existing quality categories.</summary>
        public int? EditionTagOrder { get; set; }
        public int? RuntimeTagOrder { get; set; }
        public int? VersionsTagOrder { get; set; }
        public int? BitrateTagOrder { get; set; }
        public int? AspectRatioTagOrder { get; set; }
        public int? FrameRateTagOrder { get; set; }
        /// <summary>Allow CAM, TS, TC and SCR source tags; absent values inherit the admin default.</summary>
        public bool? ShowLowQualitySourceTag { get; set; }

        public bool ShowDynamicRangeTag { get; set; } = true;
        public bool ShowSpecialFormatTag { get; set; } = true;
        public bool ShowVideoCodecTag { get; set; } = true;
        public bool ShowAudioInfoTag { get; set; } = true;
        public int? ResolutionTagOrder { get; set; }
        public int? SourceTagOrder { get; set; }
        public int? DynamicRangeTagOrder { get; set; }
        public int? SpecialFormatTagOrder { get; set; }
        public int? VideoCodecTagOrder { get; set; }
        public int? AudioInfoTagOrder { get; set; }
        public bool GenreTagsEnabled { get; set; }
        public bool LanguageTagsEnabled { get; set; }
        public bool RatingTagsEnabled { get; set; }
        public bool AgeRatingTagsEnabled { get; set; }
        public bool LogoTagsEnabled { get; set; }
        public bool StatusTagsEnabled { get; set; }

        /// <summary>Opt-in Awards poster group; administrator also gates refresh work.</summary>
        public bool AwardsTagsEnabled { get; set; }
        /// <summary>Legacy corner fallback for Awards.</summary>
        public string AwardsTagsPosition { get; set; } = "top-left";
        // Custom tag group (the administrator's tag/collection rules).
        public bool CustomTagsEnabled { get; set; }
        public bool PeopleTagsEnabled { get; set; }
        public bool TagsHideOnHover { get; set; }
        public string QualityTagsPosition { get; set; } = "top-left";
        // Audio language the sound tag is judged by: "" = server default,
        // "auto" = the user's Jellyfin audio language, "none" = no preference,
        // otherwise an ISO 639 code.
        public string QualityTagsPreferredAudioLanguage { get; set; } = string.Empty;
        // Stream-derived quality display; nullable personal values follow the administrator.
        /// <summary>QualityAudioDisplayMode: highest or all distinct stream values.</summary>
        public string? QualityAudioDisplayMode { get; set; }
        /// <summary>QualityVideoCodecDisplayMode: highest or all distinct stream values.</summary>
        public string? QualityVideoCodecDisplayMode { get; set; }
        /// <summary>QualityHdrDisplayMode: highest or all distinct stream values.</summary>
        public string? QualityHdrDisplayMode { get; set; }
        /// <summary>QualityMinimumResolution: minimum resolution threshold.</summary>
        public string? QualityMinimumResolution { get; set; }
        /// <summary>QualityHideSdr: hide SDR in All mode.</summary>
        public bool? QualityHideSdr { get; set; }

        // Series/season quality aggregation. Null inherits the administrator's default.
        public string? SeriesQualityAggregation { get; set; }

        public string GenreTagsPosition { get; set; } = "top-right";
        public string LanguageTagsPosition { get; set; } = "bottom-left";
        public string RatingTagsPosition { get; set; } = "bottom-right";
        public bool RatingTagsOnMovies { get; set; } = true;
        public bool RatingTagsOnSeries { get; set; } = true;
        public bool RatingTagsOnSeasons { get; set; } = true;
        public bool RatingTagsOnEpisodes { get; set; } = true;
        public bool RatingTagsOnContinueWatching { get; set; } = true;
        public bool RatingTagsOnNextUp { get; set; } = true;
        public bool RatingTagsShowCommunity { get; set; } = true;
        public bool RatingTagsShowCritic { get; set; } = true;

        // Multi-source rating preferences. Null source list preserves legacy include switches.
        /// <summary>Enabled rating sources in display order; empty hides all source scores.</summary>
        public string[]? RatingTagsSources { get; set; }
        /// <summary>Minimum rating normalised to ten (zero shows every score).</summary>
        public double RatingTagsMinScore { get; set; } = 0;
        /// <summary>Colour rating text by score, below explicit Tag Styles.</summary>
        public bool RatingTagsColorByScore { get; set; } = false;
        // Language Tags display (see LanguageTagDisplay): which tracks the
        // group shows, flags or codes, and the Dual/Multi audio count badge.
        public bool LanguageTagsShowAudio { get; set; } = true;
        public bool LanguageTagsShowSubtitles { get; set; }
        public string LanguageTagsStyle { get; set; } = "flags";
        public string LanguageTagsCountBadge { get; set; } = "off";
        /// <summary>Personal ISO 639 language priorities; null follows the server, empty means no priorities.</summary>
        public string[]? LanguageTagsPriority { get; set; }
        /// <summary>Only show priority languages; null inherits the current administrator policy.</summary>
        public bool? LanguageTagsPriorityStrict { get; set; }
        public string AgeRatingTagsPosition { get; set; } = "bottom-right";
        public string LogoTagsPosition { get; set; } = "bottom-left";
        public string StatusTagsPosition { get; set; } = "top-right";
        public string CustomTagsPosition { get; set; } = "top-left";
        public bool StatusTagsJustAdded { get; set; } = true;
        public bool StatusTagsNewRelease { get; set; } = true;
        public bool StatusTagsTrending { get; set; } = true;
        // Status Tags schedule / milestone / series-status badge groups.
        public bool StatusTagsSchedule { get; set; } = true;
        public bool StatusTagsMilestones { get; set; } = true;
        public bool StatusTagsSeriesStatus { get; set; } = false;
        public bool StatusTagsScenes { get; set; } = false;
        // Leaving soon and the web-only direct-play warning families.
        public bool StatusTagsLeaving { get; set; } = false;
        public bool StatusTagsDirectPlay { get; set; } = false;
        // Poster tag layout (see TagLayoutRules). Version 0 marks a document
        // written before layouts existed: it keeps the corners layout, its
        // position settings above, arrival ordering and the original limits
        // until the user saves a layout setting, which writes version 1.
        public string TagLayout { get; set; } = "corners";
        public int TagLayoutSettingsVersion { get; set; }
        public TagLayoutProfiles? TagLayouts { get; set; }
        public List<string>? TagGroupOrder { get; set; }
        public TagGroupCaps? TagGroupCaps { get; set; }
        /// <summary>Personal "Where to show" switches per tag group; a null switch follows the administrator's default.</summary>
        public TagGroupScopes? TagGroupScopes { get; set; }
        public string TagLabelDensity { get; set; } = "full";

        /// <summary>Poster tag size: smaller, default, larger or largest; null inherits the administrator default.</summary>
        public string? TagScale { get; set; }

        /// <summary>Poster tag spacing: tight, default or roomy; null inherits the administrator default.</summary>
        public string? TagGap { get; set; }
        // How close corners-layout chips sit to the card edge (default 6px, tight 3px,
        // flush 0px); null follows the admin's default (normalized documents only).
        public string? TagEdgeSpacing { get; set; }
        /// <summary>Own opacity and size per tag kind (see TagKindLook); null follows the administrator's (normalized documents only).</summary>
        public List<TagKindLook>? TagKindLooks { get; set; }
        // Tag Styles preset this user picked (TagStyleKeys.Presets); null follows the
        // admin's preset. Only honoured while TagStylesAllowUserPreset is on.
        public string? TagStylePreset { get; set; }
        // Tag looks by rule and per-item lock (see TagLookValidation). Null
        // rules inherit the administrator's default rules (normalized
        // documents only); locks are this user's alone, keyed by item id.
        public List<TagLookRule>? TagLookRules { get; set; }
        public Dictionary<string, TagLayoutLock>? TagLayoutLocks { get; set; }
        // Per-shape tag looks (see TagShapeRules): landscape cards and list rows
        // can have their own layout, density, slots and caps. Null inherits the
        // administrator's (normalized documents only); a null shape uses the
        // default look.
        public TagShapeOverrides? TagShapeOverrides { get; set; }
        public bool ShowRatingInPlayer { get; set; } = true;
        public bool RemoveContinueWatchingEnabled { get; set; }
        public string LastOpenedTab { get; set; } = string.Empty;
        public bool ReviewsExpandedByDefault { get; set; }
        /// <summary>Whether the user last left the content warnings section (DoesTheDogDie) open; it starts closed.</summary>
        public bool ContentWarningsExpanded { get; set; }
        /// <summary>Last web date context, captured only when saving personal preferences; null uses JE language/server timezone.</summary>
        private string? _nativePosterDateLocale;
        private string? _nativePosterTimeZone;
        public string? NativePosterDateLocale { get => _nativePosterDateLocale; set => _nativePosterDateLocale = NativePosterDateContext.Locale(value); }
        public string? NativePosterTimeZone { get => _nativePosterTimeZone; set => _nativePosterTimeZone = NativePosterDateContext.TimeZone(value); }

        public string DisplayLanguage { get; set; } = string.Empty;
        public string CalendarDisplayMode { get; set; } = "list";
        public string CalendarDefaultViewMode { get; set; } = "agenda";

        // A file edited by hand can hold a null entry in a list or map, which makes the browser refuse the whole start answer.
        [System.Runtime.Serialization.OnDeserialized]
        private void WithoutNulls(System.Runtime.Serialization.StreamingContext context)
        {
            if (RatingTagsSources != null) RatingTagsSources = Array.FindAll(RatingTagsSources, source => source is not null);
            if (LanguageTagsPriority != null && Array.Exists(LanguageTagsPriority, language => language is null)) LanguageTagsPriority = null;
            TagGroupOrder?.RemoveAll(group => group is null);
            TagKindLooks?.RemoveAll(look => look is null);
            if (TagLayoutLocks != null)
                foreach (var key in TagLayoutLocks.Keys.Where(key => TagLayoutLocks[key] is null).ToArray()) TagLayoutLocks.Remove(key);
        }
    }

    // Per-user Spoiler Guard state. Stored in spoilerblur.json alongside
    // bookmarks.json / hidden-content.json. Each entry marks a series the user
    // has opted into Spoiler Guard for; the image filter blurs every UNWATCHED
    // episode of that series (both already-aired-but-not-watched, and unaired).
    public class SpoilerBlurSeriesEntry
    {
        public string SeriesId { get; set; } = string.Empty;
        // Display name captured at enable time so the management UI doesn't
        // need a separate library lookup per row. Updated opportunistically.
        public string SeriesName { get; set; } = string.Empty;
        // ISO 8601 timestamp.
        public string EnabledAt { get; set; } = string.Empty;
    }

    // Per-movie Spoiler Guard entry. Distinct from SpoilerBlurSeriesEntry
    // so the storage shape is explicit and the management UI can render
    // movies + series in separate sections without type-sniffing.
    public class SpoilerBlurMovieEntry
    {
        public string MovieId { get; set; } = string.Empty;
        public string MovieName { get; set; } = string.Empty;
        public string EnabledAt { get; set; } = string.Empty;
    }

    // Per-collection Spoiler Guard entry. Toggling Spoiler Guard on a collection
    // (BoxSet) is a SHORTCUT: it does NOT blur/strip the collection itself (its
    // name + art is the entry point the user clicked, like a Series). Instead
    // every member movie (via BoxSet LinkedChildren) is treated as directly
    // opted-in, so its Primary art blurs until Played and its DTO strips. A movie
    // can be in `Movies` directly AND inherited via a collection — the image/strip
    // pipelines OR these together (IsMovieInSpoilerScope).
    public class SpoilerBlurCollectionEntry
    {
        public string CollectionId { get; set; } = string.Empty;
        public string CollectionName { get; set; } = string.Empty;
        public string EnabledAt { get; set; } = string.Empty;
    }

    // Pre-acquisition spoiler intent: user subscribed to Spoiler Guard for a
    // TMDB id not (yet) in the library. Two sources: (a) auto-add on a Seerr
    // request via JE's /jellyseerr/request, gated by SpoilerAutoEnableOnSeerrRequest;
    // (b) manual add from the Seerr more-info modal, gated only by SpoilerBlurEnabled
    // (so a user can register intent even when another user already requested the
    // title and the Request button is disabled). Keyed "tv:{tmdbId}" or
    // "movie:{tmdbId}". On ItemAdded, SpoilerSeerrPendingPromoter matches by
    // ProviderIds.Tmdb, promotes it into Series/Movies, and removes this row.
    public class SpoilerBlurPendingEntry
    {
        public string MediaType { get; set; } = string.Empty;
        public string TmdbId { get; set; } = string.Empty;
        public string DisplayName { get; set; } = string.Empty;
        public string RequestedAt { get; set; } = string.Empty;
    }

    // Per-user opt-outs from individual admin strip categories. Each field
    // is nullable bool with semantics: null = inherit admin policy,
    // false = override to "don't hide this for me". true is recorded but
    // never enables a strip the admin disabled — the admin cap still wins.
    public class SpoilerBlurUserPrefs
    {
        // Pausing protection leaves the account's title list intact.
        public bool? Enabled { get; set; }
        public bool? AutoEnableOnFirstPlay { get; set; }
        public bool? HideEpisodeThumbnails { get; set; }

        internal bool ProtectOnFirstPlay(bool serverDefault)
            => Enabled != false && (AutoEnableOnFirstPlay ?? serverDefault);

        public bool? HideSeriesDescriptions { get; set; }
        public bool? HideEpisodeDescriptions { get; set; }
        public bool? HideTags { get; set; }
        public bool? HideChapterNames { get; set; }
        public bool? HideTaglines { get; set; }
        // Single opt-out covering both community and critic ratings.
        public bool? HideRatings { get; set; }
        public bool? HideAirDate { get; set; }
        public bool? ReplaceEpisodeTitles { get; set; }
        public bool? HideCast { get; set; }
        public bool? HideReviews { get; set; }
        // Trickplay seek previews (admin switch: SpoilerBlurTrickplay).
        // false = show this user the scrubbing thumbnails while seeking
        // through a protected unwatched episode/movie.
        public bool? HideTrickplay { get; set; }
        // Season posters of unstarted seasons (admin switch: SpoilerKeepSeasonPosters).
        // false = show this user those posters.
        public bool? HideSeasonPosters { get; set; }
        // Advanced per-category reveals (admin default: SpoilerAdvancedMode).
        // Unlike the per-field opt-outs above, `false` here is the STRICTER
        // choice: it opts this user out of the category reveals entirely,
        // restoring the uniform full strip. null = inherit the admin mode;
        // true is recorded but never enables the mode when the admin has it
        // off (the admin switch still gates everything).
        public bool? UseAdvancedCategories { get; set; }
        // Persist the in-dialog "Don't ask again for 15 minutes" snooze as a
        // permanent user choice instead of a session timer.
        public bool SkipDisableConfirm { get; set; }
    }

    [StaysWhenDamaged]
    public class UserSpoilerBlur
    {
        /// <summary>
        /// Only in what the page sends: a stored file that is damaged is to be started anew with what can still be read of
        /// it. The lists beside it do not count then. Never stored, and no answer has it.
        /// </summary>
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
        [System.Runtime.Serialization.IgnoreDataMember]
        public bool StartAnew { get; set; }

        // Keyed by series ID in N format (no dashes), case-insensitive — matches
        // UserHiddenContent. The setter re-wraps incoming dictionaries with
        // StringComparer.OrdinalIgnoreCase because System.Text.Json deserialization
        // silently drops the comparer (it builds a default-comparer Dictionary and
        // assigns to the setter), breaking case-insensitive lookups on any STJ read
        // path. Newtonsoft preserves the comparer, but we don't rely on that.
        private Dictionary<string, SpoilerBlurSeriesEntry> _series
            = new(StringComparer.OrdinalIgnoreCase);
        public Dictionary<string, SpoilerBlurSeriesEntry> Series
        {
            get => _series;
            set => _series = value == null
                ? new Dictionary<string, SpoilerBlurSeriesEntry>(StringComparer.OrdinalIgnoreCase)
                : new Dictionary<string, SpoilerBlurSeriesEntry>(value, StringComparer.OrdinalIgnoreCase);
        }

        // Movies opted into Spoiler Guard. Keyed like Series (N-format GUID,
        // case-insensitive). Files written before movie support deserialize with
        // an empty dict.
        private Dictionary<string, SpoilerBlurMovieEntry> _movies
            = new(StringComparer.OrdinalIgnoreCase);
        public Dictionary<string, SpoilerBlurMovieEntry> Movies
        {
            get => _movies;
            set => _movies = value == null
                ? new Dictionary<string, SpoilerBlurMovieEntry>(StringComparer.OrdinalIgnoreCase)
                : new Dictionary<string, SpoilerBlurMovieEntry>(value, StringComparer.OrdinalIgnoreCase);
        }

        // Collections (BoxSet) the user has opted into Spoiler Guard for.
        // Same N-format key, case-insensitive comparer.
        private Dictionary<string, SpoilerBlurCollectionEntry> _collections
            = new(StringComparer.OrdinalIgnoreCase);
        public Dictionary<string, SpoilerBlurCollectionEntry> Collections
        {
            get => _collections;
            set => _collections = value == null
                ? new Dictionary<string, SpoilerBlurCollectionEntry>(StringComparer.OrdinalIgnoreCase)
                : new Dictionary<string, SpoilerBlurCollectionEntry>(value, StringComparer.OrdinalIgnoreCase);
        }

        // Pre-acquisition pending entries keyed "tv:{tmdbId}" or
        // "movie:{tmdbId}". Promoted to Series/Movies by
        // SpoilerSeerrPendingPromoter on ItemAdded.
        private Dictionary<string, SpoilerBlurPendingEntry> _pendingTmdb
            = new(StringComparer.OrdinalIgnoreCase);
        public Dictionary<string, SpoilerBlurPendingEntry> PendingTmdb
        {
            get => _pendingTmdb;
            set => _pendingTmdb = value == null
                ? new Dictionary<string, SpoilerBlurPendingEntry>(StringComparer.OrdinalIgnoreCase)
                : new Dictionary<string, SpoilerBlurPendingEntry>(value, StringComparer.OrdinalIgnoreCase);
        }

        // Per-user override of admin strip policy. A fresh user state has an
        // empty Prefs object (all nullable bools = null), so unmigrated
        // spoilerblur.json files continue to honor admin policy unchanged.
        public SpoilerBlurUserPrefs Prefs { get; set; } = new SpoilerBlurUserPrefs();

        // Titles whose guard is still to come, for a state the resolver read. Not public, so it is never written.
        internal IArrivingGuards? Arriving { get; set; }
    }

    /// <summary>What a user's Spoiler Guard state says about titles whose guard is still to come (Shared/SpoilerGuard/ArrivingTitles.cs).</summary>
    internal interface IArrivingGuards
    {
        /// <summary>Gets a value indicating whether <see cref="MayGuard"/> is true for either kind.</summary>
        bool MayGuardAny { get; }

        /// <summary>
        /// Gets what was handed out for arriving titles, for a revision that covers it: it moves when one that counted as
        /// guarded stops to. Null while none ever did, so a user without guards has nothing to be told.
        /// </summary>
        string? Stamp { get; }

        /// <summary>Whether any title of the kind could count as guarded without an entry in the state.</summary>
        /// <param name="series">Series, or films.</param>
        /// <returns>False when the state alone answers.</returns>
        bool MayGuard(bool series);

        /// <summary>Whether a title without an entry in the state counts as guarded, because its guard is still to come.</summary>
        /// <param name="id">The series or film.</param>
        /// <param name="series">Which of the two it is.</param>
        /// <returns>True when it does, or when that could not be found out.</returns>
        bool Guards(Guid id, bool series);

        /// <summary>Whether a guarded title with this number has gone, and what is stored does not say yet what became of its guard.</summary>
        /// <param name="key">The number, as <see cref="UserSpoilerBlur.PendingTmdb"/> has it.</param>
        /// <returns>True while that is so.</returns>
        bool Guards(string key);
    }

    [KeepsWhatFits]
    public class UserShortcuts
    {
        public List<Shortcut> Shortcuts { get; set; } = new List<Shortcut>();

        // A file edited by hand can hold a null entry, which makes the browser refuse the whole start answer.
        [System.Runtime.Serialization.OnDeserialized]
        private void WithoutNulls(System.Runtime.Serialization.StreamingContext context)
            => Shortcuts?.RemoveAll(shortcut => shortcut is null);
    }

    [KeepsWhatFits]
    public class BookmarkItem
    {
        public string ItemId { get; set; } = string.Empty;
        public string TmdbId { get; set; } = string.Empty;
        public string TvdbId { get; set; } = string.Empty;
        public string MediaType { get; set; } = string.Empty;
        public string Name { get; set; } = string.Empty;
        public double Timestamp { get; set; }
        public string Label { get; set; } = string.Empty;
        public string CreatedAt { get; set; } = string.Empty;
        public string UpdatedAt { get; set; } = string.Empty;
        public string SyncedFrom { get; set; } = string.Empty;
        public int? SeasonNumber { get; set; }
        public int? EpisodeNumber { get; set; }
    }

    [KeepsWhatFits]
    public class UserBookmark
    {
        public Dictionary<string, BookmarkItem> Bookmarks { get; set; } = new Dictionary<string, BookmarkItem>();
    }

    [KeepsWhatFits]
    public class ElsewhereSettings
    {
        public string Region { get; set; } = string.Empty;
        public List<string> Regions { get; set; } = new List<string>();
        public List<string> Services { get; set; } = new List<string>();
        public bool SeasonProviders { get; set; } = true;

        // A file edited by hand can hold a null in a list. It names nothing, and the browser would refuse the whole start answer for it.
        [System.Runtime.Serialization.OnDeserialized]
        private void WithoutNulls(System.Runtime.Serialization.StreamingContext context)
        {
            Regions.RemoveAll(region => region is null);
            Services.RemoveAll(service => service is null);
        }
    }

    /// <summary>Per-user DoesTheDogDie trigger picks (topic ids), stored in ddd-triggers.json.</summary>
    [KeepsWhatFits]
    public class DddSettings
    {
        public List<int> Triggers { get; set; } = new List<int>();
    }

    /// <summary>The statuses a user last saw their own Seerr requests in, stored in requests-seen.json (#1182).</summary>
    public class RequestsSeen
    {
        /// <summary>The Seerr user the snapshot belongs to; 0 until the first one is taken.</summary>
        public int SeerrUserId { get; set; }
        /// <summary>Which Seerr the snapshot came from (address and key digest, see SeerrCaches.SourceOf); null for files written before this field existed.</summary>
        public string? Seerr { get; set; }
        /// <summary>Which database that Seerr had (see SeerrDatabases): the numbers are other requests in another one. Null when nobody said, and in files written before this field existed.</summary>
        public string? Database { get; set; }
        /// <summary>The latest change (Seerr's updatedAt, UTC) the snapshot includes; in a database without requests of theirs, the one from before.</summary>
        public System.DateTime? SeenUpTo { get; set; }
        /// <summary>Status by request id.</summary>
        public Dictionary<string, string> States { get; set; } = new Dictionary<string, string>();
        /// <summary>The snapshot of the database there was before this one, for when it is back. Only that one: it has none of its own.</summary>
        public RequestsSeen? Former { get; set; }
    }

    public class ProcessedWatchlistItem
    {
        public int TmdbId { get; set; }
        public string MediaType { get; set; } = string.Empty; // "movie" or "tv"
        public System.DateTime ProcessedAt { get; set; }
        /// <summary>
        /// Indicates how this item was processed:
        /// - "sync": Item was added to watchlist during a scheduled sync task
        /// - "monitor": Item was added automatically when media arrived in library
        /// - "existing": Item was already in watchlist when plugin checked it
        /// </summary>
        public string Source { get; set; } = string.Empty;
    }

    public class ProcessedWatchlistItems
    {
        public List<ProcessedWatchlistItem> Items { get; set; } = new List<ProcessedWatchlistItem>();

        /// <summary>Requested titles that go on the watchlist as soon as Jellyfin has given back what the person had of them, also after a restart.</summary>
        public List<WaitingWatchlistItem> Waiting { get; set; } = new List<WaitingWatchlistItem>();
    }

    public class WaitingWatchlistItem
    {
        /// <summary>The title in the library.</summary>
        public System.Guid ItemId { get; set; }
        public int TmdbId { get; set; }
        public string MediaType { get; set; } = string.Empty; // "movie" or "tv"
        /// <summary>Whether it goes on the watchlist also when they have seen it: the request is one of the newest.</summary>
        public bool Recent { get; set; }
    }

    /// <summary>
    /// Items that were on BOTH the user's Jellyfin and Seerr watchlists at the end of the last
    /// removal-sync pass, stored in watchlist-sync-state.json. An item in this list that is now
    /// missing from one side was removed there on purpose; an item on one side only that was
    /// never in this list is a pending addition, never a removal.
    /// </summary>
    public class WatchlistSyncState
    {
        public List<string> Synced { get; set; } = new List<string>(); // "movie:603" / "tv:1399"
        public System.DateTime? UpdatedAt { get; set; }

        /// <summary>
        /// The Seerr whose lists these were (a hash of its address and key), and the person's account there. A title missing
        /// from another one was not removed there. Null in a file from before this was kept: its titles count.
        /// </summary>
        public string? Seerr { get; set; }

        /// <summary>
        /// When that account was made, as Seerr said then. The accounts of a new database have the same numbers. Null when Seerr
        /// did not say, and in a file from before this was kept.
        /// </summary>
        public System.DateTime? AccountMadeAt { get; set; }
    }

    public class HiddenContentItem
    {
        public string ItemId { get; set; } = string.Empty;
        public string Name { get; set; } = string.Empty;
        public string Type { get; set; } = string.Empty;
        public string TmdbId { get; set; } = string.Empty;
        public string HiddenAt { get; set; } = string.Empty;
        public string PosterPath { get; set; } = string.Empty;
        public string SeriesId { get; set; } = string.Empty;
        public string SeriesName { get; set; } = string.Empty;
        public int? SeasonNumber { get; set; }
        public int? EpisodeNumber { get; set; }
        public string HideScope { get; set; } = "global";
    }

    public class HiddenContentSettings
    {
        public bool Enabled { get; set; } = true;
        public bool FilterLibrary { get; set; } = true;
        public bool FilterDiscovery { get; set; } = true;
        public bool FilterUpcoming { get; set; } = true;
        public bool FilterCalendar { get; set; } = true;
        public bool FilterSearch { get; set; } = false;
        public bool FilterRecommendations { get; set; } = true;
        public bool FilterRequests { get; set; } = true;
        public bool FilterNextUp { get; set; } = true;
        public bool FilterContinueWatching { get; set; } = true;
        public bool ShowHideButtons { get; set; } = true;
        public bool ShowHideConfirmation { get; set; } = true;
        public bool ShowButtonJellyseerr { get; set; } = true;
        public bool ShowButtonLibrary { get; set; } = false;
        public bool ShowButtonDetails { get; set; } = true;
        public bool ShowButtonCast { get; set; } = false;
        public bool ExperimentalHideCollections { get; set; } = false;
    }

    [StaysWhenDamaged]
    public class UserHiddenContent
    {
        /// <inheritdoc cref="UserSpoilerBlur.StartAnew"/>
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
        [System.Runtime.Serialization.IgnoreDataMember]
        public bool StartAnew { get; set; }

        public Dictionary<string, HiddenContentItem> Items { get; set; } = new Dictionary<string, HiddenContentItem>();
        public HiddenContentSettings Settings { get; set; } = new HiddenContentSettings();

        // A file edited by hand can hold a null entry, which makes the browser refuse the whole start answer.
        [System.Runtime.Serialization.OnDeserialized]
        private void WithoutNulls(System.Runtime.Serialization.StreamingContext context)
        {
            if (Items == null) return;
            foreach (var key in Items.Keys.Where(key => Items[key] is null).ToArray()) Items.Remove(key);
        }
    }

    /// <summary>
    /// A single user-written review for a TMDB item.
    /// </summary>
    public class UserReview
    {
        /// <summary>Jellyfin user ID in N format (no dashes).</summary>
        public string UserId { get; set; } = string.Empty;
        public string TmdbId { get; set; } = string.Empty;
        /// <summary>"movie" or "tv"</summary>
        public string MediaType { get; set; } = string.Empty;
        public string Content { get; set; } = string.Empty;
        /// <summary>Optional rating, 1–5 in 0.5 increments.</summary>
        public double? Rating { get; set; }
        public string CreatedAt { get; set; } = string.Empty;
        public string UpdatedAt { get; set; } = string.Empty;
    }

    /// <summary>
    /// Server-wide store of all user reviews, keyed by "{userIdN}:{mediaType}:{tmdbId}".
    /// Stored in a single shared file (reviews.json) at the plugin config root.
    /// </summary>
    public class AllReviewsStore
    {
        public Dictionary<string, UserReview> Reviews { get; set; } = new Dictionary<string, UserReview>();
    }

    /// <summary>
    /// A single "recently watched" or "recently favorited" activity record for
    /// the Activity Feed. One entry per (user, item, type). Re-watching bumps
    /// OccurredAt; favorites keep their timestamp until removed and re-added.
    /// </summary>
    public class ActivityEntry
    {
        /// <summary>Jellyfin user ID in N format (no dashes).</summary>
        public string UserId { get; set; } = string.Empty;
        /// <summary>Jellyfin item ID in N format (no dashes).</summary>
        public string ItemId { get; set; } = string.Empty;
        /// <summary>"Watched" or "Favorited".</summary>
        public string ActivityType { get; set; } = string.Empty;
        public string OccurredAt { get; set; } = string.Empty;
        /// <summary>
        /// Watched-only: whether this watch was ever played to completion.
        /// A "Watched" entry is first recorded once playback crosses the
        /// threshold in ActivityPlaybackConsumer (started, not necessarily
        /// finished); a later full watch upgrades this to true. Never
        /// downgraded once set -- a partial re-watch after finishing once
        /// shouldn't erase that it was completed.
        /// </summary>
        public bool Completed { get; set; }
        /// <summary>
        /// Watched-only: highest fraction (0.0-1.0) of the item's runtime
        /// ever observed played, across all sessions -- never downgraded, so
        /// a partial re-watch after a deeper watch doesn't roll this back.
        /// </summary>
        public double Progress { get; set; }
    }

    /// <summary>
    /// Server-wide store of watched/favorited activity, keyed by
    /// "{userIdN}:{itemIdN}:{activityType}". Stored in a single shared file
    /// (activity.json) at the plugin config root. Reviews are NOT duplicated
    /// here -- the Activity Feed reads those live from AllReviewsStore.
    /// </summary>
    public class AllActivityStore
    {
        public Dictionary<string, ActivityEntry> Entries { get; set; } = new Dictionary<string, ActivityEntry>();
    }
}
