import { isRecord } from './decode';
import type { AdvancedServer } from './types';

/**
 * Sonarr's anime defaults, as Seerr's own request dialog applies them (upstream eed536fb): a series TMDB lists the
 * "anime" keyword for starts from the server's anime quality profile, root folder and tags.
 */

/** TMDB's keyword id for "anime": Seerr's ANIME_KEYWORD_ID (server/api/themoviedb/constants.ts). */
const ANIME_KEYWORD_ID = 210024;

/** Whether a details document carries TMDB's anime keyword. Spoiler Guard moves a protected title's keywords to `jeRuleKeywords`. */
export function isAnimeMedia(details: unknown): boolean {
    if (!isRecord(details)) return false;
    const keywords: unknown = Array.isArray(details.jeRuleKeywords) ? details.jeRuleKeywords : details.keywords;
    return Array.isArray(keywords) && keywords.some((keyword: unknown) => isRecord(keyword) && Number(keyword.id) === ANIME_KEYWORD_ID);
}

export interface ServerDefaults { profileId: number | null; rootFolder: string | null; tags: readonly number[] }

/**
 * What the advanced options start from on this server. An anime quality profile or root folder that is unset or no
 * longer offered falls back to the regular one; anime tags never do: a server without them gets none, as in Seerr.
 */
export function serverDefaults(server: AdvancedServer, isAnime: boolean): ServerDefaults {
    const regular: ServerDefaults = { profileId: server.activeProfileId ?? null, rootFolder: server.activeDirectory ?? null, tags: server.activeTags ?? [] };
    if (!isAnime) return regular;
    const { activeAnimeProfileId: profileId, activeAnimeDirectory: rootFolder } = server;
    return {
        profileId: profileId && server.qualityProfiles.some(profile => profile.id === profileId) ? profileId : regular.profileId,
        rootFolder: rootFolder?.trim() && server.rootFolders.some(folder => folder.path === rootFolder) ? rootFolder : regular.rootFolder,
        tags: server.activeAnimeTags ?? []
    };
}
