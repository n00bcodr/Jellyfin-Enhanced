import type { SeerrCoreHost, SeerrFetchOptions } from '../host-core';
import type { FollowUpOptions, PageOrOptions, ReadOptions, SeerrApiFacade } from './contract';
import {
    SeerrDecodeError, decodeAdvancedData, decodeBelongsToCollection, decodeFolders, decodeIssuePage, decodeListing, decodeOverrideRules,
    decodeProfiles, decodeRelatedPage, decodeRequestSettings, decodeSearchPage, decodeDetailedDefaults, decodeServer, decodeServiceTags, decodeSonarrCandidates,
    isCollectionRef, isMovieCollection, isNumber, isRecord, isString, isUserQuota, isUserStatus
} from './decode';
import { createMovieRequests } from './movie-requests';
import { matchOverrideRule, ruleKeywordIds, ruleMedia } from './override-rules';
import { createRequestableUsers } from './requestable-users';
import {
    RequestNotSentError, captureOrigin, classifyFailure, errorBody, errorStatus, firstInstall, isAbortError, recordOutcome,
    type Origin
} from './runtime';
import { createStreamingRegion } from './streaming-region';
import type {
    AdvancedServer, MovieCollection, OverrideRule, RelatedPage, RequestSettings, RequestSettingsOverride,
    SeerrDetails, SeerrMediaItem, UserStatus
} from './types';
import { requestStatePatterns, seerrKey, tmdbKey } from '../cache-keys';
import { parseHttpUrl } from '../../../core/http-url';
import { forgetKept } from '../../../core/live';
import { escapeHtml } from '../../../core/ui/escape-html';
import { fromDatabase, mayHaveGoneThrough, readFailureText, seerrHasChanged } from '../../shared/seerr-failure';

const LOG = '🪼 Jellyfin Enhanced: Seerr API:';
// Success is sticky for the SPA session; a negative answer expires so a transient outage recovers.
const NEGATIVE_USER_STATUS_TTL_MS = 60 * 1000;
const OVERRIDE_RULES_TTL_MS = 5 * 60 * 1000;
/** For so long Seerr can still be making an issue write that nobody got an answer to: what it says meanwhile is not kept. */
const ISSUE_WRITE_SETTLES_MS = 2 * 60 * 1000;
const serverListing = (mediaType: string) => (mediaType === 'movie' ? '/radarr' : '/sonarr');
const MOVIE_COLLECTIONS_TTL_MS = 30 * 60 * 1000;
const MOVIE_COLLECTIONS_MAX_ENTRIES = 1000;
// The server answers up to 100 ids; 40 keep the query string inside strict proxy limits.
const MOVIE_COLLECTIONS_IDS_PER_REQUEST = 40;
/** Reasons with words of their own (`seerr_status_<reason>`); every other one is a Seerr that did not answer. */
const BANNER_REASONS: readonly string[] = ['blocked', 'unlinked', 'no_user'];
/** Body keys a caller may set beside mediaType/mediaId/seasons/tvdbId; anything else is not forwarded. */
const SETTING_KEYS = ['serverId', 'profileId', 'rootFolder', 'languageProfileId', 'tags', 'is4k', 'userId', 'requestedFor', 'seerr'] as const;
type ForwardedSettings = RequestSettingsOverride & { languageProfileId?: number; is4k?: boolean };

const segment = (value: number | string): string => encodeURIComponent(String(value));
function readOptions(options: ReadOptions | undefined): SeerrFetchOptions {
    const out: SeerrFetchOptions = {};
    if (!options) return out;
    if (options.signal) out.signal = options.signal;
    if (options.skipCache) out.skipCache = true;
    if (options.skipRetry) out.skipRetry = true;
    if (options.headers) out.headers = options.headers;
    return out;
}
/** Keeps the well-typed settings a caller supplied (modals, override rules, More Info). */
function forwardedSettings(value: object): ForwardedSettings {
    const out: ForwardedSettings = {};
    for (const key of SETTING_KEYS) {
        const entry: unknown = Reflect.get(value, key);
        if (key === 'rootFolder' || key === 'seerr') { if (isString(entry)) out[key] = entry; }
        else if (key === 'is4k') { if (typeof entry === 'boolean') out.is4k = entry; }
        else if (key === 'tags') { if (Array.isArray(entry)) out.tags = entry.filter(isNumber); }
        else if (key === 'requestedFor') {
            if (isRecord(entry)) out.requestedFor = { jellyfinUserId: isString(entry.jellyfinUserId) ? entry.jellyfinUserId : null, name: isString(entry.name) ? entry.name : '' };
        }
        else if (isNumber(entry)) out[key] = entry;
    }
    return out;
}
function positiveInteger(value: unknown): number | null {
    const number = isNumber(value) ? value : isString(value) ? parseInt(value, 10) : NaN;
    return Number.isInteger(number) && number > 0 ? number : null;
}

