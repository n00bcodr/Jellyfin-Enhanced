using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using MediaBrowser.Model.Plugins;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Models;

namespace Jellyfin.Plugin.JellyfinEnhanced.Configuration
{
    public class Shortcut
    {
        public string Name { get; set; } = string.Empty;
        public string Key { get; set; } = string.Empty;
        public string Label { get; set; } = string.Empty;
        public string Category { get; set; } = string.Empty;
    }
    public class PluginConfiguration : BasePluginConfiguration
    {
        public PluginConfiguration()
        {
            // Jellyfin Enhanced Settings
            ToastDuration = 1500;
            HelpPanelAutocloseDelay = 15000;
            EnableCustomSplashScreen = false;

            // Request-time injection middleware (script + branding). Enabled
            // by default; the flags are kill-switches for troubleshooting.
            DisableScriptInjectionMiddleware = false;
            DisableBrandingMiddleware = false;

            // Maintenance Mode
            MaintenanceModeEnabled = false;
            MaintenanceModeMessage = "This server is currently undergoing maintenance. Please try again.";
            MaintenanceModeNotificationMessage = "Server undergoing maintenance.";
            MaintenanceModeAction = "disable_accounts";
            MaintenanceModeAffectedUsers = "all";
            MaintenanceModeDurationMinutes = 0;
            MaintenanceModeRemindOnPlayback = false;
            MaintenanceScheduleEnabled = false;
            MaintenanceScheduleStart = "00:00";
            MaintenanceScheduleEnd = "08:00";
            MaintenanceScheduleMessage = "The library is updating; slowdowns are normal. Time remaining: {countdown}";
            MaintenanceScheduleNotificationMessage = "The library is updating; slowdowns are normal.";
            MaintenanceScheduleAction = "none";
            SplashScreenImageUrl = "/web/assets/img/banner-light.png";
            DevMode = false;

            // Jellyfin Elsewhere Settings
            ElsewhereEnabled = true;
            TMDB_API_KEY = "";
            DEFAULT_REGION = "US";
            DEFAULT_PROVIDERS = "";
            IGNORE_PROVIDERS = "";
            ElsewhereSeasonProviders = true;
            ElsewhereUseSeerrRegion = false;
            ElsewhereCustomBrandingText = "";
            ElsewhereCustomBrandingImageUrl = "";

            ClearLocalStorageTimestamp = 0;
            ClearTranslationCacheTimestamp = 0;

            // Default User Settings
            AutoPauseEnabled = true;
            AutoResumeEnabled = false;
            AutoPipEnabled = false;
            AutoSkipIntro = false;
            AutoSkipOutro = false;
            AutoSkipRecap = false;
            AutoSkipPreview = false;
            AutoSkipCommercial = false;
            LongPress2xEnabled = false;
            SubtitleSyncButtonEnabled = false;
            PipButtonEnabled = false;
            JumpBackButtonEnabled = false;
            RandomButtonEnabled = true;
            RandomIncludeMovies = true;
            RandomIncludeShows = true;
            RandomUnwatchedOnly = false;
            RandomScopeCurrentContainer = false;
            ShowWatchProgress = false;
            WatchProgressDefaultMode = "percentage";
            WatchProgressTimeFormat = "hours";
            ShowFileSizes = false;
            ShowItemBitrate = false;
            RemoveContinueWatchingEnabled = false;
            ShowAudioLanguages = true;
            ShowReviews = false;
            ShowUserReviews = false;
            ShowAnilistReviews = false;
            ReviewTranslationEnabled = false;
            ReviewTranslationUrl = "";
            ReviewTranslationApiKey = "";
            ReviewsExpandedByDefault = false;
            HideReviewsFromHiddenUsers = true;
            HideReviewsFromDisabledUsers = true;
            MirrorReviewRatingsToJellyfin = false;
            ShowAwards = false;
            DoesTheDogDieEnabled = false;
            DoesTheDogDieApiKey = "";
            MdblistApiKey = "";
            MdblistRatingsEnabled = false;
            MdblistRatingsShowOnItemDetails = true;
            MdblistRatingsFetchEnabled = false;
            MdblistRatingsAutoSyncEnabled = false;
            MdblistRatingsOverwriteExisting = false;
            MdblistFetchReserve = 400;
            MdblistRatingsSources = "";
            MdblistRatingsSourceScales = "";
            MdblistRatingsScaleOnPosters = false;
            MdblistRatingsShowPercentSymbol = false;
            ShowReleaseDates = false;
            ShowUserRatingOnPosters = false;
            ShowUserRatingDash = true;
            PauseScreenEnabled = true;
            ShowPlaybackRatingBadge = false;
            QualityTagsEnabled = false;
            ShowResolutionTag = true;
            ShowSourceTag = true;

            // Source and edition defaults.
            ShowEditionTag = true;
            ShowRuntimeTag = false;
            ShowVersionsTag = false;
            ShowBitrateTag = false;
            ShowAspectRatioTag = false;
            ShowFrameRateTag = false;
            EditionTagOrder = 7;
            RuntimeTagOrder = 8;
            VersionsTagOrder = 11;
            BitrateTagOrder = 12;
            AspectRatioTagOrder = 9;
            FrameRateTagOrder = 10;
            ShowLowQualitySourceTag = false;

            ShowDynamicRangeTag = true;
            ShowSpecialFormatTag = true;
            ShowVideoCodecTag = true;
            ShowAudioInfoTag = true;
            ResolutionTagOrder = 1;
            SourceTagOrder = 2;
            DynamicRangeTagOrder = 3;
            SpecialFormatTagOrder = 4;
            VideoCodecTagOrder = 5;
            AudioInfoTagOrder = 6;
            GenreTagsEnabled = false;
            LanguageTagsEnabled = false;
            RatingTagsEnabled = false;
            AgeRatingTagsEnabled = false;
            LogoTagsEnabled = false;
            StatusTagsEnabled = false;
            PeopleTagsEnabled = false;
            NativePosterTagsEnabled = false;
            NativePosterTagsWebClientNames = string.Empty;
            TagStyleOverrides = string.Empty;
            TagStyleTarget = "both";
            TagStylePreset = "default";
            TagStyleApplyScope = "all";
            TagStylesAllowUserPreset = false;
            TagsCacheTtlDays = 30;
            DisableTagsOnSearchPage = false;
            TagsHideOnHover = false;
            TagCacheServerMode = true;
            EnableTagsLocalStorageFallback = false;
            QualityTagsPosition = "top-left";
            // Series/season quality aggregation default.
            SeriesQualityAggregation = "representative";
            QualityAudioDisplayMode = "highest";
            QualityVideoCodecDisplayMode = "highest";
            QualityHdrDisplayMode = "highest";
            QualityMinimumResolution = "off";
            QualityHideSdr = false;
            GenreTagsPosition = "top-right";
            LanguageTagsPosition = "bottom-left";
            LanguageTagsPriority = string.Empty;
            LanguageTagsPriorityStrict = false;
            LanguageTagsMergeRegions = false;
            QualityTagsPreferredAudioLanguage = string.Empty;
            QualityTagsAudioLanguageFromUser = false;
            RatingTagsPosition = "bottom-right";
            RatingTagsOnMovies = true;
            RatingTagsOnSeries = true;
            RatingTagsOnSeasons = true;
            RatingTagsOnEpisodes = true;
            RatingTagsOnContinueWatching = true;
            RatingTagsOnNextUp = true;
            RatingTagsShowCommunity = true;
            RatingTagsShowCritic = true;
            // Language Tags display defaults (today's look: audio flags, no badge).
            LanguageTagsShowAudio = true;
            LanguageTagsShowSubtitles = false;
            LanguageTagsStyle = "flags";
            LanguageTagsCountBadge = "off";
            AgeRatingTagsPosition = "bottom-right";
            LogoTagsPosition = "bottom-left";
            LogoTagsMovieMode = "provider";
            LogoTagsSeriesMode = "network";
            LogoTagsRegion = string.Empty;
            LogoTagsMaxLogos = 1;
            StatusTagsPosition = "top-right";
            StatusTagsJustAdded = true;
            StatusTagsNewRelease = true;
            StatusTagsTrending = true;
            // Status Tags schedule, milestone and series-status defaults.
            StatusTagsSchedule = true;
            StatusTagsMilestones = true;
            StatusTagsSeriesStatus = false;
            StatusTagsScenes = false;
            StatusTagsOnCollections = true;
            StatusTagsJustAddedDays = 7;
            StatusTagsNewReleaseDays = 30;
            StatusTagsLeaving = false;
            StatusTagsDirectPlay = false;
            LeavingSoonRefreshHours = 6;
            TagLayout = "corners";
            TagLayouts = null;
            TagGroupOrder = null;
            TagGroupCaps = null;
            TagGroupScopes = null;
            TagHiddenValues = null;
            TagTextOverrides = null;
            TagLabelDensity = "full";
            TagScale = "default";
            TagGap = "default";
            TagEdgeSpacing = "default";
            TagKindLooks = null;
            TagLookRules = null;
            TagLookItemOverrides = null;
            TagShapeOverrides = null;
            CustomTagsEnabled = false;
            CustomTagsPosition = "top-left";
            CustomTagRules = new List<CustomTagRule>();
            ShowRatingInPlayer = true;
            DisableAllShortcuts = false;
            DefaultSubtitleStyle = 0;
            DefaultSubtitleSize = 2;
            DefaultSubtitleFont = 0;
            DefaultSubtitleTextEffect = 0;
            DisableCustomSubtitleStyles = false;
            DefaultLanguage = string.Empty;
            Shortcuts = new List<Shortcut>
            {
                new Shortcut { Name = "OpenSearch", Key = "/", Label = "Open Search", Category = "Global" },
                new Shortcut { Name = "GoToHome", Key = "Shift+H", Label = "Go to Home", Category = "Global" },
                new Shortcut { Name = "GoToDashboard", Key = "D", Label = "Go to Dashboard", Category = "Global" },
                new Shortcut { Name = "QuickConnect", Key = "Q", Label = "Quick Connect", Category = "Global" },
                new Shortcut { Name = "PlayRandomItem", Key = "R", Label = "Play Random Item", Category = "Global" },
                new Shortcut { Name = "CycleAspectRatio", Key = "A", Label = "Cycle Aspect Ratio", Category = "Player" },
                new Shortcut { Name = "ShowPlaybackInfo", Key = "I", Label = "Show Playback Info", Category = "Player" },
                new Shortcut { Name = "SubtitleMenu", Key = "S", Label = "Subtitle Menu", Category = "Player" },
                new Shortcut { Name = "AudioMenu", Key = "", Label = "Audio Menu", Category = "Player" },
                new Shortcut { Name = "CycleSubtitleTracks", Key = "C", Label = "Cycle Subtitle Tracks", Category = "Player" },
                new Shortcut { Name = "TurnSubtitlesOff", Key = "", Label = "Turn Subtitles Off", Category = "Player" },
                new Shortcut { Name = "CycleAudioTracks", Key = "V", Label = "Cycle Audio Tracks", Category = "Player" },
                new Shortcut { Name = "IncreasePlaybackSpeed", Key = "+", Label = "Increase Playback Speed", Category = "Player" },
                new Shortcut { Name = "DecreasePlaybackSpeed", Key = "-", Label = "Decrease Playback Speed", Category = "Player" },
                new Shortcut { Name = "ResetPlaybackSpeed", Key = "R", Label = "Reset Playback Speed", Category = "Player" },
                new Shortcut { Name = "BookmarkCurrentTime", Key = "B", Label = "Bookmark Current Time", Category = "Player" },
                new Shortcut { Name = "OpenEpisodePreview", Key = "P", Label = "Open Episode Preview", Category = "Player" },
                new Shortcut { Name = "SkipIntroOutro", Key = "O", Label = "Skip Intro/Outro", Category = "Player" },
                new Shortcut { Name = "FrameStepBack", Key = ",", Label = "Step Back One Frame", Category = "Player" },
                new Shortcut { Name = "FrameStepForward", Key = ".", Label = "Step Forward One Frame", Category = "Player" },
                new Shortcut { Name = "DecreaseSubtitleOffset", Key = "[", Label = "Decrease Subtitle Offset", Category = "Player" },
                new Shortcut { Name = "IncreaseSubtitleOffset", Key = "]", Label = "Increase Subtitle Offset", Category = "Player" },
                new Shortcut { Name = "JumpToLastPosition", Key = "Z", Label = "Jump to Last Position", Category = "Player" },
                new Shortcut { Name = "SubtitleSync", Key = "Shift+S", Label = "Sync Subtitles", Category = "Player" },
                new Shortcut { Name = "JumpToPercentage", Key = "0-9", Label = "Jump to % of video", Category = "Player" }
            };

            // Seerr Search Settings
            JellyseerrEnabled = false;
            JellyseerrShowSearchResults = true;
            JellyseerrShowReportButton = false;
            JellyseerrShowIssueIndicator = false;
            JellyseerrEnable4KRequests = false;
            JellyseerrEnable4KTvRequests = false;
            JellyseerrShowAdvanced = false;
            JellyseerrSingleSeasonRequestOnly = false;
            JellyseerrShowQuotaInfo = true;
            JellyseerrShowSimilar = true;
            JellyseerrShowRecommended = true;
            JellyseerrShowRequestMoreOnSeries = true;
            JellyseerrShowNetworkDiscovery = true;
            JellyseerrFilterYear = true;
            JellyseerrFilterScore = true;
            JellyseerrFilterVotes = true;
            JellyseerrFilterRuntime = true;
            JellyseerrFilterGenres = true;
            JellyseerrFilterLanguage = true;
            JellyseerrFilterContentRating = true;
            JellyseerrFilterStreaming = true;
            JellyseerrFilterKeywords = true;
            JellyseerrFilterRole = true;
            JellyseerrShowGenreDiscovery = true;
            JellyseerrShowTagDiscovery = true;
            JellyseerrShowPersonDiscovery = true;
            JellyseerrShowCollectionDiscovery = true;
            JellyseerrShowDetailPageLink = true;
            JellyseerrShowDetailPageLinkAsText = false;
            ShowElsewhereOnJellyseerr = false;
            JellyseerrUseMoreInfoModal = true;
            JellyseerrAvailablePosterLinksToJellyfin = false;
            JellyseerrSearchExcludeLibraryItems = false;
            JellyseerrUrls = "";
            JellyseerrApiKey = "";
            JellyseerrUrlMappings = "";
            ShowCollectionsInSearch = true;
            JellyseerrDisableCache = false;
            JellyseerrResponseCacheTtlMinutes = 10;
            JellyseerrUserIdCacheTtlMinutes = 30;
            TriggerSeerrScanOnItemAdded = false;
            SeerrScanDebounceSeconds = 60;

            // Arr Links Settings
            ArrLinksEnabled = false;
            SonarrUrl = "";
            RadarrUrl = "";
            BazarrUrl = "";
            ShowArrLinksAsText = false;
            ArrLinksShowStatusSingle = false;
            SonarrUrlMappings = "";
            RadarrUrlMappings = "";
            BazarrUrlMappings = "";

            // Arr Search Settings
            ArrSearchEnabled = false;
            ArrSearchManageEnabled = false;

            // Multi-Instance Sonarr/Radarr Support
            SonarrInstances = "[]";
            RadarrInstances = "[]";

            // Shoko Settings (single-instance, like Jellyseerr — Shoko is one server per household)
            ShokoUrl = "";
            ShokoApiKey = "";
            ShokoUrlMappings = "";
            ShokoShowEpisodes = true;
            ShokoShowSpecials = false;
            ShokoShowCredits = false;
            ShokoShowTrailers = false;
            ShokoShowParodies = false;
            ShokoShowOther = false;

            // Arr Tags Sync Settings
            ArrTagsSyncEnabled = false;
            SonarrApiKey = "";
            RadarrApiKey = "";
            ArrTagsPrefix = "JE Arr Tag: ";
            ArrTagsClearOldTags = true;
            ArrTagsShowAsLinks = true;
            ArrTagsLinksFilter = "";
            ArrTagsLinksHideFilter = "";
            ArrTagsSyncFilter = "";

            // Audio Language Tags Sync Settings
            AudioLanguageTagSyncEnabled = false;
            AudioLanguageTagPrefix = "JE Language: ";
            AudioLanguageTagShowAsLinks = true;

            // Letterboxd Settings
            LetterboxdEnabled = false;
            ShowLetterboxdLinkAsText = false;

            // Metadata Icons (Druidblack)
            MetadataIconsEnabled = false;

            // Auto Season Request Settings
            AutoSeasonRequestEnabled = false;
            AutoSeasonRequestThresholdValue = 2; // Number of episodes remaining to trigger request
            AutoSeasonRequestRequireAllWatched = false; // Require all episodes in current season to be watched

            // Auto Movie Request Settings
            AutoMovieRequestEnabled = false;
            AutoMovieRequestTriggerType = "OnMinutesWatched"; // "OnStart", "OnMinutesWatched", or "Both"
            AutoMovieRequestMinutesWatched = 20; // Minutes to watch before triggering request
            AutoMovieRequestCheckReleaseDate = true; // Only request if movie is already released
            AutoMovieRequestQualityMode = "default"; // "default", "original", or "custom"
            AutoMovieRequestCustomServerId = -1; // Radarr server ID for "custom" mode (-1 = not set)
            AutoMovieRequestCustomProfileId = 0; // Quality profile ID for "custom" mode
            AutoMovieRequestCustomRootFolder = ""; // Root folder path for "custom" mode
            AutoMovieRequestFallbackOn4k = true; // When original mode finds a 4K profile, fall back to default instead
            AutoMovieRequestSkipIf4k = false; // Also skip a non-4K request when Seerr already has the movie in 4K

            // Auto Request Removal Settings
            AutoRequestRemovalEnabled = false; // Delete a Seerr request once its requester has watched it

            // Watchlist Settings
            AddRequestedMediaToWatchlist = false;
            SyncJellyseerrWatchlist = false;
            SyncJellyfinWatchlistToSeerr = false;
            PreventWatchlistReAddition = true;
            WatchlistRemovalSync = "jellyfin";
            WatchlistMemoryRetentionDays = 365;

            // Bookmarks Settings
            BookmarksEnabled = true;
            BookmarksUsePluginPages = false;
            BookmarksUseCustomTabs = false;
            BookmarksUseNativeTab = false;
            BookmarksAutoCreateCustomTab = false;
            BookmarksCustomTabJeOwned = false;

            // Icon Settings
            UseIcons = true;
            IconStyle = "emoji";

            // Extras Settings
            ColoredRatingsEnabled = false;
            ThemeSelectorEnabled = false;
            ColoredActivityIconsEnabled = false;
            PluginIconsEnabled = false;
            EnableLoginImage = false;
            CustomPluginLinks = "";
            ActiveStreamsEnabled = false;
            ActiveStreamsAllUsers = false;
            TrustedUsers = string.Empty;
            ActivityFeedEnabled = false;
            ActivityFeedShowWatched = true;
            ActivityFeedShowFavorited = true;
            ActivityFeedShowReviewed = true;
            ActivityFeedOwnOnlyForNonAdmins = false;
            ActivityFeedShowActiveStreams = true;
            ActivityFeedUsePluginPages = false;
            ActivityFeedUseCustomTabs = false;
            ActivityFeedUseNativeTab = false;
            ActivityFeedAutoCreateCustomTab = false;
            ActivityFeedCustomTabJeOwned = false;

            // Requests Page Settings (Sonarr/Radarr Queue Monitoring)
            DownloadsPageEnabled = false;
            DownloadsUsePluginPages = false;
            DownloadsUseCustomTabs = false;
            DownloadsUseNativeTab = false;
            DownloadsAutoCreateCustomTab = false;
            DownloadsCustomTabJeOwned = false;
            DownloadsPagePollingEnabled = true;
            DownloadsPollIntervalSeconds = 30;
            DownloadsPageShowIssues = false;
            ShowDownloadsInRequests = true;
            DownloadsFilterByUserRequests = true;
            DownloadsShowHistory = true;
            DownloadsHistoryAdminOnly = false;
            DownloadsTabBadgeEnabled = false;
            DownloadsTabBadgeAccent = false;
            DownloadsStatusBadgeEnabled = false;
            DownloadsStatusBadgeAccent = false;

            // Calendar Page Settings (Sonarr/Radarr Releases)
            CalendarPageEnabled = false;
            CalendarUsePluginPages = false;
            CalendarUseCustomTabs = false;
            CalendarUseNativeTab = false;
            CalendarAutoCreateCustomTab = false;
            CalendarCustomTabJeOwned = false;
            CalendarFirstDayOfWeek = "Monday";
            CalendarTimeFormat = "5pm/5:30pm";
            CalendarHighlightFavorites = false;
            CalendarHighlightWatchedSeries = false;
            CalendarFilterByLibraryAccess = true;
            CalendarShowOnlyRequested = false;
            CalendarForceOnlyRequested = false;

            // Recommendations Page Settings (Jellyseerr discover rows)
            RecommendationsPageEnabled = false;
            RecommendationsUsePluginPages = false;
            RecommendationsUseCustomTabs = false;
            RecommendationsUseNativeTab = false;
            RecommendationsAutoCreateCustomTab = false;
            RecommendationsCustomTabJeOwned = false;

            // Hidden Content Settings
            HiddenContentEnabled = false;
            HiddenContentUsePluginPages = false;
            HiddenContentUseCustomTabs = false;
            HiddenContentUseNativeTab = false;
            HiddenContentAutoCreateCustomTab = false;
            HiddenContentCustomTabJeOwned = false;
            // Admin cross-user view + management; on by default, admins can disable below.
            HiddenContentAdmin = true;

            // Catch Up page: off by default; the activity log is on once the page is enabled.
            CatchUpEnabled = false;
            CatchUpUsePluginPages = false;
            CatchUpUseNativeTab = false;
            CatchUpUseCustomTabs = false;
            CatchUpAutoCreateCustomTab = false;
            CatchUpCustomTabJeOwned = false;
            CatchUpLogEnabled = true;

            // Hidden Content per-user defaults — applied when a user's
            // hidden-content.json is created and via "Apply defaults to all users".
            HiddenContentDefaultEnabled = true;
            HiddenContentDefaultShowHideButtons = true;
            HiddenContentDefaultShowHideConfirmation = true;
            HiddenContentDefaultShowButtonJellyseerr = true;
            HiddenContentDefaultShowButtonLibrary = false;
            HiddenContentDefaultShowButtonDetails = true;
            HiddenContentDefaultShowButtonCast = false;
            HiddenContentDefaultFilterLibrary = true;
            HiddenContentDefaultFilterDiscovery = true;
            HiddenContentDefaultFilterSearch = false;
            HiddenContentDefaultFilterCalendar = true;
            HiddenContentDefaultFilterUpcoming = true;
            HiddenContentDefaultFilterRecommendations = true;
            HiddenContentDefaultFilterRequests = true;
            HiddenContentDefaultFilterNextUp = true;
            HiddenContentDefaultFilterContinueWatching = true;
            HiddenContentDefaultExperimentalHideCollections = false;

            // Spoiler Guard master switch. Defaults must match the property
            // initializers so XML upgrade paths land on the same value.
            SpoilerBlurEnabled = false;
            SpoilerBlurIntensity = 40;

            // Field-strip toggles default ON (strictest posture) and image mode
            // defaults to "hide" when the master switch is on; admins relax
            // individual toggles in the configPage's Spoiler Guard section.
            SpoilerStripOverview = true;
            SpoilerStripTags = true;
            SpoilerStripChapters = true;
            SpoilerStripTaglines = true;
            SpoilerStripRatings = true;
            SpoilerStripPremiereDate = true;
            SpoilerReplaceTitle = true;
            SpoilerStripCast = true;
            SpoilerStripCastMode = "GuestStars";
            SpoilerStripReviews = true;
            SpoilerBlurMode = "hide";
            SpoilerBlurArtwork = false;
            SpoilerAutoEnableOnFirstPlay = false;
            SpoilerAutoEnableOnSeerrRequest = false;
            SpoilerAutoEnableOnLibraryAdd = false;
            // Auto-enable scope defaults to "everything" so existing installs
            // keep today's first-play / Seerr-request behaviour unchanged.
            SpoilerAutoEnableSeries = true;
            SpoilerAutoEnableMovies = true;
            SpoilerAutoEnableLibraryIds = "";
            SpoilerKeepMoviePosters = true;
            SpoilerKeepSeasonPosters = false;
            SpoilerKeepEpisodeThumbnails = false;
            SpoilerBlurTrickplay = true;
            SpoilerOverviewPlaceholder = "Spoiler Guard activated";

            // Advanced per-category reveals. Off by default so existing
            // installs keep today's uniform strip. Category strip toggles
            // default to the strictest posture except the next-episode
            // title — the whole point of advanced mode (you should be able
            // to see WHAT you're about to watch, and nothing more).
            SpoilerAdvancedMode = false;
            SpoilerNextEpisodeStripTitle = false;
            SpoilerNextEpisodeStripOverview = true;
            SpoilerNextEpisodeStripRatings = true;
            SpoilerNextEpisodeStripImage = true;
            SpoilerCurrentSeasonStripTitle = true;
            SpoilerCurrentSeasonStripOverview = true;
            SpoilerCurrentSeasonStripRatings = true;

            // Usage Statistics (opt-in anonymous analytics). Off by default;
            // sub-categories default on so that when an admin opts in for the
            // first time, everything is shared unless they deliberately narrow
            // it down (see AnalyticsHasBeenConfigured / the config-page cascade).
            AnalyticsEnabled = false;
            AnalyticsShareFeatureFlags = true;
            AnalyticsShareUsageCounts = true;
            AnalyticsShareDataSizes = true;
            AnalyticsHasBeenConfigured = false;
            AnalyticsInstallId = string.Empty;
            AnalyticsInstallSecret = string.Empty;
            AnalyticsReportIntervalDays = 15;
            AnalyticsLastReportedAt = 0;
            AnalyticsLastPayloadJson = string.Empty;
            AnalyticsLastReportedPluginVersion = string.Empty;
            AnalyticsLastReportedJellyfinTarget = string.Empty;
            AnalyticsLastReportedJellyfinVersion = string.Empty;
            AnalyticsForbiddenSinceLastSuccess = 0;
        }

