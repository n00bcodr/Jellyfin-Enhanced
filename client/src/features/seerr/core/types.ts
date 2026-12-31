/**
 * Seerr domain values as this feature consumes them. Network data enters as
 * `unknown` and only becomes one of these types through the guards in
 * decode.ts. Fields are the consumed ones; a result object can carry more
 * (other features read them), which the guards leave untouched so cached
 * results keep their identity (a request updates the cached result itself).
 */

export interface SeerrSeasonStatus {
    seasonNumber?: number;
    status?: number | null;
    status4k?: number | null;
}
export interface SeerrDownload {
    title?: string | null;
    status?: string | null;
    size?: number | null;
    sizeLeft?: number | null;
    estimatedCompletionTime?: string | null;
    episode?: { seasonNumber?: number | null } | null;
}
export interface SeerrSeasonRequest { seasonNumber?: number; status?: number | null }
export interface SeerrRequestSummary { is4k?: boolean | null; status?: number | null; seasons?: SeerrSeasonRequest[] | null }
export interface SeerrMediaInfo {
    id?: number | null;
    tvdbId?: number | null;
    status?: number | null;
    status4k?: number | null;
    jellyfinMediaId?: string | null;
    jellyfinMediaId4k?: string | null;
    /** Set by JE's server: this user has no such item in Jellyfin (see openableItemId). */
    jellyfinMediaIdHidden?: boolean | null;
    jellyfinMediaId4kHidden?: boolean | null;
    seasons?: SeerrSeasonStatus[] | null;
    downloadStatus?: SeerrDownload[] | null;
    downloadStatus4k?: SeerrDownload[] | null;
    requests?: SeerrRequestSummary[] | null;
}
/** A movie's collection; the badge needs only its name, the collection card and modal its id. */
export interface SeerrCollectionRef {
    id?: number | null;
    name?: string | null;
    posterPath?: string | null;
    backdropPath?: string | null;
}
/** A search/discovery result, or a synthetic collection card. */
export interface SeerrMediaItem {
    id: number;
    mediaType: string;
    title?: string | null;
    name?: string | null;
    originalTitle?: string | null;
    originalName?: string | null;
    posterPath?: string | null;
    backdropPath?: string | null;
    overview?: string | null;
    voteAverage?: number | null;
    releaseDate?: string | null;
    firstAirDate?: string | null;
    mediaInfo?: SeerrMediaInfo | null;
    collection?: SeerrCollectionRef | null;
}
export interface SearchPage {
    page?: number;
    totalPages?: number;
    totalResults: number;
    results: SeerrMediaItem[];
}
export interface RelatedPage {
    page: number;
    totalPages: number;
    totalResults: number;
    results: SeerrMediaItem[];
}
export interface UserStatus {
    active: boolean;
    userFound: boolean;
    reason?: string;
    message?: string;
    jellyseerrUserId?: string | number;
    canRequestAdvanced?: boolean;
    /** Whether Seerr takes the user's requests for somebody else ("Request as"); null when the server does not know. */
    canSetRequestUser?: boolean | null;
    /** Whether the server answers the user's reads of issues; null when it does not know. */
    canViewIssues?: boolean | null;
    /** Which of the user's requests Seerr approves on its own; null when the server does not know. */
    autoApprove?: AutoApprove | null;
    /** Which requests in the user's own name are taken, by their rights in Seerr; null when the server does not know. */
    canRequest?: AutoApprove | null;
    /** Which Seerr this is, without saying anything about its address: it changes when another address or key is saved. */
    seerr?: string;
}
export interface AutoApprove { movie?: boolean; tv?: boolean; movie4k?: boolean; tv4k?: boolean }
export interface QuotaSide {
    limit?: number | null;
    used?: number | null;
    remaining?: number | null;
    days?: number | null;
    restricted?: boolean | null;
    nextResetAt?: string | null;
}
export interface UserQuota { movie?: QuotaSide | null; tv?: QuotaSide | null }
export interface RequestSettings { partialRequestsEnabled: boolean; enableSpecialEpisodes: boolean }
export interface OverrideRule {
    id?: number | string | null;
    radarrServiceId?: number | null;
    sonarrServiceId?: number | null;
    language?: string | null;
    genre?: string | null;
    keywords?: string | null;
    users?: string | null;
    profileId?: number | null;
    rootFolder?: string | null;
    tags?: (number | string)[] | number | string | null;
}
/**
 * Who was chosen under "Request as", beside their number: that is somebody else's in another Seerr. The server looks this
 * person up in the Seerr the request goes to. `seerr` says in which one they have the number (UserStatus.seerr); it is not sent.
 */
