import type { createMovieRequests } from './movie-requests';
import type { createStatusFacade } from './status';
import type {
    AdvancedPreset, AdvancedRequestData, MediaIssuePage, MovieCollection, OverrideRule, QuotaSide, RelatedPage, RequestSettings,
    RequestSettingsOverride, RequestableUser, RequestedFor, SearchPage, SeerrDetails, SeerrMediaItem, SonarrCandidate, UserQuota, UserStatus
} from './types';

/**
 * Public facades owned by the Seerr core group. Every bundle (this group's
 * and the concurrent Seerr details/discovery owners') reaches the single
 * runtime instance through these globals; import the types from here rather
 * than redeclaring them. Calls are late-bound: a member replaced on the
 * facade is what the group's own modules call next.
 */
export type SeerrStatusFacade = ReturnType<typeof createStatusFacade>;

/** Which results the search page shows: mixed, only Seerr's, or only the library's. */
export type SeerrSearchMode = 'all' | 'seerr' | 'library';

export interface ReadOptions {
    signal?: AbortSignal | null;
    skipCache?: boolean;
    skipRetry?: boolean;
    headers?: Record<string, string>;
}
export interface SearchOptions { skipCache?: boolean; signal?: AbortSignal | null; throwOnError?: boolean }
/** `throwOnError`: a failed read rejects with its reason instead of answering null. */
export interface DetailsOptions extends ReadOptions { throwOnError?: boolean }
export interface FollowUpOptions { skipCache: true; headers: Record<string, string> }
export type PageOrOptions = number | (DetailsOptions & { page?: number });
export interface IssueQuery { take?: number; skip?: number; filter?: string; sort?: string }

export interface SeerrApiFacade {
    followUpOptions(details: unknown): FollowUpOptions | undefined;
    /** The person's Seerr account. With `again` it is asked anew when nobody could say a moment ago. */
    checkUserStatus(options?: { again?: boolean }): Promise<UserStatus>;
    surfaceUserStatusBanner(status: unknown): void;
    shouldShowAdvanced(): boolean;
    /** Whether "Request as" is offered: to administrators, who alone may list Seerr's users, unless Seerr would refuse it. */
    canSetRequestUser?(): boolean;
    /** Whether Seerr approves this user's request of that type on its own, by their permissions; false while unknown. */
    willAutoApprove(mediaType: string, is4k?: boolean): boolean;
    /** Whether to offer a request of that type: false only when it is known that Seerr would refuse it. */
    mayRequest?(mediaType: string, is4k?: boolean): boolean;
    clearUserStatusCache(): void;
    search(query: string, page?: number, options?: SearchOptions): Promise<SearchPage>;
    fetchMovieCollection(tmdbId: number | string, options?: { signal?: AbortSignal | null }): Promise<MovieCollection | null>;
    /** `database`: the `seerrDatabase` the issue was read with. */
    replyToIssue(issueId: number | string, message: string, database?: string): Promise<void>;
    setIssueStatus(issueId: number | string, status: 'open' | 'resolved', database?: string): Promise<void>;
    addCollections(results: SeerrMediaItem[], options?: { signal?: AbortSignal | null }): Promise<SeerrMediaItem[]>;
    fetchTvShowDetails(tmdbId: number | string, options?: DetailsOptions): Promise<SeerrDetails | null>;
    fetchSonarrLookup(tmdbId: number | string): Promise<SonarrCandidate[]>;
    fetchTvSeasonDetails(tmdbId: number | string, seasonNumber: number, options?: ReadOptions): Promise<SeerrDetails | null>;
    fetchTmdbTvDetails(tmdbId: number | string, options?: ReadOptions): Promise<SeerrDetails | null>;
    fetchOverrideRules(): Promise<OverrideRule[]>;
    getCurrentJellyseerrUserId(): Promise<string | null>;
    /** Reads ahead what a request without chosen options waits for, so that the press sends it. */
    readRequestDefaults?(mediaType: string): void;
    /** `userId`: who the request is for, when it is somebody else, and `seerr` the one they have that number in (RequestedFor). */
    evaluateOverrideRules(mediaData: unknown, mediaType: string, is4k?: boolean, userId?: number, seerr?: string): Promise<RequestSettingsOverride | null>;
    requestMedia(tmdbId: number | string, mediaType: string, advancedSettings?: object, is4k?: boolean,
        mediaData?: unknown, tvdbId?: number | null): Promise<unknown>;
    /** For an answer that may be from before a request (core/movie-requests.ts). */
    requestsFromNow?: ReturnType<typeof createMovieRequests>['requestsFromNow'];
    answerFromNow?: ReturnType<typeof createMovieRequests>['answerFromNow'];
    requestTvSeasons(tmdbId: number | string, seasonNumbers: readonly number[], advancedSettings?: object,
        mediaData?: unknown, is4k?: boolean, tvdbId?: number | null): Promise<unknown>;
    fetchIssuesForMedia(tmdbId: number | string, mediaType: string, options?: IssueQuery): Promise<MediaIssuePage>;
    fetchIssueById(issueId: number | string): Promise<SeerrDetails | null>;
    fetchAdvancedRequestData(mediaType: string): Promise<AdvancedRequestData>;
    /** All the people of "Request as"; those that were read when not `whole`. */
    fetchRequestableUsers?(): Promise<{ users: RequestableUser[]; whole: boolean }>;
    fetchUserQuota(options?: ReadOptions): Promise<UserQuota | null>;
    fetchRequestSettings(): Promise<RequestSettings>;
    /** The settings as they were last read, for this user and this Seerr; null before that. */
    knownRequestSettings(): RequestSettings | null;
    addToWatchlist(tmdbId: number | string, mediaType: string): Promise<boolean>;
    reportIssue(mediaId: number | string, mediaType: string, problemType: unknown, message?: string,
        problemSeason?: unknown, problemEpisode?: unknown): Promise<unknown>;
    fetchSimilarMovies(tmdbId: number | string, pageOrOptions?: PageOrOptions): Promise<RelatedPage>;
    fetchRecommendedMovies(tmdbId: number | string, pageOrOptions?: PageOrOptions): Promise<RelatedPage>;
    fetchSimilarTvShows(tmdbId: number | string, pageOrOptions?: PageOrOptions): Promise<RelatedPage>;
    fetchRecommendedTvShows(tmdbId: number | string, pageOrOptions?: PageOrOptions): Promise<RelatedPage>;
    fetchMovieDetails(tmdbId: number | string, options?: DetailsOptions): Promise<SeerrDetails | null>;
    fetchCollectionDetails(collectionId: number | string, options?: Pick<DetailsOptions, 'throwOnError'>): Promise<SeerrDetails | null>;
    /**
     * The genres with their backdrops; null when they could not be read. With `onFresh` those the server still has from an
     * earlier visit are the answer, at once, and Seerr's own go to it when they read differently.
     */
    fetchGenreSlider(mediaType: string, onFresh?: (slider: unknown) => void): Promise<unknown[] | null>;
    resolveJellyseerrBaseUrl(): string;
    /** The signed-in user's Seerr streaming region once read; null until then, or when Seerr names none. */
    streamingRegion: string | null;
    /** Reads it once per user (their own Seerr setting, else Seerr's global one); null when Seerr cannot be read. */
    getStreamingRegion(): Promise<string | null>;
}