        // Maintenance Mode
        public bool MaintenanceModeEnabled { get; set; }
        /// <summary>Shown as a banner on the login page.</summary>
        public string MaintenanceModeMessage { get; set; } = string.Empty;
        /// <summary>Sent as a native Jellyfin broadcast to all active sessions.</summary>
        public string MaintenanceModeNotificationMessage { get; set; } = string.Empty;
        /// <summary>"none" | "disable_accounts" | "disable_remote" | "both"</summary>
        [AnalyticsInclude]
        public string MaintenanceModeAction { get; set; } = "disable_accounts";
        /// <summary>
        /// "all" or a JSON array of user ID strings. Deliberately NOT
        /// [AnalyticsInclude]: the raw value can hold real Jellyfin user
        /// GUIDs, so analytics shares only a derived "all"/"selected" — see
        /// AnalyticsReportingService.GetStringSettings.
        /// </summary>
        public string MaintenanceModeAffectedUsers { get; set; } = "all";
        /// <summary>Manual mode auto-disables after this many minutes; 0 = until turned off.</summary>
        public int MaintenanceModeDurationMinutes { get; set; }
        /// <summary>Re-send the notification (with time remaining) to affected users on every playback start.</summary>
        public bool MaintenanceModeRemindOnPlayback { get; set; }
        /// <summary>Daily window that turns maintenance mode on/off automatically (MaintenanceScheduleService).</summary>
        public bool MaintenanceScheduleEnabled { get; set; }
        /// <summary>"HH:mm", server local time.</summary>
        public string MaintenanceScheduleStart { get; set; } = "00:00";
        /// <summary>"HH:mm", server local time; earlier than the start means the window crosses midnight.</summary>
        public string MaintenanceScheduleEnd { get; set; } = "08:00";
        /// <summary>Banner message used while a scheduled window is active.</summary>
        public string MaintenanceScheduleMessage { get; set; } = string.Empty;
        /// <summary>Popup sent to active sessions when a scheduled window starts.</summary>
        public string MaintenanceScheduleNotificationMessage { get; set; } = string.Empty;
        /// <summary>"none" | "disable_accounts" | "disable_remote" | "both", applied during the scheduled window.</summary>
        [AnalyticsInclude]
        public string MaintenanceScheduleAction { get; set; } = "none";

