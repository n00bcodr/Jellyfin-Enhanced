using Microsoft.AspNetCore.Mvc;
using Jellyfin.Plugin.JellyfinEnhanced.Transport;
using MediaBrowser.Controller.Entities;
using Microsoft.AspNetCore.Authorization;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Sessions;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using static Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr.SeerrCaches;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.PublicApi;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PublicApi;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.PublicApi;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Bookmarks.PublicApi;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Platform
{
    public partial class JePlatformController
    {
        [HttpGet("private-config")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Authorize]
        public ActionResult GetPrivateConfig()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
            {
                return StatusCode(503);
            }

            // Non-admin users receive an empty config object rather than a 403 so that the
            // client-side plugin initialises without error but never sees sensitive fields.
            if (!IsAdminUser())
            {
                return new JsonResult(new { });
            }

            return new JsonResult(BuildPrivateConfig(config));
        }

        /// <summary>
        /// The admin-only private config payload. Shared by /private-config and
        /// /bootstrap so the field list lives in one place; callers MUST gate on
        /// IsAdminUser() before calling this.
        /// </summary>
        private BootstrapPrivateConfig BuildPrivateConfig(PluginConfiguration config)
        {
            // Check + log corruption so admins who never hit one of the action endpoints
            // still see a server-side error entry on private-config load.
            _arrInstanceClient.WarnIfArrInstancesCorrupt(config);

            return new BootstrapPrivateConfig
            {
                // For Arr Links (legacy single-instance fields, kept for backward compat)
                SonarrUrl = config.SonarrUrl,
                RadarrUrl = config.RadarrUrl,
                BazarrUrl = config.BazarrUrl,
                SonarrUrlMappings = config.SonarrUrlMappings,
                RadarrUrlMappings = config.RadarrUrlMappings,
                BazarrUrlMappings = config.BazarrUrlMappings,

                // Shoko (single-instance, like Jellyseerr)
                ShokoUrl = config.ShokoUrl,
                ShokoUrlMappings = config.ShokoUrlMappings,

                // Multi-instance Sonarr/Radarr (no API keys exposed). Enabled flag is exposed so
                // the config page can render a per-instance toggle and arr-links can filter
                // disabled instances from the dropdown without a round-trip.
                SonarrInstances = config.GetSonarrInstances().Select(i => new BootstrapArrInstance { Name = i.Name, Url = i.Url, UrlMappings = i.UrlMappings, Enabled = i.Enabled }),
                RadarrInstances = config.GetRadarrInstances().Select(i => new BootstrapArrInstance { Name = i.Name, Url = i.Url, UrlMappings = i.UrlMappings, Enabled = i.Enabled }),

                // Corruption flags so the frontend can surface a toast without waiting for an
                // action endpoint to round-trip a corruption error envelope.
                SonarrInstancesCorrupt = config.IsSonarrInstancesCorrupt(),
                RadarrInstancesCorrupt = config.IsRadarrInstancesCorrupt(),

                // What each Custom tag rule matches, by rule id (the chip tooltip's second line).
                CustomTagRuleSources = CustomTagRuleSourcesForAdmins(config),
            };
        }

        /// <summary>The Custom tag rules as every client may see them: id, label and icon, in table order.</summary>
        private static BootstrapCustomTagRule[] CustomTagRulesForClients(PluginConfiguration config)
        {
            var matcher = CustomTagMatcher.For(config);
            return matcher.Rules.Select((rule, i) => new BootstrapCustomTagRule { Id = matcher.Ids[i], Label = rule.Label, Icon = rule.Icon }).ToArray();
        }

        /// <summary>The tag or collection each Custom tag rule matches, by id (admins only).</summary>
        private static BootstrapCustomTagSource[] CustomTagRuleSourcesForAdmins(PluginConfiguration config)
        {
            var matcher = CustomTagMatcher.For(config);
            return matcher.Rules.Select((rule, i) => new BootstrapCustomTagSource { Id = matcher.Ids[i], Match = rule.Match, Value = rule.Value }).ToArray();
        }

        /// <summary>A group's tag images for the web (label -> slug, version and size), or null when there are none.</summary>
        private static Dictionary<string, BootstrapTagImage>? PublicTagImages(TagImageStore store)
        {
            var images = store.Current;
            return images.Any
                ? images.All.ToDictionary(i => i.Label, i => new BootstrapTagImage { Slug = i.Slug, Version = i.Version, Width = i.Width, Height = i.Height }, StringComparer.Ordinal)
                : null;
        }

        // Anonymous: `loadLoginImageEarly` asks for it before the user signs in, and gets
        // what SignedOutConfig names. A signed-in user gets the full payload.
        [HttpGet("public-config")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        public ActionResult GetPublicConfig()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
            {
                return StatusCode(503);
            }

            var publicConfig = BuildPublicConfig(config, IsAdminUser());
            return new JsonResult(User?.Identity?.IsAuthenticated == true ? publicConfig : Features.Platform.Services.SignedOutConfig.Of(publicConfig));
        }

        /// <summary>
        /// Publish item looks only for targets the caller can see. The library's
        /// user-aware lookup applies Jellyfin's library and parental access checks,
        /// including series targets whose scoped look is inherited by children.
        /// No shared response cache or ETag is used for this per-request projection.
        /// </summary>
        private List<TagLookItemOverride>? VisibleItemLooks(PluginConfiguration config)
        {
            if (User?.Identity?.IsAuthenticated != true) return null;
            var looks = TagLookValidation.NormalizeItemOverrides(config.TagLookItemOverrides);
            if (looks is null) return null;
            var user = UserHelper.GetCurrentUserId(User) is { } id && id != Guid.Empty ? _userManager?.GetUserById(id) : null;
            if (user is null || _libraryManager is null) return null;
            var visible = looks.Where(look => _libraryManager.GetItemById<BaseItem>(Guid.Parse(look.ItemId), user) is not null).ToList();
            return visible.Count == 0 ? null : visible;
        }

        /// <summary>
        /// The public config payload. Shared by /public-config and /bootstrap so the
        /// field list lives in one place. The Seerr URLs go only to a signed-in caller
        /// who may use Seerr.
        /// </summary>
        private BootstrapPublicConfig BuildPublicConfig(PluginConfiguration config, bool isAdmin)
        {
            var (arrProgressActive, arrArrivalActive) = ArrSearchApi.Gates(config);
            // Expose whether TMDB is configured as a boolean so all users
            // (including non-admin) can use TMDB-dependent features like
            // Reviews and Elsewhere without leaking the actual API key.
            var tmdbEnabled = !string.IsNullOrWhiteSpace(config.TMDB_API_KEY);

            // Same reasoning as tmdbEnabled above -- expose only whether an
            // MDBList key is configured, never the key itself.
            var mdblistEnabled = !string.IsNullOrWhiteSpace(config.MdblistApiKey);

            // Maintenance banner state comes from the runtime state (in-memory), not just the
            // saved toggle: a scheduled window or a timed manual window is active without the
            // admin toggle being on, and carries its own message and end time for the countdown.
            var mmState = _maintenanceModeService.GetStatus();
            var mmActive = mmState.IsActive || config.MaintenanceModeEnabled;
            var mmMessage = mmState.IsActive && !string.IsNullOrWhiteSpace(mmState.Message)
                ? mmState.Message
                : config.MaintenanceModeMessage;

            string jellyseerrBaseUrl = string.Empty;
            string jellyseerrUrlMappings = string.Empty;
            // For the "Open in Seerr" links. Not for whom the administrator has shut out of Seerr, except an administrator, who reads it in the settings.
            if (User?.Identity?.IsAuthenticated == true
                && (isAdmin || !Shared.Seerr.SeerrUserLookup.IsJellyseerrImportBlocked(UserHelper.GetCurrentUserId(User)?.ToString("N") ?? string.Empty, config)))
            {
                jellyseerrBaseUrl = Shared.Seerr.SeerrAddresses.Parse(config.JellyseerrUrls, Shared.Seerr.SeerrAddressSeparators.Lines).FirstOrDefault() ?? string.Empty;
                jellyseerrUrlMappings = config.JellyseerrUrlMappings ?? string.Empty;
            }

            return new BootstrapPublicConfig
            {
                // Jellyfin Enhanced Settings
                TmdbEnabled = tmdbEnabled,
                ToastDuration = config.ToastDuration,
                HelpPanelAutocloseDelay = config.HelpPanelAutocloseDelay,
                EnableCustomSplashScreen = config.EnableCustomSplashScreen,
                SplashScreenImageUrl = Features.Platform.Services.SplashImage.Resolve(config.SplashScreenImageUrl, JellyfinEnhanced.Instance?.WebPath),

                // Jellyfin Elsewhere Settings
                ElsewhereEnabled = config.ElsewhereEnabled,
                DEFAULT_REGION = config.DEFAULT_REGION,
                DEFAULT_PROVIDERS = config.DEFAULT_PROVIDERS,
                IGNORE_PROVIDERS = config.IGNORE_PROVIDERS,
                ElsewhereSeasonProviders = config.ElsewhereSeasonProviders,
                ElsewhereUseSeerrRegion = config.ElsewhereUseSeerrRegion,
                ElsewhereCustomBrandingText = config.ElsewhereCustomBrandingText,
                ElsewhereCustomBrandingImageUrl = config.ElsewhereCustomBrandingImageUrl,
                ElsewhereCustomBrandingIconVersion = Shared.Branding.ElsewhereBrandingIcon.Version(JellyfinEnhanced.BrandingDirectory),
                ClearLocalStorageTimestamp = config.ClearLocalStorageTimestamp,
                ClearTranslationCacheTimestamp = config.ClearTranslationCacheTimestamp,

                // Default User Settings
                AutoPauseEnabled = config.AutoPauseEnabled,
                AutoResumeEnabled = config.AutoResumeEnabled,
                AutoPipEnabled = config.AutoPipEnabled,
                AutoSkipIntro = config.AutoSkipIntro,
                AutoSkipOutro = config.AutoSkipOutro,
                AutoSkipRecap = config.AutoSkipRecap,
                AutoSkipPreview = config.AutoSkipPreview,
                AutoSkipCommercial = config.AutoSkipCommercial,
                LongPress2xEnabled = config.LongPress2xEnabled,
                SubtitleSyncButtonEnabled = config.SubtitleSyncButtonEnabled,
                PipButtonEnabled = config.PipButtonEnabled,
                JumpBackButtonEnabled = config.JumpBackButtonEnabled,
                RandomButtonEnabled = config.RandomButtonEnabled,
                RandomIncludeMovies = config.RandomIncludeMovies,
                RandomIncludeShows = config.RandomIncludeShows,
                RandomUnwatchedOnly = config.RandomUnwatchedOnly,
                RandomScopeCurrentContainer = config.RandomScopeCurrentContainer,
                ShowWatchProgress = config.ShowWatchProgress,
                WatchProgressDefaultMode = config.WatchProgressDefaultMode,
                WatchProgressTimeFormat = config.WatchProgressTimeFormat,
                ShowFileSizes = config.ShowFileSizes,
                ShowItemBitrate = config.ShowItemBitrate,
                RemoveContinueWatchingEnabled = config.RemoveContinueWatchingEnabled,
                ShowAudioLanguages = config.ShowAudioLanguages,
                Shortcuts = config.Shortcuts,
                ShowReviews = config.ShowReviews,
                ShowUserReviews = config.ShowUserReviews,
                ReviewsExpandedByDefault = config.ReviewsExpandedByDefault,
                HideReviewsFromHiddenUsers = config.HideReviewsFromHiddenUsers,
                HideReviewsFromDisabledUsers = config.HideReviewsFromDisabledUsers,
                ShowAwards = config.ShowAwards,
                ShowAnilistReviews = config.ShowAnilistReviews,
                ReviewTranslationEnabled = config.ReviewTranslationEnabled,
                ReviewTranslationServer = config.ReviewTranslationEnabled && !string.IsNullOrWhiteSpace(config.ReviewTranslationUrl),
                DoesTheDogDieEnabled = config.DoesTheDogDieEnabled && !string.IsNullOrWhiteSpace(config.DoesTheDogDieApiKey),
                MdblistEnabled = mdblistEnabled,
                MdblistRatingsEnabled = config.MdblistRatingsEnabled,
                MdblistRatingsShowOnItemDetails = config.MdblistRatingsShowOnItemDetails,
                MdblistRatingsSources = config.MdblistRatingsSources,
                MdblistRatingsShowPercentSymbol = config.MdblistRatingsShowPercentSymbol,
                MdblistRatingsScale = config.MdblistRatingsScale,
                MdblistRatingsSourceScales = config.MdblistRatingsSourceScales,
                MdblistRatingsScaleOnPosters = config.MdblistRatingsScaleOnPosters,
                ShowReleaseDates = config.ShowReleaseDates,
                ShowUserRatingOnPosters = config.ShowUserRatingOnPosters,
                ShowUserRatingDash = config.ShowUserRatingDash,
                PauseScreenEnabled = config.PauseScreenEnabled,
                PauseScreenDelaySeconds = config.PauseScreenDelaySeconds,
                ShowPlaybackRatingBadge = config.ShowPlaybackRatingBadge,
                NativePosterTagsEnabled = config.NativePosterTagsEnabled,
                TagStyleWebActive = config.TagStylesEnabled && config.TagStyleTarget is "web" or "both"
                    && (config.TagStylesAllowUserPreset || !TagStyleSet.Parse(config.TagStyleOverrides, config.TagStylePreset).IsEmpty),
                // Tag Styles: user presets
                TagStylesAllowUserPreset = config.TagStylesEnabled && config.TagStylesAllowUserPreset,
                TagStylePreset = TagStyleKeys.NormalizePreset(config.TagStylePreset),
                QualityTagsEnabled = config.QualityTagsEnabled,
                ShowResolutionTag = config.ShowResolutionTag,
                ShowSourceTag = config.ShowSourceTag,
                // Source and edition defaults.
                ShowEditionTag = config.ShowEditionTag,
                ShowRuntimeTag = config.ShowRuntimeTag,
                ShowVersionsTag = config.ShowVersionsTag,
                ShowBitrateTag = config.ShowBitrateTag,
                ShowAspectRatioTag = config.ShowAspectRatioTag,
                ShowFrameRateTag = config.ShowFrameRateTag,
                EditionTagOrder = config.EditionTagOrder,
                RuntimeTagOrder = config.RuntimeTagOrder,
                VersionsTagOrder = config.VersionsTagOrder,
                BitrateTagOrder = config.BitrateTagOrder,
                AspectRatioTagOrder = config.AspectRatioTagOrder,
                FrameRateTagOrder = config.FrameRateTagOrder,
                ShowLowQualitySourceTag = config.ShowLowQualitySourceTag,
                ShowDynamicRangeTag = config.ShowDynamicRangeTag,
                ShowSpecialFormatTag = config.ShowSpecialFormatTag,
                ShowVideoCodecTag = config.ShowVideoCodecTag,
                ShowAudioInfoTag = config.ShowAudioInfoTag,
                ResolutionTagOrder = config.ResolutionTagOrder,
                SourceTagOrder = config.SourceTagOrder,
                DynamicRangeTagOrder = config.DynamicRangeTagOrder,
                SpecialFormatTagOrder = config.SpecialFormatTagOrder,
                VideoCodecTagOrder = config.VideoCodecTagOrder,
                AudioInfoTagOrder = config.AudioInfoTagOrder,
                GenreTagsEnabled = config.GenreTagsEnabled,
                LanguageTagsEnabled = config.LanguageTagsEnabled,
                RatingTagsEnabled = config.RatingTagsEnabled,
                AgeRatingTagsEnabled = config.AgeRatingTagsEnabled,
                LogoTagsEnabled = config.LogoTagsEnabled,
                StatusTagsEnabled = config.StatusTagsEnabled,
                AwardsTagsEnabled = config.AwardsTagsEnabled,
                AwardsTagsPosition = config.AwardsTagsPosition,
                AwardsTagsImdb = config.AwardsTagsImdb,
                AwardsTagsCertifiedFresh = config.AwardsTagsCertifiedFresh,
                AwardsTagsOscar = config.AwardsTagsOscar,
                AwardsTagsEmmy = config.AwardsTagsEmmy,
                AwardsTagsLetterboxd = config.AwardsTagsLetterboxd,
                AwardsTagImageSizes = AwardImageSettings.NormalizeSizes(config.AwardsTagImageSizes),
                AwardsTagImageArrangement = AwardImageSettings.NormalizeArrangement(config.AwardsTagImageArrangement),
                AwardsTagsOrder = AwardImageSettings.NormalizeOrder(config.AwardsTagsOrder),
                CustomTagsEnabled = config.CustomTagsEnabled,
                PeopleTagsEnabled = config.PeopleTagsEnabled,
                DisableAllShortcuts = config.DisableAllShortcuts,
                DefaultSubtitleStyle = config.DefaultSubtitleStyle,
                DefaultSubtitleSize = config.DefaultSubtitleSize,
                DefaultSubtitleFont = config.DefaultSubtitleFont,
                DefaultSubtitleTextEffect = config.DefaultSubtitleTextEffect,
                DisableCustomSubtitleStyles = config.DisableCustomSubtitleStyles,
                DefaultLanguage = config.DefaultLanguage,
                // Overlay positions
                QualityTagsPosition = config.QualityTagsPosition,
                GenreTagsPosition = config.GenreTagsPosition,
                LanguageTagsPosition = config.LanguageTagsPosition,
                LanguageTagsPriority = config.LanguageTagsPriority,
                LanguageTagsPriorityStrict = config.LanguageTagsPriorityStrict,
                LanguageTagsMergeRegions = config.LanguageTagsMergeRegions,
                QualityTagsPreferredAudioLanguage = config.QualityTagsPreferredAudioLanguage,
                SeriesQualityAggregation = Shared.MediaTags.SeriesQualityAggregation.Normalize(config.SeriesQualityAggregation),
                QualityHideSdr = config.QualityHideSdr,
                QualityMinimumResolution = QualityDisplayRules.Minimum(config.QualityMinimumResolution),
                QualityHdrDisplayMode = QualityDisplayRules.Mode(config.QualityHdrDisplayMode),
                QualityVideoCodecDisplayMode = QualityDisplayRules.Mode(config.QualityVideoCodecDisplayMode),
                QualityAudioDisplayMode = QualityDisplayRules.Mode(config.QualityAudioDisplayMode),
                QualityTagsAudioLanguageFromUser = config.QualityTagsAudioLanguageFromUser,
                RatingTagsPosition = config.RatingTagsPosition,
                RatingTagsOnMovies = config.RatingTagsOnMovies,
                RatingTagsOnSeries = config.RatingTagsOnSeries,
                RatingTagsOnSeasons = config.RatingTagsOnSeasons,
                RatingTagsOnEpisodes = config.RatingTagsOnEpisodes,
                RatingTagsOnContinueWatching = config.RatingTagsOnContinueWatching,
                RatingTagsOnNextUp = config.RatingTagsOnNextUp,
                RatingTagsShowCommunity = config.RatingTagsShowCommunity,
                RatingTagsShowCritic = config.RatingTagsShowCritic,
                // Multi-source rating defaults.
                RatingTagsSources = RatingSourceSettings.Defaults(config),
                RatingTagsMinScore = RatingSourceSettings.NormalizeMinimum(config.RatingTagsMinScore),
                RatingTagsColorByScore = config.RatingTagsColorByScore,
                // Language Tags display starting defaults (normalized)
                LanguageTagsShowAudio = config.LanguageTagsShowAudio,
                LanguageTagsShowSubtitles = config.LanguageTagsShowSubtitles,
                LanguageTagsStyle = LanguageTagDisplay.NormalizeStyle(config.LanguageTagsStyle),
                LanguageTagsCountBadge = LanguageTagDisplay.NormalizeCountBadge(config.LanguageTagsCountBadge),
                AgeRatingTagsPosition = config.AgeRatingTagsPosition,
                // Logos group: its starting corner and the administrator's (read-only) choices.
                LogoTagsPosition = config.LogoTagsPosition,
                LogoTagsMovieMode = LogoTagRules.MovieMode(config.LogoTagsMovieMode),
                LogoTagsSeriesMode = LogoTagRules.SeriesMode(config.LogoTagsSeriesMode),
                LogoTagsMaxLogos = LogoTagRules.Max(config.LogoTagsMaxLogos),
                StatusTagsPosition = config.StatusTagsPosition,
                // Custom tag group: starting corner and rules.
                CustomTagsPosition = config.CustomTagsPosition,
                // Rule ids, labels and icons only: the tag or collection a rule matches is
                // admin-only (CustomTagRuleSources in the private config).
                CustomTagRules = CustomTagRulesForClients(config),
                StatusTagsJustAdded = config.StatusTagsJustAdded,
                StatusTagsNewRelease = config.StatusTagsNewRelease,
                StatusTagsTrending = config.StatusTagsTrending,
                StatusTagsSchedule = config.StatusTagsSchedule,
                StatusTagsMilestones = config.StatusTagsMilestones,
                StatusTagsSeriesStatus = config.StatusTagsSeriesStatus,
                StatusTagsScenes = config.StatusTagsScenes,
                // Leaving soon / direct-play families: starting values, and whether a
                // Leaving soon source is set (never its URL, key or collection names).
                StatusTagsLeaving = config.StatusTagsLeaving,
                StatusTagsDirectPlay = config.StatusTagsDirectPlay,
                LeavingSoonAvailable = LeavingSoonSources.Configured(config),
                // Whether administrators can mark, keep and postpone removals from the item menu (the actions
                // switch and a Maintainerr or Reclaimerr address); the rows themselves are admin-only on the server.
                MaintainerrActionsAvailable = LeavingSoonSources.MaintainerrActionsEnabled(config) || LeavingSoonSources.ReclaimerrActionsEnabled(config),
                // Whether anyone signed in can ask for a removal (Reclaimerr, as their linked account through its trusted-proxy sign-in).
                RemovalRequestsAvailable = LeavingSoonSources.RemovalRequestsEnabled(config),
                LeavingSoonProvider = LeavingSoonSources.UsesReclaimerr(config) ? "reclaimerr" : "maintainerr",
                StatusTagsOnCollections = config.StatusTagsOnCollections,
                StatusTagsJustAddedDays = config.StatusTagsJustAddedDays,
                StatusTagsNewReleaseDays = config.StatusTagsNewReleaseDays,
                // Poster tag layout starting defaults (normalized; null = built-in)
                TagLayout = TagLayoutRules.NormalizeLayout(config.TagLayout),
                TagLayouts = TagLayoutRules.NormalizeProfiles(config.TagLayouts),
                TagGroupOrder = TagLayoutRules.NormalizeOrder(config.TagGroupOrder),
                TagGroupCaps = TagLayoutRules.NormalizeCaps(config.TagGroupCaps),
                TagGroupScopes = TagLayoutRules.NormalizeScopes(config.TagGroupScopes),
                // Hidden tags: Tag Styles labels whose chips never draw (normalized; null = none), and the
                // ratings on hidden age rating boards, which the web matches badges by
                TagHiddenValues = TagHiddenRules.Normalize(config.TagHiddenValues),
                TagHiddenAgeRatings = TagHiddenRules.HiddenAgeRatings(TagHiddenRules.Normalize(config.TagHiddenValues)),
                // Tag text: the chip text an administrator set instead of a tag's own (canonical JSON; null = none)
                TagTextOverrides = TagTextRules.Normalize(config.TagTextOverrides),
                // Quality tag images (#958): label -> the image the web shows instead of that chip's text (null = none)
                QualityTagImages = PublicTagImages(TagImageStore.Quality),
                AwardsTagImages = PublicTagImages(TagImageStore.Awards),
                TagLabelDensity = TagLayoutRules.NormalizeDensity(config.TagLabelDensity),
                TagScale = TagLayoutRules.NormalizeScale(config.TagScale),
                TagGap = TagLayoutRules.NormalizeGap(config.TagGap),
                TagEdgeSpacing = TagLayoutRules.NormalizeEdgeSpacing(config.TagEdgeSpacing) ?? "default",
                TagKindLooks = TagLayoutRules.NormalizeKindLooks(config.TagKindLooks),
                // Tag look rules starting default (normalized; null = none)
                TagLookRules = TagLookValidation.NormalizeRules(config.TagLookRules),
                // Server-wide per-item looks (normalized; null = none): ids and looks only,
                // and only for signed-in callers (item ids are not for the login page).
                TagLookItemOverrides = VisibleItemLooks(config),
                // Per-shape tag looks starting default (normalized; null = none)
                TagShapeOverrides = TagShapeRules.NormalizeDefaults(config.TagShapeOverrides),
                ShowRatingInPlayer = config.ShowRatingInPlayer,

                TagsCacheTtlDays = config.TagsCacheTtlDays,
                DisableTagsOnSearchPage = config.DisableTagsOnSearchPage,
                TagsHideOnHover = config.TagsHideOnHover,
                TagCacheServerMode = config.TagCacheServerMode,
                EnableTagsLocalStorageFallback = config.EnableTagsLocalStorageFallback,

                // Seerr Search Settings
                JellyseerrEnabled = config.JellyseerrEnabled,
                JellyseerrShowSearchResults = config.JellyseerrShowSearchResults,
                JellyseerrSearchExcludeLibraryItems = config.JellyseerrSearchExcludeLibraryItems,
                JellyseerrShowReportButton = config.JellyseerrShowReportButton,
                JellyseerrShowIssueIndicator = config.JellyseerrShowIssueIndicator,
                JellyseerrEnable4KRequests = config.JellyseerrEnable4KRequests,
                JellyseerrEnable4KTvRequests = config.JellyseerrEnable4KTvRequests,
                ShowCollectionsInSearch = config.ShowCollectionsInSearch,
                JellyseerrShowAdvanced = config.JellyseerrShowAdvanced,
                JellyseerrSingleSeasonRequestOnly = config.JellyseerrSingleSeasonRequestOnly,
                JellyseerrShowQuotaInfo = config.JellyseerrShowQuotaInfo,
                ShowElsewhereOnJellyseerr = config.ShowElsewhereOnJellyseerr,
                JellyseerrUseMoreInfoModal = config.JellyseerrUseMoreInfoModal,
                JellyseerrAvailablePosterLinksToJellyfin = config.JellyseerrAvailablePosterLinksToJellyfin,
                AddRequestedMediaToWatchlist = config.AddRequestedMediaToWatchlist,
                SyncJellyseerrWatchlist = config.SyncJellyseerrWatchlist,
                JellyseerrAutoImportUsers = config.JellyseerrAutoImportUsers,
                JellyseerrShowSimilar = config.JellyseerrShowSimilar,
                JellyseerrShowRecommended = config.JellyseerrShowRecommended,
                JellyseerrShowRequestMoreOnSeries = config.JellyseerrShowRequestMoreOnSeries,
                JellyseerrShowNetworkDiscovery = config.JellyseerrShowNetworkDiscovery,
                JellyseerrFilterYear = config.JellyseerrFilterYear,
                JellyseerrFilterScore = config.JellyseerrFilterScore,
                JellyseerrFilterVotes = config.JellyseerrFilterVotes,
                JellyseerrFilterRuntime = config.JellyseerrFilterRuntime,
                JellyseerrFilterGenres = config.JellyseerrFilterGenres,
                JellyseerrFilterLanguage = config.JellyseerrFilterLanguage,
                JellyseerrFilterContentRating = config.JellyseerrFilterContentRating,
                JellyseerrFilterStreaming = config.JellyseerrFilterStreaming,
                JellyseerrFilterKeywords = config.JellyseerrFilterKeywords,
                JellyseerrFilterRole = config.JellyseerrFilterRole,
                JellyseerrShowGenreDiscovery = config.JellyseerrShowGenreDiscovery,
                JellyseerrShowTagDiscovery = config.JellyseerrShowTagDiscovery,
                JellyseerrShowPersonDiscovery = config.JellyseerrShowPersonDiscovery,
                JellyseerrShowCollectionDiscovery = config.JellyseerrShowCollectionDiscovery,
                JellyseerrShowDetailPageLink = config.JellyseerrShowDetailPageLink,
                JellyseerrShowDetailPageLinkAsText = config.JellyseerrShowDetailPageLinkAsText,
                JellyseerrExcludeLibraryItems = config.JellyseerrExcludeLibraryItems,
                JellyseerrExcludeBlocklistedItems = config.JellyseerrExcludeBlocklistedItems,
                JellyseerrDisableCache = config.JellyseerrDisableCache,
                JellyseerrBaseUrl = jellyseerrBaseUrl,
                JellyseerrUrlMappings = jellyseerrUrlMappings,

                // Bookmarks Settings
                BookmarksEnabled = config.BookmarksEnabled,
                BookmarksUsePluginPages = config.BookmarksUsePluginPages,
                BookmarksUseCustomTabs = config.BookmarksUseCustomTabs,
                BookmarksUseNativeTab = config.BookmarksUseNativeTab,

                // Arr Links Settings
                ArrLinksEnabled = config.ArrLinksEnabled,
                ShowArrLinksAsText = config.ShowArrLinksAsText,
                ArrLinksShowStatusSingle = config.ArrLinksShowStatusSingle,

                // Arr Search Settings
                ArrSearchEnabled = config.ArrSearchEnabled,
                ArrSearchManageEnabled = config.ArrSearchManageEnabled,
                ArrProgressActive = arrProgressActive,
                ArrArrivalActive = arrArrivalActive,

                // Arr Tags Sync Settings
                ArrTagsSyncEnabled = config.ArrTagsSyncEnabled,
                ArrTagsPrefix = config.ArrTagsPrefix,
                ArrTagsShowAsLinks = config.ArrTagsShowAsLinks,
                ArrTagsLinksFilter = config.ArrTagsLinksFilter,
                ArrTagsLinksHideFilter = config.ArrTagsLinksHideFilter,

                // Audio Language Tags Sync Settings
                AudioLanguageTagSyncEnabled = config.AudioLanguageTagSyncEnabled,
                AudioLanguageTagPrefix = config.AudioLanguageTagPrefix,
                AudioLanguageTagShowAsLinks = config.AudioLanguageTagShowAsLinks,

                // Letterboxd Settings
                LetterboxdEnabled = config.LetterboxdEnabled,
                ShowLetterboxdLinkAsText = config.ShowLetterboxdLinkAsText,
                // Metadata Icons (Druidblack)
                MetadataIconsEnabled = config.MetadataIconsEnabled,

                // Icon Settings
                UseIcons = config.UseIcons,
                IconStyle = config.IconStyle,

                // Extras Settings
                ColoredRatingsEnabled = config.ColoredRatingsEnabled,
                ThemeSelectorEnabled = config.ThemeSelectorEnabled,
                ColoredActivityIconsEnabled = config.ColoredActivityIconsEnabled,
                PluginIconsEnabled = config.PluginIconsEnabled,
                EnableLoginImage = config.EnableLoginImage,
                ActiveStreamsEnabled = config.ActiveStreamsEnabled,
                ActiveStreamsAllUsers = config.ActiveStreamsAllUsers,
                AnalyticsEnabled = config.AnalyticsEnabled,
                AnalyticsShareUsageCounts = config.AnalyticsShareUsageCounts,

                // Requests Page Settings
                DownloadsPageEnabled = config.DownloadsPageEnabled,
                DownloadsPageShowIssues = config.DownloadsPageShowIssues,
                ShowDownloadsInRequests = config.ShowDownloadsInRequests,
                DownloadsUsePluginPages = config.DownloadsUsePluginPages,
                DownloadsUseCustomTabs = config.DownloadsUseCustomTabs,
                DownloadsUseNativeTab = config.DownloadsUseNativeTab,
                DownloadsPagePollingEnabled = config.DownloadsPagePollingEnabled,
                DownloadsPollIntervalSeconds = config.DownloadsPollIntervalSeconds,
                DownloadsFilterByUserRequests = config.DownloadsFilterByUserRequests,
                DownloadsShowHistory = config.DownloadsShowHistory,
                DownloadsHistoryAdminOnly = config.DownloadsHistoryAdminOnly,
                DownloadsTabBadgeEnabled = config.DownloadsTabBadgeEnabled,
                DownloadsTabBadgeAccent = config.DownloadsTabBadgeAccent,
                DownloadsStatusBadgeEnabled = config.DownloadsStatusBadgeEnabled,
                DownloadsStatusBadgeAccent = config.DownloadsStatusBadgeAccent,

                // Calendar Page Settings
                CalendarPageEnabled = config.CalendarPageEnabled,
                CalendarUseCustomTabs = config.CalendarUseCustomTabs,
                CalendarUsePluginPages = config.CalendarUsePluginPages,
                CalendarUseNativeTab = config.CalendarUseNativeTab,
                CalendarFirstDayOfWeek = config.CalendarFirstDayOfWeek,
                CalendarTimeFormat = config.CalendarTimeFormat,
                CalendarHighlightFavorites = config.CalendarHighlightFavorites,
                CalendarHighlightWatchedSeries = config.CalendarHighlightWatchedSeries,
                CalendarFilterByLibraryAccess = config.CalendarFilterByLibraryAccess,
                CalendarShowOnlyRequested = config.CalendarShowOnlyRequested,
                CalendarForceOnlyRequested = config.CalendarForceOnlyRequested,
                ShokoConfigured = config.IsShokoConfigured(),

                // Recommendations Page Settings
                RecommendationsPageEnabled = config.RecommendationsPageEnabled,
                RecommendationsUseCustomTabs = config.RecommendationsUseCustomTabs,
                RecommendationsUseNativeTab = config.RecommendationsUseNativeTab,

                // Activity Feed Settings
                ActivityFeedEnabled = config.ActivityFeedEnabled,
                ActivityFeedUseCustomTabs = config.ActivityFeedUseCustomTabs,
                ActivityFeedUseNativeTab = config.ActivityFeedUseNativeTab,
                ActivityFeedShowWatched = config.ActivityFeedShowWatched,
                ActivityFeedShowFavorited = config.ActivityFeedShowFavorited,
                ActivityFeedShowReviewed = config.ActivityFeedShowReviewed,
                ActivityFeedShowActiveStreams = config.ActivityFeedShowActiveStreams,

                // Hidden Content Settings
                HiddenContentEnabled = config.HiddenContentEnabled,
                HiddenContentUsePluginPages = config.HiddenContentUsePluginPages,
                HiddenContentUseCustomTabs = config.HiddenContentUseCustomTabs,
                HiddenContentUseNativeTab = config.HiddenContentUseNativeTab,
                HiddenContentAdmin = config.HiddenContentAdmin,

                // Catch Up Page Settings
                CatchUpEnabled = config.CatchUpEnabled,
                CatchUpUsePluginPages = config.CatchUpUsePluginPages,
                CatchUpUseCustomTabs = config.CatchUpUseCustomTabs,
                CatchUpUseNativeTab = config.CatchUpUseNativeTab,

                // Leaving soon page placement
                LeavingSoonPageEnabled = config.LeavingSoonPageEnabled,
                LeavingSoonPageUsePluginPages = config.LeavingSoonPageUsePluginPages,
                LeavingSoonPageUseCustomTabs = config.LeavingSoonPageUseCustomTabs,
                LeavingSoonPageUseNativeTab = config.LeavingSoonPageUseNativeTab,

                // Maintenance Mode
                MaintenanceModeEnabled = mmActive,
                MaintenanceModeMessage = mmMessage,
                // UTC ISO timestamp (or null when open-ended) so the banner can count down.
                MaintenanceModeEndsAt = mmState.IsActive ? mmState.EndsAt : null,
                MaintenanceModeAction = config.MaintenanceModeAction,
                // Derived, never the raw value: the stored setting can be a
                // JSON array of real user GUIDs, and every signed-in user
                // gets this. No client script reads this field —
                // enforcement is server-side — so only the shape is exposed.
                MaintenanceModeAffectedUsers = PluginConfiguration.DeriveAffectedUsersShape(config.MaintenanceModeAffectedUsers),

                // Spoiler Guard — frontend uses these to decide whether the per-show toggle appears.
                SpoilerBlurEnabled = config.SpoilerBlurEnabled,
                SpoilerBlurIntensity = config.SpoilerBlurIntensity,
                // Strip-policy fields drive the per-user override UI — only
                // admin-enabled categories surface an opt-out toggle.
                SpoilerStripSeriesOverview = config.SpoilerStripSeriesOverview ?? config.SpoilerStripOverview,
                SpoilerStripOverview = config.SpoilerStripOverview,
                SpoilerStripTags = config.SpoilerStripTags,
                SpoilerStripChapters = config.SpoilerStripChapters,
                SpoilerStripTaglines = config.SpoilerStripTaglines,
                SpoilerStripRatings = config.SpoilerStripRatings,
                SpoilerStripPremiereDate = config.SpoilerStripPremiereDate,
                SpoilerReplaceTitle = config.SpoilerReplaceTitle,
                SpoilerStripCast = config.SpoilerStripCast,
                SpoilerStripReviews = config.SpoilerStripReviews,
                // Gates the per-user "Seek previews" opt-out row.
                SpoilerBlurTrickplay = config.SpoilerBlurTrickplay,
                SpoilerKeepSeasonPosters = config.SpoilerKeepSeasonPosters,
                SpoilerKeepEpisodeThumbnails = config.SpoilerKeepEpisodeThumbnails,
                SpoilerAutoEnableOnFirstPlay = config.SpoilerAutoEnableOnFirstPlay,
                // First play only ever protects a series, so the per-user first-play row hides when series are off.
                SpoilerAutoEnableSeries = config.SpoilerAutoEnableSeries,
                // Advanced category reveals: clients only need the master flag
                // (to gate the per-user opt-out row in the settings panel);
                // the six per-category strip toggles are server-only strip
                // policy and are deliberately not exposed.
                SpoilerAdvancedMode = config.SpoilerAdvancedMode,
            };
        }

        /// <summary>
        /// How current the caller's page is: the stamp it compares with its own (docs/rewrite/live.md). Three counters from
        /// memory, no file or database read. Asking also registers the device for the push.
        /// </summary>
        [HttpGet("live")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        public ActionResult GetLive()
        {
            if (UserHelper.GetCurrentUserId(User) is not { } userId) return Forbid();
            LiveState.Current.Opened(UserHelper.GetClaimValue(User, "Jellyfin-DeviceId"));
            return Content(LiveState.Current.For(userId.ToString("N")));
        }

        /// <summary>
        /// One-request client bootstrap: everything plugin.js used to fetch in its
        /// first two stages (version, public config, admin-only private config,
        /// delivery-plugin presence, the five per-user documents) plus the ordered
        /// component-script list. Every part reuses the builder behind the
        /// corresponding standalone endpoint, so the shapes are identical and the
        /// existing endpoints stay as they are for the config page, other callers
        /// and clients that cached an older plugin.js.
        ///
        /// Security: [Authorize] (no anonymous variant — the login screen keeps
        /// using /public-config); the private config is included only when the
        /// caller passes the same IsAdminUser() gate as /private-config (null
        /// otherwise); the user documents are always those of the TOKEN's user —
        /// there is no userId parameter to point elsewhere. An API key has no user and is refused.
        /// </summary>
        [HttpGet("bootstrap")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        public ActionResult GetBootstrap()
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (!userId.HasValue || userId.Value == Guid.Empty)
            {
                return Forbid();
            }

            // UserConfigurationManager expects folder names in N format (without dashes),
            // matching AuthorizeUserConfigAccess.
            var authorizedUserId = userId.Value.ToString("N");

            // Before anything is read: what changes from here on makes the page ask again.
            var stamp = LiveState.Current.For(authorizedUserId);
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
            {
                return StatusCode(503);
            }

            var answers = LiveState.Current.Answers(authorizedUserId, () => _userManager?.GetUserById(userId.Value) is { } account ? MediaTagsApi.TagCache.AccessFingerprint(account) : null);
            LiveState.Current.Opened(UserHelper.GetClaimValue(User, "Jellyfin-DeviceId"));

            // This page load's tag pipeline is about to ask for a tag-cache delta: if the caller reads the
            // tag cache and their access set has expired, start computing it now (in the background; the
            // response neither waits for it nor carries anything from it).
            if (config.TagCacheServerMode)
            {
                var tokenUserId = userId.Value;
                var users = _userManager;
                MediaTagsApi.TagCache.WarmUserAccess(tokenUserId, () => users.GetUserById(tokenUserId));
            }

            IReadOnlyList<string>? componentScripts = null;
            try
            {
                componentScripts = Features.Platform.Services.ClientScriptBundle.GetComponentScripts();
            }
            catch (Exception ex)
            {
                // The client falls back to fetching js/component-scripts.json itself.
                _logger.Error($"[Bootstrap] Could not read the component-script manifest: {ex.Message}");
            }

            IReadOnlyList<BootstrapComponentGroup>? componentGroups = null;
            try
            {
                componentGroups = Features.Platform.Services.ClientScriptBundle.GetComponentGroupsDocument();
            }
            catch (Exception ex)
            {
                // The client then loads the whole manifest as one group.
                _logger.Error($"[Bootstrap] Could not read the component-group file: {ex.Message}");
            }

            var isAdmin = IsAdminUser();

            var settingsSnapshot = TryLoadUserDocument("settings.json", authorizedUserId, () => LoadRevisionedSettings(authorizedUserId));
            var bookmarkSnapshot = TryLoadUserDocument("bookmark.json", authorizedUserId, () => BookmarksApi.Documents.Read(_userConfigurationManager, authorizedUserId));
            var hiddenContent = TryLoadUserDocument("hidden-content.json", authorizedUserId, () => _hiddenContentDocumentService.LoadUserHiddenContentDocument(authorizedUserId, () => _spoilerSeerrRedactor.LoadRows(userId.ToString(), HttpContext, _requestUsers)));
            var prefetched = BuildBootstrapPrefetched(config, userId.Value, authorizedUserId, isAdmin);
            // What a page may name goes by the titles this user hides and guards, too.
            Func<string>? titles = hiddenContent is null || (config.SpoilerBlurEnabled && prefetched.SpoilerBlurSeries is null) ? null
                : () => TransportJson.DigestOf(new object?[] { hiddenContent, prefetched.SpoilerBlurSeries });
            return TransportJson.Create(new BootstrapResponse
            {
                Version = JellyfinEnhanced.Instance?.Version.ToString() ?? "unknown",
                // Lets the client confirm the payload belongs to the user it expects
                // (a token swap during a user switch must never be applied silently).
                UserId = authorizedUserId,
                PublicConfig = BuildPublicConfig(config, isAdmin),
                PrivateConfig = isAdmin ? BuildPrivateConfig(config) : null,
                // This user's answer, which the public config shared by everyone cannot carry. The list of
                // trusted users behind it is never sent.
                ActiveStreamsAllowed = ActiveSessionsService.MayRead(config, isAdmin, userId.Value),
                // Same name checks the client used to run against GET /Plugins.
                HasCustomTabs = IsPluginInstalled("Custom Tabs"),
                HasPluginPages = IsPluginInstalled("Plugin Pages"),
                UserSettings = new BootstrapUserDocuments
                {
                    Settings = settingsSnapshot?.Settings,
                    SettingsRevision = settingsSnapshot?.Revision,
                    Shortcuts = TryLoadUserDocument("shortcuts.json", authorizedUserId, () => _userConfigurationManager.GetUserConfigurationStrict<UserShortcuts>(authorizedUserId, "shortcuts.json")),
                    // This client reads the snapshot. A page of an older release that stayed open across the
                    // update reads this list when somebody signs in, and then saves it whole.
                    Bookmark = bookmarkSnapshot == null ? null : TryLoadUserDocument("bookmark.json", authorizedUserId, () => WholeBookmarkList(bookmarkSnapshot.Document)),
                    BookmarkSnapshot = bookmarkSnapshot,
                    Elsewhere = TryLoadUserDocument("elsewhere.json", authorizedUserId, () => _userConfigurationManager.GetUserConfigurationStrict<ElsewhereSettings>(authorizedUserId, "elsewhere.json")),
                    HiddenContent = hiddenContent,
                },
                ComponentScripts = componentScripts,
                // Which modules load together and on demand (js/component-groups.json).
                ComponentGroups = componentGroups,
                Prefetched = prefetched,
                Live = new BootstrapLive { Stamp = stamp, Answers = answers, Kept = LiveState.Current.Kept(authorizedUserId, stamp, answers, titles, _pluginSecret.Get()) },
            });
        }

        /// <summary>
        /// Small answers the component modules ask for on every page load, carried
        /// in the bootstrap so they cost no request of their own. Each value is the
        /// exact body of its standalone endpoint (which stays for every other
        /// caller) under the same gate, or null when that endpoint would be needed
        /// anyway: the feature is off, the caller may not read it, or answering
        /// would mean an upstream round trip (Seerr) or a failure the endpoint
        /// reports itself (a corrupt Spoiler Guard file). The client takes each
        /// value at most once and only shortly after the response, and otherwise
        /// asks the endpoint as before.
        ///   SpoilerBlurSeries    — GET spoiler-blur/series (the caller's own state)
        ///   SeerrUserStatus      — GET jellyseerr/user-status, when no Seerr lookup is needed
        ///   SeerrStatus          — GET jellyseerr/status, from the 30-second probe cache only
        ///   ActiveStreamSessions — GET active-streams/sessions, for whom ActiveSessionsService.MayRead allows
        ///   TagStripRevision     — the StripRevision POST tag-data answers carry (no endpoint of its
        ///                          own), null when the Spoiler Guard state could not be read
        /// </summary>
        private BootstrapPrefetched BuildBootstrapPrefetched(PluginConfiguration config, Guid userId, string authorizedUserId, bool isAdmin)
        {
            UserSpoilerBlur? spoilerBlurSeries = null;
            object? seerrUserStatus = null;
            object? seerrStatus = null;
            List<object>? activeStreamSessions = null;

            if (config.SpoilerBlurEnabled)
            {
                spoilerBlurSeries = TryReadSpoilerBlurStateForBootstrap(authorizedUserId);
            }

            // Lets the web batch fallback check what it kept from earlier pages before
            // its first request (tags/tag-pipeline.js); unknown when the state is unreadable.
            string? tagStripRevision = !Shared.SpoilerGuard.SpoilerTagDataStripper.IsConfigured(config)
                ? Shared.SpoilerGuard.SpoilerTagDataStripper.NoTagStrip
                : spoilerBlurSeries == null
                    ? null
                    : _spoilerSeerrRedactor.TagStripRevision(config, spoilerBlurSeries, authorizedUserId);

            // The client gets the same list GET spoiler-blur/series sends: no title the caller may not see.
            if (spoilerBlurSeries != null)
            {
                try
                {
                    spoilerBlurSeries = Shared.SpoilerGuard.SpoilerTitleVisibility.WithoutHiddenTitles(_libraryManager, () => _requestUsers.Get(userId), spoilerBlurSeries);
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[Bootstrap] Could not check which Spoiler Guard titles the user may see: {ex.Message}");
                    spoilerBlurSeries = null;
                }
            }

            if (config.JellyseerrEnabled)
            {
                // Same "D"-format id GetJellyseerrUserStatus reads from the token.
                seerrUserStatus = SeerrApi.Status.TryBuildSeerrUserStatusWithoutLookup(config, userId.ToString(), isAdmin);

                // Asked at startup by the issue reporter only.
                if (config.JellyseerrShowReportButton)
                {
                    var reachable = TryGetCachedSeerrReachability();
                    if (reachable.HasValue)
                    {
                        seerrStatus = SeerrApi.Status.SeerrStatusResponse(reachable.Value);
                    }
                }
            }

            if (ActiveSessionsService.MayRead(config, isAdmin, userId))
            {
                try
                {
                    activeStreamSessions = _activeSessionsService.BuildActiveSessionList(isAdmin, _spoilerSeerrRedactor.LoadRows(userId.ToString(), HttpContext, _requestUsers));
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[Bootstrap] Could not list active sessions: {ex.Message}");
                }
            }

            return new BootstrapPrefetched
            {
                SpoilerBlurSeries = spoilerBlurSeries,
                SeerrUserStatus = seerrUserStatus,
                SeerrStatus = seerrStatus,
                ActiveStreamSessions = activeStreamSessions,
                TagStripRevision = tagStripRevision,
            };
        }

        /// <summary>
        /// The bookmarks for a page of an older release. That page saves the whole list, so a null, which cannot be sent, is
        /// left out alone.
        /// </summary>
        private static UserBookmark? WholeBookmarkList(string document)
        {
            var list = UserConfigurationManager.ParseStored<UserBookmark>(document);
            foreach (var (id, bookmark) in list?.Bookmarks.ToArray() ?? [])
            {
                if (bookmark is null) list!.Bookmarks.Remove(id);
            }

            return list;
        }

        /// <summary>
        /// Loads one per-user document for the bootstrap payload. A failure yields
        /// null (the client then applies the same defaults it uses when the
        /// standalone endpoint fails) instead of failing the whole bootstrap.
        /// </summary>
        private T? TryLoadUserDocument<T>(string fileName, string authorizedUserId, Func<T?> load) where T : class
        {
            try
            {
                return load();
            }
            catch (Exception ex) when (UserConfigurationManager.IsDamage(ex) && StaysWhenDamagedAttribute.Marks(typeof(T)))
            {
                // The read has said it once; the file is as damaged at the next page load.
                return null;
            }
            catch (Exception ex)
            {
                _logger.Error($"[Bootstrap] Failed to load {fileName} for {_userDisplayResolver.ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return null;
            }
        }

        /// <summary>
        /// Whether a plugin with exactly this name is loaded and running right now. A plugin
        /// that is disabled (after the restart that unloads it) or failed to load serves
        /// nothing, so the client must treat it as absent; one disabled, deleted or updated
        /// but not yet restarted is still loaded and serving, so it counts as present.
        /// </summary>
        private bool IsPluginInstalled(string name)
        {
            try
            {
                return _pluginManager.Plugins.Any(p => string.Equals(p.Name, name, StringComparison.Ordinal)
                    && p.Instance != null);
            }
            catch (Exception ex)
            {
                _logger.Warning($"[Bootstrap] Could not enumerate installed plugins: {ex.Message}");
                return false;
            }
        }

        /// <summary>
        /// The caller's Spoiler Guard state exactly as GET spoiler-blur/series returns
        /// it on success, for the bootstrap payload. Null when the file cannot be read
        /// cleanly: the client then asks that endpoint, which reports a damaged file.
        /// </summary>
        private UserSpoilerBlur? TryReadSpoilerBlurStateForBootstrap(string userKey)
        {
            var fileName = Features.SpoilerGuard.Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            try
            {
                if (!_userConfigurationManager.UserConfigurationExists(userKey, fileName))
                {
                    return new UserSpoilerBlur();
                }

                return _userConfigurationManager.ReadUserConfiguration<UserSpoilerBlur>(userKey, fileName);
            }
            catch (Exception)
            {
                // The strict reader logs read/parse failures; the endpoint reports them.
                return null;
            }
        }
    }
}
