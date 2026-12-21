import type { Session } from '../../core/session';
import type { Lifecycle } from '../../core/lifecycle';
import type { MediaSegment, PlayingSession } from './wire';
import type { OsdPlayback } from '../shared/osd-playback';
import { featureContext, type FeatureContext } from '../../host/context';
export interface Subscription { unsubscribe(): void }
export interface PlayerSettings {
    longPress2xEnabled?: boolean; autoSkipIntro?: boolean; autoSkipOutro?: boolean; subtitleSyncButtonEnabled?: boolean;
    pipButtonEnabled?: boolean; jumpBackButtonEnabled?: boolean;
    autoSkipRecap?: boolean; autoSkipPreview?: boolean; autoSkipCommercial?: boolean;
    pauseScreenEnabled?: boolean; pauseScreenDelaySeconds?: number;
    disableCustomSubtitleStyles?: boolean; subtitleHorizontalPosition?: number; subtitleVerticalPosition?: number;
    selectedTextEffectPresetIndex?: number; selectedFontSizePresetIndex?: number; selectedFontFamilyPresetIndex?: number;
    customSubtitleTextColor?: string; customSubtitleBgColor?: string;
}
export interface NowPlaying {
    normalizeId(id: unknown): string | null;
    itemIdFromSource(video?: HTMLVideoElement | null): string | null;
    itemIdFromRoute(): string | null;
    /** `video` may be a player without an element (mpv): the duration its OSD shows. */
    itemIdFromSession(video?: HTMLVideoElement | { duration: number } | null): Promise<string | null>;
    resolveItemId(video?: HTMLVideoElement | null): Promise<string | null>;
}
export interface AutoSkipDependencies {
    shouldSkipType(type: string | undefined): boolean;
    fetchSegments(itemId: string): Promise<MediaSegment[]>;
    resolveItemId(video: HTMLVideoElement): string | null;
    onSkipped(segment: MediaSegment): void;
    getPositionOffsetTicks(video: HTMLVideoElement): number;
}
export interface ResolverOptions { parseFromSrc(src: string): string | null; fallbackId(): string | null; probeNowPlayingId(): Promise<string | null> }
export interface SkipEngine { attach(video: HTMLVideoElement): void; detach(): void }
export interface PressEvent {
    button?: number; clientX?: number; clientY?: number; touches?: TouchList; target?: EventTarget | null;
    pointerType?: string; pointerId?: number; cancelable?: boolean;
    preventDefault(): void; stopPropagation(): void; stopImmediatePropagation(): void;
}
export interface PlayerBridge {
    currentSettings: PlayerSettings;
    pluginConfig?: { ShowRatingInPlayer?: boolean; ShowPlaybackRatingBadge?: boolean };
    state: { pauseScreenClickTimer?: number | null; activeShortcuts?: Record<string, unknown> };
    session?: Session;
    lifecycle?: Lifecycle;
    core: {
        api?: { jf(path: string, options: { skipCache?: boolean; signal?: AbortSignal; timeoutMs?: number }): Promise<unknown> };
        navigation?: { onNavigate(callback: () => void): () => void };
        dom: { waitForElement(selector: string, options: { timeout: number; quiet: boolean; predicate?(el: Element): boolean; signal?: AbortSignal }): Promise<Element | null> };
        ui: { isTvLayout(): boolean; injectCss?(id: string, css: string): unknown };
    };
    helpers: { onBodyMutation(name: string, callback: (records: MutationRecord[]) => void): Subscription };
    t(key: string, params?: Record<string, string | number>): string;
    toast(text: string): void;
    escapeHtml(text: string): string;
    icons: { wrapEmoji(text: string): string };
    icon(name: string): string;
    IconName: { FAST_FORWARD: string; PLAY: string };
    isVideoPage(): boolean;
    internals: {
        player?: {
            getVideo(): HTMLVideoElement | null; getCurrentVideoItemId(): string | null; probeOwnSession?(): Promise<PlayingSession | null>;
            /** The subtitle stream index jellyfin-web's own menu shows checked (-1: off; null: unreadable). */
            readActiveSubtitleIndex?(): Promise<number | null>;
            getActiveMediaSourceId?(video: HTMLVideoElement | null): string | null;
        };
        nowPlaying: NowPlaying;
        autoSkip?: { TICKS_PER_SECOND: number; MIN_SEGMENT_TICKS: number; createAutoSkipEngine(deps: AutoSkipDependencies): SkipEngine; createSessionItemResolver(options: ResolverOptions): (video: HTMLVideoElement) => string | null; parseTranscodeOffsetTicksFromSrc(src: string): number; parseItemIdFromVideosSrc(src: string): string | null; segmentTypeEnabled(type: string | undefined): boolean };
        /** jellyfin-web's OSD read and driven for a player without a `<video>` (shared/osd-playback.ts). */
        osdPlayback?: OsdPlayback;
        /** Subtitle sync's pure rules and waits (subtitle-sync/dialog.ts), for unit tests. */
        subtitleSync?: import('./subtitle-sync/dialog').SubtitleSyncInternals;
    };
    openSettings(callback: () => void): void;
    adjustPlaybackSpeed(direction: string): void; resetPlaybackSpeed(): void; jumpToPercentage(percentage: number): void;
    frameStep(direction: string): Promise<void>; attachSeekTracker(video: HTMLVideoElement): void; jumpToLastPosition(): void;
    /** Keep, and stop keeping, the seek history of a player without a `<video>` from jellyfin-web's OSD. */
    watchOsdPosition(): void; stopWatchingOsdPosition(): void;
    skipIntroOutro(): void; cycleSubtitleTrack(): void; cycleAudioTrack(): void; cycleAspect(): void; togglePlaybackInfo(): Promise<void>;
    /** Opens the player's subtitle or audio menu from its shown button, or toasts `missingKey` when there is none. */
    openTrackMenu(selector: string, missingKey: string): void;
    adjustSubtitleOffset(deltaSeconds: number): void;
    /** Sets jellyfin-web's subtitle offset through its sync control; false when the player has none. */
    setSubtitleOffset(seconds: number): boolean;
    toggleSubtitleSync(): void; addSubtitleSyncButton(): void;
    /** Adds or removes the optional Picture-in-Picture and Jump to Last Position buttons (player-buttons.ts). */
    addPlayerButtons(): void;
    keyCombo?(event: KeyboardEvent): string;
    themer?: { getThemeVariables?(): { primaryAccent?: string } | undefined };
    handleLongPressDown(event: PressEvent): void; handleLongPressUp(event: PressEvent): void; handleLongPressCancel(): void; handleLongPressMove(event: PressEvent): void; handleLongPressClick(event: PressEvent): void;
    initializeAutoSkipObserver(): void; stopAutoSkip(): void;
    subtitlePresets: { name: string; textColor: string; bgColor: string; previewText: string }[];
    fontSizePresets: { name: string; size: number; previewText: string }[];
    fontFamilyPresets: { name: string; family: string; previewText: string }[];
    subtitleTextEffectPresets: { name: string; shadow: string | null; previewText: string }[];
    getSubtitleTextShadow(bgColor: string, presetIndex?: number): string;
    decodeSubtitleColor(input: unknown, fallback: { fallbackSwatch: string; fallbackAlphaValue: number }): { swatch: string; alphaValue: number };
    applySubtitlePosition(): void;
    applySubtitleStyles(textColor: string, bgColor: string, fontSize: number, fontFamily: string, textShadow?: string): void;
    applySavedStylesWhenReady(): void;
    initializeOsdRating(): void; initializePauseScreen(): void; initializePlaybackRatingBadge(): void;
    pauseScreenInstance?: { overlay: HTMLElement; destroy(): void; hideOverlay?(): void };
}
interface AjaxOptions { type: string; url: string; dataType?: string; contentType?: string; data?: string }
interface PlayerApi {
    getCurrentUserId(): string | null; deviceId?(): string; serverId?: string | (() => string); serverAddress(): string;
    getUrl(path: string, params?: Record<string, string>): string;
    ajax(options: AjaxOptions): Promise<unknown>;
    getItem(userId: string | null, itemId: string): Promise<unknown>;
}
/** player's own `JE.internals` slots (frontend.md §2.3). Its `JE.<name>` facades stay on the typed bridge. */
export type PlayerOwn = PlayerBridge['internals'];
/** Other features' facades player reads (details-providers' colored ratings polling; it may load later or not at all). */
export interface PlayerPeers {
    resumeRatingsPolling(): void; pauseRatingsPolling(): void;
    /** chrome's facade: a stored shortcut in the shortcut editor's modifier order (features/chrome/events.ts). */
    canonicalCombo(combo: unknown): unknown;
}
export type PlayerFeatureContext = FeatureContext<PlayerOwn, PlayerPeers, PlayerBridge>;
/** Structural bridge confined to the fields the player actually consumes. */
export function playerHost() {
    const host: Window & { JellyfinEnhanced?: PlayerBridge; ApiClient?: PlayerApi } = window;
    const JE = host.JellyfinEnhanced;
    if (!JE) throw new Error('Player loaded before Jellyfin Enhanced');
    const ctx: PlayerFeatureContext = featureContext<PlayerOwn, PlayerPeers, PlayerBridge>('player', JE, {
        internalSlots: ['player', 'nowPlaying', 'autoSkip', 'subtitleSync', 'osdPlayback'],
        internalsObject: () => JE.internals = JE.internals || {} as PlayerBridge['internals'],
    });
    // Read the active API for every operation; Jellyfin replaces it on server changes.
    const requireApi = () => { if (!host.ApiClient) throw new Error('Jellyfin API unavailable'); return host.ApiClient; };
    const ApiClient = {
        getCurrentUserId: () => host.ApiClient?.getCurrentUserId() ?? null,
        deviceId: () => host.ApiClient?.deviceId?.() ?? '',
        serverId: () => { const id = host.ApiClient?.serverId; return typeof id === 'function' ? id.call(host.ApiClient) : id ?? ''; },
        serverAddress: () => requireApi().serverAddress(),
        getUrl: (path: string, params?: Record<string, string>) => requireApi().getUrl(path, params),
        ajax: (options: AjaxOptions) => requireApi().ajax(options),
        getItem: (userId: string | null, itemId: string) => requireApi().getItem(userId, itemId)
    };
    return { JE, ApiClient, ctx };
}