        // Jellyfin Enhanced Settings
        public int ToastDuration { get; set; }
        public int HelpPanelAutocloseDelay { get; set; }
        public bool EnableCustomSplashScreen { get; set; }
        public string SplashScreenImageUrl { get; set; }
        public bool DevMode { get; set; }

        // Kill-switch for the request-time <script> injection middleware
        // (ScriptInjectionStartupFilter). When true, the middleware no-ops and the
        // plugin falls back to the legacy on-disk index.html rewrite. Default false.
        [AnalyticsExclude]
        public bool DisableScriptInjectionMiddleware { get; set; }

        // Kill-switch for the request-time branding-asset middleware
        // (BrandingAssetStartupFilter). When true, custom logo/banner/favicon images
        // are not served and jellyfin-web's stock assets are used. Default false.
        [AnalyticsExclude]
        public bool DisableBrandingMiddleware { get; set; }

        // Jellyfin Elsewhere Settings
        public bool ElsewhereEnabled { get; set; }
        public string TMDB_API_KEY { get; set; }
        public string DEFAULT_REGION { get; set; }
        public string DEFAULT_PROVIDERS { get; set; }
        public string IGNORE_PROVIDERS { get; set; }
        public bool ElsewhereSeasonProviders { get; set; }
        public bool ElsewhereUseSeerrRegion { get; set; }
        public string ElsewhereCustomBrandingText { get; set; }
        public string ElsewhereCustomBrandingImageUrl { get; set; }
        public long ClearLocalStorageTimestamp { get; set; }
        public long ClearTranslationCacheTimestamp { get; set; }

        /// <summary>
        /// The <see cref="ClearTranslationCacheTimestamp"/> of <see cref="StandIn"/>. Who reads all settings then, and sends them
        /// back later, sends it too.
        /// </summary>
        internal const long InPlaceOfTheStored = -1;

        /// <summary>Whether these are not the administrator's settings: what those say is unknown.</summary>
        internal bool IsStandIn => ClearTranslationCacheTimestamp == InPlaceOfTheStored;

        /// <summary>
        /// The settings in force while the stored ones cannot be read. Unknown is not "off": whatever protects is on, as strict as
        /// it can be, for the titles somebody has hidden or guards. Everything else is JE's default, by which nothing is shown to
        /// others, asked for or sent. Work that would keep or undo something by them asks for <see cref="IsStandIn"/> and waits.
        /// </summary>
        /// <returns>Settings that are never stored.</returns>
        internal static PluginConfiguration StandIn() => new()
        {
            ClearTranslationCacheTimestamp = InPlaceOfTheStored,
            HiddenContentEnabled = true,
            HiddenContentAdmin = false,
            SpoilerBlurEnabled = true,
            SpoilerBlurArtwork = true,
            SpoilerKeepMoviePosters = false,
            SpoilerStripCastMode = "All",
            SpoilerAutoEnableOnLibraryAdd = true,
            TagCacheServerMode = false, // The stored cache is neither read, made nor dropped.
        };

        // Default User Settings
        public bool AutoPauseEnabled { get; set; }
        public bool AutoResumeEnabled { get; set; }
        public bool AutoPipEnabled { get; set; }
        public bool AutoSkipIntro { get; set; }
        public bool AutoSkipOutro { get; set; }
        public bool AutoSkipRecap { get; set; }
        public bool AutoSkipPreview { get; set; }
        public bool AutoSkipCommercial { get; set; }
        public bool LongPress2xEnabled { get; set; }

        /// <summary>Default for the player's Subtitle Sync button (lists the subtitle lines to sync to, search or jump to).</summary>
        public bool SubtitleSyncButtonEnabled { get; set; }

        /// <summary>Defaults for the player's Picture-in-Picture and Jump to Last Position buttons.</summary>
        public bool PipButtonEnabled { get; set; }
        public bool JumpBackButtonEnabled { get; set; }
        public bool RandomButtonEnabled { get; set; }
        public bool RandomIncludeMovies { get; set; }
        public bool RandomIncludeShows { get; set; }
        public bool RandomUnwatchedOnly { get; set; }
        public bool RandomScopeCurrentContainer { get; set; }
        public bool ShowWatchProgress { get; set; }
        public string WatchProgressDefaultMode { get; set; }
        public string WatchProgressTimeFormat { get; set; }
        public bool ShowFileSizes { get; set; }
        public bool ShowItemBitrate { get; set; }
        public bool RemoveContinueWatchingEnabled { get; set; }
        public bool ShowAudioLanguages { get; set; }
        public bool ShowReviews { get; set; }
        public bool ShowUserReviews { get; set; }
        public bool ShowAnilistReviews { get; set; }
        public bool ReviewTranslationEnabled { get; set; }
        public string ReviewTranslationUrl { get; set; }
        public string ReviewTranslationApiKey { get; set; }
        public bool ReviewsExpandedByDefault { get; set; }
        public bool HideReviewsFromHiddenUsers { get; set; } = true;
        public bool HideReviewsFromDisabledUsers { get; set; } = true;
        /// <summary>When a user saves a review with a star rating, also write that
        /// rating to Jellyfin's own per-user rating for the matching library item
        /// (1-5 stars scaled to Jellyfin's 0-10). Off by default: it lets other
        /// tools that read Jellyfin user data (scrobblers, Letterboxd/Trakt syncs)
        /// see ratings given here, at the cost of overwriting a rating set elsewhere.
        /// Deleting a review, or removing its stars, clears the Jellyfin rating only
        /// when it still equals the mirrored value. Only whole movies and series
        /// are touched (season/episode reviews have no reliable TMDB-keyed item).</summary>
        public bool MirrorReviewRatingsToJellyfin { get; set; }
        public bool ShowAwards { get; set; }
        /// <summary>Shows a content-warnings section (DoesTheDogDie votes) on item-details pages.</summary>
        public bool DoesTheDogDieEnabled { get; set; }
        /// <summary>DoesTheDogDie API key. Server-side only, never sent to clients.</summary>
        public string DoesTheDogDieApiKey { get; set; } = string.Empty;
        /// <summary>MDBList API key (mdblist.com). Never exposed to clients;
        /// see GetPublicConfig()'s MdblistEnabled boolean. Used server-side
        /// only, by MdblistService.</summary>
        public string MdblistApiKey { get; set; } = string.Empty;
        /// <summary>Master toggle for the MDBList ratings feature (item-details display + sync task).</summary>
        public bool MdblistRatingsEnabled { get; set; }
        /// <summary>Shows an MDBList ratings row on item-details pages.</summary>
        public bool MdblistRatingsShowOnItemDetails { get; set; } = true;
        /// <summary>Gates MdblistRatingsFetchTask, the task that actually talks to
        /// MDBList and keeps mdblist-ratings.json fresh. Off by default so enabling
        /// the feature only turns on the display (which still lazily fetches
        /// on-demand per item view), not a background library-wide crawl, until
        /// explicitly opted into.</summary>
        public bool MdblistRatingsFetchEnabled { get; set; }
        /// <summary>Gates MdblistRatingsSyncTask writing CommunityRating/CriticRating
        /// back to items from whatever's already cached. This task makes no MDBList
        /// API calls itself, so it's independent of MdblistRatingsFetchEnabled, though
        /// it has nothing to sync from until the fetch task, or an item-details page
        /// view, has populated the cache for a given title.</summary>
        public bool MdblistRatingsAutoSyncEnabled { get; set; }
        /// <summary>Off (default): the sync task only FILLS a CommunityRating/CriticRating
        /// that's currently empty, and skips an item entirely once both are set,
        /// so once populated (by MDBList or any other provider/manual edit), that
        /// item is never revisited. On: every item is reconsidered on every run and
        /// its rating(s) are always set to whatever MDBList currently reports,
        /// replacing an existing value. This is what makes the rating actually
        /// stay current over time, at the cost of losing any provider- or
        /// admin-set value MDBList disagrees with.</summary>
        public bool MdblistRatingsOverwriteExisting { get; set; }
        /// <summary>Source the sync task writes to CommunityRating (0-10).</summary>
        public string MdblistCommunityRatingSource { get; set; } = "tmdb";
        /// <summary>Source the sync task writes to CriticRating (0-100).</summary>
        public string MdblistCriticRatingSource { get; set; } = "tomatoes";
        /// <summary>Used when the main source has no score for a title. Empty = none.</summary>
        public string MdblistCommunityRatingFallbackSource { get; set; } = string.Empty;
        public string MdblistCriticRatingFallbackSource { get; set; } = string.Empty;
        /// <summary>MdblistRatingsFetchTask stops for the day once the account's
        /// LIVE remaining quota (from MDBList's own GET /user endpoint, see
        /// MdblistService.GetAccountStatusAsync) drops to this floor, reserving
        /// the rest for live item-details page lookups so a large fetch run
        /// can't exhaust the whole day's quota.</summary>
        public int MdblistFetchReserve { get; set; } = 400;
        /// <summary>Comma-separated MDBList source keys (tmdb, tomatoes, popcorn,
        /// imdb, trakt, metacritic, metacriticuser, letterboxd, rogerebert,
        /// myanimelist, master) controlling which ratings show on the item-details
        /// row, and in what order. Empty (default) shows every source MDBList has
        /// data for, in the built-in priority order.</summary>
        public string MdblistRatingsSources { get; set; } = string.Empty;
        /// <summary>Per-source overrides of <see cref="MdblistRatingsScale"/>: comma-separated "source:scale"
        /// pairs, scale "100", "10" or "5" (for example "imdb:10,trakt:5"). Unlisted sources follow it.</summary>
        public string MdblistRatingsSourceScales { get; set; } = string.Empty;
        /// <summary>When true, poster rating tags write MDBList sources with the scale and % settings of the
        /// item-details row. Off (default) keeps each poster source's own format.</summary>
        public bool MdblistRatingsScaleOnPosters { get; set; }
        /// <summary>Appends "%" after each rating badge's number on the item-details row.</summary>
        public bool MdblistRatingsShowPercentSymbol { get; set; }
        /// <summary>Scale of the numbers on the item-details ratings row: "100" (MDBList's own score, default), "10", "5" or "source" (each site's own scale). Unknown values read as "100".</summary>
        public string MdblistRatingsScale { get; set; } = "100";
        public bool ShowReleaseDates { get; set; }
        public bool ShowUserRatingOnPosters { get; set; } = false;
        /// <summary>
        /// When true (default), shows a "—" on poster cards for items the user hasn't rated yet.
        /// When false, the person_heart chip is hidden entirely for unrated items.
        /// </summary>
        public bool ShowUserRatingDash { get; set; } = true;
        public List<Shortcut> Shortcuts { get; set; }
        public bool PauseScreenEnabled { get; set; }
        public bool ShowPlaybackRatingBadge { get; set; }
        public int PauseScreenDelaySeconds { get; set; } = 5;
        public bool QualityTagsEnabled { get; set; }
        public bool ShowResolutionTag { get; set; } = true;
        public bool ShowSourceTag { get; set; } = true;

