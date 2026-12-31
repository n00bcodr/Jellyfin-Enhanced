import type { LiveChange } from '../../../core/live';
import { decidesLayout } from '../layout/layout-setting';
import type { TagRuntimeBridge } from './tag-pipeline';

// ── A setting changes while the page is open (docs/rewrite/live.md) ─
//
// One feature for all poster tags: the names of the settings say what a change is about, and only that is done. A
// renderer's own setting draws its group again, a layout setting lays the cards out anew, a tag type's switch brings or
// takes one group; each does the cards on screen before the next paint and the others in idle time. What the settings
// panel changes on this page it does itself (settings-panel/media-tags-settings.ts); nothing is told about that here.

/** The tag types: their part of the names (initializeQualityTags, qualityTagsEnabled), their renderer, and the settings that say what one shows. */
const TYPES = [
    ['Quality', 'quality', /^(quality(?!TagsPosition)|seriesQuality|show\w+Tag$|\w+TagOrder$)/],
    ['Genre', 'genre', null],
    ['Language', 'language', /^(languageTags(?!Position)|tagHiddenValues)/],
    ['Rating', 'rating', /^(ratingTags(?!Position|On)|showUserR|mdblistRatings)/],
    ['AgeRating', 'agerating', null],
    ['Status', 'status', /^statusTags(?!Position)/],
    ['Awards', 'awards', /^awardsTags(?!Position)/],
    ['Logo', 'logos', /^(logoTags(?!Position)|tagHiddenValues)/],
    ['Custom', 'custom', /^customTagRule/],
] as const;
/** Where a group shows at all: tags come or go there, the others stay. A look rule can need more of an item than was asked for. */
const PLACES = /^(tagGroupScopes|ratingTagsOn|disableTagsOnSearchPage|tagLook|tagLayoutLocks)/;
/** What the server's tag entries depend on, among the settings that pages are told by name. */
const ANSWERS = /^(customTagRule|(awards|logo)Tags(?!Position)|showUserR)/;
/** How entries are had, and what the browser keeps of them: each renderer reads that as it registers. */
const SOURCE = /^(tagCacheServerMode|enableTagsLocal|tagsCacheTtl|clearLocalStorage)/;
/** After these nothing that is known of an item may be used: its tags come from elsewhere, or an administrator cleared all browsers' tags. */
const ANEW = /^(tagCacheServerMode|clearLocalStorage)/;

const lower = (name: string): string => name.charAt(0).toLowerCase() + name.slice(1);

/**
 * Keeps the tags of an open page what a fresh page would show.
 * @param sourceChanged - How entries are had changed; anew: nothing known of an item may be used any more.
 */
export function followSettings(JE: TagRuntimeBridge, sourceChanged: (anew: boolean) => void): void {
    // The status badges also go by what the server works out from settings that pages are not told (its sources of "Leaving
    // soon", a TMDB key): such a change only says `answers`, and names neither of these.
    const workedOut = (): string => `${JE.pluginConfig?.LeavingSoonAvailable}|${JE.pluginConfig?.TmdbEnabled}`;
    let known = workedOut();
    function apply({ config, settings, answers, words, user }: LiveChange): void {
        const before = known, others = (known = workedOut()) !== before;
        // Another user: every tag was dropped and is drawn from their settings (tag-pipeline.ts, on je:user-data-loaded).
        if (user) return;
        const named = [...config, ...settings], names = named.map(lower);
        const changed = (what: RegExp): boolean => names.some((name) => what.test(name));
        const source = changed(SOURCE);
        if (source) sourceChanged(changed(ANEW));
        if (answers || changed(ANSWERS)) void JE.tagPipeline?.askAnew();
        if (answers || changed(/^tagStyle/)) void JE.initializeTagStyles?.();
        if (changed(/^showUserR/)) JE.initializeUserReviewTags?.();
        for (const [type, renderer, shows] of TYPES) {
            const key = `${lower(type)}TagsEnabled`, on = !!JE.currentSettings?.[key], switched = names.includes(key);
            // On for the first time: registering it has every card looked at.
            if (on && (source || (switched && !JE.tagPipeline?.getRenderer(renderer)))) JE[`initialize${type}Tags`]?.();
            else if (switched || (on && (words || (shows && changed(shows)) || (others && type === 'Status')))) JE[`reinitialize${type}Tags`]?.();
            // (With every type off, new cards were not even looked at.)
            if (on && switched) JE.tagPipeline?.scheduleScan();
        }
        if (changed(PLACES)) JE.tagPipeline?.redraw([]);
        if (changed(/^tagsHideOnHover$/)) document.body.classList.toggle('je-tags-hide-on-hover', !!JE.currentSettings?.tagsHideOnHover);
        if (words || named.some(decidesLayout) || changed(/TagsEnabled$/)) JE.reinitializeTagLayout?.();
    }

    JE.live?.feature({
        name: 'media-tags', apply, answers: true, words: true,
        config: ['AgeRatingTags*', 'AspectRatioTag*', 'AudioInfoTag*', 'AwardsTags*', 'BitrateTag*', 'ClearLocalStorageTimestamp', 'CustomTag*', 'DisableTags*', 'DynamicRangeTag*', 'EditionTag*', 'EnableTags*', 'FrameRateTag*', 'GenreTags*',
            'LanguageTags*', 'LogoTags*', 'MdblistRatingsScale*', 'MdblistRatingsShowPercentSymbol', 'MdblistRatingsSourceScales', 'Quality*', 'RatingTags*', 'ResolutionTag*', 'RuntimeTag*', 'SeriesQuality*', 'ShowAspectRatioTag',
            'ShowAudioInfoTag', 'ShowBitrateTag', 'ShowDynamicRangeTag', 'ShowEditionTag', 'ShowFrameRateTag', 'ShowLowQualitySourceTag', 'ShowResolutionTag',
            'ShowRuntimeTag', 'ShowSourceTag', 'ShowSpecialFormatTag', 'ShowUserR*', 'ShowVersionsTag', 'ShowVideoCodecTag', 'SourceTag*', 'SpecialFormatTag*',
            'StatusTags*', 'TagCacheServerMode', 'TagEdge*', 'TagG*', 'TagHidden*', 'TagK*', 'TagL*', 'TagScale', 'TagShape*', 'TagStyle*',
            'TagText*', 'TagsCacheTtlDays', 'TagsHide*', 'VersionsTag*', 'VideoCodecTag*'],
        settings: ['ageRatingTags*', 'aspectRatioTag*', 'audioInfoTag*', 'awardsTags*', 'bitrateTag*', 'customTags*', 'dynamicRangeTag*', 'editionTag*',
            'frameRateTag*', 'genreTags*', 'languageTags*', 'logoTags*', 'quality*', 'ratingTags*', 'resolutionTag*', 'runtimeTag*', 'seriesQuality*',
            'showAspectRatioTag', 'showAudioInfoTag', 'showBitrateTag', 'showDynamicRangeTag', 'showEditionTag', 'showFrameRateTag', 'showLowQualitySourceTag',
            'showResolutionTag', 'showRuntimeTag', 'showSourceTag', 'showSpecialFormatTag', 'showVersionsTag', 'showVideoCodecTag', 'sourceTag*',
            'specialFormatTag*', 'statusTags*', 'tag*', 'versionsTag*', 'videoCodecTag*'],
    });
}