export type IconName = 'star' | 'available' | 'error' | 'cloud_off' | 'person_off' | 'pending' | 'requested'
    | 'partially_available' | 'cancel' | 'request';
export type SeerrIcons = Readonly<Record<IconName, string>>;
export interface QuotaLine { text: string; restricted: boolean; unlimited: boolean; resetText: string }
export interface SeasonAnalysis { overallStatus: number; statusSummary: string | null; total: number; availableCount?: number }
export interface InlineProgressInput { size?: number | null; sizeLeft?: number | null; status?: string | null }

/** JE.jellyseerrUI: assembled by the ui-*.js entries in load order. */
export interface SeerrUiFacade {
    icons: SeerrIcons;
    addMainStyles(): void;
    addSeasonModalStyles(): void;
    hideHoverPopover(): void;
    toggleHoverPopoverLock(lockState?: boolean): void;
    formatEtaText(downloadStatus: unknown): string | null;
    releasePosters(root?: ParentNode): void;
    isInLibrary(item: unknown): boolean;
    cardInputsKey(items: readonly unknown[]): string;
    createJellyseerrCard(item: unknown, isJellyseerrActive: boolean, jellyseerrUserFound: boolean): HTMLElement | null;
    configureRequestButton(button: HTMLButtonElement, item: unknown, isJellyseerrActive: boolean, jellyseerrUserFound: boolean): void;
    isQuotaError(error: unknown): boolean;
    showQuotaErrorDialog(error: unknown, mediaType: string): Promise<void>;
    buildQuotaChip(quota: unknown, mediaType: string): HTMLElement | null;
    /** The line of what is left of the quota, on top of `mount` (ui/quota.ts). */
    showQuotaLine(mount: HTMLElement, mediaType: string, wanted: () => boolean, className?: string): Promise<void>;
    updateJellyseerrIcon(isJellyseerrActive: boolean, jellyseerrUserFound: boolean, searchMode: SeerrSearchMode, onToggleFilter: (() => void) | null): void;
    clearInjectedSearchResults(): void;
    /** A new search has no answer yet: keeps the last row, or the place of the first one. */
    holdSearchRow(): void;
    renderJellyseerrResults(results: SeerrMediaItem[], query: string, isJellyseerrOnlyMode: boolean, isJellyseerrActive: boolean, jellyseerrUserFound: boolean): void;
    updateJellyseerrResults(newResults: readonly SeerrMediaItem[], isJellyseerrActive: boolean, jellyseerrUserFound: boolean, container?: ParentNode): void;
    showMovieRequestModal(tmdbId: number | string, title: string, searchResultItem: unknown, is4k?: boolean): Promise<void>;
    showCollectionRequestModal(collectionId: number | string, collectionName: string): Promise<void>;
    /** `onScreen`: `searchResultItem` is the title's whole details, as they are on screen now. */
    showSeasonSelectionModal(tmdbId: number | string, mediaType: string, showTitle: string, searchResultItem?: unknown, is4k?: boolean, onScreen?: boolean): Promise<void>;
}