        // Source and edition defaults.
        public bool ShowEditionTag { get; set; } = true;
        public bool ShowRuntimeTag { get; set; } = false;

        /// <summary>Quality category: how many versions (media sources) a movie or episode has, from two up ("2 versions").</summary>
        public bool ShowVersionsTag { get; set; } = false;
        public bool ShowBitrateTag { get; set; } = false;
        public bool ShowAspectRatioTag { get; set; } = false;
        public bool ShowFrameRateTag { get; set; } = false;
        public int EditionTagOrder { get; set; } = 7;
        public int RuntimeTagOrder { get; set; } = 8;

        public int VersionsTagOrder { get; set; } = 11;
        public int BitrateTagOrder { get; set; } = 12;
        public int AspectRatioTagOrder { get; set; } = 9;
        public int FrameRateTagOrder { get; set; } = 10;
        public bool ShowLowQualitySourceTag { get; set; } = false;

        public bool ShowDynamicRangeTag { get; set; } = true;
        public bool ShowSpecialFormatTag { get; set; } = true;
        public bool ShowVideoCodecTag { get; set; } = true;
        public bool ShowAudioInfoTag { get; set; } = true;
        public int ResolutionTagOrder { get; set; } = 1;
        public int SourceTagOrder { get; set; } = 2;
        public int DynamicRangeTagOrder { get; set; } = 3;
        public int SpecialFormatTagOrder { get; set; } = 4;
        public int VideoCodecTagOrder { get; set; } = 5;
        public int AudioInfoTagOrder { get; set; } = 6;
        public bool LanguageTagsEnabled { get; set; }
        public bool RatingTagsEnabled { get; set; }
        public bool AgeRatingTagsEnabled { get; set; }
        /// <summary>Default for the per-user Logos tag group (streaming provider, network or studio logos).</summary>
        public bool LogoTagsEnabled { get; set; }
        /// <summary>Default for the per-user Status Tags (Just Added / New / Trending poster badges). Also gates the trending endpoint.</summary>
        public bool StatusTagsEnabled { get; set; }

        /// <summary>Opt-in Awards poster group; administrator also gates refresh work.</summary>
        public bool AwardsTagsEnabled { get; set; }
        public bool AwardsTagsImdb { get; set; } = true;
        public bool AwardsTagsCertifiedFresh { get; set; } = true;
        public bool AwardsTagsOscar { get; set; } = true;
        public bool AwardsTagsEmmy { get; set; } = true;
        public bool AwardsTagsLetterboxd { get; set; } = true;
        /// <summary>MDBList numeric id or owner/list slug; never a URL or credential.</summary>
        public string AwardsTagsImdbList { get; set; } = "aramil89/imdb-top-250";
        public string AwardsTagsLetterboxdList { get; set; } = "abdulwahabaa/letterboxd-top-250";
        /// <summary>Refresh TTL in hours, clamped to 1..168 at use.</summary>
        public int AwardsTagsRefreshHours { get; set; } = 24;
        /// <summary>Legacy corner fallback for Awards.</summary>
        public string AwardsTagsPosition { get; set; } = "top-left";
        /// <summary>JSON: award id to the size of its image, in percent of the card's shorter side; an award left out stays as tall as the tags (AwardImageSettings).</summary>
        public string? AwardsTagImageSizes { get; set; }
        /// <summary>Several award images on one poster: "stack", "row" or "single" (AwardImageSettings).</summary>
        public string AwardsTagImageArrangement { get; set; } = "stack";
        /// <summary>Award ids, the most important first; null is AwardImageSettings.DefaultOrder.</summary>
        public string[]? AwardsTagsOrder { get; set; }
        public bool PeopleTagsEnabled { get; set; }
        /// <summary>Allows poster tags drawn into poster images for native clients that don't run the web overlays.</summary>
        public bool NativePosterTagsEnabled { get; set; }
        /// <summary>
        /// Extra Jellyfin client names (one per line or comma separated) that already run the web overlays and must
        /// get original posters, on top of the built-in web client list. Admin-only; never exposed in public configuration.
        /// Deliberately NOT [AnalyticsInclude] (free text): analytics shares a sanitized
        /// derivation instead, see AnalyticsReportingService.GetStringSettings.
        /// </summary>
        public string NativePosterTagsWebClientNames { get; set; }
        public bool TagStylesEnabled { get; set; }
        public string TagStyleOverrides { get; set; }
        [AnalyticsInclude]
        public string TagStyleTarget { get; set; }
        [AnalyticsInclude]
        public string TagStylePreset { get; set; }
        /// <summary>Retired with the Tag Styles editor redesign: kept so older configurations still load, no longer read.</summary>
        [AnalyticsInclude]
        public string TagStyleApplyScope { get; set; }

        // Tag Styles: user presets
        /// <summary>Lets each user pick their own Tag Styles preset in the settings panel; the admin's group and label overrides stay on top.</summary>
        [AnalyticsInclude]
        public bool TagStylesAllowUserPreset { get; set; }

        public int TagsCacheTtlDays { get; set; }
        public bool DisableTagsOnSearchPage { get; set; }
        public bool TagsHideOnHover { get; set; }
        public bool TagCacheServerMode { get; set; }
        // Master switch for the exclusion list below; off means every library is cached.
        public bool TagCacheExcludeLibraries { get; set; } = false;
        // Comma-separated library ids (dashless) the tag cache skips. Empty means none.
        public string TagCacheExcludedLibraryIds { get; set; } = "";
        public bool EnableTagsLocalStorageFallback { get; set; }
        public bool DisableAllShortcuts { get; set; }
        public int DefaultSubtitleStyle { get; set; }
        public int DefaultSubtitleSize { get; set; }
        public int DefaultSubtitleFont { get; set; }
        public int DefaultSubtitleTextEffect { get; set; }
        public bool DisableCustomSubtitleStyles { get; set; }
        [AnalyticsInclude]
        public string QualityTagsPosition { get; set; } = "top-left";

        // Stream-derived quality display defaults.
        /// <summary>QualityAudioDisplayMode: highest or all distinct stream values.</summary>
        [AnalyticsInclude]
        public string QualityAudioDisplayMode { get; set; } = "highest";
        /// <summary>QualityVideoCodecDisplayMode: highest or all distinct stream values.</summary>
        [AnalyticsInclude]
        public string QualityVideoCodecDisplayMode { get; set; } = "highest";
        /// <summary>QualityHdrDisplayMode: highest or all distinct stream values.</summary>
        [AnalyticsInclude]
        public string QualityHdrDisplayMode { get; set; } = "highest";
        /// <summary>QualityMinimumResolution: minimum resolution threshold.</summary>
        [AnalyticsInclude]
        public string QualityMinimumResolution { get; set; } = "off";
        /// <summary>QualityHideSdr: hide SDR in All mode.</summary>
        [AnalyticsInclude]
        public bool QualityHideSdr { get; set; } = false;

        // Series/season quality aggregation default (independent of poster layout).
        [AnalyticsInclude]
        public string SeriesQualityAggregation { get; set; } = "representative";
        [AnalyticsInclude]
        public string GenreTagsPosition { get; set; } = "top-right";
        [AnalyticsInclude]
        public string LanguageTagsPosition { get; set; } = "bottom-left";
        /// <summary>
        /// Comma-separated list of language codes (e.g. "en,ja,fr") that should be
        /// prioritized among the flags shown on a poster card. Since only a handful
        /// of flags fit (see maxToShow in languagetags.js), audio tracks matching a
        /// code here are shown first, in the order listed; remaining slots are then
        /// filled with the item's other languages in their original detection order.
        /// Empty (default) preserves the pre-existing unprioritized behavior.
        /// Deliberately NOT [AnalyticsInclude]: this is a free-text box (the
        /// UI invites language names, not just codes), so analytics shares a
        /// normalized codes-only derivation instead — see
        /// AnalyticsReportingService.GetStringSettings.
        /// </summary>
        public string LanguageTagsPriority { get; set; } = string.Empty;
        /// <summary>
        /// When true, only languages matching <see cref="LanguageTagsPriority"/> are
        /// ever shown (a card can end up with fewer than the usual 3 flags, or
        /// none, if it has no matching audio track). When false (default), the
        /// priority list only affects ordering and remaining slots still fill
        /// with the item's other languages. No effect when the priority list
        /// is empty.
        /// </summary>
        public bool LanguageTagsPriorityStrict { get; set; }
        /// <summary>
        /// When true, regional and script variants of a language (en-GB, pt-BR, zh-Hant)
        /// share the flag of the base language, so tracks Jellyfin lists as one language
        /// show a single flag. When false (default) each variant keeps its own flag.
        /// </summary>
        public bool LanguageTagsMergeRegions { get; set; }
        /// <summary>
        /// Language whose audio tracks decide the sound tag (Atmos, DTS, 5.1, ...)
        /// on poster cards, as an ISO 639 code (de, deu, pt-BR). Empty (default)
        /// judges every track, i.e. the best track overall. Users can override it
        /// in their own settings.
        /// </summary>
        public string QualityTagsPreferredAudioLanguage { get; set; } = string.Empty;
        /// <summary>
        /// When on, a user's own Jellyfin audio language preference (Settings →
        /// Playback → Preferred audio language) is used instead of
        /// <see cref="QualityTagsPreferredAudioLanguage"/>; users without one keep
        /// the fixed language.
        /// </summary>
        public bool QualityTagsAudioLanguageFromUser { get; set; }
        [AnalyticsInclude]
        public string RatingTagsPosition { get; set; } = "bottom-right";
        // Where rating tags are allowed to render. The item-type switches gate
        // cards by their Jellyfin type; the two home-row switches additionally
        // gate any card shown in the Continue Watching / Next Up rows. All
        // default to true so existing installs render exactly as before.
        public bool RatingTagsOnMovies { get; set; } = true;
        public bool RatingTagsOnSeries { get; set; } = true;
        public bool RatingTagsOnSeasons { get; set; } = true;
        public bool RatingTagsOnEpisodes { get; set; } = true;
        public bool RatingTagsOnContinueWatching { get; set; } = true;
        public bool RatingTagsOnNextUp { get; set; } = true;
        // Which scores the rating group includes (community star, critic
        // tomato). Per-user defaults like the scope switches; both default to
        // true so existing installs render exactly as before.
        public bool RatingTagsShowCommunity { get; set; } = true;
        public bool RatingTagsShowCritic { get; set; } = true;