export interface RequestedFor { jellyfinUserId: string | null; name: string; seerr?: string }
/** Explicit settings a request carries; empty means "let override rules decide". */
export interface RequestSettingsOverride {
    serverId?: number;
    profileId?: number;
    rootFolder?: string;
    tags?: number[];
    /** The Seerr user the request is for ("Request as", administrators). */
    userId?: number;
    requestedFor?: RequestedFor;
    /** The Seerr these were chosen in (UserStatus.seerr): the server sends them to no other one. */
    seerr?: string;
}
export interface QualityProfile { id: number; name?: string | null }
export interface RootFolder { path: string; freeSpace?: number | null }
export interface AdvancedServer {
    id: number;
    name?: string | null;
    /** Which server it is, for somebody who does not read the names: "Radarr 1" is one in every Seerr. */
    key?: string | null;
    isDefault?: boolean | null;
    is4k?: boolean | null;
    activeProfileId?: number | null;
    activeDirectory?: string | null;
    activeTags?: number[] | null;
    /** Sonarr's own defaults for anime series (anime-defaults.ts). */
    activeAnimeProfileId?: number | null;
    activeAnimeDirectory?: string | null;
    activeAnimeTags?: number[] | null;
    /** Its profiles, folders and tags could not be read: a request can name the server, and Seerr takes its defaults. */
    unread?: boolean | null;
    qualityProfiles: QualityProfile[];
    rootFolders: RootFolder[];
    tags: ServiceTag[];
}
/** A Radarr or Sonarr tag as Seerr lists it for a server. */
export interface ServiceTag { id: number; label: string }
/** A Seerr user a request can be made for ("Request as"). */
export interface RequestableUser {
    id: number;
    displayName?: string | null;
    username?: string | null;
    jellyfinUserId?: string | null;
}
export interface AdvancedRequestData {
    servers: AdvancedServer[];
    tags: number[];
    /** "Request as" choices: administrators only, else empty. */
    users: RequestableUser[];
    /** They are only the first of them: all are read by themselves (fetchRequestableUsers). */
    moreUsers?: boolean;
    /** The signed-in user's Seerr id, the "Request as" default. */
    currentUserId: number | null;
    /** The Seerr all of this is from (UserStatus.seerr). */
    seerr?: string;
}
/** Values the advanced options start from instead of the server defaults (an existing request). */
export interface AdvancedPreset {
    serverId?: number | undefined;
    profileId?: number | undefined;
    rootFolder?: string | undefined;
    tags?: readonly number[] | undefined;
    userId?: number | undefined;
    requestedFor?: RequestedFor | undefined;
    /** Of a choice made before: the server it was made for (whichServer). Where that is not there any more, only the person counts. */
    server?: string | undefined;
}
export interface SonarrCandidate {
    tvdbId: number;
    title?: string | null;
    year?: number | string | null;
    overview?: string | null;
    remotePoster?: string | null;
}
export interface MovieCollection {
    id: number;
    name?: string | null;
    posterPath?: string | null;
    backdropPath?: string | null;
}
export interface IssueMedia { tmdbId?: number | string | null; mediaType?: string | null }
export interface SeerrIssue { id?: number | null; media?: IssueMedia | null }
export interface IssuePage { pageInfo?: unknown; results: SeerrIssue[] }
/** One title's issues among a page of all titles' issues; `hasMore`: Seerr has further pages. */
export interface MediaIssuePage extends IssuePage { hasMore: boolean }
/** A Seerr details document. Its consumers decode the parts they read. */
export type SeerrDetails = object;

/** The season-selection view of a TV details document. */
export interface TvSeason {
    seasonNumber: number;
    name?: string | null;
    episodeCount?: number | null;
    airDate?: string | null;
    jeYear?: string | null;
}
export interface TvDetailsView {
    seasons: TvSeason[];
    name?: string | null;
    title?: string | null;
    backdropPath?: string | null;
    jeSpoilerGuard?: boolean | null;
    externalTvdbId: number | null;
    mediaInfo: SeerrMediaInfo | null;
}