export interface SeerrUiState {
    jellyseerrHoverPopover: HTMLElement | null;
    jellyseerrHoverLock: boolean;
    active4KPopup: HTMLElement | null;
}
/**
 * JE.internals.jellyseerrUi: the group's shared state and sibling functions.
 * Siblings are optional because the entries load (and are tested) in subsets.
 */
export interface SeerrUiInternals {
    state: SeerrUiState;
    installed?: Set<string>;
    /** Counts the request dialogs asked for (runtime.ts dialogTurn). */
    dialogTurns?: number;
    viewOrigins?: WeakMap<Element, { readonly epoch: number | null; current(): boolean }>;
    icons?: SeerrIcons;
    formatEtaText?(downloadStatus: unknown): string | null;
    fillHoverPopover?(item: SeerrMediaItem): HTMLElement | null;
    positionHoverPopover?(element: HTMLElement, x: number, y: number): void;
    createInlineProgress?(downloadStatus: InlineProgressInput | null | undefined): HTMLElement | null;
    hide4KPopup?(): void;
    /** What each 4K popup was opened for: it lives on document.body, away from its card and button group. */
    fourKSources?: WeakMap<Element, { group: HTMLElement; card: Element | null; item: SeerrMediaItem; openedAt: number }>;
    /** Puts a 4K popup back under its button group (upstream 616ed621: a scroll just after it opened). */
    position4KPopup?(popup: Element): void;
    show4KPopup?(buttonGroup: HTMLElement, item: SeerrMediaItem): void;
    addDownloadProgressHover?(button: HTMLElement, item: SeerrMediaItem): void;
    clearDownloadProgressHover?(button: HTMLElement): void;
    setStatusBadge?(card: HTMLElement, item: SeerrMediaItem, seasonAnalysis?: SeasonAnalysis | null): void;
    fetchProviderIcons?(container: HTMLElement, tmdbId: number, mediaType: string, signal?: AbortSignal): Promise<void>;
    /** Marks a card that has streaming services' icons, or has none. */
    setHasIcons?(container: HTMLElement, hasIcons: boolean): void;
    addMediaTypeBadge?(card: HTMLElement, item: SeerrMediaItem, imageContainer?: HTMLElement, label?: string): void;
    addCollectionMembershipBadge?(card: HTMLElement, item: SeerrMediaItem, imageContainer?: HTMLElement): void;
    createJellyseerrCard?(item: unknown, isJellyseerrActive: boolean, jellyseerrUserFound: boolean): HTMLElement | null;
    configureRequestButton?(button: HTMLButtonElement, item: unknown, isJellyseerrActive: boolean, jellyseerrUserFound: boolean): void;
    configureCollectionButton?(button: HTMLButtonElement, item: SeerrMediaItem): void;
    configureTvShowButton?(button: HTMLButtonElement, overallStatus: number | null | undefined, seasonAnalysis: SeasonAnalysis | null, item: SeerrMediaItem): void;
    configureMovieButton?(button: HTMLButtonElement, item: SeerrMediaItem): void;
    isQuotaError?(error: unknown): boolean;
    formatNextReset?(resetAt: unknown): string;
    formatQuotaLine?(quota: QuotaSide | null | undefined, type: string): QuotaLine;
    buildQuotaChip?(quota: unknown, mediaType: string): HTMLElement | null;
    showQuotaLine?(mount: HTMLElement, mediaType: string, wanted: () => boolean, className?: string): Promise<void>;
    showQuotaErrorDialog?(error: unknown, mediaType: string): Promise<void>;
    markCardRequested?(tmdbId: string, mediaType: string, is4k?: boolean): void;
    /** Marks what is drawn of a title in `root` while it is asked for (asked-marks.ts). */
    markDrawn?(root: ParentNode, item: SeerrMediaItem): void;
    /** Puts what Seerr has of a title by now on its cards. */
    titleChanged?(mediaType: string, tmdbId: string, change: object): void;
    /** Seerr refuses this account something it did not, or the other way round (core/account-rights.ts). */
    rightsChanged?(): void;
    analyzeSeasonStatuses?(seasons: unknown): SeasonAnalysis;
    createJellyseerrSection?(results: SeerrMediaItem[], isJellyseerrOnlyMode: boolean, isJellyseerrActive: boolean, jellyseerrUserFound: boolean): HTMLElement;
    updateSeasonList?(seasonListElement: Element | null, tvDetails: unknown, partialRequestsEnabled?: boolean,
        enableSpecialEpisodes?: boolean, is4kMode?: boolean, jellyfinSeasonMap?: Readonly<Record<number, boolean>> | null): void;
    outcomes?: RequestOutcome[];
}