        // Multi-source rating preferences. Null source list preserves legacy include switches.
        /// <summary>Enabled rating sources in display order; empty hides all source scores.</summary>
        public string[]? RatingTagsSources { get; set; }
        /// <summary>Minimum rating normalised to ten (zero shows every score).</summary>
        public double RatingTagsMinScore { get; set; } = 0;
        /// <summary>Colour rating text by score, below explicit Tag Styles.</summary>
        public bool RatingTagsColorByScore { get; set; } = false;
        // ── Language Tags display (per-user defaults, see LanguageTagDisplay) ──
        /// <summary>Starting default: the language group shows audio track languages.</summary>
        public bool LanguageTagsShowAudio { get; set; } = true;
        /// <summary>Starting default: the language group also shows subtitle languages (with a CC mark).</summary>
        public bool LanguageTagsShowSubtitles { get; set; }
        /// <summary>Starting default: "flags" or "codes" (uppercase ISO 639 codes with tooltips).</summary>
        [AnalyticsInclude]
        public string LanguageTagsStyle { get; set; } = "flags";
        /// <summary>Starting default for the Dual/Multi audio badge: "off", "only" (instead of the audio chips) or "both".</summary>
        [AnalyticsInclude]
        public string LanguageTagsCountBadge { get; set; } = "off";
        [AnalyticsInclude]
        public string AgeRatingTagsPosition { get; set; } = "bottom-right";
        // ── Logos tag group (see LogoTagRules) ──
        /// <summary>Default corner of the Logos group (per user, like the other positions).</summary>
        [AnalyticsInclude]
        public string LogoTagsPosition { get; set; } = "bottom-left";
        /// <summary>Admin-only: a movie's logo is its streaming provider ("provider"), its first studio ("studio") or none ("off").</summary>
        [AnalyticsInclude]
        public string LogoTagsMovieMode { get; set; } = "provider";
        /// <summary>Admin-only: a series' logo (also on its seasons and episodes) is its network ("network"), streaming provider ("provider") or none ("off").</summary>
        [AnalyticsInclude]
        public string LogoTagsSeriesMode { get; set; } = "network";
        /// <summary>Admin-only: two-letter watch-provider region; empty uses DEFAULT_REGION.</summary>
        public string LogoTagsRegion { get; set; } = string.Empty;
        /// <summary>Admin-only: most logos per item (1 or 2).</summary>
        public int LogoTagsMaxLogos { get; set; } = 1;
        [AnalyticsInclude]
        public string StatusTagsPosition { get; set; } = "top-right";
        // Which Status Tags badges may show (per-user defaults, like the rating
        // tag scope switches). All default to true; the master switch is off.
        public bool StatusTagsJustAdded { get; set; } = true;
        public bool StatusTagsNewRelease { get; set; } = true;
        /// <summary>Default for the trending badge. Admin off also disables the trending endpoint for everyone.</summary>
        public bool StatusTagsTrending { get; set; } = true;
        // Status Tags schedule, milestone and series-status defaults.
        /// <summary>Default for the schedule badges (Airing Today, Airs {date}, Returns {date}, Coming Soon).</summary>
        public bool StatusTagsSchedule { get; set; } = true;
        /// <summary>Default for the milestone badges (New Season, Season Premiere, Season/Series Finale, Complete Season).</summary>
        public bool StatusTagsMilestones { get; set; } = true;
        /// <summary>Default for the lowest-priority series status badge (Returning, Ended, Cancelled).</summary>
        public bool StatusTagsSeriesStatus { get; set; } = false;
        public bool StatusTagsScenes { get; set; } = false;
        /// <summary>Admin-only: whether collections (box sets) can carry status badges. On, a collection shows Just Added when one of its members was added recently (never by its own date, which is reset when a tool creates it again).</summary>
        public bool StatusTagsOnCollections { get; set; } = true;
        /// <summary>Admin-only: days an item counts as "Just Added" (or a series/season's latest episode as "New Episode"). 1-365.</summary>
        public int StatusTagsJustAddedDays { get; set; } = 7;
        /// <summary>Admin-only: days after its premiere date a Movie/Series counts as "New Movie"/"New Series". 1-365.</summary>
        public int StatusTagsNewReleaseDays { get; set; } = 30;

        // Leaving soon status family (Maintainerr or collection names) and the
        // web-only direct-play warning family. Both off by default.
        /// <summary>Starting value of the Leaving soon family switch for new users.</summary>
        public bool StatusTagsLeaving { get; set; } = false;
        /// <summary>Starting value of the direct-play warning family switch for new users (web only).</summary>
        public bool StatusTagsDirectPlay { get; set; } = false;
        /// <summary>Maintainerr base URL (http/https); empty uses only the collection names.</summary>
        public string LeavingSoonMaintainerrUrl { get; set; } = string.Empty;
        /// <summary>Maintainerr API key. A secret: never in public config, responses, logs or exports.</summary>
        public string LeavingSoonMaintainerrApiKey { get; set; } = string.Empty;
        /// <summary>
        /// Maintainerr is the removal tool behind Leaving soon and the item menu. On by default (it was the only
        /// tool). Off while <see cref="ReclaimerrEnabled"/> is on: at most one of the two is active, so they never clash.
        /// </summary>
        public bool LeavingSoonMaintainerrEnabled { get; set; } = true;
        /// <summary>Reclaimerr is the removal tool (the Maintainerr settings are kept but paused).</summary>
        public bool ReclaimerrEnabled { get; set; } = false;
        /// <summary>Reclaimerr base URL (http/https).</summary>
        public string ReclaimerrUrl { get; set; } = string.Empty;
        /// <summary>
        /// Reclaimerr API token (<c>rcl_...</c>) for everything the plugin reads and does in Reclaimerr 0.6.15 or newer: the
        /// <c>candidates:manage</c>, <c>scheduled_deletions:manage</c>, <c>delete_requests:manage</c>, <c>media:read</c> and
        /// <c>users:manage</c> scopes. A secret: never in public config, responses, logs or exports.
        /// </summary>
        public string ReclaimerrToken { get; set; } = string.Empty;
        /// <summary>
        /// Let users request removals: a request is filed as the Jellyfin user's own Reclaimerr account (the one linked to
        /// them, found by their Jellyfin user id) through Reclaimerr's trusted-proxy sign-in (<c>FORWARD_AUTH_*</c>, the header
        /// below, from an address it trusts), because Reclaimerr's token API cannot file a request for someone else.
        /// A new name, off by default: the earlier "act as the user" switch defaulted on while requests also needed a service
        /// account, so its saved value is no opt-in to this.
        /// </summary>
        public bool ReclaimerrUserRequests { get; set; } = false;
        /// <summary>The header Reclaimerr reads the user name from (its <c>FORWARD_AUTH_USER_HEADER</c>, default <c>Remote-User</c>).</summary>
        public string ReclaimerrUserHeader { get; set; } = "Remote-User";
        /// <summary>Existing Jellyfin collection names (one per line or comma separated) whose members count as leaving.</summary>
        public string LeavingSoonCollections { get; set; } = string.Empty;
        /// <summary>Hours between Leaving soon refreshes (1-168).</summary>
        public int LeavingSoonRefreshHours { get; set; } = 6;
        /// <summary>
        /// Administrators mark, keep and postpone removals from the item menu (writes to Maintainerr's manual
        /// collections). Needs the Maintainerr URL. On by default: the menu rows only appear for administrators.
        /// </summary>
        public bool LeavingSoonMaintainerrActions { get; set; } = true;
        /// <summary>
        /// A "Leaving soon" row on the Home Screen Sections home page (registered with that plugin when it is
        /// installed), listing Maintainerr's members soonest removal first. Needs the Maintainerr URL.
        /// </summary>
        public bool LeavingSoonHomeRow { get; set; } = true;
        /// <summary>
        /// Leave titles a user has already watched out of the Leaving soon home row. Its own switch because Home
        /// Screen Sections keeps its "Hide Watched" checkbox disabled for every section another plugin registers.
        /// </summary>
        public bool LeavingSoonHideWatched { get; set; }
        // The Leaving soon page: everything leaving, with days left, for every user (administrators also manage it).
        // Placement like the other pages: a native Home tab, Plugin Pages or Custom Tabs.
        /// <summary>The Leaving soon page is available. Needs a removal tool (Maintainerr or Reclaimerr) that is on.</summary>
        public bool LeavingSoonPageEnabled { get; set; }
        public bool LeavingSoonPageUsePluginPages { get; set; }
        public bool LeavingSoonPageUseCustomTabs { get; set; }
        public bool LeavingSoonPageUseNativeTab { get; set; }
        public bool LeavingSoonPageAutoCreateCustomTab { get; set; }
        public bool LeavingSoonPageCustomTabJeOwned { get; set; }
        /// <summary>Starting poster tag layout for new users (corners, bands, caption, summary, minimal).</summary>
        [AnalyticsInclude]
        public string TagLayout { get; set; } = "corners";
        /// <summary>Starting slot profiles per layout; null uses the built-in profiles (corners follows the position settings).</summary>
        public TagLayoutProfiles? TagLayouts { get; set; }
        /// <summary>Starting group priority order; null uses arrival order on corners and the built-in order elsewhere.</summary>
        public List<string>? TagGroupOrder { get; set; }
        /// <summary>Starting per-group chip limits; null uses the built-in limits.</summary>
        public TagGroupCaps? TagGroupCaps { get; set; }
        /// <summary>Where each tag group shows by default (item types and home rows); null shows every group everywhere.</summary>
        public TagGroupScopes? TagGroupScopes { get; set; }
        /// <summary>Tag Styles labels whose chips never draw, per group (Hidden tags, set on the Colours tab); null hides nothing.</summary>
        public TagHiddenValues? TagHiddenValues { get; set; }
        /// <summary>Text shown instead of a tag's own, JSON {"status":{"seasonFinale":"End of Season"}} (Tag text, set on the Colours tab); null keeps every tag's own text.</summary>
        public string? TagTextOverrides { get; set; }
        /// <summary>Starting label density (full or compact).</summary>
        [AnalyticsInclude]
        public string TagLabelDensity { get; set; } = "full";

        /// <summary>Poster tag size: smaller, default, larger or largest; null inherits the administrator default.</summary>
        public string TagScale { get; set; } = "default";

        /// <summary>Poster tag spacing: tight, default or roomy; null inherits the administrator default.</summary>
        public string TagGap { get; set; } = "default";
        /// <summary>Starting corners-layout edge spacing (default 6px, tight 3px, flush 0px).</summary>
        [AnalyticsInclude]
        public string TagEdgeSpacing { get; set; } = "default";
        /// <summary>Starting opacity and size per tag kind (see TagKindLook); null keeps every kind as it was.</summary>
        public List<TagKindLook>? TagKindLooks { get; set; }
        /// <summary>Starting tag look rules for new users (first match wins); null = none.</summary>
        public List<TagLookRule>? TagLookRules { get; set; }
        /// <summary>
        /// Server-wide per-item looks (the item editor's "For everyone"), at most
        /// <see cref="TagLookValidation.MaxItemOverrides"/>: every user's cards of the item get
        /// this look unless the user locked the item; it wins over every rule. Null = none.
        /// </summary>
        public List<TagLookItemOverride>? TagLookItemOverrides { get; set; }
        /// <summary>Starting per-shape tag looks (landscape cards, list rows) for new users; null = every shape uses the default look.</summary>
        public TagShapeOverrides? TagShapeOverrides { get; set; }

        // Custom tag group: administrator rules that turn Jellyfin tags or collection
        // membership into poster chips (see CustomTagRules).
        /// <summary>Default for the per-user Custom tags group.</summary>
        public bool CustomTagsEnabled { get; set; }
        /// <summary>Starting corner of the Custom tags group (a position string, as the other groups).</summary>
        [AnalyticsInclude]
        public string CustomTagsPosition { get; set; } = "top-left";
        /// <summary>Custom tag rules (match type, value, label, optional icon), normalised on save; at most 20.</summary>
        public List<CustomTagRule> CustomTagRules { get; set; } = new List<CustomTagRule>();
        /// <summary>
        /// Secret the Custom tag rule ids are derived from (see <see cref="CustomTagRuleSet.RuleId"/>),
        /// so the ids clients see do not reveal a rule's tag or collection name. Generated when
        /// rules are first saved and kept across saves; admin-only (never in the public config).
        /// </summary>
        public string CustomTagRuleKey { get; set; } = string.Empty;

        // Media Tags presets the administrator offers users (see Shared/MediaTags/MediaTagsPortable.cs).
        /// <summary>
        /// The presets offered to every user's Presets list: a JSON array of preset documents
        /// (<c>{"v":1,"kind":"je-media-tags-preset","id","name","description","settings":{…}}</c>), at most 20,
        /// validated on save; empty offers none. Admin-written; users read it through the presets endpoint.
        /// </summary>
        public string TagOfferedPresets { get; set; } = string.Empty;
        public bool ShowRatingInPlayer { get; set; } = true;
        public bool GenreTagsEnabled { get; set; }
        public string DefaultLanguage { get; set; }

