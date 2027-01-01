import type { Live } from '../../core/live';
import type { Session } from '../../core/session';
import type { Lifecycle } from '../../core/lifecycle';
import type { AnswerFirst } from '../../core/answer-first';
import type { RequestOptions } from '../../core/api/types';
import type { SpoilerBlurUserPrefs } from '../../contracts/generated';
import type { FocusUi } from '../shared/modal-focus';
import { featureContext, type FeatureContext } from '../../host/context';
export type Prefs = Partial<SpoilerBlurUserPrefs> & Record<string, boolean | null | undefined>;
export interface MutationResult { promoted?: string; removedFrom?: string; jellyfinId?: string; removed?: boolean; prefs?: Prefs; movieIds?: string[] }
export interface SettingsContext { presetBoxBackground: string; toggleAccentColor: string; help: Element; onClose?(callback: () => void): void; onHide?(callback: () => void): void; onShowAgain?(callback: () => void): void; resetAutoCloseTimer(): void }
export interface SpoilerSurface {
    normalizeId: (id: unknown) => string;
    pendingKey: (mediaType: unknown, tmdbId: unknown) => string;
    kindOf: (itemType: unknown) => string;
    loadState: () => Promise<void>;
    whenLoaded: () => Promise<void>;
    isStateLoaded: () => boolean;
    isLoadOk: () => boolean;
    /** The stored list is damaged: the server refuses it until it is repaired, or started anew by its owner. */
    isDamaged: () => boolean;
    /** Has the server go on with what it can still read of a damaged list, and reads that. False when it did not work. */
    startAnew: () => Promise<boolean>;
    isLoaded: () => boolean;
    hasAnyState: () => boolean;
    everGuarded: () => boolean;
    isDisableSnoozed: () => boolean;
    isEnabledFor: (id: unknown) => boolean;
    isMovieEnabledFor: (id: unknown) => boolean;
    noteMovieVersions: (ids: readonly string[]) => void;
    isCollectionEnabledFor: (id: unknown) => boolean;
    isMovieInScope: (id: unknown) => Promise<boolean>;
    isMovieWatched: (id: unknown) => Promise<boolean>;
    isEnabledForKind: (kind: string, id: unknown) => boolean;
    /** The guard of one title, for answer-first.ts: 'series', 'movie' (all its versions), 'collection', or 'tmdb' with a pending key. */
    guardKey: (kind: string, id: unknown) => string;
    enableForSeries: (id: unknown, name?: string) => Promise<void>;
    disableForSeries: (id: unknown, name?: string) => Promise<void>;
    enableForMovie: (id: unknown, name?: string) => Promise<void>;
    disableForMovie: (id: unknown, name?: string) => Promise<void>;
    enableForCollection: (id: unknown, name?: string) => Promise<void>;
    disableForCollection: (id: unknown, name?: string) => Promise<void>;
    isTmdbPending: (mediaType: unknown, tmdbId: unknown) => boolean;
    isTmdbEnabled: (mediaType: unknown, tmdbId: unknown, jellyfinMediaId?: unknown) => boolean;
    enableForTmdb: (mediaType: unknown, tmdbId: unknown, displayName?: string) => Promise<MutationResult>;
    disableForTmdb: (mediaType: unknown, tmdbId: unknown) => Promise<MutationResult>;
    getUserPrefs: () => Prefs;
    setUserPrefs: (next: Prefs) => Promise<Prefs>;
    setDisableSnooze: () => void;
    setIdentityCookie: () => void;
    primeIdentityCookie: () => void;
    injectStyles: () => void;
    /** Returns what takes it away again. Called once more, it only listens to the server there is now. */
    installWatchedRefresh: () => () => void;
    /**
     * Asks for pictures on the page under a new address: all of Jellyfin's, or those `concerned` picks by item and tag. One that
     * `stays` is seen until the new one is there; any other goes at once, as it may show too much. `again`: the same call once
     * more, for a picture that was on its way.
     */
    refreshSpoilerableImages: (concerned?: (itemId: string, tag: string) => boolean, stays?: (itemId: string) => boolean, again?: { around: Element; at: number }) => void;
    /** Names the list for an address: the same as long as the same titles are guarded, '' when none is. */
    listName: () => string;
    /** Has the player of Jellyfin ask for seek previews under an address that names the list. */
    markSeekPreviews: () => void;
    /** Takes the list over as the server has it (undefined: it could not say, so it is read). */
    takeState: (stored: unknown) => void;
    /** The guard is on from here: its list is not known until it is read. */
    startState: (open: boolean) => Promise<void>;
    /** The guard was switched off: nothing is guarded. */
    endState: () => void;
    /** A setting of the guard changed, for everything that is guarded. */
    rulesChanged: () => void;
    /** Brings the page in line: the guard of these titles changed (`s:`, `m:` or `c:` and the id), or `rules` did for all of them. */
    followOnPage: (titles: ReadonlySet<string>, rules: boolean) => void;
    /** The guard was switched on while this page is open. */
    showOnOpenPage: () => void;
    /** Adds or removes the guard buttons of the open page when the account was paused or resumed. Set while the guard runs. */
    syncPause: (() => void) | undefined;
    bustSpoilerImageUrl: (url: string, cacheBuster: string, concerned?: (itemId: string, tag: string) => boolean) => string;
    confirmDisableSpoiler: () => Promise<boolean>;
    addSpoilerBlurButton: (itemId: string, visiblePage: Element, itemType?: string, versionIds?: readonly string[]) => void;
    buildSeerrToggle: (data: unknown, mediaType: string, onClose?: (callback: () => void) => void) => HTMLButtonElement | null;
    appendSeerrToggle: (mount: Element | null, data: unknown, mediaType: string, onClose?: (callback: () => void) => void) => void;
    buildSettingsHtml: (ctx: SettingsContext) => string;
    wireSettings: (ctx: SettingsContext) => void;
    /** Shows the preferences as they are now in the settings, should these be open. */
    paintPrefs: () => void;
}
export interface SpoilerHost {
 internals?: { spoilerGuard?: Partial<SpoilerSurface> };
 session?: Session;
 pluginConfig?: { SpoilerBlurEnabled?: boolean; SpoilerStripReviews?: boolean; SpoilerKeepSeasonPosters?: boolean; SpoilerKeepEpisodeThumbnails?: boolean; SpoilerAutoEnableOnFirstPlay?: boolean; SpoilerAutoEnableSeries?: boolean; SpoilerStripSeriesOverview?: boolean; SpoilerStripOverview?: boolean; SpoilerStripTags?: boolean; SpoilerStripChapters?: boolean; SpoilerStripTaglines?: boolean; SpoilerStripRatings?: boolean; SpoilerStripPremiereDate?: boolean; SpoilerReplaceTitle?: boolean; SpoilerStripCast?: boolean; SpoilerBlurTrickplay?: boolean; SpoilerAdvancedMode?: boolean };
 core: { answerFirst?: AnswerFirst; lifecycle?: Lifecycle; api: { plugin(path: string, options?: RequestOptions): Promise<unknown>; manager?: { clearCacheMatching(pattern: string): void } }; ui: { injectCss(id: string, css: string): void } & FocusUi };
 takePrefetched?(key: 'SpoilerBlurSeries'): unknown;
 live?: Live;
 initialized?: boolean;
 helpers?: { getItemCached?(id: string): Promise<unknown> };
 t(key: string): string; toast?(value: string, duration?: number, options?: { failed?: boolean }): void;
 icon(name: string): string; IconName: { BLUR_ON: string };
 spoilerBlur?: Pick<SpoilerSurface, 'addSpoilerBlurButton' | 'isEnabledFor' | 'isMovieEnabledFor' | 'isMovieInScope' | 'isMovieWatched' | 'isCollectionEnabledFor' | 'enableForSeries' | 'disableForSeries' | 'enableForMovie' | 'disableForMovie' | 'enableForCollection' | 'disableForCollection' | 'isTmdbEnabled' | 'enableForTmdb' | 'disableForTmdb' | 'hasAnyState' | 'whenLoaded' | 'isLoadOk' | 'isLoaded' | 'confirmDisableSpoiler' | 'getUserPrefs' | 'setUserPrefs'> & { init(): void } & SpoilerBlurForwards;
}
/**
 * The `JE.spoilerBlur` members other features call (step C4): read from the `JE.internals.spoilerGuard` registry on
 * each access, so each is undefined until the module that fills it has loaded (seerr-toggle.ts, settings-tab.ts).
 */