/** A request write as this client observed it; diagnostic, bounded, never replayed. */
export interface RequestOutcome {
    kind: 'acknowledged' | 'rejected' | 'uncertain' | 'not-sent';
    mediaType: string;
    tmdbId: number;
    is4k: boolean;
    /** The outcome reached the client after its originating identity had changed. */
    stale: boolean;
    status?: number;
}

export interface ModalOptions {
    title: string;
    subtitle: string;
    bodyHtml: string;
    backdropPath?: string | null | undefined;
    backdropUrl?: string | null | undefined;
    /** Of the button that submits: a dialog that only shows something has none. */
    onSave?: ((modalElement: HTMLElement, requestBtn: HTMLButtonElement, close: () => void) => unknown) | undefined;
    onClose?: (() => void) | undefined;
    buttonText?: string | undefined;
    /** Stands in for a dialog whose content is still being asked for: places that shimmer, and nothing to submit. */
    loading?: boolean | undefined;
}
/**
 * A replaced facade (tests, themes) may return an instance without close. `show(standIn)`: in the place of a `loading`
 * dialog that is on the page, with its history entry and focus.
 */
export interface ModalInstance { modalElement: HTMLElement; show(standIn?: ModalInstance): void; close?(): void }
/** JE.jellyseerrModal. */
export interface SeerrModalFacade {
    create(options: ModalOptions): ModalInstance;
    /** `showUser` adds "Request as" (canSetRequestUser), `isAnime` the note that the series is an anime. */
    createAdvancedOptionsHTML(idPrefix: string, options?: { showUser?: boolean; isAnime?: boolean }): string;
    /**
     * `preset` starts from an existing request's values instead of the server defaults, `isAnime` from Sonarr's anime ones.
     * `data` null: Seerr's options could not be read. Who the request is for stays all the same.
     */
    populateAdvancedOptions(modalElement: HTMLElement, data: unknown, idPrefix: string, is4k?: boolean, preset?: AdvancedPreset | null,
        options?: { isAnime?: boolean }): void;
    /** Tells that the request is not for `name` any more, where no options are offered: their setting is off, or this account may not use them. */
    sayOwnRequest?(name: string): void;
    /** Whether Seerr's details of a title carry TMDB's anime keyword. */
    isAnimeMedia(details: unknown): boolean;
    /** The chosen options, or null while the server, quality profile or root folder is unset. Of what could not be read, a server or all of them: only the rest. Nothing in a window without options. */
    readAdvancedOptions(root: ParentNode, idPrefix: string): ChosenAdvancedOptions | null;
    /** The request dialogs' note that Seerr will approve the request on its own; empty otherwise. */
    autoApproveNoticeHTML(mediaType: string, is4k?: boolean): string;
    /** Callers outside the Seerr pages await this first: until the group loads it is a stand-in that loads it. */
    ensureLoaded(): Promise<void>;
}
export interface ChosenAdvancedOptions { serverId?: number; profileId?: number; rootFolder?: string; tags?: number[]; userId?: number; requestedFor?: RequestedFor; seerr?: string }
