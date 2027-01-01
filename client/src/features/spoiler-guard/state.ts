import { normalizeId, pendingKey } from './ids-logic';
import type { Prefs } from './host';
import type { RequestOptions } from '../../core/api/types';
import { decodeState, decodeMutation, decodePrefs, record } from './wire';
import { own } from './ownership';
import { doubtKept } from '../../core/live';
import { saysDamaged } from '../shared/damaged-list';
import { readSaved, saveOnStored } from '../shared/saved-answer';
import { spoilerHost } from './host';
const { JE, internal, ctx, ApiClient } = spoilerHost();
const owner = own(JE, 'state', false);
    const logPrefix = '🪼 Jellyfin Enhanced [SpoilerGuard]:';

    /** The name of the list as it is (listName), until a title is added or goes. */
    let nameOfList: string | null = null;
    class Listed extends Set<string> {
        override add(id: string) { nameOfList = null; return super.add(id); }
        override delete(id: string) { nameOfList = null; return super.delete(id); }
        override clear() { nameOfList = null; super.clear(); }
    }
    const enabledSeries = new Listed();
    const enabledMovies = new Listed();
    // Every version of a film (1080p, 4K) is a movie of its own, and the guard is on the film: the versions met so
    // far, each id with all of its film's.
    const movieVersions = new Map<string, readonly string[]>();
    const versionsOf = (id: unknown): readonly string[] => movieVersions.get(normalizeId(id)) ?? [normalizeId(id)];
    // The server names every version whose entry it removed, also those of a film whose page was not seen here. When it
    // cannot tell which of them this user may know of, it names none, and the list is read again.
    const forgetMovie = (id: unknown, removed: readonly string[] = []) =>
        [...versionsOf(id), ...removed.map(normalizeId)].forEach(version => enabledMovies.delete(version));
    const enabledCollections = new Listed();
    const enabledPendingTmdb = new Set<string>();
    // A pending enable can be promoted immediately. Keep the returned Jellyfin
    // id so a Seerr payload without jellyfinMediaId still renders the live state.
    const tmdbToJellyfin = new Map<string, string>();

    let userPrefs: Prefs = {};
    let loaded = false;
    let loadOk = false;
    /** The stored list is damaged. It is told once, and nothing is known of it until it reads again. */
    let damaged = false;
    let statePromise: Promise<void> | null = null;
    /** The list is being read; only the latest read counts, and whoever waits for an earlier one waits for it. */
    let reading = false;
    let reads = 0;
    // Delay before the next load after a failure: 5 s, doubling, at most 5 min.
    let retryDelay = 0;

    function invalidateGuardedResponses() {
        const manager = JE.core.api.manager;
        // (/arr/: a calendar month or a page of the requests that is on its way would be handed to whoever asks next.)
        ['jellyseerr', 'tmdb', 'anilist', 'mdblist-ratings', '/arr/'].forEach(pattern => manager?.clearCacheMatching?.(pattern));
        window.dispatchEvent(new CustomEvent('je:spoiler-state-changed'));
    }

    const NO_TAG_STRIP = 'none';
    /**
     * What decides how the server strips this user's tag data, from the same inputs as its own revision of it
     * (SpoilerTagDataStripper.CreatePolicy and TagStripRevision): change the two together.
     */
    function tagStrip(): string {
        const config = JE.pluginConfig;
        const guarded = [...enabledSeries].map(id => `s:${id}`)
            .concat([...enabledMovies].map(id => `m:${id}`), [...enabledCollections].map(id => `c:${id}`)).sort();
        const genres = config?.SpoilerStripTags !== false && userPrefs.HideTags !== false;
        const ratings = config?.SpoilerStripRatings !== false && userPrefs.HideRatings !== false;
        const titles = (config?.SpoilerReplaceTitle !== false && userPrefs.ReplaceEpisodeTitles !== false)
            || (config?.SpoilerStripOverview !== false && userPrefs.HideEpisodeDescriptions !== false);
        if (config?.SpoilerBlurEnabled !== true || !guarded.length || !(genres || ratings || titles)) return NO_TAG_STRIP;
        return `${genres}|${ratings}|${titles}|${guarded.join(',')}`;
    }
    /** The strip the tag data on the page was read under; null: that of the first list. */
    let readUnder: string | null = null;
    /** Changes the server has not answered yet. */
    const unanswered = new Set<Promise<unknown>>();
    /** Moves with every change sent; a list read meanwhile may be from before it. */
    let changes = 0;
    /** Reads the tag data again when the changes made since alter its strip: once for several made together. */
    function reloadStrippedTags() {
        if (unanswered.size > 0 || tagStrip() === (readUnder ?? NO_TAG_STRIP)) return;
        readUnder = tagStrip();
        readTagsAgain();
    }
    function readTagsAgain() {
        try { void ctx.peer('tagPipeline')?.invalidateServerCache?.(); }
        catch (e) { console.warn(`${logPrefix} tag cache invalidation failed:`, e); }
    }

    function request(path: string, options?: RequestOptions) {
        const token = owner.lease();
        token.check();
        const response = JE.core.api.plugin(path, { ...options, signal: token.signal });
        if (!options?.method || options.method === 'GET') return response;
        changes++;
        const change = response.then(function(result) {
            if (token.current()) { doubtKept(JE.live); invalidateGuardedResponses(); }
            return result;
        }, (error: unknown) => {
            // The list got damaged since it was read: reading it again says so.
            if (token.current() && !damaged && saysDamaged(Object(error).responseJSON)) void readAgain();
            throw error;
        }).finally(() => {
            unanswered.delete(change);
            // A task later: by then the caller has recorded the change, or sent the next one of the same press.
            owner.later(() => { reloadStrippedTags(); followOnPage(); }, 0);
        });
        unanswered.add(change);
        return JE.live?.wrote(change) ?? change;
    }

    /** What readers decide by, for telling whether a list read again says anything new. */
    const known = () => JSON.stringify([
        ...[enabledSeries, enabledMovies, enabledCollections, enabledPendingTmdb].map(ids => [...ids].sort()),
        Object.entries(userPrefs).map(String).sort(),
    ]);

    const titles = (): ReadonlySet<string> => new Set([...enabledSeries].map(id => `s:${id}`)
        .concat([...enabledMovies].map(id => `m:${id}`), [...enabledCollections].map(id => `c:${id}`)));
    /** Known to no copy a browser has. */
    const unknownList = `new-${Date.now().toString(36)}`;
    internal.listName = function() {
        if (!loadOk) return unknownList;
        if (nameOfList !== null) return nameOfList;
        const listed = titles();
        let name = 0;
        // Added up, as their order says nothing.
        for (const title of listed) {
            let hash = 0x811c9dc5;
            for (let at = 0; at < title.length; at++) hash = Math.imul(hash ^ title.charCodeAt(at), 0x01000193);
            name = (name + hash) >>> 0;
        }
        return nameOfList = listed.size ? name.toString(36) : '';
    };
    /** What the user wants shown of guarded titles; whether they are asked before a guard ends shows nowhere. */
    const wishes = (): string => JSON.stringify(Object.entries(userPrefs).filter(([key]) => key !== 'SkipDisableConfirm').map(String).sort());
    /** What the page shows. What is different from it is brought in line, once. */
    let onPage: { wishes: string; titles: ReadonlySet<string> } | null = null;
    let rulesDue = false;
    function followOnPage(rules = false): void {
        rulesDue ||= rules;
        if (unanswered.size > 0) return; // Each comes here as it is answered.
        const before = onPage, now = onPage = { wishes: wishes(), titles: titles() }, all = rulesDue || before?.wishes !== now.wishes;
        rulesDue = false;
        if (!before) return;
        const changed = new Set([...before.titles].filter(id => !now.titles.has(id)).concat([...now.titles].filter(id => !before.titles.has(id))));
        if (changed.size || all) internal.followOnPage(changed, all);
    }

    let guarded = false;
    /** Something is guarded, or was before: that the last title was let through is news as well. */
    internal.everGuarded = () => guarded ||= internal.hasAnyState();

    /** Takes a list over; says whether it is any different. */
    function put(data: unknown): boolean {
        const value = decodeState(data), had = known();
        internal.everGuarded();
        enabledSeries.clear();
        enabledMovies.clear();
        enabledCollections.clear();
        enabledPendingTmdb.clear();
        userPrefs = value.Prefs || {};
        if (userPrefs.Enabled !== false) {
            Object.keys(value.Series || {}).forEach(key => enabledSeries.add(normalizeId(key)));
            Object.keys(value.Movies || {}).forEach(key => enabledMovies.add(normalizeId(key)));
            Object.keys(value.Collections || {}).forEach(key => enabledCollections.add(normalizeId(key)));
            Object.keys(value.PendingTmdb || {}).forEach(key => enabledPendingTmdb.add(String(key).toLowerCase()));
        }
        reading = false;
        loaded = true;
        loadOk = true;
        damaged = false;
        retryDelay = 0;
        if (known() === had) return false;
        ctx.own.spoilerGuard?.paintPrefs?.();
        return true;
    }

    internal.takeState = function(stored) {
        const again = loaded && loadOk;
        if (!stored) { void readAgain(); return; }
        // A read under way is older than this.
        reads++;
        statePromise = Promise.resolve();
        if (!put(stored) && again) return;
        reloadStrippedTags();
        invalidateGuardedResponses();
        followOnPage();
        rescanTags('list change');
    };

    internal.rulesChanged = function() {
        reloadStrippedTags();
        if (!internal.hasAnyState()) return;
        invalidateGuardedResponses();
        followOnPage(true);
    };

    internal.startState = function(open) {
        resetState();
        // Switched on over an open page: its tags were read without a guard, and so was all that is kept for later.
        if (open) {
            readUnder = NO_TAG_STRIP;
            invalidateGuardedResponses();
        }
        return internal.loadState();
    };

    internal.endState = function() {
        const guarded = titles(), stripped = (readUnder ?? NO_TAG_STRIP) !== NO_TAG_STRIP;
        owner.reset();
        resetState();
        // Known to be nothing: no reader holds anything back.
        loaded = loadOk = true;
        invalidateGuardedResponses();
        if (stripped) readTagsAgain();
        internal.followOnPage(guarded, false);
    };

    /** Gives cards tagged under an older or unknown list one authoritative pass. */
    function rescanTags(when: string) {
        try {
            ctx.peer('tagPipeline')?.clearProcessed?.();
            ctx.peer('tagPipeline')?.scheduleScan?.();
        } catch (e) {
            console.warn(`${logPrefix} ${when} tag rescan failed:`, e);
        }
    }

    internal.loadState = function() {
        if (statePromise) return statePromise;
        // A response resolving after a user switch must not populate the
        // (already reset) state with the previous user's data.
        const requestToken = owner.lease();
        // The page-load bootstrap carries this user's state (same body as the
        // endpoint); it is handed out once, so later loads ask the server.
        const prefetchedState = JE.takePrefetched?.('SpoilerBlurSeries');
        const wasLoaded = loaded;
        const again = loaded && loadOk;
        const before = changes;
        const read = ++reads;
        reading = true;
        statePromise = (prefetchedState ? Promise.resolve(prefetchedState) : request('/spoiler-blur/series'))
            .then(function(data) {
                if (!requestToken.current()) return;
                if (read !== reads) return statePromise ?? undefined;
                if (changes !== before || unanswered.size > 0) {
                    // It may be from before the change: once that is answered, the list says what came of it.
                    return Promise.allSettled(unanswered).then(() => requestToken.current() ? readAgain() : undefined);
                }
                const different = put(data);
                if (again && !different) return;
                readUnder ??= tagStrip();
                reloadStrippedTags();
                if (wasLoaded) invalidateGuardedResponses();
                followOnPage();
                // If tag renderers already ran fail-closed while this request was
                // in flight, give them one authoritative pass now.
                rescanTags('post-load');
            })
            .catch(function(err) {
                if (!requestToken.current()) return;
                if (read !== reads) return statePromise ?? undefined;
                console.error(`${logPrefix} state load failed; downstream consumers will fail closed:`, err);
                reading = false;
                loaded = true;
                loadOk = false;
                if (!damaged && saysDamaged(Object(err).responseJSON)) {
                    damaged = true;
                    JE.toast?.(JE.t('spoiler_guard_damaged'), 8000, { failed: true });
                }
                // The state stays unknown (consumers keep failing closed) until a
                // later load succeeds: ask again after a growing delay.
                statePromise = null;
                retryDelay = Math.min(retryDelay * 2 || 5000, 300000);
                owner.later(() => { if (!statePromise) void internal.loadState(); }, retryDelay);
                // Tag renderers held back on cards while this was in flight
                // (e.g. user-review chips, see ratingtags.js): with the state
                // settled — failed, so ratings stay suppressed — give them
                // their pass now; a later successful load rescans again.
                rescanTags('post-failure');
            });
        return statePromise;
    };

    /** Reads the list again. What is known stays in force until the answer; a failure makes it unknown, as on the first read. */
    function readAgain(): Promise<void> {
        statePromise = null;
        return internal.loadState();
    }

    /**
     * Settles once the list says what is guarded now. The server moves a title that was guarded before it was in the
     * library to the library's own id when it arrives, and tells nobody: while one is to come, the list is read again.
     */
    internal.whenLoaded = function() {
        if (JE.pluginConfig?.SpoilerBlurEnabled !== true) return Promise.resolve();
        if (loaded && (!loadOk || enabledPendingTmdb.size === 0)) return Promise.resolve();
        return loaded && !reading ? readAgain() : internal.loadState();
    };

    internal.isStateLoaded = function() { return loaded; };
    internal.isLoadOk = function() { return loadOk; };
    internal.isDamaged = function() { return damaged; };
    internal.startAnew = async function() {
        try {
            await request(`/user-settings/${encodeURIComponent(ApiClient.getCurrentUserId() ?? '')}/spoilerblur.json`, { method: 'POST', body: { StartAnew: true }, skipRetry: true });
            await readAgain();
            return loadOk;
        } catch (e) {
            console.warn(`${logPrefix} the damaged list could not be started anew:`, e);
            return false;
        }
    };
    // True once the initial state request has settled (successfully or not).
    internal.isLoaded = function() { return loaded; };
    internal.guardKey = function(kind, id) {
        return `guard:${kind}:${kind === 'movie' ? [...versionsOf(id)].sort()[0] : kind === 'tmdb' ? String(id) : normalizeId(id)}`;
    };
    /** Switched on here and not saved yet: guarded from the press on. (One that goes off is guarded until the server has it.) */
    const goesOn = (kind: string, id: unknown): boolean => JE.core?.answerFirst?.unconfirmed(internal.guardKey(kind, id)) === true;
    internal.isEnabledFor = function(id) { return enabledSeries.has(normalizeId(id)) || goesOn('series', id); };
    internal.isMovieEnabledFor = function(id) { return versionsOf(id).some(version => enabledMovies.has(version)) || goesOn('movie', id); };
    internal.noteMovieVersions = function(ids) {
        const versions = ids.map(normalizeId);
        versions.forEach(version => movieVersions.set(version, versions));
    };
    internal.isCollectionEnabledFor = function(id) { return enabledCollections.has(normalizeId(id)) || goesOn('collection', id); };

    const askScope = (id: unknown) => request(`/spoiler-blur/movies/${encodeURIComponent(normalizeId(id))}/in-scope`);
    /** Whether a guarded film was watched in any of its versions, as the server has it. */
    internal.isMovieWatched = async id => record(await askScope(id)).watched === true;
    internal.isMovieInScope = async function(id) {
        const scopeToken = owner.lease();
        await internal.whenLoaded();
        scopeToken.check();
        if (!internal.isLoadOk()) throw new Error('Spoiler Guard state unavailable');
        if (internal.isMovieEnabledFor(id)) return true;
        // Only the server knows which films a collection holds, and the versions of a film whose page was not seen.
        if (enabledCollections.size === 0 && (enabledMovies.size === 0 || movieVersions.has(normalizeId(id)))) return false;
        const token = owner.lease();
        const result = await askScope(id);
        token.check();
        const value = record(result);
        if (typeof value.inScope !== 'boolean') throw new Error('Invalid scope verdict');
        return value.inScope;
    };
    internal.hasAnyState = function() {
        return enabledSeries.size > 0 || enabledMovies.size > 0 || enabledCollections.size > 0 || enabledPendingTmdb.size > 0;
    };

    internal.isEnabledForKind = function(kind, id) {
        if (kind === 'movie') return internal.isMovieEnabledFor(id);
        if (kind === 'collection') return internal.isCollectionEnabledFor(id);
        return internal.isEnabledFor(id);
    };

    internal.enableForSeries = function(id) {
        const requestToken = owner.lease();
        const normalized = normalizeId(id);
        return request(`/spoiler-blur/series/${encodeURIComponent(normalized)}`, { method: 'POST', skipRetry: true })
            .then(function() {
                if (!requestToken.current()) return;
                enabledSeries.add(normalized);
            });
    };

    internal.disableForSeries = function(id) {
        const requestToken = owner.lease();
        const normalized = normalizeId(id);
        return request(`/spoiler-blur/series/${encodeURIComponent(normalized)}`, { method: 'DELETE', skipRetry: true })
            .then(function() {
                if (!requestToken.current()) return;
                enabledSeries.delete(normalized);
            });
    };

    internal.enableForMovie = function(id, name) {
        const requestToken = owner.lease();
        const normalized = normalizeId(id);
        return request(`/spoiler-blur/movies/${encodeURIComponent(normalized)}`, {
            method: 'POST', body: { MovieName: name || '' }, skipRetry: true
        }).then(function() {
                if (!requestToken.current()) return;
                enabledMovies.add(normalized);
            });
    };

    internal.disableForMovie = function(id) {
        const requestToken = owner.lease();
        const normalized = normalizeId(id);
        return request(`/spoiler-blur/movies/${encodeURIComponent(normalized)}`, { method: 'DELETE', skipRetry: true })
            .then(function(raw) {
                if (!requestToken.current()) return;
                const { movieIds, removed } = decodeMutation(raw);
                forgetMovie(normalized, movieIds);
                if (removed && !movieIds) void readAgain();
            });
    };

    internal.enableForCollection = function(id, name) {
        const requestToken = owner.lease();
        const normalized = normalizeId(id);
        return request(`/spoiler-blur/collections/${encodeURIComponent(normalized)}`, {
            method: 'POST', body: { CollectionName: name || '' }, skipRetry: true
        }).then(function() {
                if (!requestToken.current()) return;
                enabledCollections.add(normalized);
            });
    };

    internal.disableForCollection = function(id) {
        const requestToken = owner.lease();
        const normalized = normalizeId(id);
        return request(`/spoiler-blur/collections/${encodeURIComponent(normalized)}`, { method: 'DELETE', skipRetry: true })
            .then(function() {
                if (!requestToken.current()) return;
                enabledCollections.delete(normalized);
            });
    };

    internal.isTmdbPending = function(mediaType, tmdbId) {
        const key = pendingKey(mediaType, tmdbId);
        return !!key && enabledPendingTmdb.has(key);
    };

    internal.isTmdbEnabled = function(mediaType, tmdbId, jellyfinMediaId) {
        const key = pendingKey(mediaType, tmdbId);
        if (key && (enabledPendingTmdb.has(key) || goesOn('tmdb', key))) return true;
        const jellyfinId = jellyfinMediaId || (key ? tmdbToJellyfin.get(key) : null);
        if (!jellyfinId) return false;
        if (mediaType === 'movie') return internal.isMovieEnabledFor(jellyfinId);
        if (mediaType === 'tv') return internal.isEnabledFor(jellyfinId);
        return false;
    };

    internal.enableForTmdb = function(mediaType, tmdbId, displayName) {
        const requestToken = owner.lease();
        const type = String(mediaType || '').toLowerCase();
        const id = String(tmdbId || '').trim();
        if (!id || (type !== 'tv' && type !== 'movie')) return Promise.reject(new Error('invalid mediaType/tmdbId'));
        const query = displayName ? `?displayName=${encodeURIComponent(displayName)}` : '';
        return request(`/spoiler-blur/pending/${type}/${encodeURIComponent(id)}${query}`, { method: 'POST', skipRetry: true })
            .then(function(raw) {
                const response = decodeMutation(raw);
                if (!requestToken.current()) return response;
                const key = pendingKey(type, id);
                if (response?.promoted === 'pending') {
                    if (key) enabledPendingTmdb.add(key);
                } else if (response?.promoted === 'series' && response.jellyfinId) {
                    const jellyfinId = normalizeId(response.jellyfinId);
                    enabledSeries.add(jellyfinId);
                    if (key) { enabledPendingTmdb.delete(key); tmdbToJellyfin.set(key, jellyfinId); }
                    } else if (response?.promoted === 'movie' && response.jellyfinId) {
                    const jellyfinId = normalizeId(response.jellyfinId);
                    enabledMovies.add(jellyfinId);
                    if (key) { enabledPendingTmdb.delete(key); tmdbToJellyfin.set(key, jellyfinId); }
                    }
                return response;
            });
    };

    internal.disableForTmdb = function(mediaType, tmdbId) {
        const requestToken = owner.lease();
        const type = String(mediaType || '').toLowerCase();
        const id = String(tmdbId || '').trim();
        if (!id || (type !== 'tv' && type !== 'movie')) return Promise.reject(new Error('invalid mediaType/tmdbId'));
        return request(`/spoiler-blur/pending/${type}/${encodeURIComponent(id)}`, { method: 'DELETE', skipRetry: true })
            .then(function(raw) {
                const response = decodeMutation(raw);
                if (!requestToken.current()) return response;
                const key = pendingKey(type, id);
                if (key) { enabledPendingTmdb.delete(key); tmdbToJellyfin.delete(key); }
                if (response?.removedFrom === 'series' && response.jellyfinId) {
                    enabledSeries.delete(normalizeId(response.jellyfinId));
                    } else if (response?.removedFrom === 'movie' && response.jellyfinId) {
                    forgetMovie(response.jellyfinId, response.movieIds);
                    if (!response.movieIds) void readAgain();
                    }
                return response;
            });
    };

    internal.getUserPrefs = function() { return Object.assign({}, userPrefs); };
    internal.setUserPrefs = function(next) {
        const requestToken = owner.lease();
        const payload = decodePrefs(next || {}), before = userPrefs;
        // They are saved whole: where another tab or device saved since, what was changed here goes on top of that.
        return saveOnStored(async refused => {
            let prefs = payload, madeFrom = JE.live?.stamp();
            if (refused) {
                const { body, stamp } = await readSaved(await ApiClient.read('/JellyfinEnhanced/spoiler-blur/user-prefs'));
                requestToken.check();
                prefs = { ...decodePrefs(body), ...Object.fromEntries(Object.entries(payload).filter(([key, value]) => value !== before[key])) };
                madeFrom = stamp;
            }
            const response = decodeMutation(await request('/spoiler-blur/user-prefs', { method: 'POST', body: prefs, skipRetry: true, ...madeFrom && { headers: { 'X-JE-Live': madeFrom } } }));
            if (!requestToken.current()) return {};
            userPrefs = Object.assign({}, response.prefs || prefs);
            // Pausing empties what this tab holds and resuming needs the saved list back; the live update may be a minute away.
            if ((before.Enabled === false) !== (userPrefs.Enabled === false)) { await readAgain(); internal.syncPause?.(); }
            return response.prefs || userPrefs;
        }).catch(function(err) {
            if (requestToken.current()) console.error(`${logPrefix} setUserPrefs failed:`, err);
            throw err;
        });
    };

    // Spoiler Guard state (enabled series/movies/collections, prefs) is
    // per-user and memoized for the whole SPA session via statePromise.
    // Drop it on a user switch so the next whenLoaded() fetches the new
    // user's state instead of serving the previous user's.
    function resetState() {
        statePromise = null;
        reading = false;
        unanswered.clear();
        retryDelay = 0;
        loaded = false;
        loadOk = false;
        damaged = false;
        enabledSeries.clear();
        enabledMovies.clear();
        movieVersions.clear();
        enabledCollections.clear();
        enabledPendingTmdb.clear();
        tmdbToJellyfin.clear();
        userPrefs = {};
        guarded = false;
        readUnder = null;
        onPage = null;
        rulesDue = false;
    }
    JE.session?.onUserChange('spoilerguard-state', resetState);
    JE.core?.lifecycle?.register('spoiler-guard-state').onTeardown(resetState);