export type SpoilerBlurForwards = { readonly [K in 'appendSeerrToggle' | 'buildSettingsHtml' | 'wireSettings']?: SpoilerSurface[K] | undefined };
/** spoiler-guard's own slots (frontend.md §2.3): the facade it publishes on JE and its JE.internals slot. */
export type SpoilerOwn = Pick<SpoilerHost, 'spoilerBlur'> & NonNullable<SpoilerHost['internals']>;
/** The other feature's facade spoiler-guard reads, read at call time (its owner loads later or not at all). */
export interface SpoilerPeers {
 tagPipeline: { clearProcessed?(): void; scheduleScan?(): void; invalidateServerCache?(): Promise<unknown> | void };
}
export type SpoilerContext = FeatureContext<SpoilerOwn, SpoilerPeers, SpoilerHost>;
export function spoilerHost() {
 const host: Window & { JellyfinEnhanced?: SpoilerHost; ApiClient?: { getCurrentUserId(): string | null; serverAddress?(): string; getJSON?(url: string): Promise<unknown>; getUrl?(name: string, params?: Record<string, unknown>, ...rest: unknown[]): string; ajax?(request: { type: string; url: string }): Promise<unknown>; subscribe?(types: string[], callback: (message: unknown) => void): unknown }; Dashboard?: { confirm(html: string, title: string, callback: (ok: boolean) => void): void } } = window;
 const JE = host.JellyfinEnhanced;
 if (!JE) throw new Error('Spoiler Guard loaded before Jellyfin Enhanced');
 const ctx: SpoilerContext = featureContext<SpoilerOwn, SpoilerPeers, SpoilerHost>('spoiler-guard', JE, {
  facades: ['spoilerBlur'],
  internalSlots: ['spoilerGuard'],
  internalsObject: () => JE.internals ??= {},
 });
 const registry = ctx.own.spoilerGuard ??= {};
 function required<K extends keyof SpoilerSurface>(key: K): NonNullable<Partial<SpoilerSurface>[K]> {
   const value = registry[key];
   if (value == null) throw new Error(`Spoiler Guard loader dependency missing: ${key}`);
   return value;
 }
 const internal: SpoilerSurface = {
  get normalizeId() { return required("normalizeId"); }, set normalizeId(value) { registry.normalizeId = value; },
  get pendingKey() { return required("pendingKey"); }, set pendingKey(value) { registry.pendingKey = value; },
  get kindOf() { return required("kindOf"); }, set kindOf(value) { registry.kindOf = value; },
  get loadState() { return required("loadState"); }, set loadState(value) { registry.loadState = value; },
  get whenLoaded() { return required("whenLoaded"); }, set whenLoaded(value) { registry.whenLoaded = value; },
  get isStateLoaded() { return required("isStateLoaded"); }, set isStateLoaded(value) { registry.isStateLoaded = value; },
  get isLoadOk() { return required("isLoadOk"); }, set isLoadOk(value) { registry.isLoadOk = value; },
  get isDamaged() { return required("isDamaged"); }, set isDamaged(value) { registry.isDamaged = value; },
  get startAnew() { return required("startAnew"); }, set startAnew(value) { registry.startAnew = value; },
  get isLoaded() { return required("isLoaded"); }, set isLoaded(value) { registry.isLoaded = value; },
  get hasAnyState() { return required("hasAnyState"); }, set hasAnyState(value) { registry.hasAnyState = value; },
  get everGuarded() { return required("everGuarded"); }, set everGuarded(value) { registry.everGuarded = value; },
  get isDisableSnoozed() { return required("isDisableSnoozed"); }, set isDisableSnoozed(value) { registry.isDisableSnoozed = value; },
  get isEnabledFor() { return required("isEnabledFor"); }, set isEnabledFor(value) { registry.isEnabledFor = value; },
  get isMovieEnabledFor() { return required("isMovieEnabledFor"); }, set isMovieEnabledFor(value) { registry.isMovieEnabledFor = value; },
  get noteMovieVersions() { return required("noteMovieVersions"); }, set noteMovieVersions(value) { registry.noteMovieVersions = value; },
  get isCollectionEnabledFor() { return required("isCollectionEnabledFor"); }, set isCollectionEnabledFor(value) { registry.isCollectionEnabledFor = value; },
  get isMovieInScope() { return required("isMovieInScope"); }, set isMovieInScope(value) { registry.isMovieInScope = value; },
  get isMovieWatched() { return required("isMovieWatched"); }, set isMovieWatched(value) { registry.isMovieWatched = value; },
  get isEnabledForKind() { return required("isEnabledForKind"); }, set isEnabledForKind(value) { registry.isEnabledForKind = value; },
  get guardKey() { return required("guardKey"); }, set guardKey(value) { registry.guardKey = value; },
  get enableForSeries() { return required("enableForSeries"); }, set enableForSeries(value) { registry.enableForSeries = value; },
  get disableForSeries() { return required("disableForSeries"); }, set disableForSeries(value) { registry.disableForSeries = value; },
  get enableForMovie() { return required("enableForMovie"); }, set enableForMovie(value) { registry.enableForMovie = value; },
  get disableForMovie() { return required("disableForMovie"); }, set disableForMovie(value) { registry.disableForMovie = value; },
  get enableForCollection() { return required("enableForCollection"); }, set enableForCollection(value) { registry.enableForCollection = value; },
  get disableForCollection() { return required("disableForCollection"); }, set disableForCollection(value) { registry.disableForCollection = value; },
  get isTmdbPending() { return required("isTmdbPending"); }, set isTmdbPending(value) { registry.isTmdbPending = value; },
  get isTmdbEnabled() { return required("isTmdbEnabled"); }, set isTmdbEnabled(value) { registry.isTmdbEnabled = value; },
  get enableForTmdb() { return required("enableForTmdb"); }, set enableForTmdb(value) { registry.enableForTmdb = value; },
  get disableForTmdb() { return required("disableForTmdb"); }, set disableForTmdb(value) { registry.disableForTmdb = value; },
  get getUserPrefs() { return required("getUserPrefs"); }, set getUserPrefs(value) { registry.getUserPrefs = value; },
  get setUserPrefs() { return required("setUserPrefs"); }, set setUserPrefs(value) { registry.setUserPrefs = value; },
  get setDisableSnooze() { return required("setDisableSnooze"); }, set setDisableSnooze(value) { registry.setDisableSnooze = value; },
  get setIdentityCookie() { return required("setIdentityCookie"); }, set setIdentityCookie(value) { registry.setIdentityCookie = value; },
  get primeIdentityCookie() { return required("primeIdentityCookie"); }, set primeIdentityCookie(value) { registry.primeIdentityCookie = value; },
  get injectStyles() { return required("injectStyles"); }, set injectStyles(value) { registry.injectStyles = value; },
  get installWatchedRefresh() { return required("installWatchedRefresh"); }, set installWatchedRefresh(value) { registry.installWatchedRefresh = value; },
  get refreshSpoilerableImages() { return required("refreshSpoilerableImages"); }, set refreshSpoilerableImages(value) { registry.refreshSpoilerableImages = value; },
  get listName() { return required("listName"); }, set listName(value) { registry.listName = value; },
  get markSeekPreviews() { return required("markSeekPreviews"); }, set markSeekPreviews(value) { registry.markSeekPreviews = value; },
  get takeState() { return required("takeState"); }, set takeState(value) { registry.takeState = value; },
  get startState() { return required("startState"); }, set startState(value) { registry.startState = value; },
  get endState() { return required("endState"); }, set endState(value) { registry.endState = value; },
  get rulesChanged() { return required("rulesChanged"); }, set rulesChanged(value) { registry.rulesChanged = value; },
  get followOnPage() { return required("followOnPage"); }, set followOnPage(value) { registry.followOnPage = value; },
  get showOnOpenPage() { return required("showOnOpenPage"); }, set showOnOpenPage(value) { registry.showOnOpenPage = value; },
  get bustSpoilerImageUrl() { return required("bustSpoilerImageUrl"); }, set bustSpoilerImageUrl(value) { registry.bustSpoilerImageUrl = value; },
  get confirmDisableSpoiler() { return required("confirmDisableSpoiler"); }, set confirmDisableSpoiler(value) { registry.confirmDisableSpoiler = value; },
  get addSpoilerBlurButton() { return required("addSpoilerBlurButton"); }, set addSpoilerBlurButton(value) { registry.addSpoilerBlurButton = value; },
  get buildSeerrToggle() { return required("buildSeerrToggle"); }, set buildSeerrToggle(value) { registry.buildSeerrToggle = value; },
  get appendSeerrToggle() { return required("appendSeerrToggle"); }, set appendSeerrToggle(value) { registry.appendSeerrToggle = value; },
  get buildSettingsHtml() { return required("buildSettingsHtml"); }, set buildSettingsHtml(value) { registry.buildSettingsHtml = value; },
  get wireSettings() { return required("wireSettings"); }, set wireSettings(value) { registry.wireSettings = value; },
  get syncPause() { return registry.syncPause; }, set syncPause(value) { registry.syncPause = value; },
  get paintPrefs() { return required("paintPrefs"); }, set paintPrefs(value) { registry.paintPrefs = value; },
 };
 const ApiClient = {
  getCurrentUserId: () => host.ApiClient?.getCurrentUserId() ?? null,
  /** The whole answer, with its headers. */
  async read(path: string): Promise<unknown> {
   const client = host.ApiClient;
   if (!client?.ajax || !client.getUrl) throw new Error('ApiClient not available');
   return client.ajax({ type: 'GET', url: client.getUrl(`${path}?_=${Date.now()}`) });
  }
 };
 return { JE, internal, ApiClient, host, ctx };
}
