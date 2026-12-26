(() => {
"use strict";
(() => {
  // client/src/host/admin-config-host.ts
  function globals() {
    return window;
  }
  function engine() {
    return globals().JEAdmin;
  }
  function requireEngine() {
    const value = engine();
    if (!value) throw new Error("The Jellyfin Enhanced settings engine has not loaded");
    return value;
  }

  // client/src/admin/config/per-user-props.ts
  var PER_USER_PROPS = [
    "AgeRatingTagsEnabled",
    "AgeRatingTagsPosition",
    "AspectRatioTagOrder",
    "AudioInfoTagOrder",
    "AutoPauseEnabled",
    "AutoPipEnabled",
    "AutoResumeEnabled",
    "AutoSkipCommercial",
    "AutoSkipIntro",
    "AutoSkipOutro",
    "AutoSkipPreview",
    "AutoSkipRecap",
    "AwardsTagsEnabled",
    "AwardsTagsPosition",
    "BitrateTagOrder",
    "CustomTagsEnabled",
    "CustomTagsPosition",
    "DefaultLanguage",
    "DefaultSubtitleFont",
    "DefaultSubtitleSize",
    "DefaultSubtitleStyle",
    "DefaultSubtitleTextEffect",
    "DisableCustomSubtitleStyles",
    "DynamicRangeTagOrder",
    "EditionTagOrder",
    "FrameRateTagOrder",
    "GenreTagsEnabled",
    "GenreTagsPosition",
    "HiddenContentDefaultEnabled",
    "HiddenContentDefaultExperimentalHideCollections",
    "HiddenContentDefaultFilterCalendar",
    "HiddenContentDefaultFilterContinueWatching",
    "HiddenContentDefaultFilterDiscovery",
    "HiddenContentDefaultFilterLibrary",
    "HiddenContentDefaultFilterNextUp",
    "HiddenContentDefaultFilterRecommendations",
    "HiddenContentDefaultFilterRequests",
    "HiddenContentDefaultFilterSearch",
    "HiddenContentDefaultFilterUpcoming",
    "HiddenContentDefaultShowButtonCast",
    "HiddenContentDefaultShowButtonDetails",
    "HiddenContentDefaultShowButtonJellyseerr",
    "HiddenContentDefaultShowButtonLibrary",
    "HiddenContentDefaultShowHideButtons",
    "HiddenContentDefaultShowHideConfirmation",
    "JumpBackButtonEnabled",
    "LanguageTagsEnabled",
    "LanguageTagsPosition",
    "LogoTagsEnabled",
    "LogoTagsPosition",
    "LongPress2xEnabled",
    "PauseScreenDelaySeconds",
    "PauseScreenEnabled",
    "PeopleTagsEnabled",
    "PipButtonEnabled",
    "QualityHideSdr",
    "QualityTagsEnabled",
    "QualityTagsPosition",
    "RandomButtonEnabled",
    "RandomIncludeMovies",
    "RandomIncludeShows",
    "RandomScopeCurrentContainer",
    "RandomUnwatchedOnly",
    "RatingTagsColorByScore",
    "RatingTagsEnabled",
    "RatingTagsPosition",
    "RatingTagsShowCommunity",
    "RatingTagsShowCritic",
    "RemoveContinueWatchingEnabled",
    "ResolutionTagOrder",
    "ReviewsExpandedByDefault",
    "RuntimeTagOrder",
    "ShowAspectRatioTag",
    "ShowAudioInfoTag",
    "ShowAudioLanguages",
    "ShowBitrateTag",
    "ShowDynamicRangeTag",
    "ShowEditionTag",
    "ShowFileSizes",
    "ShowFrameRateTag",
    "ShowItemBitrate",
    "ShowLowQualitySourceTag",
    "ShowRatingInPlayer",
    "ShowResolutionTag",
    "ShowRuntimeTag",
    "ShowSourceTag",
    "ShowSpecialFormatTag",
    "ShowVersionsTag",
    "ShowVideoCodecTag",
    "ShowWatchProgress",
    "SourceTagOrder",
    "SpecialFormatTagOrder",
    "StatusTagsDirectPlay",
    "StatusTagsEnabled",
    "StatusTagsJustAdded",
    "StatusTagsLeaving",
    "StatusTagsMilestones",
    "StatusTagsNewRelease",
    "StatusTagsPosition",
    "StatusTagsScenes",
    "StatusTagsSchedule",
    "StatusTagsSeriesStatus",
    "StatusTagsTrending",
    "SubtitleSyncButtonEnabled",
    "TagsHideOnHover",
    "VersionsTagOrder",
    "VideoCodecTagOrder",
    "WatchProgressDefaultMode",
    "WatchProgressTimeFormat"
  ];

  // client/src/admin/config/per-user-entry.ts
  var JEAdmin = requireEngine();
  JEAdmin.setPerUser(PER_USER_PROPS);
})();
})();
//# sourceMappingURL=per-user.js.map