        // Seerr Search Settings
        public bool JellyseerrEnabled { get; set; }
        public bool JellyseerrShowSearchResults { get; set; }

        /// <summary>One regex per line for allowed tags that apply only to the Jellyfin library.</summary>
        public string JellyseerrAllowedTagExclusionPatterns { get; set; } = string.Empty;
        public bool JellyseerrSearchExcludeLibraryItems { get; set; } = false;
        public bool JellyseerrShowReportButton { get; set; }
        public bool JellyseerrShowIssueIndicator { get; set; }
        public bool JellyseerrEnable4KRequests { get; set; }
        public bool JellyseerrEnable4KTvRequests { get; set; }
        public bool JellyseerrShowAdvanced { get; set; }
        public bool JellyseerrSingleSeasonRequestOnly { get; set; }
        public bool JellyseerrShowQuotaInfo { get; set; }
        public bool JellyseerrShowSimilar { get; set; }
        public bool JellyseerrShowRecommended { get; set; }
        public bool JellyseerrShowRequestMoreOnSeries { get; set; }
        public bool JellyseerrShowNetworkDiscovery { get; set; }
        public bool JellyseerrFilterYear { get; set; }
        public bool JellyseerrFilterScore { get; set; }
        public bool JellyseerrFilterVotes { get; set; }
        public bool JellyseerrFilterRuntime { get; set; }
        public bool JellyseerrFilterGenres { get; set; }
        public bool JellyseerrFilterLanguage { get; set; }
        public bool JellyseerrFilterContentRating { get; set; }
        public bool JellyseerrFilterStreaming { get; set; }
        public bool JellyseerrFilterKeywords { get; set; }
        public bool JellyseerrFilterRole { get; set; }
        public bool JellyseerrShowGenreDiscovery { get; set; }
        public bool JellyseerrShowTagDiscovery { get; set; }
        public bool JellyseerrShowPersonDiscovery { get; set; }
        public bool JellyseerrShowCollectionDiscovery { get; set; }
        public bool JellyseerrShowDetailPageLink { get; set; }
        public bool JellyseerrShowDetailPageLinkAsText { get; set; }
        public bool JellyseerrExcludeLibraryItems { get; set; } = true;
        public bool JellyseerrExcludeBlocklistedItems { get; set; } = false;
        public bool ShowElsewhereOnJellyseerr { get; set; }
        public bool JellyseerrUseMoreInfoModal { get; set; } = true;
        public bool JellyseerrAvailablePosterLinksToJellyfin { get; set; } = false;
        public string JellyseerrUrls { get; set; }
        public string JellyseerrApiKey { get; set; }
        public string JellyseerrUrlMappings { get; set; }

        // On-demand library sync: POST {seerrUrl}/api/v1/settings/jobs/jellyfin-recently-added-scan/run
        // when Jellyfin reports new items, debounced so a bulk import collapses to one call.
        public bool TriggerSeerrScanOnItemAdded { get; set; }
        public int SeerrScanDebounceSeconds { get; set; } = 60;
        public bool ShowCollectionsInSearch { get; set; }
        public bool JellyseerrDisableCache { get; set; }
        public int JellyseerrResponseCacheTtlMinutes { get; set; }
        public int JellyseerrUserIdCacheTtlMinutes { get; set; }

        // Arr Links Settings
        public bool ArrLinksEnabled { get; set; }
        public string SonarrUrl { get; set; }
        public string RadarrUrl { get; set; }
        public string BazarrUrl { get; set; }
        public bool ShowArrLinksAsText { get; set; }
        /// <summary>
        /// When true, single-instance arr links show the status color border + episode count badge
        /// (same as multi-instance dropdowns). When false (default), single-instance links render
        /// as a plain icon/text so the Jellyfin detail page isn't cluttered with status pills when
        /// only one Sonarr/Radarr is configured. Multi-instance dropdowns always show status
        /// regardless of this flag since distinguishing instances is the whole point there.
        /// </summary>
        public bool ArrLinksShowStatusSingle { get; set; }
        public string SonarrUrlMappings { get; set; }
        public string RadarrUrlMappings { get; set; }
        public string BazarrUrlMappings { get; set; }

        // Arr Search Settings
        public bool ArrSearchEnabled { get; set; }
        public bool ArrSearchManageEnabled { get; set; }

        /// <summary>Shows download progress on Jellyfin artwork when Search &amp; Manage is enabled.</summary>
        public bool ArrStatusArtworkProgressEnabled { get; set; } = true;

        /// <summary>Picks up imported files and refreshes open details when Search &amp; Manage is enabled.</summary>
        public bool ArrArrivalEnabled { get; set; } = true;

        /// <summary>Seconds a file's stamp must remain stable before pickup (0–60).</summary>
        public int ArrBridgeStableSeconds { get; set; } = 3;

        /// <summary>Maximum minutes to wait for the imported item's metadata (1–120).</summary>
        public int ArrBridgeMetadataWaitMinutes { get; set; } = 10;

        // Multi-Instance Sonarr/Radarr Support (JSON arrays of ArrInstance)
        public string SonarrInstances { get; set; } = "[]";
        public string RadarrInstances { get; set; } = "[]";

        // Shoko Settings — single-instance (URL + API key), like Jellyseerr, not the
        // Sonarr/Radarr instance-list pattern: Shoko is one server per household.
        public string ShokoUrl { get; set; }
        public string ShokoApiKey { get; set; }
        public string ShokoUrlMappings { get; set; }

        // Which AniDB episode types to include on the calendar — Credits/Trailer/Parody/Other
        // default off since they're calendar noise for most users.
        public bool ShokoShowEpisodes { get; set; }
        public bool ShokoShowSpecials { get; set; }
        public bool ShokoShowCredits { get; set; }
        public bool ShokoShowTrailers { get; set; }
        public bool ShokoShowParodies { get; set; }
        public bool ShokoShowOther { get; set; }

        // Arr Tags Sync Settings
        public bool ArrTagsSyncEnabled { get; set; }
        public string SonarrApiKey { get; set; }
        public string RadarrApiKey { get; set; }
        public string ArrTagsPrefix { get; set; }
        public bool ArrTagsClearOldTags { get; set; }
        public bool ArrTagsShowAsLinks { get; set; }
        public string ArrTagsLinksFilter { get; set; }
        public string ArrTagsLinksHideFilter { get; set; }
        public string ArrTagsSyncFilter { get; set; }

        // Audio Language Tags Sync Settings
        public bool AudioLanguageTagSyncEnabled { get; set; }
        public string AudioLanguageTagPrefix { get; set; }
        public bool AudioLanguageTagShowAsLinks { get; set; }

        // Letterboxd Settings
        public bool LetterboxdEnabled { get; set; }
        public bool ShowLetterboxdLinkAsText { get; set; }

        // Metadata Icons (Druidblack)
        public bool MetadataIconsEnabled { get; set; }

        // Auto Season Request Settings
        public bool AutoSeasonRequestEnabled { get; set; }
        public int AutoSeasonRequestThresholdValue { get; set; }
        public bool AutoSeasonRequestRequireAllWatched { get; set; }

        // Auto Movie Request Settings
        public bool AutoMovieRequestEnabled { get; set; }
        public string AutoMovieRequestTriggerType { get; set; } // "OnStart", "OnMinutesWatched", or "Both"
        public int AutoMovieRequestMinutesWatched { get; set; } // Minutes to watch before triggering request
        public bool AutoMovieRequestCheckReleaseDate { get; set; } // Only request if movie is already released
        public string AutoMovieRequestQualityMode { get; set; } // "default", "original", or "custom"
        public int AutoMovieRequestCustomServerId { get; set; } // Radarr server ID for "custom" mode
        public int AutoMovieRequestCustomProfileId { get; set; } // Quality profile ID for "custom" mode
        public string AutoMovieRequestCustomRootFolder { get; set; } // Root folder path for "custom" mode
        /// <summary>
        /// A mark of the Seerr those three were chosen in, empty as long as nothing was. The settings page saves it with a
        /// choice; any other save keeps it right (<c>Shared/Seerr/AutoMovieChoice.cs</c>).
        /// </summary>
        public string AutoMovieRequestCustomSeerr { get; set; } = string.Empty;
        public bool AutoMovieRequestFallbackOn4k { get; set; } // When original mode finds a 4K profile, fall back to default
        public bool AutoMovieRequestSkipIf4k { get; set; } // Also skip a non-4K request when Seerr already has the movie in 4K

        // Auto Request Removal Settings
        public bool AutoRequestRemovalEnabled { get; set; } // Delete a Seerr request once its requester has watched it

        // Watchlist Settings
        public bool AddRequestedMediaToWatchlist { get; set; }
        public bool SyncJellyseerrWatchlist { get; set; }
        public bool SyncJellyfinWatchlistToSeerr { get; set; }
        public bool PreventWatchlistReAddition { get; set; }
        // Which side's removals are mirrored to the other: "off", "jellyfin", "seerr" or "both".
        public string WatchlistRemovalSync { get; set; }
        public int WatchlistMemoryRetentionDays { get; set; }

        // User Import Settings
        public bool JellyseerrAutoImportUsers { get; set; }
        public string JellyseerrImportBlockedUsers { get; set; } = string.Empty;

        // Bookmarks Settings
        public bool BookmarksEnabled { get; set; }
        public bool BookmarksUsePluginPages { get; set; }
        public bool BookmarksUseCustomTabs { get; set; }
        /// <summary>
        /// Shows Bookmarks as a self-contained tab on the Home page, created and
        /// managed entirely by Jellyfin Enhanced's own injected script (see
        /// js/enhanced/native-tabs.js) -- no external Custom Tabs plugin required.
        /// Recommended on Jellyfin 12's experimental layout (the default there),
        /// where the legacy Custom-Tabs/Plugin-Pages integration points are hidden.
        /// </summary>
        public bool BookmarksUseNativeTab { get; set; }
        /// <summary>
        /// When true (and the Custom Tabs plugin is detected with a recognized
        /// config schema), Jellyfin Enhanced will manage the corresponding
        /// Custom Tabs entry: creating it when <see cref="BookmarksUseCustomTabs"/>
        /// is enabled and removing it when disabled. The toggle in the UI is
        /// only shown when both conditions hold; it is silently ignored otherwise.
        /// </summary>
        public bool BookmarksAutoCreateCustomTab { get; set; }

        /// <summary>
        /// True if Jellyfin Enhanced created the corresponding Custom Tabs entry
        /// (set when sync ADDs an entry; cleared when sync REMOVES one). Sync uses
        /// this flag to ensure it never deletes a Custom Tabs entry the admin
        /// created manually. Hidden field — no UI; managed entirely by saveConfig.
        /// </summary>
        [AnalyticsExclude]
        public bool BookmarksCustomTabJeOwned { get; set; }

        // Icon Settings
        public bool UseIcons { get; set; }
        [AnalyticsInclude]
        public string IconStyle { get; set; }

        // Extras Settings
        public bool ColoredRatingsEnabled { get; set; }
        public bool ThemeSelectorEnabled { get; set; }
        public bool ColoredActivityIconsEnabled { get; set; }
        public bool PluginIconsEnabled { get; set; }
        public bool EnableLoginImage { get; set; }
        public string CustomPluginLinks { get; set; }
        public bool ActiveStreamsEnabled { get; set; }
        public bool ActiveStreamsAllUsers { get; set; }

        /// <summary>
        /// Non-admin users the admin trusts with what is otherwise admin-only, without making them
        /// administrators: comma-separated Jellyfin user ids (dashes optional), the same shape as
        /// <see cref="JellyseerrImportBlockedUsers"/>. Read only through <see cref="IsTrustedUser"/>, and never
        /// sent to a non-administrator.
        /// Today: Active Streams, everyone's Activity Feed entries, Download History.
        /// </summary>
        public string TrustedUsers { get; set; } = string.Empty;

        /// <summary>Whether <paramref name="userId"/> is on the <see cref="TrustedUsers"/> list: the one check for it.</summary>
        public bool IsTrustedUser(Guid userId) => Infrastructure.Identity.UserIdList.Contains(TrustedUsers, userId);

