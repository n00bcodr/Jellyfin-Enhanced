import { isNumber, isRecord, isString } from './decode';
import type { OverrideRule, RequestSettingsOverride } from './types';

/** Seerr's anime keyword: Seerr keeps an anime series out of every rule that does not name it. */
const ANIME_KEYWORD_ID = 210024;

/** The media fields override rules match on, read from whatever item or details document a caller passes. */
export interface RuleMedia {
    originalLanguage: string | null;
    /** Null when the document carries neither genreIds nor genres: a genre rule then cannot be judged. */
    genreIds: number[] | null;
    /** Null when the document carries no keyword list: a keyword rule then cannot be judged. */
    keywordIds: number[] | null;
}

/** The keyword ids of an item or details document, or null when it has no keyword list. */
export function ruleKeywordIds(value: unknown): number[] | null {
    if (!isRecord(value)) return null;
    // Spoiler Guard moves a protected title's keywords to jeRuleKeywords so rules still see them.
    const keywords: unknown = value.jeRuleKeywords || value.keywords;
    return Array.isArray(keywords) ? keywords.map(keyword => Number(isRecord(keyword) ? keyword.id : NaN)) : null;
}

export function ruleMedia(value: unknown): RuleMedia {
    if (!isRecord(value)) return { originalLanguage: null, genreIds: null, keywordIds: null };
    const genreIds = Array.isArray(value.genreIds) ? value.genreIds.map(Number)
        : Array.isArray(value.genres) ? value.genres.map(genre => Number(isRecord(genre) ? genre.id : NaN)) : null;
    return {
        originalLanguage: isString(value.originalLanguage) && value.originalLanguage ? value.originalLanguage : null,
        genreIds,
        keywordIds: ruleKeywordIds(value)
    };
}

/** Seerr's id lists (genre, keywords, users, tags): comma-separated numbers. */
const ids = (text: unknown): number[] => String(text).split(',').map(part => Number(part.trim())).filter(Number.isFinite);
function ruleTags(tags: OverrideRule['tags']): number[] | undefined {
    if (Array.isArray(tags)) return tags.map(tag => isNumber(tag) ? tag : parseInt(tag, 10)).filter(tag => !Number.isNaN(tag));
    return tags ? ids(tags) : undefined;
}
/** How many conditions a rule sets: the most specific matching rule wins, as in Seerr. */
const specificity = (rule: OverrideRule): number =>
    [rule.genre, rule.language, rule.keywords].filter(value => String(value ?? '').trim() !== '').length;

/**
 * The override rule Seerr would apply to a regular request, for Seerr versions that apply rules only to
 * users without manage-requests permission (before 3.5) and for the administrators who can read the rules.
 * Only the rules of `defaultServerId` (the default non-4K server of the request's kind) count. A rule that
 * needs data the title does not carry is skipped, never assumed to match, and a series without known
 * keywords is not judged at all. `currentUser` is asked only when a rule names users.
 */
export async function matchOverrideRule(rules: readonly OverrideRule[], media: RuleMedia, mediaType: string, defaultServerId: number,
    currentUser: () => Promise<string | null>): Promise<{ rule: OverrideRule; settings: RequestSettingsOverride } | null> {
    const serviceIdKey = mediaType === 'movie' ? 'radarrServiceId' : 'sonarrServiceId';
    const candidates = rules.filter(rule => rule[serviceIdKey] === defaultServerId);
    if (candidates.length === 0) return null;
    const { genreIds, keywordIds } = media;
    if (keywordIds === null && (mediaType === 'tv' || candidates.some(rule => rule.keywords))) return null;
    const userId = candidates.some(rule => rule.users) ? await currentUser() : null;
    const language = (media.originalLanguage || '').toLowerCase();

    const matching = candidates.filter(rule => {
        if (mediaType === 'tv' && keywordIds?.includes(ANIME_KEYWORD_ID)
            && !(rule.keywords && ids(rule.keywords).includes(ANIME_KEYWORD_ID))) return false;
        if (rule.users && !(userId && ids(rule.users).includes(Number(userId)))) return false;
        if (rule.genre && !(genreIds && ids(rule.genre).some(id => genreIds.includes(id)))) return false;
        if (rule.language && (!language || !rule.language.split('|').some(code => code.trim().toLowerCase() === language))) return false;
        if (rule.keywords && !(keywordIds && ids(rule.keywords).some(id => keywordIds.includes(id)))) return false;
        return true;
    });
    if (matching.length === 0) return null;
    const rule = matching.reduce((best, next) => (specificity(next) > specificity(best) ? next : best));

    const settings: RequestSettingsOverride = { serverId: defaultServerId };
    if (rule.profileId !== null && rule.profileId !== undefined) settings.profileId = rule.profileId;
    if (rule.rootFolder) settings.rootFolder = rule.rootFolder;
    const tags = ruleTags(rule.tags);
    if (tags) settings.tags = tags;
    return { rule, settings };
}
