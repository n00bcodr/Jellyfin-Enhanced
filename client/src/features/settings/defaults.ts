import type { SettingsBridge, SettingsDocument } from './host';
import { INHERITED_KEYS, inheritance } from './inheritance';
import { normalizeRatingSources, resolveRatingColorByScore, resolveRatingMinScore } from '../shared/rating-settings';
import { SUBTITLE_LOOKS } from '../shared/subtitle-looks';
export function loadSettings(JE: SettingsBridge): SettingsDocument {
        const userSettings = JE.userConfig?.settings || {};
        const pluginDefaults = JE.pluginConfig || {};

        const hardcodedDefaults: SettingsDocument = {
            autoPauseEnabled: true, autoResumeEnabled: false, autoPipEnabled: false,
            autoSkipIntro: false, autoSkipOutro: false, autoSkipRecap: false, autoSkipPreview: false, autoSkipCommercial: false,
            selectedStylePresetIndex: 0, selectedFontSizePresetIndex: 2, selectedFontFamilyPresetIndex: 0, selectedTextEffectPresetIndex: 0,
            customSubtitleTextColor: '#FFFFFFFF', customSubtitleBgColor: '#00000000',
            usingCustomColors: false,
            disableCustomSubtitleStyles: false,
            subtitleVerticalPosition: 95, subtitleHorizontalPosition: 50,
            randomButtonEnabled: true,
            randomIncludeMovies: true, randomIncludeShows: true, randomUnwatchedOnly: false,
            randomScopeCurrentContainer: false, randomSourceId: '',
            showWatchProgress: false, showFileSizes: false, showItemBitrate: false, requestsStatusBadgeEnabled: true, showAudioLanguages: true, removeContinueWatchingEnabled: false,
            watchProgressMode: 'percentage',
            itemBitrateMode: 'video',
            watchProgressTimeFormat: 'hours',
            pauseScreenEnabled: true,
            pauseScreenDelaySeconds: 5,
            useNativePosterTags: true,
            qualityTagsEnabled: false, genreTagsEnabled: false, languageTagsEnabled: false, ratingTagsEnabled: false, ageRatingTagsEnabled: false, statusTagsEnabled: false, logoTagsEnabled: false, awardsTagsEnabled: false, awardsTagsPosition: 'top-left', peopleTagsEnabled: false, tagsHideOnHover: false,
            showResolutionTag: true, showSourceTag: true, showDynamicRangeTag: true, showSpecialFormatTag: true, showVideoCodecTag: true, showAudioInfoTag: true,
            // Source and edition preferences.
            showEditionTag: true, editionTagOrder: 7,
            showRuntimeTag: false, runtimeTagOrder: 8, showAspectRatioTag: false, aspectRatioTagOrder: 9, showFrameRateTag: false, frameRateTagOrder: 10, showVersionsTag: false, versionsTagOrder: 11, showBitrateTag: false, bitrateTagOrder: 12, showLowQualitySourceTag: false,
            resolutionTagOrder: 1, sourceTagOrder: 2, dynamicRangeTagOrder: 3, specialFormatTagOrder: 4, videoCodecTagOrder: 5, audioInfoTagOrder: 6,
            qualityTagsPosition: 'top-left', genreTagsPosition: 'top-right', languageTagsPosition: 'bottom-left', ratingTagsPosition: 'bottom-right', ageRatingTagsPosition: 'bottom-right', logoTagsPosition: 'bottom-left', statusTagsPosition: 'top-right',
            ratingTagsOnMovies: true, ratingTagsOnSeries: true, ratingTagsOnSeasons: true, ratingTagsOnEpisodes: true, ratingTagsOnContinueWatching: true, ratingTagsOnNextUp: true, ratingTagsShowCommunity: true, ratingTagsShowCritic: true,
            statusTagsJustAdded: true, statusTagsNewRelease: true, statusTagsTrending: true,
            statusTagsSchedule: true, statusTagsMilestones: true, statusTagsSeriesStatus: false, statusTagsScenes: false,
            statusTagsLeaving: false, statusTagsDirectPlay: false,
            // Custom tag group (the administrator's tag/collection rules, tags/customtags.js).
            customTagsEnabled: false, customTagsPosition: 'top-left',
            // Language Tags display (normalized in tags/languagetags.js).
            languageTagsShowAudio: true, languageTagsShowSubtitles: false, languageTagsStyle: 'flags', languageTagsCountBadge: 'off',
            // Poster tag layout scalars (0 = a document from before layouts; see core/tag-layout.js).
            tagLayout: 'corners', tagLabelDensity: 'full', tagLayoutSettingsVersion: 0,
            tagScale: 'default', tagGap: 'default',
            qualityAudioDisplayMode: 'highest', qualityVideoCodecDisplayMode: 'highest', qualityHdrDisplayMode: 'highest',
            qualityMinimumResolution: 'off', qualityHideSdr: false,
            qualityTagsPreferredAudioLanguage: '',
            // Series/season quality aggregation policy.
            seriesQualityAggregation: 'representative',
            showRatingInPlayer: true,
            reviewsExpandedByDefault: false,
            contentWarningsExpanded: false,
            displayLanguage: '',
            calendarDisplayMode: 'list',
            calendarDefaultViewMode: 'agenda',
            disableAllShortcuts: false, longPress2xEnabled: false, subtitleSyncButtonEnabled: false, pipButtonEnabled: false, jumpBackButtonEnabled: false, lastOpenedTab: 'shortcuts'
        };

        // The administrator's default is named as the setting with a capital letter; for these another name is asked as well.
        const pluginDefaultAliases: Record<string, string> = {
            selectedStylePresetIndex: 'DefaultSubtitleStyle',
            selectedFontSizePresetIndex: 'DefaultSubtitleSize',
            selectedFontFamilyPresetIndex: 'DefaultSubtitleFont',
            selectedTextEffectPresetIndex: 'DefaultSubtitleTextEffect',
            displayLanguage: 'DefaultLanguage',
            watchProgressMode: 'WatchProgressDefaultMode'
        };

        /**
         * Resolves a default value from pluginDefaults for a given camelCase key.
         */
        const getPluginDefault = (key: string) =>
            [key, key.charAt(0).toUpperCase() + key.slice(1), pluginDefaultAliases[key] ?? key].map(name => pluginDefaults[name]).find(value => value != null);

        // Seed with all keys from the stored user settings so that any field not
        // listed in hardcodedDefaults (e.g. fields added in newer plugin versions,
        // or fields the frontend doesn't actively manage) is preserved as-is and
        // not silently dropped when currentSettings is written back to the server.
        const mergedSettings: SettingsDocument = { ...userSettings };
        for (const key in hardcodedDefaults) {
            const value = userSettings[key];
            // An empty array or an object is a corrupted value.
            const usable = value != null && (typeof value !== 'object' || (Array.isArray(value) && value.length > 0));
            mergedSettings[key] = usable ? value : getPluginDefault(key) ?? hardcodedDefaults[key];
        }

        // Personal language policy: retain null inheritance and intentional empty arrays.
        // Do not resolve admin values here, or an unrelated save would pin today's policy.
        mergedSettings.languageTagsPriority = JE.core?.mediaLanguage?.priorityList(userSettings.languageTagsPriority) ?? null;
        mergedSettings.languageTagsPriorityStrict = typeof userSettings.languageTagsPriorityStrict === 'boolean'
            ? userSettings.languageTagsPriorityStrict : null;

        // Source scores: retain legacy includes for old documents and preserve an intentional empty list.
        mergedSettings.ratingTagsSources = normalizeRatingSources(userSettings.ratingTagsSources);
        mergedSettings.ratingTagsMinScore = resolveRatingMinScore(userSettings.ratingTagsMinScore, pluginDefaults.RatingTagsMinScore);
        mergedSettings.ratingTagsColorByScore = resolveRatingColorByScore(userSettings.ratingTagsColorByScore, pluginDefaults.RatingTagsColorByScore);

        // Structured layout settings: the loop above treats object values as
        // corrupt, so these are carried over explicitly. A missing or malformed
        // value is null, meaning "inherit" — core/tag-layout.js resolves it
        // (user → admin default → built-in) without writing the derived
        // value back, so a legacy document stays legacy until the user saves
        // a layout setting.
        // The locks per item go through core/tag-look.js, the looks per shape through core/tag-layout.js.
        for (const key of ['tagLayouts', 'tagGroupCaps', 'tagGroupScopes', 'tagLayoutLocks', 'tagShapeOverrides']) {
            const value = userSettings[key];
            mergedSettings[key] = value && typeof value === 'object' && !Array.isArray(value) ? value : null;
        }
        // The same for lists: the order of the groups, opacity and size of each kind (core/tag-layout.js validates and clamps them when
        // it reads them), and the look rules (core/tag-look.js).
        for (const key of ['tagGroupOrder', 'tagKindLooks', 'tagLookRules']) {
            const value = userSettings[key];
            mergedSettings[key] = Array.isArray(value) ? value : null;
        }
        // And for names: the corners' edge spacing and the Tag Styles preset. Never the plugin's default: that would pin what the
        // administrator has chosen today.
        for (const key of ['tagEdgeSpacing', 'tagStylePreset']) {
            const value = userSettings[key];
            mergedSettings[key] = value && typeof value === 'string' ? value : null;
        }
        mergedSettings.tagScale = userSettings.tagScale ?? null;
        mergedSettings.tagGap = userSettings.tagGap ?? null;

        mergedSettings.displayLanguage = userSettings.displayLanguage ?? (getPluginDefault('displayLanguage') || '');
        mergedSettings.lastOpenedTab = userSettings.lastOpenedTab || 'shortcuts';

        // The player draws the colours, so they are the style's unless somebody picked colours by hand. A style that the
        // administrator gave has none of its own yet, or, applied by an earlier version, still those of the style before.
        const styleIndex = Number(mergedSettings.selectedStylePresetIndex), style = SUBTITLE_LOOKS[styleIndex];
        const nonePicked = mergedSettings.customSubtitleTextColor === hardcodedDefaults.customSubtitleTextColor
            && mergedSettings.customSubtitleBgColor === hardcodedDefaults.customSubtitleBgColor;
        if (style && mergedSettings.usingCustomColors !== true && (styleIndex > 0 || !nonePicked)) {
            mergedSettings.customSubtitleTextColor = style.textColor;
            mergedSettings.customSubtitleBgColor = style.bgColor;
        }

        // Language presentation enums are normalized on both load and server save.
        mergedSettings.languageTagsStyle = String(mergedSettings.languageTagsStyle).trim().toLowerCase() === 'codes' ? 'codes' : 'flags';
        const languageBadge = String(mergedSettings.languageTagsCountBadge).trim().toLowerCase();
        mergedSettings.languageTagsCountBadge = ['only', 'both'].includes(languageBadge) ? languageBadge : 'off';

        // Fields that follow the administrator while unset: shown resolved,
        // saved as null until the user changes them (see saveUserSettings).
        const defaults: SettingsDocument = {};
        const inherited = new Set<string>();
        for (const key of INHERITED_KEYS) {
            defaults[key] = getPluginDefault(key) ?? hardcodedDefaults[key];
            if (userSettings[key] == null) inherited.add(key);
        }
        inheritance.set(mergedSettings, { defaults, inherited });
        return mergedSettings;

}
