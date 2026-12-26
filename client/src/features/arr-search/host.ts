import type { Lifecycle } from '../../core/lifecycle';
import type { Live } from '../../core/live';
import { featureContext, type FeatureContext } from '../../host/context';
import type { HomeRemovalFacade } from '../hidden-content/public-api';
import type { PublicPage } from '../downloads/public-api';
import type { ArrSearchRuntime } from './runtime';
import type { ArrSearchFacade } from './menu/facade';

/** The settings the feature reads. The instance lists are in an administrator's private config only. */
export interface ArrSearchConfig {
    ArrSearchEnabled?: boolean;
    ArrSearchManageEnabled?: boolean;
    DownloadsPageEnabled?: boolean;
    ShowDownloadsInRequests?: boolean;
    DownloadsUsePluginPages?: boolean;
    SonarrInstances?: unknown;
    RadarrInstances?: unknown;
}
/** The options of a plugin request (core/api). */
export interface PluginRequest { method?: 'POST'; body?: object; skipRetry?: boolean; timeoutMs: number; signal?: AbortSignal }

/** The members of `window.JellyfinEnhanced` the feature uses. */
export interface ArrSearchHost {
    internals?: { arrSearch?: Partial<ArrSearchRuntime> };
    arrSearch?: ArrSearchFacade;
    pluginConfig?: ArrSearchConfig;
    live?: Live;
    t(key: string, params?: Record<string, string | number>): string;
    escapeHtml(value: unknown): string;
    /** Renders HTML, so its text is escaped first; null when toasts are off. */
    toast?(html: string, durationMs?: number, options?: { failed?: boolean }): HTMLElement | null | undefined;
    helpers?: { isAdmin?(): boolean; getItemCached?(itemId: string): Promise<unknown> };
    session?: { getEpoch(): number; isCurrent(epoch: number): boolean; onUserChange(name: string, callback: () => void): unknown };
    loader?: { ensure?(groups: string[]): Promise<unknown>; openPage?(group: string, page: () => (() => unknown) | null | undefined): Promise<boolean | null> };
    themer?: { getThemeVariables?(): { primaryAccent?: string } };
    core: {
        lifecycle: Lifecycle;
        api?: { plugin(path: string, options: PluginRequest): Promise<unknown>; manager?: { clearCacheMatching?(pattern: string): void } };
        dom?: { onBodyMutation?(name: string, callback: (mutations: MutationRecord[]) => void, options: { priority: number; outsideCards?: boolean }): { unsubscribe(): void } };
        ui?: {
            injectCss?(id: string, css: string): void;
            isTvLayout?(): boolean;
            swallowTvBack?(): void;
            /** Remembers the focused control; the returned function gives it the focus back (on a TV). */
            rememberFocus?(): () => void;
        };
    };
}

/** The feature's own slots: its registry on `JE.internals` and the facade tests and other code open it by. */
export type ArrSearchOwn = { arrSearch: Partial<ArrSearchRuntime> | undefined };
/** Other features' facades, read at each call: hidden-content's native action-sheet rows, and the Downloads page. */
export interface ArrSearchPeers { homeRemoval: HomeRemovalFacade; downloadsPage: PublicPage }
export type ArrSearchContext = FeatureContext<ArrSearchOwn, ArrSearchPeers, ArrSearchHost>;

export interface ArrSearchHostAccess {
    JE: ArrSearchHost;
    ctx: ArrSearchContext;
    /** The registry every arr-search script shares: the core fills it, and each dialog adds its opener. */
    registry: Partial<ArrSearchRuntime>;
}
export function arrSearchHost(): ArrSearchHostAccess {
    const JE = (window as { JellyfinEnhanced?: ArrSearchHost }).JellyfinEnhanced;
    if (!JE) throw new Error('arr Search loaded before Jellyfin Enhanced');
    const ctx = featureContext<ArrSearchOwn, ArrSearchPeers, ArrSearchHost>('arr-search', JE, {
        internalSlots: ['arrSearch'],
        internalsObject: () => JE.internals ??= {},
    });
    return { JE, ctx, registry: ctx.own.arrSearch ??= {} };
}

/** The registry as the core filled it; the menu and the dialogs are in groups that load after it. */
export function arrSearchRuntime(): ArrSearchHostAccess & { runtime: ArrSearchRuntime } {
    const access = arrSearchHost();
    if (!hasCore(access.registry)) throw new Error('arr Search: arr-search-core.js must load first');
    return { ...access, runtime: access.registry };
}
const hasCore = (registry: Partial<ArrSearchRuntime>): registry is ArrSearchRuntime => typeof registry.openDialog === 'function';

export const LOG = '🪼 Jellyfin Enhanced [arr Search]:';