export function installApi(host: SeerrCoreHost): void {
    const { JE } = host;
    if (!firstInstall(JE, 'api')) return;

    let cachedUserStatus: UserStatus | null = null;
    let cachedUserStatusAt = 0;
    /** By the last answer that was Seerr's own: neither a save nor a Seerr that is away takes the options' window, and who was chosen in it, from a request. */
    let mayChooseOptions = false;
    /** The lookup on its way, shared by everything that asks meanwhile. */
    let userStatusLookup: { origin: Origin; answer: Promise<UserStatus> } | null = null;
    let cachedOverrideRules: OverrideRule[] | null = null;
    let overrideRulesCachedAt = 0;
    /** When each media type's request defaults were last read ahead. */
    const requestDefaultsReadAt = new Map<string, number>();
    let lastRequestSettings: RequestSettings | null = null;
    const movieCollections = new Map<number, { collection: MovieCollection | null; at: number }>();
    /** Moved when all of the above is dropped. */
    let dropped = 0;
    /** Taken before something is asked for: whether the answer may be kept, or came from before that. */
    const mayKeep = (): (() => boolean) => {
        const origin = captureOrigin(host), before = dropped;
        return () => before === dropped && origin.current();
    };

    const coreApi = () => {
        const api = JE.core?.api;
        if (!api) throw new Error('Seerr API used before the core API client');
        return api;
    };
    const url = (path: string): string => {
        const client = host.apiClient();
        if (!client) throw new Error('Jellyfin ApiClient is unavailable');
        return client.getUrl(path);
    };
    function get(path: string, options: SeerrFetchOptions = {}): Promise<unknown> {
        const fetchOptions: SeerrFetchOptions = { ...options };
        if (!options.skipCache) fetchOptions.cacheKey = seerrKey(path);
        return coreApi().fetch(url(`/JellyfinEnhanced/jellyseerr${path}`), fetchOptions);
    }
    function tmdbGet(path: string, options: SeerrFetchOptions = {}): Promise<unknown> {
        const fetchOptions: SeerrFetchOptions = { ...options };
        if (!options.skipCache) fetchOptions.cacheKey = tmdbKey(path);
        return coreApi().fetch(url(`/JellyfinEnhanced/tmdb${path}`), fetchOptions);
    }
    /**
     * What an answer says. The core client has kept it by now: one that `decode` throws for, or finds nothing in (null), is
     * dropped again, so the next look or "Try again" asks Seerr and not the browser.
     */
    async function read<T>(path: string, decode: (answer: unknown) => T, options?: SeerrFetchOptions): Promise<T> {
        const withRequests = answerFromNow(), answer = withRequests(await get(path, options));
        let readable = false;
        try {
            const value = decode(answer);
            readable = value !== null;
            return value;
        } finally { if (!readable) JE.requestManager?.clearCacheMatching?.(seerrKey(path)); }
    }
    /** Reads the signed-in user's Seerr account and keeps the answer; a failure is an inactive account with its reason. */
    async function readUserStatus(): Promise<UserStatus> {
        // A status resolved after a user switch, or another address of Seerr, is returned to its caller, never cached.
        const mayBeKept = mayKeep();
        const kept = (status: UserStatus): UserStatus => {
            if (!mayBeKept()) return status;
            cachedUserStatus = status;
            cachedUserStatusAt = Date.now();
            // (Without an address or a key, too, nobody was asked what this account may do.)
            if (status.reason !== 'unreachable' && status.reason !== 'disabled') mayChooseOptions = status.canRequestAdvanced === true;
            api.surfaceUserStatusBanner(status);
            return status;
        };
        try {
            // The page-load bootstrap carries this answer when it needed no lookup; handed out once.
            const prefetched = JE.takePrefetched?.('SeerrUserStatus');
            const raw = isUserStatus(prefetched) ? prefetched : await get('/user-status', { skipCache: true });
            if (!isUserStatus(raw)) throw new SeerrDecodeError('user status');
            return kept(raw);
        } catch (error) {
            console.warn(`${LOG} Status check failed:`, error);
            const body = errorBody(error);
            // A 401 that says nothing is Jellyfin's: the sign-in has ended, which is neither Seerr nor the account in it.
            const refused = errorStatus(error) === 401, signedOut = refused && !body.code && !body.message;
            const reason = body.code || (signedOut ? 'signed_out' : refused ? 'no_user' : 'unreachable');
            const fallback: UserStatus = { active: false, userFound: false, reason };
            const message = signedOut ? JE.t('error_signed_out') : body.message;
            if (message) fallback.message = message;
            return kept(fallback);
        }
    }
    /** POSTs are not idempotent: one attempt, never retried automatically. */
    function post(path: string, body: object, database?: unknown): Promise<unknown> {
        return coreApi().plugin(`/jellyseerr${path}`, { method: 'POST', body, skipRetry: true, ...fromDatabase(database) });
    }
    const forgetIssues = () => JE.requestManager?.clearCacheMatching?.(seerrKey('/issue'));
    let issuesSettleAt = 0;
    const readIssue = <T>(path: string, decode: (answer: unknown) => T): Promise<T> => read(`/issue${path}`, decode, { skipCache: Date.now() < issuesSettleAt });
    /**
     * An issue write, then the cached issue reads go so the next one shows it. After a failure too: a lost answer
     * can belong to a write that was made.
     */
    async function postIssue(path: string, body: object, database: unknown): Promise<unknown> {
        try {
            return await post(`/issue${path}`, body, database);
        } catch (error) {
            if (seerrHasChanged(error)) JE.requestManager?.clearCacheMatching?.(seerrKey(''));
            if (mayHaveGoneThrough(error)) issuesSettleAt = Date.now() + ISSUE_WRITE_SETTLES_MS;
            throw error;
        } finally {
            forgetIssues();
        }
    }
    /** A title, season, collection or issue always has its number: an object without one is a proxy's message. */
    const detailsOrNull = (value: unknown): SeerrDetails | null => isRecord(value) && isNumber(value.id) ? value : null;

    function recallMovieCollection(tmdbId: number): MovieCollection | null | undefined {
        const entry = movieCollections.get(tmdbId);
        if (!entry) return undefined;
        if (Date.now() - entry.at >= MOVIE_COLLECTIONS_TTL_MS) { movieCollections.delete(tmdbId); return undefined; }
        return entry.collection;
    }
    function rememberMovieCollection(tmdbId: number, collection: MovieCollection | null): void {
        movieCollections.delete(tmdbId);
        if (movieCollections.size >= MOVIE_COLLECTIONS_MAX_ENTRIES) {
            const oldest = movieCollections.keys().next();
            if (!oldest.done) movieCollections.delete(oldest.value);
        }
        movieCollections.set(tmdbId, { collection, at: Date.now() });
    }

    /** After a request that was, or may have been, made. Never throws: the outcome of the request stands. */
    function invalidateRequestCaches(tmdbId: number, mediaType: 'movie' | 'tv'): void {
        const manager = JE.requestManager;
        // The rows a page opens with say what is requested as well.
        forgetKept(JE.live, 'seerr ');
        if (!manager?.clearCacheMatching) return;
        try {
            for (const pattern of requestStatePatterns(mediaType, String(tmdbId))) manager.clearCacheMatching(pattern);
        } catch (error) { console.warn(`${LOG} Cache invalidation failed:`, error); }
    }
    function emitMediaRequested(tmdbId: number, mediaType: string, is4k: boolean): void {
        const type = mediaType.toLowerCase();
        host.document.dispatchEvent(new CustomEvent('jellyseerr-media-requested', { detail: { tmdbId: String(tmdbId), mediaType: type, is4k } }));
        if (type === 'tv') host.document.dispatchEvent(new CustomEvent('jellyseerr-tv-requested', { detail: { tmdbId: String(tmdbId), mediaType: 'tv', is4k } }));
    }

    const { took, drop: dropMovieRequests, requestsFromNow, answerFromNow } = createMovieRequests(mayKeep);
    const requestableUsers = createRequestableUsers(JE, read);

    /**
     * The one write path for media requests. The originating account/server is
     * captured when the request is initiated; if it changes before the POST is
     * sent nothing is sent, and an answer that arrives after it changed is
     * returned to its caller without updating the new account's surfaces.
     */
    async function submitRequest(tmdbIdValue: number | string, mediaType: string, advancedSettings: object,
        is4k: boolean, mediaData: unknown, extraBody: { seasons: number[] | 'all' } | null, tvdbId: number | null): Promise<unknown> {
        const origin = captureOrigin(host);
        const tmdbId = positiveInteger(tmdbIdValue);
        const outcomeBase = { mediaType, tmdbId: tmdbId ?? 0, is4k };
        if (tmdbId === null || (mediaType !== 'movie' && mediaType !== 'tv')) {
            recordOutcome(JE, { ...outcomeBase, kind: 'not-sent', stale: false });
            throw new RequestNotSentError('invalid-input', `Invalid Seerr request target: ${mediaType} ${String(tmdbIdValue)}`);
        }
        const supplied: Record<string, unknown> = isRecord(advancedSettings) ? advancedSettings : {}, person = supplied.requestedFor;
        let settings: ForwardedSettings = forwardedSettings(supplied);
        // Rules apply only when the caller chose nothing, or only who the request is for.
        if (Object.keys(settings).every(key => key === 'userId' || key === 'requestedFor') && mediaData) {
            const override = await api.evaluateOverrideRules(mediaData, mediaType, is4k, settings.userId, isRecord(person) && isString(person.seerr) ? person.seerr : undefined);
            if (override) {
                console.debug(`${LOG} Applying override rule settings:`, override);
                settings = { ...settings, ...forwardedSettings(override) };
            }
        }
        if (!origin.current()) {
            recordOutcome(JE, { ...outcomeBase, kind: 'not-sent', stale: true });
            throw new RequestNotSentError('identity-changed', 'The signed-in account changed before the request was sent');
        }
        const body: Record<string, unknown> = { mediaType, mediaId: tmdbId };
        if (extraBody && Array.isArray(extraBody.seasons)) Object.assign(body, extraBody, settings);
        else Object.assign(body, settings, extraBody ?? {});
        if (mediaType === 'tv' && tvdbId) body.tvdbId = tvdbId;
        if (is4k) body.is4k = true;

        let result: unknown;
        try {
            result = await post('/request', body);
        } catch (error) {
            const status = errorStatus(error);
            const failure = classifyFailure(error, true);
            recordOutcome(JE, { ...outcomeBase, kind: failure === 'uncertain' ? 'uncertain' : failure === 'not-sent' ? 'not-sent' : 'rejected', stale: !origin.current(),
                ...(status === null ? {} : { status }) });
            // Seerr may have it: what was read before is no longer known to be true.
            if (failure === 'uncertain') invalidateRequestCaches(tmdbId, mediaType);
            throw error;
        }
        const stale = !origin.current();
        recordOutcome(JE, { ...outcomeBase, kind: 'acknowledged', stale });
        if (result) {
            // Acknowledged by the server: nothing below may turn it into a failure.
            invalidateRequestCaches(tmdbId, mediaType);
            if (!stale) {
                if (mediaType === 'movie') took(tmdbId, is4k, result);
                try { emitMediaRequested(tmdbId, mediaType, is4k); } catch (error) { console.warn(`${LOG} Request event failed:`, error); }
                try { JE.helpers?.trackUsage?.('seerr.request_submitted'); } catch (error) { console.debug(`${LOG} Usage tracking failed:`, error); }
                // (Sent now; the dialog does not stay open for it. It logs its own failure and changes nothing on the page.)
                // A request for somebody else is not theirs who pressed, and Seerr lets nobody change another person's watchlist.
                if (settings.userId === undefined) void api.addToWatchlist(tmdbId, mediaType);
            }
        }
        return result;
    }

    async function fetchRelated(mediaType: 'movie' | 'tv', tmdbId: number | string, relation: 'similar' | 'recommendations',
        pageOrOptions: PageOrOptions = 1): Promise<RelatedPage> {
        const page = typeof pageOrOptions === 'number' ? pageOrOptions : (pageOrOptions.page || 1);
        const options = typeof pageOrOptions === 'object' ? readOptions(pageOrOptions) : {};
        try {
            return await read(`/${mediaType}/${segment(tmdbId)}/${relation}?page=${page}`, decodeRelatedPage, options);
        } catch (error) {
            if (isAbortError(error) || (typeof pageOrOptions === 'object' && pageOrOptions.throwOnError)) throw error;
            console.error(`${LOG} Failed to fetch ${relation} ${mediaType} for TMDB ID ${tmdbId}:`, error);
            return { results: [], page: 1, totalPages: 0, totalResults: 0 };
        }
    }

    const api: SeerrApiFacade = {
        followUpOptions(details: unknown): FollowUpOptions | undefined {
            if (!isRecord(details) || !details.jeSpoilerGuard) return undefined;
            const items = Array.isArray(details.jeSpoilerGuardItems) ? details.jeSpoilerGuardItems.filter(isString) : [];
            return { skipCache: true, headers: { 'X-JE-Spoiler-Guarded': items.length ? items.join(',') : '1' } };
        },

        async checkUserStatus(options?: { again?: boolean }): Promise<UserStatus> {
            // Nobody is signed in: Jellyfin refuses the question, and the next person would read that their account could not be loaded.
            if (!host.apiClient()?.getCurrentUserId?.()) return { active: false, userFound: false };
            if (options?.again && cachedUserStatus?.reason === 'unreachable') cachedUserStatus = null;
            if (cachedUserStatus !== null) {
                if (cachedUserStatus.active && cachedUserStatus.userFound) return cachedUserStatus;
                if (Date.now() - cachedUserStatusAt < NEGATIVE_USER_STATUS_TTL_MS) return cachedUserStatus;
            }
            // A page's search, details and discovery all ask as it opens: one lookup answers them.
            if (userStatusLookup?.origin.current()) return userStatusLookup.answer;
            const lookup = { origin: captureOrigin(host), answer: readUserStatus() };
            userStatusLookup = lookup;
            try { return await lookup.answer; }
            finally { if (userStatusLookup === lookup) userStatusLookup = null; }
        },

        surfaceUserStatusBanner(status: unknown): void {
            try {
                if (!isRecord(status) || (status.active && status.userFound)) return;
                const reason = isString(status.reason) ? status.reason : undefined;
                if (reason === 'disabled') return;
                // Once per reason per session (the flag resets on user change).
                if (host.window.__JE_userStatusBannerShown === reason) return;
                host.window.__JE_userStatusBannerShown = reason ?? null;
                // The server's UserMessage is plain English; it is still escaped (the toast renders HTML).
                const raw = (isString(status.message) && status.message)
                    || (reason && BANNER_REASONS.includes(reason) ? JE.t(`seerr_status_${reason}`) : readFailureText(null, JE.t, JE.helpers?.isAdmin?.() === true));
                if (typeof JE.toast === 'function') JE.toast(escapeHtml(raw), 6000, { failed: true });
                else console.warn(`${LOG} ${raw}`);
            } catch (error) {
                console.debug(`${LOG} surfaceUserStatusBanner threw:`, error);
            }
        },

        shouldShowAdvanced(): boolean {
            return !!JE.pluginConfig?.JellyseerrShowAdvanced && mayChooseOptions;
        },

        canSetRequestUser: () => !!JE.helpers?.isAdmin?.() && cachedUserStatus?.canSetRequestUser !== false,

        willAutoApprove(mediaType: string, is4k?: boolean): boolean {
            const status = cachedUserStatus?.autoApprove;
            if (!status) return false;
            const tv = mediaType === 'tv';
            return (is4k ? (tv ? status.tv4k : status.movie4k) : (tv ? status.tv : status.movie)) === true;
        },

        clearUserStatusCache(): void {
            cachedUserStatus = null;
            cachedUserStatusAt = 0;
            userStatusLookup = null;
        },

        async search(query, page = 1, options = {}) {
            const { skipCache = false, signal, throwOnError = false } = options;
            try {
                // The whole tag, region included: TMDB reads a bare "pt" as Portugal and "zh" as simplified Chinese.
                // Firefox with no configured locale reports navigator.language as the string "undefined".
                const browserLanguage = navigator.language || '';
                const language = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(browserLanguage) ? browserLanguage : 'en';
                const fetchOptions: SeerrFetchOptions = { skipCache };
                if (signal) fetchOptions.signal = signal;
                return await read(`/search?query=${encodeURIComponent(query)}&page=${page}&language=${language}`, decodeSearchPage, fetchOptions);
            } catch (error) {
                // A superseded search is dropped by its caller instead of rendering "no results".
                if (isAbortError(error) || throwOnError) throw error;
                console.error('%s Search failed for query "%s":', LOG, query, error);
                return { results: [], totalResults: 0 };
            }
        },

        async fetchMovieCollection(tmdbId, options = {}) {
            const signal = options.signal || undefined;
            const fetchOptions: SeerrFetchOptions = signal ? { signal } : {};
            try {
                const seerr = await read(`/movie/${segment(tmdbId)}`, detailsOrNull, fetchOptions);
                const c = isRecord(seerr) && isCollectionRef(seerr.collection) ? seerr.collection : null;
                if (c?.id) return { id: c.id, name: c.name ?? null, posterPath: c.posterPath ?? null, backdropPath: c.backdropPath ?? null };
                if (JE.pluginConfig?.TmdbEnabled) return decodeBelongsToCollection(await tmdbGet(`/movie/${segment(tmdbId)}`, fetchOptions));
                return null;
            } catch (error) {
                if (isAbortError(error)) throw error;
                console.debug(`${LOG} No collection found for movie ${tmdbId}:`, error);
                return null;
            }
        },

        async addCollections(results, options = {}) {
            if (!results || results.length === 0) return results;
            const signal = options.signal || undefined;
            const out = results.slice();
            const unknownIds = new Set<number>();
            for (const item of results) {
                const id = Number(item.id);
                if (item.mediaType === 'movie' && Number.isInteger(id) && id > 0 && recallMovieCollection(id) === undefined) unknownIds.add(id);
            }
            const ids = Array.from(unknownIds);
            // Answers that land after a user switch are used, never kept (permissions, parental gating).
            const keeps = mayKeep();
            const answered = new Map<number, MovieCollection | null>();
            try {
                for (let c = 0; c < ids.length; c += MOVIE_COLLECTIONS_IDS_PER_REQUEST) {
                    const chunk = ids.slice(c, c + MOVIE_COLLECTIONS_IDS_PER_REQUEST);
                    // skipCache: answers are kept per movie below rather than per id set.
                    const fetchOptions: SeerrFetchOptions = { skipCache: true };
                    if (signal) fetchOptions.signal = signal;
                    const data = await get(`/movie-collections?ids=${chunk.join(',')}`, fetchOptions);
                    const answers = isRecord(data) && isRecord(data.results) ? data.results : {};
                    for (const [key, collection] of Object.entries(answers)) {
                        const id = Number(key);
                        if (!Number.isInteger(id)) continue;
                        if (!collection) answered.set(id, null);
                        else if (isMovieCollection(collection)) answered.set(id, collection);
                    }
                }
            } catch (error) {
                // A superseded search or a failed lookup: unanswered movies get no collection this time.
                if (!isAbortError(error)) console.debug(`${LOG} Collection lookup failed:`, error);
            }
            if (keeps()) answered.forEach((collection, id) => rememberMovieCollection(id, collection));
            results.forEach((item: SeerrMediaItem, i) => {
                if (item.mediaType !== 'movie') return;
                const id = Number(item.id);
                const collection = answered.has(id) ? answered.get(id) : recallMovieCollection(id);
                if (collection) out[i] = { ...item, collection };
            });
            return out;
        },

        async fetchTvShowDetails(tmdbId, options) {
            try {
                return await read(`/tv/${segment(tmdbId)}`, detailsOrNull, readOptions(options));
            } catch (error) {
                if (options?.throwOnError) throw error;
                console.error(`${LOG} Failed to fetch TV show details for TMDB ID ${tmdbId}:`, error);
                return null;
            }
        },

        async fetchSonarrLookup(tmdbId) {
            return read(`/sonarr/lookup/${segment(tmdbId)}`, decodeSonarrCandidates);
        },

        async fetchTvSeasonDetails(tmdbId, seasonNumber, options) {
            try {
                return await read(`/tv/${segment(tmdbId)}/season/${segment(seasonNumber)}`, detailsOrNull, readOptions(options));
            } catch (error) {
                console.debug(`${LOG} Failed to fetch season ${seasonNumber} for TMDB ID ${tmdbId}:`, error);
                return null;
            }
        },

        async fetchTmdbTvDetails(tmdbId, options) {
            try {
                return detailsOrNull(await tmdbGet(`/tv/${segment(tmdbId)}`, readOptions(options)));
            } catch (error) {
                console.debug(`${LOG} Failed to fetch TMDB TV details for ID ${tmdbId}:`, error);
                return null;
            }
        },

        async fetchOverrideRules() {
            if (cachedOverrideRules !== null && Date.now() - overrideRulesCachedAt < OVERRIDE_RULES_TTL_MS) return cachedOverrideRules;
            const keeps = mayKeep();
            try {
                const rules = await read('/overrideRule', decodeOverrideRules);
                if (!rules) return cachedOverrideRules || [];
                if (keeps()) {
                    cachedOverrideRules = rules;
                    overrideRulesCachedAt = Date.now();
                }
                return rules;
            } catch (error) {
                console.error(`${LOG} Failed to fetch override rules:`, error);
                return cachedOverrideRules || [];
            }
        },

        async getCurrentJellyseerrUserId() {
            try {
                // (One that was away did not say who you are there.)
                const status = await api.checkUserStatus({ again: true });
                const id = status?.jellyseerrUserId;
                return id || id === 0 ? String(id) : null;
            } catch (error) {
                console.warn(`${LOG} Failed to get current Seerr user ID:`, error);
                return null;
            }
        },

        readRequestDefaults(mediaType) {
            // (Once per lifetime of the rules, also when it failed: this is called for every card pointed at.)
            if (Date.now() - (requestDefaultsReadAt.get(mediaType) ?? -Infinity) < OVERRIDE_RULES_TTL_MS || api.shouldShowAdvanced()) return;
            requestDefaultsReadAt.set(mediaType, Date.now());
            void api.fetchOverrideRules().then(rules => (rules.length ? read(serverListing(mediaType), decodeListing) : null)).catch(() => undefined);
        },

        async evaluateOverrideRules(mediaData, mediaType, is4k = false, userId, seerr) {
            // Seerr applies its own rules to 4K requests (upstream 616ed621).
            if (is4k || !mediaData) return null;
            try {
                const rules = await api.fetchOverrideRules();
                if (!rules || rules.length === 0) {
                    console.debug(`${LOG} No override rules configured`);
                    return null;
                }
                // Seerr only looks at the rules of the default non-4K server of the request's kind.
                const servers = await read(serverListing(mediaType), decodeListing).catch(() => null);
                const defaultServer = servers?.find(server => server.isDefault && !server.is4k);
                if (!defaultServer) return null;
                const serviceIdKey = mediaType === 'movie' ? 'radarrServiceId' : 'sonarrServiceId';
                if (!rules.some(rule => rule[serviceIdKey] === defaultServer.id)) return null;
                const media = ruleMedia(mediaData);
                // Search and discover results carry no keywords. A series needs them to tell anime (which Seerr
                // keeps out of most rules) from other shows, so look them up; without them no rule is judged.
                const id = isRecord(mediaData) ? mediaData.id : undefined;
                if (mediaType === 'tv' && media.keywordIds === null && (isNumber(id) || isString(id)) && id) {
                    media.keywordIds = ruleKeywordIds(await api.fetchTvShowDetails(id));
                }
                const match = await matchOverrideRule(rules, media, mediaType, defaultServer.id, async () => {
                    if (userId === undefined) return api.getCurrentJellyseerrUserId();
                    // The number they had in another Seerr is somebody else's in this one. One that was away did not say which it is: it is
                    // asked again, and may be another one as long as it does not answer. (The server looks up who the request is for.)
                    return !seerr || (await api.checkUserStatus({ again: true })).seerr === seerr ? String(userId) : null;
                });
                if (!match) {
                    console.debug(`${LOG} No matching override rules found`);
                    return null;
                }
                const { rule, settings } = match;
                console.debug(`${LOG} Matched override rule ${String(rule.id)}:`, {
                    language: rule.language, genre: rule.genre, profileId: rule.profileId, rootFolder: rule.rootFolder
                });
                return settings;
            } catch (error) {
                console.error(`${LOG} Error evaluating override rules:`, error);
                return null;
            }
        },

        requestMedia(tmdbId, mediaType, advancedSettings = {}, is4k = false, mediaData = null, tvdbId = null) {
            return submitRequest(tmdbId, mediaType, advancedSettings, !!is4k, mediaData,
                mediaType === 'tv' ? { seasons: 'all' } : null, positiveInteger(tvdbId));
        },
        requestsFromNow, answerFromNow,

        requestTvSeasons(tmdbId, seasonNumbers, advancedSettings = {}, mediaData = null, is4k = false, tvdbId = null) {
            const seasons = Array.isArray(seasonNumbers) ? seasonNumbers.filter(n => Number.isInteger(n) && n >= 0) : [];
            if (seasons.length === 0 || seasons.length !== seasonNumbers.length) {
                const id = positiveInteger(tmdbId) ?? 0;
                recordOutcome(JE, { kind: 'not-sent', mediaType: 'tv', tmdbId: id, is4k: !!is4k, stale: false });
                return Promise.reject(new RequestNotSentError('invalid-input', 'Season numbers must be non-negative integers'));
            }
            return submitRequest(tmdbId, 'tv', advancedSettings, !!is4k, mediaData, { seasons }, positiveInteger(tvdbId));
        },

        async fetchIssuesForMedia(tmdbId, mediaType, options = {}) {
            const { take = 20, skip = 0, filter = 'open', sort = 'added' } = options;
            // A failed list rejects: "no issues" would hide the failure from the issue dialog.
            const query = new URLSearchParams({ take: String(take), skip: String(skip), filter, sort });
            const page = await readIssue(`?${query.toString()}`, answer => decodeIssuePage(answer, take, skip));
            const results = page.results.filter(issue => {
                const media = issue.media || {};
                const tmdbMatch = !!media.tmdbId && Number(media.tmdbId) === Number(tmdbId);
                const typeMatch = (media.mediaType || '').toLowerCase() === (mediaType || '').toLowerCase();
                return tmdbMatch && typeMatch;
            });
            return { ...page, results };
        },

        async fetchIssueById(issueId) {
            try {
                return await readIssue(`/${segment(issueId)}`, detailsOrNull);
            } catch (error) {
                console.warn(`${LOG} Failed to fetch issue ${issueId}:`, error);
                return null;
            }
        },

        // Upstream 5421beaa: comment on, close or reopen an issue.
        async replyToIssue(issueId, message, database) {
            await postIssue(`/${segment(issueId)}/comment`, { message }, database);
        },

        async setIssueStatus(issueId, status, database) {
            await postIssue(`/${segment(issueId)}/status`, { status }, database);
        },

        async fetchAdvancedRequestData(mediaType) {
            const serverType = mediaType === 'movie' ? 'radarr' : 'sonarr';
            // From before the lists, or a choice in those of the former Seerr would count as one in the next. After a save it is asked for first.
            const { seerr } = dropped ? await api.checkUserStatus() : cachedUserStatus ?? {};
            const listed = await read(`/${serverType}`, decodeListing);
            const servers = await Promise.all(listed.map(async (server): Promise<AdvancedServer> => {
                try {
                    const record = await read(`/${serverType}/${server.id}`, decodeServer);
                    return {
                        ...server, ...decodeDetailedDefaults(record.server), qualityProfiles: decodeProfiles(record.profiles),
                        rootFolders: decodeFolders(record.rootFolders), tags: decodeServiceTags(record.tags)
                    };
                } catch (error) {
                    console.error(`${LOG} Could not fetch details for ${serverType} server ID ${server.id}:`, error);
                    return { ...server, unread: true, qualityProfiles: [], rootFolders: [], tags: [] };
                }
            }));
            const currentUserId = positiveInteger(cachedUserStatus?.jellyseerrUserId);
            return decodeAdvancedData({ servers, ...await requestableUsers.first(), currentUserId, seerr });
        },

        fetchRequestableUsers: () => requestableUsers.all(),

        async fetchUserQuota(options = {}) {
            if (host.liveBridge()?.pluginConfig?.JellyseerrShowQuotaInfo === false) return null;
            try {
                const quota = await read('/quota', answer => isUserQuota(answer) && ('movie' in answer || 'tv' in answer) ? answer : null, readOptions(options));
                if (quota) return quota;
                console.warn(`${LOG} Quota response was not a quota document`);
                return null;
            } catch (error) {
                // 404 = user not linked, 503 = Seerr disabled: expected. Anything else needs an admin's attention.
                const status = errorStatus(error);
                if (status === 404 || status === 503) console.debug(`${LOG} Quota fetch failed:`, error);
                else console.warn(`${LOG} Quota fetch failed:`, error);
                return null;
            }
        },

        async fetchRequestSettings() {
            const keeps = mayKeep();
            try {
                const settings = decodeRequestSettings(await get('/settings/partial-requests', { skipCache: true }));
                if (keeps()) lastRequestSettings = settings;
                return settings;
            } catch (error) {
                console.warn(`${LOG} Failed to fetch request settings:`, error);
                // Last known good beats flipping the modal to whole-show requests during a brief outage.
                return lastRequestSettings || { partialRequestsEnabled: false, enableSpecialEpisodes: false };
            }
        },

        knownRequestSettings: () => lastRequestSettings,

        async addToWatchlist(tmdbId, mediaType) {
            try {
                const config = host.liveBridge()?.pluginConfig;
                if (!config) {
                    console.debug(`${LOG} Plugin config not loaded yet`);
                    return false;
                }
                if (!config.AddRequestedMediaToWatchlist || !config.JellyseerrEnabled) {
                    console.debug(`${LOG} Watchlist auto-add is disabled (AddRequestedMediaToWatchlist: ${String(config.AddRequestedMediaToWatchlist)}, JellyseerrEnabled: ${String(config.JellyseerrEnabled)})`);
                    return false;
                }
                const id = parseInt(String(tmdbId), 10);
                if (!(id > 0) || (mediaType !== 'movie' && mediaType !== 'tv')) return false;
                // The Seerr watchlist now; the server's WatchlistMonitor fills the Jellyfin one when the title reaches the library.
                try {
                    await post('/watchlist', { tmdbId: id, mediaType });
                } catch (error) {
                    // 409: Seerr already has it on the user's watchlist.
                    if (errorStatus(error) === 409) return true;
                    throw error;
                }
                return true;
            } catch (error) {
                console.error(`${LOG} Error adding the request to the Seerr watchlist:`, error);
                return false;
            }
        },

        async reportIssue(mediaId, mediaType, problemType, message = '', problemSeason = 0, problemEpisode = 0) {
            const origin = captureOrigin(host);
            try {
                // A numeric issue type (1 video, 2 audio, 3 subtitles, 4 other) from the form.
                const issueType = parseInt(String(problemType), 10) || 4;
                let details: unknown = null;
                // With the database its number is from, which only this read asks for: not the answer the browser kept.
                try { if (mediaType === 'movie' || mediaType === 'tv') details = await read(`/${mediaType}/${segment(mediaId)}`, detailsOrNull, { skipCache: true, ...fromDatabase('?') }); }
                // Nothing was sent yet: this must not be taken for a report that may have gone through.
                catch (error) { throw new RequestNotSentError('unread', error instanceof Error ? error.message : String(error), errorStatus(error)); }
                const mediaInfo = isRecord(details) && isRecord(details.mediaInfo) ? details.mediaInfo : null;
                const internalId = mediaInfo ? positiveInteger(mediaInfo.id) : null;
                if (!internalId) throw new RequestNotSentError('unread', `Could not find Jellyseerr media id (mediaInfo.id) for TMDB id ${mediaId} (${mediaType})`);
                if (!origin.current()) throw new RequestNotSentError('identity-changed', 'The signed-in account changed before the issue was sent');
                console.debug(`${LOG} Retrieved internal media id for issue report:`, internalId);
                const body = {
                    mediaId: internalId,
                    issueType,
                    problemSeason: parseInt(String(problemSeason), 10) || 0,
                    problemEpisode: parseInt(String(problemEpisode), 10) || 0,
                    message: message || ''
                };
                console.debug(`${LOG} Sending issue report with body:`, body);
                const result = await postIssue('', body, mediaInfo?.seerrDatabase);
                console.debug(`${LOG} Issue reported for Seerr media ID ${internalId} (TMDB ${mediaId}, ${mediaType}): ${String(problemType)}`);
                return result;
            } catch (error) {
                console.error(`${LOG} Failed to report issue for TMDB ID ${mediaId}:`, error);
                throw error;
            }
        },

        fetchSimilarMovies: (tmdbId, pageOrOptions) => fetchRelated('movie', tmdbId, 'similar', pageOrOptions),
        fetchRecommendedMovies: (tmdbId, pageOrOptions) => fetchRelated('movie', tmdbId, 'recommendations', pageOrOptions),
        fetchSimilarTvShows: (tmdbId, pageOrOptions) => fetchRelated('tv', tmdbId, 'similar', pageOrOptions),
        fetchRecommendedTvShows: (tmdbId, pageOrOptions) => fetchRelated('tv', tmdbId, 'recommendations', pageOrOptions),

        async fetchMovieDetails(tmdbId, options) {
            try {
                return await read(`/movie/${segment(tmdbId)}`, detailsOrNull, readOptions(options));
            } catch (error) {
                if (options?.throwOnError) throw error;
                console.error(`${LOG} Failed to fetch movie details for TMDB ID ${tmdbId}:`, error);
                return null;
            }
        },

        async fetchCollectionDetails(collectionId, options) {
            try {
                return await read(`/collection/${segment(collectionId)}`, detailsOrNull);
            } catch (error) {
                if (options?.throwOnError) throw error;
                console.error(`${LOG} Failed to fetch collection details for ID ${collectionId}:`, error);
                return null;
            }
        },

        async fetchGenreSlider(mediaType, onFresh) {
            const type = mediaType === 'movie' ? 'movie' : 'tv';
            const path = `/discover/genreslider/${type}`, managed = JE.discoveryFilter?.fetchWithManagedRequest;
            const check = (slider: unknown) => { if (!Array.isArray(slider)) throw new SeerrDecodeError('genre slider'); };
            try {
                const slider = onFresh && managed
                    ? await managed(`/JellyfinEnhanced/jellyseerr${path}`, 'recommendations', { onFresh, check, kept: true }) : await get(path);
                return Array.isArray(slider) ? slider : null;
            } catch (error) {
                console.error(`${LOG} Failed to fetch genre slider for ${type}:`, error);
                return null;
            }
        },

        streamingRegion: null,
        getStreamingRegion: () => region.getStreamingRegion(),

        resolveJellyseerrBaseUrl(): string {
            const config = JE.pluginConfig;
            let baseUrl = '';
            if (config?.JellyseerrUrlMappings) {
                const client = host.apiClient();
                const address = client?.serverAddress ? client.serverAddress() : host.window.location.origin;
                const currentUrl = String(address).replace(/\/+$/, '').toLowerCase();
                const mappings = String(config.JellyseerrUrlMappings).split('\n').map(line => line.trim()).filter(Boolean);
                for (const mapping of mappings) {
                    const [jellyfinUrl, seerrUrl] = mapping.split('|').map(part => part.trim());
                    if (!jellyfinUrl || !seerrUrl) continue;
                    if (currentUrl === jellyfinUrl.replace(/\/+$/, '').toLowerCase()) {
                        baseUrl = seerrUrl.replace(/\/$/, '');
                        break;
                    }
                }
            }
            if (!baseUrl && config?.JellyseerrBaseUrl) baseUrl = String(config.JellyseerrBaseUrl).trim().replace(/\/$/, '');
            // A path on this server counts too, an address without a scheme does not: it would lead to a page beside
            // Jellyfin's own. Every link to Seerr starts with this, so nothing else gets through here.
            const address = baseUrl.startsWith('/') ? parseHttpUrl(baseUrl, host.window.location.href) : parseHttpUrl(baseUrl);
            return address ? baseUrl : '';
        }
    };

    const region = createStreamingRegion(JE, api, coreApi, url);

    /** The linked user, their permissions and what Seerr is set to belong to one Jellyfin user and one Seerr. */
    function drop(): void {
        dropped++;
        api.clearUserStatusCache();
        cachedOverrideRules = null;
        requestDefaultsReadAt.clear();
        lastRequestSettings = null;
        issuesSettleAt = 0;
        region.drop();
        movieCollections.clear();
        dropMovieRequests();
    }
    JE.session?.onUserChange('jellyseerr-api', () => {
        drop();
        mayChooseOptions = false;
        // The status banner may surface again for the new user.
        host.window.__JE_userStatusBannerShown = null;
    });
    // Before the features that ask again. Nothing is asked for here, and what the banner said it does not say again:
    // each save of an administrator who is still typing the address gets here, on every open page.
    JE.live?.feature({ name: 'seerr-api', first: true, answers: true, config: ['JellyseerrEnabled', 'JellyseerrAutoImportUsers', 'ElsewhereUseSeerrRegion'], apply: drop });
    JE.jellyseerrAPI = api;
    // Read early when the admin option is on, so the poster icons, the More Info
    // modal and the discovery filters have the region when they first render.
    if (JE.pluginConfig?.ElsewhereUseSeerrRegion && JE.pluginConfig.JellyseerrEnabled) void api.getStreamingRegion();
}