        // Activity Feed Settings -- server-wide "recent activity" tab (recently
        // watched, favorited, reviewed). Each entry is filtered per-viewer by
        // library access before being shown, same as the tag cache.
        public bool ActivityFeedEnabled { get; set; }
        public bool ActivityFeedShowWatched { get; set; } = true;
        public bool ActivityFeedShowFavorited { get; set; } = true;
        public bool ActivityFeedShowReviewed { get; set; } = true;
        /// <summary>
        /// When true, non-admins only see their own entries in the Activity Feed.
        /// Admins and <see cref="TrustedUsers"/> always see everyone.
        /// </summary>
        public bool ActivityFeedOwnOnlyForNonAdmins { get; set; }
        /// <summary>
        /// Shows the Active Streams section on the Activity Feed page. This is
        /// separate from ActiveStreamsEnabled (the header widget toggle) so an
        /// admin can run the section here without the persistent header icon,
        /// or vice versa -- but the underlying live-session data still requires
        /// ActiveStreamsEnabled to be on somewhere, since that's what gates the
        /// active-streams/sessions endpoint itself.
        /// </summary>
        public bool ActivityFeedShowActiveStreams { get; set; } = true;
        public bool ActivityFeedUsePluginPages { get; set; }
        public bool ActivityFeedUseCustomTabs { get; set; }
        /// <summary>
        /// Shows Activity as a self-contained tab on the Home page, created and
        /// managed entirely by Jellyfin Enhanced's own injected script (see
        /// js/enhanced/native-tabs.js) -- no external Custom Tabs plugin required.
        /// Recommended on Jellyfin 12's experimental layout (the default there),
        /// where the legacy Custom-Tabs/Plugin-Pages integration points are hidden.
        /// </summary>
        public bool ActivityFeedUseNativeTab { get; set; }
        public bool ActivityFeedAutoCreateCustomTab { get; set; }
        [AnalyticsExclude]
        public bool ActivityFeedCustomTabJeOwned { get; set; }

        // Requests Page Settings (Sonarr/Radarr Queue Monitoring)
        public bool DownloadsPageEnabled { get; set; }
        public bool DownloadsUsePluginPages { get; set; }
        public bool DownloadsUseCustomTabs { get; set; }
        /// <summary>
        /// Shows Requests as a self-contained tab on the Home page, created and
        /// managed entirely by Jellyfin Enhanced's own injected script (see
        /// js/enhanced/native-tabs.js) -- no external Custom Tabs plugin required.
        /// Recommended on Jellyfin 12's experimental layout (the default there),
        /// where the legacy Custom-Tabs/Plugin-Pages integration points are hidden.
        /// </summary>
        public bool DownloadsUseNativeTab { get; set; }
        public bool DownloadsAutoCreateCustomTab { get; set; }
        [AnalyticsExclude]
        public bool DownloadsCustomTabJeOwned { get; set; }
        public bool DownloadsPagePollingEnabled { get; set; }
        public int DownloadsPollIntervalSeconds { get; set; }
        public bool DownloadsPageShowIssues { get; set; }
        public bool ShowDownloadsInRequests { get; set; }
        public bool DownloadsFilterByUserRequests { get; set; }
        public bool DownloadsShowHistory { get; set; }
        /// <summary>Shows the number of requests waiting for approval on the Requests tab, to people who can approve (#1181).</summary>
        public bool DownloadsTabBadgeEnabled { get; set; }
        /// <summary>Also colours the Requests tab with the theme accent while that number is above zero.</summary>
        public bool DownloadsTabBadgeAccent { get; set; }
        /// <summary>Shows each user, on the Requests tab, how many of their own requests changed status since they last opened the page (#1182).</summary>
        public bool DownloadsStatusBadgeEnabled { get; set; }
        /// <summary>Also colours the Requests tab with the theme accent while that number is above zero.</summary>
        public bool DownloadsStatusBadgeAccent { get; set; }
        public bool DownloadsHistoryAdminOnly { get; set; }

        // Calendar Page Settings (Sonarr/Radarr Releases)
        public bool CalendarPageEnabled { get; set; }
        public bool CalendarUseCustomTabs { get; set; }
        public bool CalendarUsePluginPages { get; set; }
        /// <summary>
        /// Shows Calendar as a self-contained tab on the Home page, created and
        /// managed entirely by Jellyfin Enhanced's own injected script (see
        /// js/enhanced/native-tabs.js) -- no external Custom Tabs plugin required.
        /// Recommended on Jellyfin 12's experimental layout (the default there),
        /// where the legacy Custom-Tabs/Plugin-Pages integration points are hidden.
        /// </summary>
        public bool CalendarUseNativeTab { get; set; }
        public bool CalendarAutoCreateCustomTab { get; set; }
        [AnalyticsExclude]
        public bool CalendarCustomTabJeOwned { get; set; }
        public string CalendarFirstDayOfWeek { get; set; }
        public string CalendarTimeFormat { get; set; }
        public bool CalendarHighlightFavorites { get; set; }
        public bool CalendarHighlightWatchedSeries { get; set; }
        public bool CalendarFilterByLibraryAccess { get; set; }
        public bool CalendarShowOnlyRequested { get; set; }
        public bool CalendarForceOnlyRequested { get; set; }

        // Recommendations Page Settings (Jellyseerr discover rows)
        public bool RecommendationsPageEnabled { get; set; }
        public bool RecommendationsUsePluginPages { get; set; }
        public bool RecommendationsUseCustomTabs { get; set; }
        public bool RecommendationsUseNativeTab { get; set; }
        public bool RecommendationsAutoCreateCustomTab { get; set; }
        [AnalyticsExclude]
        public bool RecommendationsCustomTabJeOwned { get; set; }

        // Hidden Content Settings
        public bool HiddenContentEnabled { get; set; }
        public bool HiddenContentUsePluginPages { get; set; }
        public bool HiddenContentUseCustomTabs { get; set; }
        /// <summary>
        /// Shows Hidden Content as a self-contained tab on the Home page, created
        /// and managed entirely by Jellyfin Enhanced's own injected script (see
        /// js/enhanced/native-tabs.js) -- no external Custom Tabs plugin required.
        /// Recommended on Jellyfin 12's experimental layout (the default there),
        /// where the legacy Custom-Tabs/Plugin-Pages integration points are hidden.
        /// </summary>
        public bool HiddenContentUseNativeTab { get; set; }
        public bool HiddenContentAutoCreateCustomTab { get; set; }
        [AnalyticsExclude]
        public bool HiddenContentCustomTabJeOwned { get; set; }

        // Admin cross-user hidden-content view + management
        public bool HiddenContentAdmin { get; set; }

        // Catch Up page: a swipeable deck for marking titles watched, dismissed or watchlisted
        public bool CatchUpEnabled { get; set; }
        public bool CatchUpUsePluginPages { get; set; }
        public bool CatchUpUseNativeTab { get; set; }
        public bool CatchUpUseCustomTabs { get; set; }
        public bool CatchUpAutoCreateCustomTab { get; set; }
        [AnalyticsExclude]
        public bool CatchUpCustomTabJeOwned { get; set; }
        // Logs who swiped what. Admins read it on the page.
        public bool CatchUpLogEnabled { get; set; } = true;

        // Hidden Content per-user defaults
        public bool HiddenContentDefaultEnabled { get; set; }
        public bool HiddenContentDefaultShowHideButtons { get; set; }
        public bool HiddenContentDefaultShowHideConfirmation { get; set; }
        public bool HiddenContentDefaultShowButtonJellyseerr { get; set; }
        public bool HiddenContentDefaultShowButtonLibrary { get; set; }
        public bool HiddenContentDefaultShowButtonDetails { get; set; }
        public bool HiddenContentDefaultShowButtonCast { get; set; }
        public bool HiddenContentDefaultFilterLibrary { get; set; }
        public bool HiddenContentDefaultFilterDiscovery { get; set; }
        public bool HiddenContentDefaultFilterSearch { get; set; }
        public bool HiddenContentDefaultFilterCalendar { get; set; }
        public bool HiddenContentDefaultFilterUpcoming { get; set; }
        public bool HiddenContentDefaultFilterRecommendations { get; set; }
        public bool HiddenContentDefaultFilterRequests { get; set; }
        public bool HiddenContentDefaultFilterNextUp { get; set; }
        public bool HiddenContentDefaultFilterContinueWatching { get; set; }
        public bool HiddenContentDefaultExperimentalHideCollections { get; set; }

        // When enabled by admin AND opted-in per-show by a user, an MVC action
        // filter replaces UNWATCHED-episode images with a SkiaSharp Gaussian blur
        // (sigma=Intensity, tile-mode Clamp) on the wire, so every client gets
        // the blurred bytes natively.
        public bool SpoilerBlurEnabled { get; set; } = false;
        // Gaussian sigma passed to Skia. 1 = barely blurred, 100 = heavily
        // blurred. Default 40 hides scene content while keeping silhouettes and
        // dominant colours visible.
        public int SpoilerBlurIntensity { get; set; } = 40;

        // When SpoilerBlurEnabled is on AND the user has the parent series in
        // their spoiler list AND the episode is unwatched, an MVC action filter
        // nulls/replaces these BaseItemDto fields. Each toggle is independent and
        // defaults ON (strictest posture); admins relax them in the configPage.
        // Series descriptions have their own toggle because the Series DTO has no
        // watched state and some users still want the show's high-level premise
        // visible while episode-level plot details remain protected. Null means
        // this is an upgraded config that predates the split; consumers fall back
        // to SpoilerStripOverview so the server's previous behavior is preserved
        // until the admin saves an explicit independent choice.
        public bool? SpoilerStripSeriesOverview { get; set; }
        public bool SpoilerStripOverview { get; set; } = true;
        public bool SpoilerStripTags { get; set; } = true;
        public bool SpoilerStripChapters { get; set; } = true;
        public bool SpoilerStripTaglines { get; set; } = true;
        // Single toggle nulls BOTH community and critic ratings on guarded
        // unwatched episodes — consolidated because either leaks the same
        // "how good is this episode" signal.
        public bool SpoilerStripRatings { get; set; } = true;
        public bool SpoilerStripPremiereDate { get; set; } = true;
        // Episode names become "Season X, Episode Y" instead of leaking spoiler
        // titles. On by default; admins can untick it (some clients show the title
        // in nav tooltips/breadcrumbs, where the change can feel jarring).
        public bool SpoilerReplaceTitle { get; set; } = true;
        // StripCast strips cast on unwatched episodes. StripCastMode: "GuestStars"
        // (only Type=GuestStar removed, regular cast kept — default) or "All"
        // (every People entry). Default GuestStars, since most series leak via
        // guest stars only.
        public bool SpoilerStripCast { get; set; } = true;
        public string SpoilerStripCastMode { get; set; } = "GuestStars";
        // Hide the JE Reviews panel on guarded Series pages — TMDB and
        // user-written reviews routinely leak plot spoilers. Default ON since
        // the spoiler risk dwarfs the UX cost.
        public bool SpoilerStripReviews { get; set; } = true;
        // "hide" (default) substitutes a parent-level placeholder picked by aspect
        // (Series Backdrop for episodes, Series Primary for seasons, Collection
        // Primary for collection-opted movies, flat dark card otherwise), fully
        // hiding episode-specific imagery. "blur" runs the SkiaSharp Gaussian on
        // the original bytes so silhouettes / dominant colours remain visible.
        public string SpoilerBlurMode { get; set; } = "hide";
        // False (default): only Primary/Thumb/Screenshot blur; Backdrop/Art pass
        // through unblurred. True: blur those too. Default scopes blur to the
        // poster surface, where most spoiler risk lives (backdrops are usually
        // less plot-specific than curated poster art).
        public bool SpoilerBlurArtwork { get; set; } = false;
        // On a user's first-ever play of a series' S1E1, auto-adds it to their
        // spoiler list (UserSpoilerBlur.Series). History is checked via
        // IUserDataManager so rewatches don't re-trigger.
        public bool SpoilerAutoEnableOnFirstPlay { get; set; } = false;
        // Each successful Seerr request via JE registers a pending entry
        // (UserSpoilerBlur.PendingTmdb); when the content lands,
        // SpoilerSeerrPendingPromoter moves it into Series/Movies. This toggle
        // controls only the auto-on-request path — manual opt-in from the Seerr
        // more-info modal stays available (gated only by SpoilerBlurEnabled).
        public bool SpoilerAutoEnableOnSeerrRequest { get; set; } = false;
        // When true, every new Series/Movie that lands in the library (any
        // source: scan, Seerr, manual copy) is added to the Spoiler Guard list
        // of every user who can see its library — before anyone presses play.
        // SpoilerLibraryAddAutoEnabler batches the ItemAdded burst of a scan
        // into one file write per user.
        public bool SpoilerAutoEnableOnLibraryAdd { get; set; } = false;
        // Scope shared by all three auto-enable modes (first play, Seerr
        // request, library add): which content types qualify, and an optional
        // library allow-list (comma-separated library ids; empty = every
        // library). The library filter can't apply to a Seerr request (the
        // title isn't in a library yet). Defaults = everything, so existing
        // installs keep their current auto-enable behaviour.
        public bool SpoilerAutoEnableSeries { get; set; } = true;
        public bool SpoilerAutoEnableMovies { get; set; } = true;
        public string SpoilerAutoEnableLibraryIds { get; set; } = "";
        // True (default): a listed movie's Primary/Thumb pass unblurred even with
        // the master switch on; its Chapter thumbs, Screenshots, and (if
        // SpoilerBlurArtwork) Backdrop/Art still follow protection. Movie posters
        // are usually curated marketing art, while chapter scene-thumbs (and
        // synopsis/cast) are the real spoiler vector. Off = hide posters too.
        public bool SpoilerKeepMoviePosters { get; set; } = true;
        // True: season Primary posters of a listed series pass unblurred; episode
        // images and season text/ratings still follow protection. Off by default
        // because later-season art can itself give plot away.
        public bool SpoilerKeepSeasonPosters { get; set; } = false;
        // True: the Primary/Thumb images of unwatched episodes pass unblurred;
        // their text, chapter images and seek previews still follow their own
        // settings. Off by default because a thumbnail is a frame of the episode.
        public bool SpoilerKeepEpisodeThumbnails { get; set; } = false;
        // True (default): trickplay seek-preview tile sheets of a listed, unwatched
        // episode/movie are protected (sheets that end before the saved resume
        // point still pass through). Off = seek previews always pass through
        // (served no-store). Users can also opt out per-user via
        // SpoilerBlurUserPrefs.HideTrickplay; the admin switch caps it.
        public bool SpoilerBlurTrickplay { get; set; } = true;
        // Advanced per-category reveals. When on, the user's NEXT unwatched
        // regular episode and the rest of its season get their own strip masks
        // below instead of the uniform full strip; every other unwatched
        // episode (later seasons, skipped earlier seasons, specials) keeps the
        // full strip. Category resolution failure of any kind falls back to
        // the full strip.
        public bool SpoilerAdvancedMode { get; set; } = false;
        // Per-category field masks, same "true = strip" polarity as the base
        // toggles above. A category mask can only RELAX a base strip that is
        // already on — it never strips a field whose base toggle (or the
        // user's per-field opt-out) has disabled stripping.
        public bool SpoilerNextEpisodeStripTitle { get; set; } = false;
        public bool SpoilerNextEpisodeStripOverview { get; set; } = true;
        public bool SpoilerNextEpisodeStripRatings { get; set; } = true;
        public bool SpoilerNextEpisodeStripImage { get; set; } = true;
        public bool SpoilerCurrentSeasonStripTitle { get; set; } = true;
        public bool SpoilerCurrentSeasonStripOverview { get; set; } = true;
        public bool SpoilerCurrentSeasonStripRatings { get; set; } = true;
        // Placeholder for stripped Overview so the client doesn't render a
        // "Description" header over blank. Configurable for localisation.
        public string SpoilerOverviewPlaceholder { get; set; } = "Spoiler Guard activated";

