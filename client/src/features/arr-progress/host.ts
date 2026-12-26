import { featureContext, type FeatureContext } from '../../host/context';
import type { Live } from '../../core/live';
import type { ArrProgressApi, ArrProgressFacades, ArrProgressSlots } from './types';

/** A handle whose resources end with it. */
export interface Lifecycle { track(resource: AbortController | (() => void) | { unsubscribe(): void } | { disconnect(): void }): unknown; teardown(): void }

export interface PluginRequest {
    method: 'GET' | 'POST';
    body?: { ids: readonly string[] };
    signal?: AbortSignal;
    priority?: 'low';
    skipRetry: true;
    skipCache: true;
    timeoutMs: number;
}

/** What of `window.JellyfinEnhanced` the feature uses. */
export interface ArrProgressHost extends ArrProgressFacades {
    /** The server's derived switches (public config): Search & Manage on, the feature's own switch on, an enabled instance. */
    pluginConfig?: { ArrProgressActive?: boolean; ArrArrivalActive?: boolean };
    live?: Live;
    /** `isAdmin` is computed by the server. */
    currentSettings?: { isAdmin?: boolean };
    t?(key: string, params?: Record<string, string | number>): string;
    session?: {
        getEpoch(): number;
        isCurrent(epoch: number): boolean;
        onUserChange(name: string, callback: () => void): unknown;
    };
    helpers?: {
        isAdmin?(): boolean;
        addCSS?(id: string, css: string): void;
        debounce?(callback: () => void, wait: number): () => void;
        getItemCached?(id: string, options?: { forceRefresh?: boolean }): Promise<unknown>;
    };
    core?: {
        api?: { plugin(path: string, options: PluginRequest): Promise<unknown> };
        lifecycle?: { register(name: string): Lifecycle };
        dom?: { onBodyMutation(id: string, callback: (records: MutationRecord[]) => void): { unsubscribe(): void } };
        navigation?: {
            onNavigate(callback: () => void): () => void;
            onViewPage(callback: () => void): () => void;
            replayViewShow?(element: Element): void;
        };
    };
    internals?: ArrProgressSlots;
}

/** The parts of jellyfin-web's API client the feature uses. */
export interface JellyfinClient {
    getCurrentUserId?(): string;
    serverId?(): string;
    getItem?(userId: string, itemId: string): Promise<unknown>;
    /** Jellyfin 12's server messages; answers a function that ends the subscription. */
    subscribe?(types: string[], callback: (message: { Data?: unknown } | undefined) => void): unknown;
}

interface ArrProgressWindow extends Window { JellyfinEnhanced?: ArrProgressHost; ApiClient?: JellyfinClient }

export type ArrProgressOwn = ArrProgressFacades & ArrProgressSlots;
/** arr-progress reads no other feature's facade. */
export type ArrProgressPeers = Record<never, never>;
export type ArrProgressContext = FeatureContext<ArrProgressOwn, ArrProgressPeers, ArrProgressHost>;

export interface ArrProgressDependencies {
    readonly JE: ArrProgressHost;
    readonly ctx: ArrProgressContext;
    client(): JellyfinClient | undefined;
}

/** Only this file touches the global namespace and the feature's `JE.internals` slots. */
export function arrProgressHost(): ArrProgressDependencies {
    const host: ArrProgressWindow = window;
    const JE = host.JellyfinEnhanced;
    if (!JE) throw new Error('arr-progress loaded before Jellyfin Enhanced');
    const ctx: ArrProgressContext = featureContext<ArrProgressOwn, ArrProgressPeers, ArrProgressHost>('arr-progress', JE, {
        facades: ['arrProgress', 'initializeArrProgress', 'initializeArrProgressCards', 'initializeArrProgressDetails'],
        internalSlots: ['arrProgressStyles', 'arrProgressCards', 'arrProgressDetails', 'arrProgressArrival'],
        internalsObject: () => JE.internals ||= {},
    });
    return { JE, ctx, client: () => host.ApiClient };
}

/** The shared core; progress-core.js is the first script of the group, so every other one finds it. */
export function arrProgressCore(ctx: ArrProgressContext): ArrProgressApi {
    const core = ctx.own.arrProgress;
    if (!core) throw new Error('arr-progress: progress-core.js must load before the surfaces');
    return core;
}