        // Usage Statistics: opt-in anonymous analytics reported to the
        // Jellyfin Enhanced community analytics project. See
        // AnalyticsReportingService for exactly what's collected; every
        // category below is independently toggleable and the master switch
        // defaults off. A live "what would be sent" preview on the config
        // page reads the same AnalyticsReportingService.BuildPayload the
        // real report uses, so it can never drift from reality.
        public bool AnalyticsEnabled { get; set; }
        /// <summary>Shares a boolean on/off snapshot of every feature toggle (never URLs/keys/free text).</summary>
        public bool AnalyticsShareFeatureFlags { get; set; } = true;
        /// <summary>Shares per-feature usage counters (e.g. "seerr.request_submitted": 12), reset each period after a successful send.</summary>
        public bool AnalyticsShareUsageCounts { get; set; } = true;
        /// <summary>Shares byte sizes only (never contents) of the plugin's own on-disk data files; see AnalyticsReportingService.GetDataFileSizes for exactly what's included.</summary>
        public bool AnalyticsShareDataSizes { get; set; } = true;
        /// <summary>
        /// Hidden field, no UI. True once the admin has explicitly saved the
        /// master toggle on at least once; used only to decide whether
        /// turning the master ON should cascade the three sub-toggles to ON
        /// (first time) or leave them exactly as the admin last set them
        /// (every time after).
        /// </summary>
        public bool AnalyticsHasBeenConfigured { get; set; }
        /// <summary>Hidden field, no UI. Server-minted (not client-generated) on first opt-in; never derived from anything identifying.</summary>
        public string AnalyticsInstallId { get; set; } = string.Empty;
        /// <summary>Hidden field, no UI. High-entropy secret issued alongside AnalyticsInstallId at registration; required on every report so a guessed/leaked install id alone can't be used to overwrite or impersonate this install.</summary>
        public string AnalyticsInstallSecret { get; set; } = string.Empty;
        /// <summary>Admin-configurable reporting cadence in days. Clamped to 7-30 wherever it's read.</summary>
        public int AnalyticsReportIntervalDays { get; set; } = 15;
        /// <summary>Hidden field, no UI. Unix ms of the last successful report; drives the config page's "Last sent" display and the task's due-check.</summary>
        public long AnalyticsLastReportedAt { get; set; }
        /// <summary>Hidden field, no UI. The exact JSON payload from the last successful report, shown verbatim on the config page.</summary>
        public string AnalyticsLastPayloadJson { get; set; } = string.Empty;
        /// <summary>Hidden field, no UI. Full plugin assembly version at the last successful report; changes bypass the reporting interval.</summary>
        public string AnalyticsLastReportedPluginVersion { get; set; } = string.Empty;
        /// <summary>Hidden field, no UI. Compiled build target at the last successful report; detects same-version build corrections.</summary>
        public string AnalyticsLastReportedJellyfinTarget { get; set; } = string.Empty;
        /// <summary>Hidden field, no UI. Running Jellyfin version at the last successful report; detects host upgrades independently of plugin upgrades.</summary>
        public string AnalyticsLastReportedJellyfinVersion { get; set; } = string.Empty;
        /// <summary>
        /// Hidden field, no UI. Count of report_stats 403 responses since the
        /// last successful report. PERSISTED (not an in-memory field) because
        /// send attempts happen at most daily: an in-memory counter on a
        /// server restarted every day or two would never reach the
        /// re-registration threshold and the install would 403 forever — the
        /// exact stuck state the threshold logic exists to escape.
        /// </summary>
        public int AnalyticsForbiddenSinceLastSuccess { get; set; }

        /// <summary>
        /// The only shape of MaintenanceModeAffectedUsers that may ever leave
        /// the server: the raw value can be a JSON array of real Jellyfin user
        /// GUIDs. Shared by the analytics payload (AnalyticsReportingService.
        /// GetStringSettings) and the anonymous public-config endpoint so the
        /// two can never drift apart or regress to exposing the raw value.
        /// Empty/unset means the default, i.e. "all".
        /// </summary>
        public static string DeriveAffectedUsersShape(string? value) =>
            string.IsNullOrEmpty(value) || value == "all" ? "all" : "selected";

        /// <summary>
        /// Returns configured Sonarr instances, falling back to legacy single-instance fields for migration.
        /// Legacy fallback runs ONLY when the stored JSON is explicitly empty; if it is corrupt (unparseable),
        /// returns an empty list without synthesizing an instance from legacy fields — the caller should
        /// surface this via <see cref="SonarrInstancesCorrupt"/> and refuse to overwrite on save.
        /// </summary>
        public List<ArrInstance> GetSonarrInstances()
        {
            var parsed = TryDeserializeInstances(SonarrInstances, out var parseResult);
            if (parsed.Count > 0)
                return parsed;

            if (parseResult == InstanceParseResult.ExplicitlyEmpty
                && !string.IsNullOrWhiteSpace(SonarrUrl)
                && !string.IsNullOrWhiteSpace(SonarrApiKey))
            {
                return new List<ArrInstance>
                {
                    new ArrInstance
                    {
                        Name = "Sonarr",
                        Url = SonarrUrl,
                        ApiKey = SonarrApiKey,
                        UrlMappings = SonarrUrlMappings ?? ""
                    }
                };
            }

            return parsed;
        }

        /// <summary>
        /// Returns configured Radarr instances, falling back to legacy single-instance fields for migration.
        /// Same corruption-aware semantics as <see cref="GetSonarrInstances"/>.
        /// </summary>
        public List<ArrInstance> GetRadarrInstances()
        {
            var parsed = TryDeserializeInstances(RadarrInstances, out var parseResult);
            if (parsed.Count > 0)
                return parsed;

            if (parseResult == InstanceParseResult.ExplicitlyEmpty
                && !string.IsNullOrWhiteSpace(RadarrUrl)
                && !string.IsNullOrWhiteSpace(RadarrApiKey))
            {
                return new List<ArrInstance>
                {
                    new ArrInstance
                    {
                        Name = "Radarr",
                        Url = RadarrUrl,
                        ApiKey = RadarrApiKey,
                        UrlMappings = RadarrUrlMappings ?? ""
                    }
                };
            }

            return parsed;
        }

        /// <summary>
        /// Subset of <see cref="GetSonarrInstances"/> limited to instances the admin has not
        /// toggled off. Fan-out callers (controller endpoints, scheduled tag sync) should use
        /// this so disabled instances are skipped without being removed from the stored config.
        /// </summary>
        public List<ArrInstance> GetEnabledSonarrInstances()
            => GetSonarrInstances().Where(i => i.Enabled).ToList();

        /// <summary>Enabled-only subset of <see cref="GetRadarrInstances"/>; see Sonarr variant.</summary>
        public List<ArrInstance> GetEnabledRadarrInstances()
            => GetRadarrInstances().Where(i => i.Enabled).ToList();

        /// <summary>True when <see cref="SonarrInstances"/> contains JSON that could not be parsed.</summary>
        public bool IsSonarrInstancesCorrupt()
        {
            _ = TryDeserializeInstances(SonarrInstances, out var r);
            return r == InstanceParseResult.Corrupt;
        }

        /// <summary>True when <see cref="RadarrInstances"/> contains JSON that could not be parsed.</summary>
        public bool IsRadarrInstancesCorrupt()
        {
            _ = TryDeserializeInstances(RadarrInstances, out var r);
            return r == InstanceParseResult.Corrupt;
        }

        /// <summary>
        /// True when both <see cref="ShokoUrl"/> and <see cref="ShokoApiKey"/> are set. Unlike
        /// Sonarr/Radarr, there is no JSON instance list to corrupt — Shoko is two flat fields.
        /// </summary>
        public bool IsShokoConfigured()
            => !string.IsNullOrWhiteSpace(ShokoUrl) && !string.IsNullOrWhiteSpace(ShokoApiKey);

        private enum InstanceParseResult { ExplicitlyEmpty, Parsed, Corrupt }

        private static List<ArrInstance> TryDeserializeInstances(string? json, out InstanceParseResult result)
        {
            if (string.IsNullOrWhiteSpace(json))
            {
                result = InstanceParseResult.ExplicitlyEmpty;
                return new List<ArrInstance>();
            }

            // Note: do NOT short-circuit on `json.StartsWith("[]")` — a value like `[]junk`
            // or `[]\n{...}` is corrupt JSON but would pass that check and silently downgrade
            // to ExplicitlyEmpty, re-enabling the legacy fallback. Always run it through the
            // real parser and classify as Corrupt on any JsonException.

            try
            {
                var instances = JsonSerializer.Deserialize<List<ArrInstance>>(json) ?? new List<ArrInstance>();
                // Drop null entries AND entries with empty URL or API key. System.Text.Json happily
                // accepts `[null]` as a one-element list containing null (verified empirically);
                // without this guard the predicate below dereferences the null and throws NRE,
                // which would bypass this classifier entirely and 500 every caller. If the stored
                // array was itself empty OR every entry got dropped, treat as ExplicitlyEmpty so
                // the legacy SonarrUrl/SonarrApiKey fallback still runs — otherwise an admin with
                // only an invalid row would silently lose the migration path.
                var filtered = instances
                    .Where(i => i != null
                        && !string.IsNullOrWhiteSpace(i.Url)
                        && !string.IsNullOrWhiteSpace(i.ApiKey))
                    .ToList();
                result = filtered.Count == 0 ? InstanceParseResult.ExplicitlyEmpty : InstanceParseResult.Parsed;
                return filtered;
            }
            catch (JsonException)
            {
                result = InstanceParseResult.Corrupt;
                return new List<ArrInstance>();
            }
        }
    }
}
